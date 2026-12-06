// Package gktools 把 Gakumas Tools（gktools.ris.moe）模拟器的链接换成竞技场模拟器的编成。
//
// 链接里的数字是 Gakumas Tools 自己的编号（github.com/surisuririsu/gakumas-tools 的 packages/gakumas-data，BSD-3；
// 格式见 packages/gakumas-loadout 的 url.js、customizations.js）：
//   - stage：stages.csv 的编号（类型、赛季、第几舞台、计划）
//   - support_bonus：小数，0.1 是 10%
//   - params：vo-da-vi-体力，最终参数；enter_percents=1 时前三个是百分比
//   - items：四个 P 道具，0 是空格
//   - cards：主回忆、副回忆各六张，两组之间用 _
//   - customizations：每组六张卡用 - 隔开，每张卡 <编号>x<档> 用 e 连起来
//
// 协力コンテスト（loadout=，三个编成）、培育考试（stage=exam-…）、偶像之路的舞台不收。
//
// 编号先换成名字，再按名字找游戏里的编号（两边都做 NFKC）：
//   - 技能卡按整个名字：强化过的卡 Gakumas Tools 写成带 +，目录里每档强化的名字也带 +，名字对上的那档就是强化次数
//   - P 道具按名字
//   - 定制在这张卡能选的方向里找，按种类配（KINDS：customizations.csv 的 alias 去掉档数 ↔ 游戏定制的第一个成长效果），
//     种类说不清的按两边列出的顺序配。有几张卡两边顺序不一样（始まりの合図+、ハッピー♪+ 等），只按顺序会配错
//   - 偶像：P 道具是谁的固有道具，没有就看主回忆里谁的固有卡（链接里没有偶像卡）
package gktools

import (
	"bytes"
	_ "embed"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/unicode/norm"
)

// 仓库里的快照：gakumas-tools fce778fa（2026-12-05）的 skill_cards / p_items / customizations / stages，只留编号和名字。
// 许可见同目录 LICENSE.txt
//
//go:embed ids.json
var snapshot []byte

const (
	csvURL     = "https://raw.githubusercontent.com/surisuririsu/gakumas-tools/master/packages/gakumas-data/csv/%s.csv"
	FetchEvery = 10 * time.Minute // 链接里有表里没有的编号时才去 GitHub 重新取，最多十分钟一次
	maxText    = 4096
	slots      = 6
	itemSlots  = 4
	schema     = "gkbench.gktools_ids.v1"
	license    = "gakumas-data of github.com/surisuririsu/gakumas-tools, BSD 3-Clause, Copyright (c) 2024-2026, risりす " +
		"(server/gktools/LICENSE.txt); ids and names only"
)

var csvNames = []string{"skill_cards", "p_items", "customizations", "stages"}

// 计划：Gakumas Tools 的写法 → 中文；游戏的 planType → Gakumas Tools 的写法
var planZh = map[string]string{"free": "通用", "sense": "感性", "logic": "理性", "anomaly": "非凡"}

// PlanOf 赛季表里舞台的 planType（ProducePlanType_Plan1 等）→ Gakumas Tools 的计划写法
func PlanOf(planType string) string {
	switch planType {
	case "ProducePlanType_Common":
		return "free"
	case "ProducePlanType_Plan1":
		return "sense"
	case "ProducePlanType_Plan2":
		return "logic"
	case "ProducePlanType_Plan3":
		return "anomaly"
	}
	return ""
}

// KINDS：customizations.csv 的 alias 去掉档数（score1_12 → score）→ 游戏定制的种类（目录 custom.dirs[].kind：
// 第一个成长效果的类型，加效果的是 add:<考试效果类型>，改效果 / 改条件的是 change）。2026-12-05 在 249 张能定制的卡上对出来的
var kinds = map[string][]string{
	"score": {"lesson_add"}, "scoreAdd": {"add:exam_lesson"}, "scoreTimes": {"lesson_count_add"},
	"scoreByGenki": {"lesson_depend_block_add"}, "scoreByGenkiAdd": {"add:exam_lesson_depend_block"},
	"scoreByGoodImpressionTurns":    {"lesson_depend_exam_review_add"},
	"scoreByGoodImpressionTurnsAdd": {"add:exam_lesson_depend_exam_review"},
	"scoreByMotivation":             {"lesson_depend_exam_card_play_aggressive_add"},
	"scoreByMotivationAdd":          {"add:exam_lesson_depend_exam_card_play_aggressive"},
	"oneMoreStepEffect":             {"add:exam_effect_timer"},
	"cost":                          {"cost_reduce"}, "staminaCost": {"cost_penetrate_reduce"}, "motivationCost": {"cost_aggressive_reduce"},
	"fullPowerChargeCost": {"cost_full_power_point_reduce"}, "goodImpressionTurnsCost": {"cost_review_reduce"},
	"goodConditionTurnsCost": {"cost_parameter_buff_reduce"},
	"perfectConditionCost":   {"cost_parameter_buff_multiple_per_turn_reduce"},
	"concentrationCost":      {"cost_lesson_buff_reduce"},
	"genki":                  {"block_add"}, "genkiAdd": {"add:exam_block", "add:exam_block_add_multiple_aggressive"},
	"motivation": {"aggressive_add"}, "motivationAdd": {"add:exam_card_play_aggressive"},
	"fullPowerCharge": {"full_power_point_add"}, "fullPowerChargeAdd": {"add:exam_full_power_point"},
	"goodImpressionTurns": {"review_add"}, "goodImpressionTurnsAdd": {"add:exam_review"},
	"goodImpressionTurnsEffectBuffAdd": {"add:exam_review_multiple"},
	"goodConditionTurns":               {"parameter_buff_turn_add"}, "goodConditionTurnsAdd": {"add:exam_parameter_buff"},
	"perfectConditionTurns":    {"parameter_buff_multiple_per_turn_add"},
	"perfectConditionTurnsAdd": {"add:exam_parameter_buff_multiple_per_turn"},
	"concentration":            {"lesson_buff_add"}, "concentrationAdd": {"add:exam_lesson_buff"},
	"halfCostTurns": {"stamina_consumption_down_turn_add"}, "halfCostTurnsAdd": {"add:exam_stamina_consumption_down"},
	"forceInitialHand": {"initial_add"}, "removeLimit": {"play_move_position_type_change"},
	"cardUsesRemaining": {"add:exam_playable_value_add"}, "upgradeHand": {"add:exam_card_upgrade"},
	"holdSelectedFromDeckAdd": {"add:exam_card_move"}, "nyuudougumoAdd": {"add:exam_card_move"},
	"lsmEffectAdd": {"add:exam_status_enchant"}, "turnAdd": {"add:exam_extra_turn"},
	"strengthAdd": {"add:exam_concentration"}, "preservationAdd": {"add:exam_preservation"},
	"preservationNextTurnAdd": {"add:exam_effect_timer", "add:exam_preservation"},
	"growAllScoreAdd":         {"add:exam_add_grow_effect"}, "growHandScoreAdd": {"add:exam_add_grow_effect"},
	"growHeldScoreAdd": {"add:exam_add_grow_effect"},
}

func init() {
	for _, a := range []string{"strength", "preservation", "bishittoCondition", "bishittoEffect", "daydreamingCondition",
		"daydreamingEffect", "hachikuCondition", "hirusagariEffect", "ichibanTakaiHoshiGrowth", "kagakimi", "kyorikanEffect",
		"onFullPowerGrowThisAdd", "onStrengthGrowThisAdd", "onigiriEffect", "ramuneEffect", "seisouEffect",
		"senkouhanabiEffect", "toughnessCondition", "ukenagashiEffect", "yumelipEffect"} {
		kinds[a] = []string{"change"}
	}
}

// Refused 不是单人コンテスト的编成链接；Error() 直接给页面看
type Refused struct{ msg string }

func (e *Refused) Error() string { return e.msg }

func refuse(format string, a ...any) error { return &Refused{fmt.Sprintf(format, a...)} }

func nfkc(s string) string { return strings.TrimSpace(norm.NFKC.String(s)) }

var aliasRe = regexp.MustCompile(`^([A-Za-z]+?)(\d.*)?$`)

func aliasBase(alias string) string {
	if m := aliasRe.FindStringSubmatch(alias); m != nil {
		return m[1]
	}
	return alias
}

// ---------------------------------------------------------------- 链接

// Parse 读整个链接、只有查询串、或本站 /contest?<查询串>，返回各字段（同名取第一个）
func Parse(text string) (map[string]string, error) {
	text = strings.TrimSpace(text)
	if len(text) > maxText {
		text = text[:maxText]
	}
	if text == "" {
		return nil, refuse("粘贴 gktools 的模拟器链接")
	}
	query := text
	switch {
	case strings.Contains(text, "://") || strings.HasPrefix(text, "gktools.ris.moe"):
		if !strings.Contains(text, "://") {
			text = "https://" + text
		}
		u, err := url.Parse(text)
		if err != nil {
			return nil, refuse("链接读不出来，可能没复制全")
		}
		query = u.RawQuery
	case strings.Contains(text, "?"):
		query = text[strings.IndexByte(text, '?')+1:]
	}
	if i := strings.IndexByte(query, '#'); i >= 0 {
		query = query[:i]
	}
	vals, _ := url.ParseQuery(query) // 有坏的转义时照样用读出来的部分
	f := map[string]string{}
	for k, v := range vals {
		if len(v) > 0 {
			f[k] = v[0]
		}
	}
	if _, ok := vals["loadout"]; ok {
		return nil, refuse("这是协力コンテスト（三个编成）的链接，竞技场模拟器只收单人コンテスト")
	}
	if f["stage"] == "" && f["params"] == "" && f["items"] == "" && f["cards"] == "" {
		return nil, refuse("认不出：链接里没有 stage / params / items / cards")
	}
	if strings.HasPrefix(f["stage"], "exam-") {
		return nil, refuse("这是培育考试的链接，竞技场模拟器只收コンテスト")
	}
	return f, nil
}

// idsOf "1-2-0" → [1 2 0]；读不出的当 0；n > 0 时补齐或截到 n 个
func idsOf(s string, n int) []int {
	var out []int
	for _, p := range strings.Split(s, "-") {
		v, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil || v < 0 {
			v = 0
		}
		out = append(out, v)
	}
	if n > 0 {
		for len(out) < n {
			out = append(out, 0)
		}
		out = out[:n]
	}
	return out
}

// level 一张卡的一个定制：Gakumas Tools 的编号和档
type level struct{ id, n int }

// customsOf 一组卡的定制："--27x1-36x1e56x1" → 每张卡的 [编号x档]（按链接里的顺序）
func customsOf(s string) [][]level {
	var out [][]level
	for _, card := range strings.Split(s, "-") {
		var ls []level
		for _, part := range strings.Split(card, "e") {
			k, v, ok := strings.Cut(part, "x")
			if !ok {
				continue
			}
			id, err1 := strconv.Atoi(k)
			n, err2 := strconv.Atoi(v)
			if err1 == nil && err2 == nil {
				ls = append(ls, level{id, n})
			}
		}
		out = append(out, ls)
	}
	return out
}

// Missing 链接里有 ids 表里没有的编号（要去 GitHub 取新表）
func Missing(f map[string]string, ids *IDs) bool {
	for _, g := range strings.Split(f["cards"], "_") {
		for _, id := range idsOf(g, 0) {
			if _, ok := ids.Cards[strconv.Itoa(id)]; id != 0 && !ok {
				return true
			}
		}
	}
	for _, id := range idsOf(f["items"], 0) {
		if _, ok := ids.Items[strconv.Itoa(id)]; id != 0 && !ok {
			return true
		}
	}
	for _, g := range strings.Split(f["customizations"], "_") {
		for _, ls := range customsOf(g) {
			for _, l := range ls {
				if _, ok := ids.Customs[strconv.Itoa(l.id)]; !ok {
					return true
				}
			}
		}
	}
	if st := strings.TrimSpace(f["stage"]); st != "" {
		if _, err := strconv.Atoi(st); err == nil {
			if _, ok := ids.Stages[st]; !ok {
				return true
			}
		}
	}
	return false
}

// ---------------------------------------------------------------- Gakumas Tools 的编号表

// IDs 编号 → 名字（gakumas-data 里只留这些）
type IDs struct {
	Schema      string            `json:"schema"`
	Source      string            `json:"source"`
	License     string            `json:"license"`
	Cards       map[string]string `json:"cards"`
	CardCustoms map[string][]int  `json:"card_customs"` // 技能卡 → availableCustomizations
	Items       map[string]string `json:"items"`
	Customs     map[string]Custom `json:"customs"`
	Stages      map[string]Stage  `json:"stages"`
}

// Custom customizations.csv 的一行，存成 [alias, 名字, 最高档]
type Custom struct {
	Alias, Name string
	Max         int
}

func (c Custom) MarshalJSON() ([]byte, error) { return json.Marshal([]any{c.Alias, c.Name, c.Max}) }
func (c *Custom) UnmarshalJSON(b []byte) error {
	var a []json.RawMessage
	if err := json.Unmarshal(b, &a); err != nil || len(a) != 3 {
		return errors.New("customs: want [alias, name, max]")
	}
	if err := json.Unmarshal(a[0], &c.Alias); err != nil {
		return err
	}
	if err := json.Unmarshal(a[1], &c.Name); err != nil {
		return err
	}
	return json.Unmarshal(a[2], &c.Max)
}

// Stage stages.csv 的一行，存成 [类型, 赛季, 第几舞台, 计划]
type Stage struct {
	Type          string
	Season, Stage int
	Plan          string
}

func (s Stage) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{s.Type, s.Season, s.Stage, s.Plan})
}
func (s *Stage) UnmarshalJSON(b []byte) error {
	var a []json.RawMessage
	if err := json.Unmarshal(b, &a); err != nil || len(a) != 4 {
		return errors.New("stages: want [type, season, stage, plan]")
	}
	for i, p := range []any{&s.Type, &s.Season, &s.Stage, &s.Plan} {
		if err := json.Unmarshal(a[i], p); err != nil {
			return err
		}
	}
	return nil
}

// FromCSV gakumas-data 的四个 CSV（名字 → 内容）→ IDs
func FromCSV(texts map[string]string, source string) (*IDs, error) {
	rows := func(name string) ([]map[string]string, error) {
		r := csv.NewReader(strings.NewReader(strings.TrimPrefix(texts[name], "\ufeff")))
		r.FieldsPerRecord, r.LazyQuotes = -1, true
		all, err := r.ReadAll()
		if err != nil {
			return nil, fmt.Errorf("%s.csv: %w", name, err)
		}
		if len(all) == 0 {
			return nil, fmt.Errorf("%s.csv 是空的", name)
		}
		var out []map[string]string
		for _, rec := range all[1:] {
			m := map[string]string{}
			for i, h := range all[0] {
				if i < len(rec) {
					m[h] = strings.TrimSpace(rec[i])
				}
			}
			if m["id"] != "" {
				out = append(out, m)
			}
		}
		return out, nil
	}
	num := func(s string) int { v, _ := strconv.Atoi(s); return max(v, 0) }
	ids := &IDs{Schema: schema, Source: source, License: license, Cards: map[string]string{}, CardCustoms: map[string][]int{},
		Items: map[string]string{}, Customs: map[string]Custom{}, Stages: map[string]Stage{}}
	cards, err := rows("skill_cards")
	if err != nil {
		return nil, err
	}
	for _, r := range cards {
		ids.Cards[r["id"]] = r["name"]
		var av []int
		for _, x := range strings.Split(r["availableCustomizations"], ",") {
			if v, err := strconv.Atoi(strings.TrimSpace(x)); err == nil {
				av = append(av, v)
			}
		}
		if len(av) > 0 {
			ids.CardCustoms[r["id"]] = av
		}
	}
	items, err := rows("p_items")
	if err != nil {
		return nil, err
	}
	for _, r := range items {
		ids.Items[r["id"]] = r["name"]
	}
	customs, err := rows("customizations")
	if err != nil {
		return nil, err
	}
	for _, r := range customs {
		ids.Customs[r["id"]] = Custom{Alias: r["alias"], Name: r["name"], Max: max(num(r["max"]), 1)}
	}
	stages, err := rows("stages")
	if err != nil {
		return nil, err
	}
	for _, r := range stages {
		ids.Stages[r["id"]] = Stage{Type: r["type"], Season: num(r["season"]), Stage: num(r["stage"]), Plan: r["plan"]}
	}
	if len(ids.Cards) == 0 || len(ids.Stages) == 0 {
		return nil, errors.New("gakumas-data 里没有技能卡或舞台")
	}
	return ids, nil
}

// Snapshot 仓库里带的那份
func Snapshot() *IDs {
	var ids IDs
	if err := json.Unmarshal(snapshot, &ids); err != nil {
		panic("gktools/ids.json: " + err.Error())
	}
	return &ids
}

// Store 网站用的编号表：先读 path（上次从 GitHub 取的），没有就用仓库快照；Refresh 去 GitHub 取新的
type Store struct {
	path      string
	fetch     func(url string) ([]byte, error)
	now       func() time.Time
	mu        sync.Mutex
	data      *IDs
	fetchedAt time.Time
}

// NewStore path：存从 GitHub 取的表的文件（"" 不存）；fetch 为 nil 时用 HTTP（走环境变量里的代理）
func NewStore(path string, fetch func(string) ([]byte, error)) *Store {
	if fetch == nil {
		fetch = httpGet
	}
	return &Store{path: path, fetch: fetch, now: time.Now}
}

func httpGet(u string) ([]byte, error) {
	c := http.Client{Timeout: 20 * time.Second}
	resp, err := c.Get(u)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("%s：HTTP %d", u, resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 16<<20))
}

func (s *Store) Get() *IDs {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data == nil && s.path != "" {
		if b, err := os.ReadFile(s.path); err == nil {
			var ids IDs
			if json.Unmarshal(b, &ids) == nil && len(ids.Cards) > 0 {
				s.data = &ids
			}
		}
	}
	if s.data == nil {
		s.data = Snapshot()
	}
	return s.data
}

// Refresh 十分钟内取过就不取；取到了换上新表并存到 path，返回 true
func (s *Store) Refresh() (bool, error) {
	s.mu.Lock()
	now := s.now()
	if !s.fetchedAt.IsZero() && now.Sub(s.fetchedAt) < FetchEvery {
		s.mu.Unlock()
		return false, nil
	}
	s.fetchedAt = now
	s.mu.Unlock()
	texts := map[string]string{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	var firstErr error
	for _, name := range csvNames {
		wg.Add(1)
		go func(name string) {
			defer wg.Done()
			b, err := s.fetch(fmt.Sprintf(csvURL, name))
			mu.Lock()
			defer mu.Unlock()
			if err != nil && firstErr == nil {
				firstErr = err
			}
			texts[name] = string(b)
		}(name)
	}
	wg.Wait()
	if firstErr != nil {
		return false, firstErr
	}
	ids, err := FromCSV(texts, "fetched "+now.UTC().Format(time.RFC3339))
	if err != nil {
		return false, err
	}
	if s.path != "" {
		b, _ := json.Marshal(ids)
		if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err == nil {
			tmp := s.path + ".tmp"
			if os.WriteFile(tmp, b, 0o644) == nil {
				_ = os.Rename(tmp, s.path)
			}
		}
	}
	s.mu.Lock()
	s.data = ids
	s.mu.Unlock()
	return true, nil
}

// ---------------------------------------------------------------- 游戏这边（卡牌目录 catalog.json 的一部分）

// Catalog 只读用得到的字段：日文目录（名字和 Gakumas Tools 一样是日文）
type Catalog struct {
	Cards map[string]struct {
		Name string `json:"name"`
		Up   map[string]struct {
			Name string `json:"name"`
		} `json:"up"`
		Custom *struct {
			Dirs []struct {
				ID     string            `json:"id"`
				Kind   string            `json:"kind"`
				Levels []json.RawMessage `json:"levels"`
			} `json:"dirs"`
		} `json:"custom"`
		Own string `json:"own"`
	} `json:"cards"`
	Items map[string]struct {
		Name string `json:"name"`
	} `json:"items"`
	Idols map[string]struct {
		Card   string `json:"card"`
		Card2  string `json:"card2"`
		Item   string `json:"item"`
		ItemUp string `json:"item_up"`
	} `json:"idols"`
}

type cardRef struct {
	id string
	up int
}

type dir struct {
	id, kind string
	max      int
}

// Game 从目录建的索引
type Game struct {
	cards    map[string]cardRef // NFKC 名字（每档强化的名字）→ 卡和强化次数
	items    map[string]string  // NFKC 名字 → P 道具
	dirs     map[string][]dir   // 卡 → 定制方向（目录里是强化过的那档能选的，没强化的卡不能定制）
	itemIdol map[string][]string
	cardIdol map[string][]string
	idols    map[string]bool
}

// NewGame 名字重复时取编号小的（同名的卡、道具按编号排，强化次数少的在前）
func NewGame(c *Catalog) *Game {
	g := &Game{cards: map[string]cardRef{}, items: map[string]string{}, dirs: map[string][]dir{},
		itemIdol: map[string][]string{}, cardIdol: map[string][]string{}, idols: map[string]bool{}}
	ids := make([]string, 0, len(c.Cards))
	for id := range c.Cards {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		cd := c.Cards[id]
		ups := make([]int, 0, len(cd.Up))
		for k := range cd.Up {
			if n, err := strconv.Atoi(k); err == nil {
				ups = append(ups, n)
			}
		}
		sort.Ints(ups)
		if len(ups) == 0 {
			if _, ok := g.cards[nfkc(cd.Name)]; !ok {
				g.cards[nfkc(cd.Name)] = cardRef{id, 0}
			}
		}
		for _, u := range ups {
			name := nfkc(cd.Up[strconv.Itoa(u)].Name)
			if u == 0 && name == "" {
				name = nfkc(cd.Name)
			}
			if _, ok := g.cards[name]; !ok && name != "" {
				g.cards[name] = cardRef{id, u}
			}
		}
		if cd.Custom != nil {
			for _, d := range cd.Custom.Dirs {
				g.dirs[id] = append(g.dirs[id], dir{d.ID, d.Kind, max(len(d.Levels), 1)})
			}
		}
		if cd.Own != "" && !strings.HasPrefix(cd.Own, "char:") {
			g.cardIdol[id] = appendNew(g.cardIdol[id], cd.Own)
		}
	}
	items := make([]string, 0, len(c.Items))
	for id := range c.Items {
		items = append(items, id)
	}
	sort.Strings(items)
	for _, id := range items {
		if n := nfkc(c.Items[id].Name); n != "" {
			if _, ok := g.items[n]; !ok {
				g.items[n] = id
			}
		}
	}
	idols := make([]string, 0, len(c.Idols))
	for id := range c.Idols {
		idols = append(idols, id)
	}
	sort.Strings(idols)
	for _, id := range idols {
		d := c.Idols[id]
		g.idols[id] = true
		for _, it := range []string{d.Item, d.ItemUp} {
			if it != "" {
				g.itemIdol[it] = appendNew(g.itemIdol[it], id)
			}
		}
		for _, cd := range []string{d.Card, d.Card2} {
			if cd != "" {
				g.cardIdol[cd] = appendNew(g.cardIdol[cd], id)
			}
		}
	}
	return g
}

func appendNew(xs []string, x string) []string {
	for _, y := range xs {
		if y == x {
			return xs
		}
	}
	return append(xs, x)
}

// pair 一张卡的定制：Gakumas Tools 的编号 → 游戏的方向。先按种类（KINDS），剩下的在两边个数一样时按顺序配
func pair(available []int, game []dir, ids *IDs) map[int]dir {
	out := map[int]dir{}
	free := append([]dir(nil), game...)
	var rest []int
	for _, cid := range available {
		ks := kinds[aliasBase(ids.Customs[strconv.Itoa(cid)].Alias)]
		hit := -1
		for i, d := range free {
			for _, k := range ks {
				if d.kind == k {
					hit = i
					break
				}
			}
			if hit >= 0 {
				break
			}
		}
		if hit >= 0 {
			out[cid] = free[hit]
			free = append(free[:hit], free[hit+1:]...)
		} else {
			rest = append(rest, cid)
		}
	}
	if len(rest) > 0 && len(available) == len(game) {
		for i, cid := range rest {
			if i < len(free) {
				out[cid] = free[i]
			}
		}
	}
	return out
}

// ---------------------------------------------------------------- 编成

// Season 网站的一个赛季：编号（pvp_rate_config-56 的 56）、各舞台的计划（Gakumas Tools 写法，见 PlanOf）
type Season struct {
	ID     string
	Number int
	Plans  []string
}

// Card 页面的一张技能卡：{id, up, cz: [[定制编号, 档], …]}
type Card struct {
	ID string     `json:"id"`
	Up int        `json:"up"`
	Cz []CardPick `json:"cz"`
}

type CardPick struct {
	ID string
	N  int
}

func (p CardPick) MarshalJSON() ([]byte, error) { return json.Marshal([]any{p.ID, p.N}) }

// Result 导入的结果：nil 的字段链接里没有，页面上的保持不动；Notes 是没带上的东西
type Result struct {
	Season  *string   `json:"season"`
	Stage   *int      `json:"stage"`
	Support *float64  `json:"support"` // 百分比（10 = 10%）
	Params  *[3]int   `json:"params"`
	Stamina *int      `json:"stamina"`
	Idol    *string   `json:"idol"`
	Items   *[]string `json:"items"`
	Main    *[]Card   `json:"main"`
	Sub     *[]Card   `json:"sub"`
	Notes   []string  `json:"notes"`
}

// Resolve seasons 按编号从新到旧
func Resolve(f map[string]string, ids *IDs, g *Game, seasons []Season) (*Result, error) {
	r := &Result{Notes: []string{}}
	note := func(format string, a ...any) { r.Notes = append(r.Notes, fmt.Sprintf(format, a...)) }

	if st := strings.TrimSpace(f["stage"]); st != "" {
		row, ok := ids.Stages[st]
		switch {
		case !ok:
			note("gktools 的舞台 %s 没认出，舞台没有改", st)
		case row.Type == "linkContest":
			return nil, refuse("这是协力コンテスト的舞台，竞技场模拟器只收单人コンテスト")
		case row.Type == "idolRoad":
			return nil, refuse("这是偶像之路的舞台，竞技场模拟器只收コンテスト")
		case row.Type != "contest":
			return nil, refuse("这是活动（%s）的舞台，竞技场模拟器只收コンテスト", row.Type)
		default:
			var match *Season
			for i := range seasons {
				if seasons[i].Number == row.Season {
					match = &seasons[i]
					break
				}
			}
			switch {
			case match == nil && len(seasons) > 0:
				// 网站还没有的赛季（gktools 会提前列出下一季）：放到最新赛季同一计划的舞台
				newest := seasons[0]
				at := -1
				for i, p := range newest.Plans {
					if p == row.Plan {
						at = i
						break
					}
				}
				if at < 0 {
					note("网站还没有第 %d 赛季的数据，舞台没有改（游戏数据更新后再导入）", row.Season)
					break
				}
				r.Season, r.Stage = &newest.ID, &at
				note("网站还没有第 %d 赛季的数据，先放在第 %d 赛季的%s舞台（舞台 %d）；网站更新到第 %d 赛季后再导入一次就对了",
					row.Season, newest.Number, planZh[row.Plan], at+1, row.Season)
			case match == nil:
				note("网站还没有第 %d 赛季的数据，舞台没有改", row.Season)
			case row.Stage < 1 || row.Stage > len(match.Plans):
				note("第 %d 赛季没有舞台 %d，舞台没有改", row.Season, row.Stage)
			default:
				at := row.Stage - 1
				r.Season, r.Stage = &match.ID, &at
				if ours := match.Plans[at]; row.Plan != "" && ours != "" && ours != row.Plan {
					note("第 %d 赛季舞台 %d：gktools 记的是%s，游戏数据是%s", row.Season, row.Stage, planZh[row.Plan], planZh[ours])
				}
			}
		}
	}

	if s, ok := f["support_bonus"]; ok && s != "" {
		if v, err := strconv.ParseFloat(s, 64); err == nil && v >= 0 && v <= 1 {
			pct := float64(int64(v*100*10000+0.5)) / 10000
			r.Support = &pct
		} else {
			note("支援加成不是 0～1 之间的数，没有改")
		}
	}

	if f["params"] != "" {
		p := idsOf(f["params"], 4)
		if f["enter_percents"] == "1" {
			note("链接里的参数是百分比（gktools 的「输入百分比」），这里只收最终参数，参数和体力没有改")
		} else {
			params := [3]int{p[0], p[1], p[2]}
			r.Params, r.Stamina = &params, &p[3]
		}
	}

	var itemOrigins, cardOrigins []string
	if f["items"] != "" {
		items := []string{}
		for _, gid := range idsOf(f["items"], itemSlots) {
			if gid == 0 {
				continue
			}
			name, ok := ids.Items[strconv.Itoa(gid)]
			id, found := g.items[nfkc(name)]
			switch {
			case !ok:
				note("gktools 的 P 道具 %d 没认出，没带上", gid)
			case !found:
				note("P 道具「%s」游戏数据里没有（培育用的道具或活动道具），没带上", name)
			default:
				items = append(items, id)
				itemOrigins = append(itemOrigins, g.itemIdol[id]...)
			}
		}
		r.Items = &items
	}

	groups := []string{}
	if f["cards"] != "" {
		groups = strings.Split(f["cards"], "_")
	}
	customs := strings.Split(f["customizations"], "_")
	if len(groups) > 2 {
		note("链接里有 %d 组卡，只取前两组（主回忆、副回忆）", len(groups))
	}
	for gi, key := range []string{"main", "sub"} {
		if gi >= len(groups) {
			break
		}
		var levels [][]level
		if gi < len(customs) {
			levels = customsOf(customs[gi])
		}
		cards := []Card{}
		for slot, gid := range idsOf(groups[gi], slots) {
			if gid == 0 {
				continue
			}
			name, ok := ids.Cards[strconv.Itoa(gid)]
			ref, found := g.cards[nfkc(name)]
			if !ok {
				note("gktools 的技能卡 %d 没认出，没带上", gid)
				continue
			}
			if !found {
				note("技能卡「%s」游戏数据里没有，没带上", name)
				continue
			}
			card := Card{ID: ref.id, Up: ref.up, Cz: []CardPick{}}
			if slot < len(levels) && len(levels[slot]) > 0 {
				avail := ids.CardCustoms[strconv.Itoa(gid)]
				var game []dir
				if ref.up > 0 {
					game = g.dirs[ref.id]
				}
				pairs := pair(avail, game, ids)
				for _, l := range levels[slot] {
					if l.n <= 0 || !containsInt(avail, l.id) {
						continue // gktools 自己也不认（fixCardCustomizations）
					}
					d, ok := pairs[l.id]
					if !ok {
						label := ids.Customs[strconv.Itoa(l.id)].Name
						if label == "" {
							label = strconv.Itoa(l.id)
						}
						note("「%s」的定制「%s」没对上，没带上", name, label)
						continue
					}
					card.Cz = append(card.Cz, CardPick{d.id, min(l.n, d.max)})
				}
			}
			cards = append(cards, card)
			if key == "main" {
				cardOrigins = append(cardOrigins, g.cardIdol[ref.id]...)
			}
		}
		if key == "main" {
			r.Main = &cards
		} else {
			r.Sub = &cards
		}
	}

	var candidates []string
	for _, src := range [][]string{itemOrigins, cardOrigins} {
		for _, id := range src {
			if g.idols[id] {
				candidates = append(candidates, id)
			}
		}
		if len(candidates) > 0 {
			break
		}
	}
	if len(candidates) > 0 {
		pick := candidates[0]
		both := ""
		for _, id := range candidates {
			if both == "" && containsStr(cardOrigins, id) {
				both = id
			}
		}
		if both != "" {
			pick = both
		} else if len(uniq(candidates)) > 1 {
			note("P 道具指向不止一张偶像卡，取了第一张；不对的话在「偶像卡」那里换")
		}
		r.Idol = &pick
	} else if len(groups) > 0 || f["items"] != "" {
		note("没认出偶像（链接里没有偶像固有的 P 道具或技能卡），请在「偶像卡」那里选")
	}
	return r, nil
}

func containsInt(xs []int, x int) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

func containsStr(xs []string, x string) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

func uniq(xs []string) []string {
	var out []string
	for _, x := range xs {
		out = appendNew(out, x)
	}
	return out
}

// Encode 写成仓库快照的格式（cmd/gktools-ids 用）
func Encode(ids *IDs) []byte {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(ids)
	return buf.Bytes()
}
