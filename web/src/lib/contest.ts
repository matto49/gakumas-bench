// 竞技场（/contest）：赛季、模拟任务接口（server/contest.go）、编成码、本机保存和历史
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { useApi } from './hooks'
import { b64url, deflateRaw, inflateRaw, unb64url, type DeckCard } from './assist'
import { fromCodeDoc, pkgTag, readResultNote, resultNote, toCodeDoc, type CodeDoc } from './contestCode'
import { normalizeCard } from './contestCards'

// ---------------------------------------------------------------- 赛季
export type ContestStage = {
  stageType: string
  /** ProducePlanType_Common / _Plan1（感性）/ _Plan2（理性）/ _Plan3（非凡） */
  planType: string
  turn: number
  produceItemIds: string[]
  vocal: number
  dance: number
  visual: number
  /** 得分曲线 [[参数, Vo‰, Da‰, Vi‰], …]（服务器从包里读；旧服务器没有） */
  curve?: [number, number, number, number][]
}
export type ContestSeason = { id: string; description: string; stages: ContestStage[] }
/** max_runs：服务器按模拟包版本给的局数上限（旧服务器没有，按 2000） */
/** 赛季数据从哪来：包里的，或服务器从公开主数据镜像自动更新的（server/contest_master.go） */
export type ContestMaster = {
  from: 'package' | 'live'
  mirror?: string
  date?: string
  newest_season?: string
  /** 上次检查：idle / checking / built / current / package / unsupported / off / failed */
  state?: string
  message?: string
}
export type ContestSeasons = { package: string; seasons: ContestSeason[]; max_runs?: number; master?: ContestMaster }

/** 得分倍率（千分比），和模拟包 formation.bonus_permils 一样算：ceil10(floor(ceil10(1000 + 曲线(参数)) × (10000 + 支援万分比) / 10000)) */
export function bonusPermils(curve: ContestStage['curve'], params: [number, number, number], supportPct: number): [number, number, number] | null {
  if (!curve?.length) return null
  const ceil10 = (v: number) => Math.ceil(v / 10 - 1e-9) * 10
  const interp = (col: 1 | 2 | 3, x: number) => {
    const last = curve[curve.length - 1]
    if (x >= last[0]) return last[col]
    for (let i = 0; i + 1 < curve.length; i++) {
      const a = curve[i], b = curve[i + 1]
      if (a[0] <= x && x <= b[0]) return a[col] + ((b[col] - a[col]) * (x - a[0])) / (b[0] - a[0])
    }
    return curve[0][col]
  }
  const sp = Math.round(supportPct * 100)
  const one = (col: 1 | 2 | 3, x: number) => ceil10(Math.floor((ceil10(1000 + interp(col, Math.trunc(x))) * (10000 + sp)) / 10000))
  return [one(1, params[0]), one(2, params[1]), one(3, params[2])]
}

export const useContestSeasons = () => useApi<ContestSeasons>('api/contest/seasons')

/** 目录里的计划（PLAN1 / PLAN2 / PLAN3 / COMMON）；Common 舞台是 null，表示哪个计划都能上 */
export function stagePlan(st: ContestStage | undefined): string | null {
  const m = st?.planType.match(/Plan(\d)$/)
  return m ? `PLAN${m[1]}` : null
}

/** 偶像卡的计划能不能上这个舞台 */
export const planFits = (stage: ContestStage | undefined, idolPlan: string | undefined) => {
  const need = stagePlan(stage)
  return !need || need === idolPlan
}

export const seasonLabel = (s: ContestSeason) => `第 ${s.id.split('-').pop()} 赛季`

// ---------------------------------------------------------------- 编成
/** 页面上的一份编成（不含局数以外的运行设置）。support 是百分数（1.88 = 1.88%） */
export type ContestLoadout = {
  name: string
  season: string
  stage: number
  idol: string
  params: [number, number, number]
  stamina: number
  support: number
  items: string[]
  main: DeckCard[]
  sub: DeckCard[]
  /** 主、副回忆各自的 Vo / Da / Vi / 体力（页面按这两行合成 params、stamina）；旧的编成码没有，读进来时当作主回忆 = 最终值 */
  src?: { main: Quad; sub: Quad }
}
export type Quad = [number, number, number, number]

export const emptyLoadout = (season = '', stage = 0): ContestLoadout => ({
  name: '', season, stage, idol: '', params: [0, 0, 0], stamina: 0, support: 0, items: [], main: [], sub: [],
})

/** 主副回忆的数值合成最终参数：floor(主 + 副 ÷ 5)（模拟包 formation.py 的规则） */
export const combine = (main: number, sub: number) => Math.floor(main + sub / 5)

/** 示例数值：三维合计 6000 按舞台审查基准的比例分（取整到 10），体力 50。只为了打开页面就能模拟，页面会提示换成自己的 */
export const DEFAULT_STAMINA = 50
export function defaultParams(stage: ContestStage | undefined): [number, number, number] {
  const w = stage ? [stage.vocal, stage.dance, stage.visual] : [0, 0, 0]
  const sum = w[0] + w[1] + w[2]
  if (!(sum > 0)) return [2000, 2000, 2000]
  const p = w.map((x) => Math.round((x / sum) * 600) * 10)
  return [p[0], p[1], p[2]]
}
export function defaultLoadout(season: string, stage: number, st: ContestStage | undefined): ContestLoadout {
  const p = defaultParams(st)
  return { ...emptyLoadout(season, stage), params: p, stamina: DEFAULT_STAMINA, src: { main: [p[0], p[1], p[2], DEFAULT_STAMINA], sub: [0, 0, 0, 0] } }
}
/** 编成的数值是不是还是这个舞台的示例值（主回忆 = 示例、没有副回忆） */
export function isDefaultParams(l: ContestLoadout, st: ContestStage | undefined) {
  const p = defaultParams(st)
  const s = srcOf(l)
  return s.main.every((x, i) => x === [p[0], p[1], p[2], DEFAULT_STAMINA][i]) && s.sub.every((x) => x === 0)
}

/** 编成的主、副两行；没有 src 的旧编成当作主回忆 = 最终值、副回忆 0 */
export const srcOf = (l: ContestLoadout): { main: Quad; sub: Quad } =>
  l.src ?? { main: [l.params[0], l.params[1], l.params[2], l.stamina], sub: [0, 0, 0, 0] }
/** 改了主、副两行后合成最终参数和体力 */
export function withSrc(l: ContestLoadout, src: { main: Quad; sub: Quad }): ContestLoadout {
  const f = src.main.map((m, i) => combine(m, src.sub[i]))
  return { ...l, src, params: [f[0], f[1], f[2]], stamina: f[3] }
}

/** 这个赛季里第一个能上这个计划的舞台（没有就 null） */
export function firstFittingStage(season: ContestSeason | undefined, idolPlan: string | undefined) {
  const i = season?.stages.findIndex((st) => planFits(st, idolPlan)) ?? -1
  return i >= 0 ? i : null
}

const cardJob = (c: DeckCard) => ({
  id: c.id,
  upgrade_count: c.up,
  ...(c.cz.some(([, n]) => n > 0) ? { customizes: c.cz.filter(([, n]) => n > 0).map(([id, n]) => ({ id, customize_count: n })) } : {}),
})

/** 交给 /api/contest/sims 的任务体 */
export function jobOf(l: ContestLoadout, runs: number) {
  return {
    season_id: l.season, stage: l.stage, runs, support_permyriad: Math.round(l.support * 100),
    loadout: {
      idol_card_id: l.idol, stamina: l.stamina,
      params: { vocal: l.params[0], dance: l.params[1], visual: l.params[2] },
      items: l.items, main_cards: l.main.map(cardJob), sub_cards: l.sub.map(cardJob),
    },
  }
}

export type IssueField = 'stage' | 'idol' | 'params' | 'stamina' | 'support' | 'cards'
/** 编成里不能模拟的地方，按页面从上到下的顺序；每条标在对应的输入上 */
export function issues(l: ContestLoadout, stage: ContestStage | undefined, idolPlan: string | undefined): { field: IssueField; text: string }[] {
  const out: { field: IssueField; text: string }[] = []
  if (!l.season || !stage) out.push({ field: 'stage', text: '先选赛季和舞台' })
  if (!l.idol) out.push({ field: 'idol', text: '先选偶像卡' })
  else if (stage && !planFits(stage, idolPlan)) out.push({ field: 'idol', text: '这张偶像卡的计划上不了这个舞台' })
  if (l.params.some((x) => !(x >= 0 && x <= 6000))) out.push({ field: 'params', text: '最终参数要在 0–6000 之间' })
  if (!(l.stamina >= 1 && l.stamina <= 200)) out.push({ field: 'stamina', text: '最终体力要在 1–200 之间' })
  if (!(l.support >= 0 && l.support <= 20)) out.push({ field: 'support', text: '支援加成要在 0–20% 之间' })
  if (l.main.length + l.sub.length === 0) out.push({ field: 'cards', text: '至少放一张技能卡' })
  return out
}

/** 模拟能不能点：缺什么就回一句话（第一处），齐了回 null */
export function missing(l: ContestLoadout, stage: ContestStage | undefined, idolPlan: string | undefined): string | null {
  return issues(l, stage, idolPlan)[0]?.text ?? null
}

// ---------------------------------------------------------------- 编成码
// 分享用的是统合码 GKMSCode（下面「编成码 GKMSCode」）。GC1 是以前的分享码，几百字；现在只在本机用（保存的编成、历史记录，
// 要带编成名和主、副两行的数值），别人发来的旧码照样能读
/** GC1 + base64url(raw deflate(JSON {v, l}))：编成和舞台一起带 */
export async function packGC1(l: ContestLoadout) {
  return 'GC1' + b64url(await deflateRaw(new TextEncoder().encode(JSON.stringify({ v: 1, l }))))
}

const num = (x: unknown, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d)
const str = (x: unknown) => (typeof x === 'string' ? x : '')
const strs = (x: unknown, max: number) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, max) : [])
const cards = (x: unknown): DeckCard[] =>
  (Array.isArray(x) ? x : []).slice(0, 6).flatMap((c) => {
    if (!c || typeof c !== 'object' || typeof (c as DeckCard).id !== 'string') return []
    const d = c as DeckCard
    const cz = Array.isArray(d.cz) ? d.cz.filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'number') : []
    return [normalizeCard({ id: d.id, up: num(d.up), cz })] // 「定制了没强化」游戏里不存在，按强化过算
  })

/** 读 GC1；坏码抛一句话的错误。字段逐个过一遍，坏数据不会带进页面 */
export async function parseGC1(input: string): Promise<ContestLoadout> {
  const code = input.trim()
  if (!code.startsWith('GC1') || code.length < 8) throw new Error('这不是竞技场编成码（Gkmscode 开头）')
  let o: { l?: Record<string, unknown> }
  try {
    o = JSON.parse(new TextDecoder().decode(await inflateRaw(unb64url(code.slice(3)))))
  } catch {
    throw new Error('码读不出来，可能没复制全')
  }
  const l = sanitizeLoadout(o?.l)
  if (!l) throw new Error('码里没有编成')
  return l
}

/** 任何来源（编成码、本机草稿）的编成都逐个字段过一遍；不是对象回 null */
export function sanitizeLoadout(x: unknown): ContestLoadout | null {
  if (!x || typeof x !== 'object') return null
  const l = x as Record<string, unknown>
  const p = Array.isArray(l.params) ? l.params : []
  const out: ContestLoadout = {
    name: str(l.name).slice(0, 40), season: str(l.season), stage: Math.max(0, Math.min(2, Math.trunc(num(l.stage)))), idol: str(l.idol),
    params: [num(p[0]), num(p[1]), num(p[2])], stamina: num(l.stamina), support: num(l.support),
    items: strs(l.items, 4), main: cards(l.main), sub: cards(l.sub),
  }
  const src = l.src as { main?: unknown; sub?: unknown } | undefined
  const quad = (x: unknown): Quad | null => (Array.isArray(x) && x.length === 4 && x.every((v) => typeof v === 'number' && Number.isFinite(v)) ? [x[0], x[1], x[2], x[3]] : null)
  const m = quad(src?.main), s = quad(src?.sub)
  // 两行合成的结果和最终值对得上才用（防止被改过的码里两边不一致）
  if (m && s) {
    const f = m.map((v, i) => combine(v, s[i]))
    if (f[0] === out.params[0] && f[1] === out.params[1] && f[2] === out.params[2] && f[3] === out.stamina) out.src = { main: m, sub: s }
  }
  return out
}

// ---------------------------------------------------------------- 模拟任务
export type SimStats = { n: number; min: number; p10: number; p25: number; mean: number; median: number; p75: number; p90: number; max: number; sd: number }
export type SimPlay = { turn: number; card_id: string; up: number; ptype: number; score: number; stamina: number; block: number }
/** 手牌（新版模拟包才有）：每次决定时的手牌 [卡, 强化] 和这次打出的卡（null = 结束这回合） */
export type SimDecision = { turn: number; hand: [string, number][]; play: [string, number] | null }
export type SimLog = { seed: number; score: number; plays: SimPlay[]; hands?: SimDecision[] }
export type SimResult = {
  stats: SimStats
  scores: number[]
  errors: number
  turns: { turn: number; mean: number; p10: number; p90: number }[]
  by_param: { vocal: number; dance: number; visual: number }
  cards: { card: string; per_game: number; share: number }[]
  logs: { min: SimLog; median: SimLog; max: SimLog }
  player: { params: number[]; permils: number[]; max_stamina: number; left_out?: { id: string; upgrade_count: number; why: string }[] }
  criteria: number[]
  turns_limit: number
  timing: { load: number; games: number; workers: number }
  trace?: { seconds: number; games: number; mismatch: unknown[] }
  runs?: number
}
/** 服务器上正在跑的任务的速度：每秒几局、开始跑了几秒、还要几秒（server/contest.go contestSpeed） */
export type SimSpeed = { rate: number; seconds: number; eta: number }
export type SimProgress = { done?: number; total?: number; phase?: string; partial?: Partial<SimStats> }
export type SimState =
  | { id: string; state: 'queued'; position: number; eta?: number }
  | { id: string; state: 'running'; progress?: SimProgress; eta?: number; speed?: SimSpeed }
  | { id: string; state: 'done'; result: SimResult }
  | { id: string; state: 'failed' | 'canceled'; error: string }

const post = <T,>(path: string, body: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body) })

/** cached：同样的编成、局数、数据版本跑过，id 就是那次的，结果马上能取 */
export const submitSim = (l: ContestLoadout, runs: number) => post<{ id: string; position: number; cached?: boolean }>('api/contest/sims', jobOf(l, runs))
export const cancelSim = (id: string) => api(`api/contest/sims/${id}`, { method: 'DELETE' }).catch(() => {})

// ---------------------------------------------------------------- 从 gktools 的链接导入
/** gktools（Gakumas Tools）模拟器链接里的字段；本站自己的 ?c= / ?r= / ?season= 不算 */
const GKTOOLS_KEYS = ['stage', 'support_bonus', 'params', 'items', 'cards', 'customizations', 'enter_percents', 'loadout']

/** 是不是 gktools 模拟器的链接（整个地址、只有查询串、或本站 /contest?<gktools 的查询串> 都算） */
export function isGktoolsLink(text: string): boolean {
  const t = text.trim()
  if (/gktools\.ris\.moe/i.test(t)) return true
  const q = new URLSearchParams(t.includes('?') ? t.slice(t.indexOf('?') + 1) : t)
  if (q.has('c') || q.has('r') || q.has('season')) return false
  return GKTOOLS_KEYS.some((k) => q.has(k))
}

/** 服务器换算的结果：null 的字段链接里没有（页面上的不动）；notes 是没带上或要看一下的东西 */
export type GktoolsImport = {
  season: string | null
  stage: number | null
  support: number | null
  params: [number, number, number] | null
  stamina: number | null
  idol: string | null
  items: string[] | null
  main: DeckCard[] | null
  sub: DeckCard[] | null
  notes: string[]
}
export const importGktools = (text: string) => post<GktoolsImport>('api/contest/import', { text })

/** 把换算结果并进编成：链接里有的字段换掉，没有的保持；gktools 只给最终参数，主副回忆两行就当主回忆 = 最终值 */
export function applyGktools(l: ContestLoadout, x: GktoolsImport): ContestLoadout {
  const out: ContestLoadout = { ...l, name: '' }
  if (x.season !== null && x.stage !== null) { out.season = x.season; out.stage = x.stage }
  if (x.support !== null) out.support = x.support
  if (x.params !== null) { out.params = x.params; out.src = undefined }
  if (x.stamina !== null) { out.stamina = x.stamina; out.src = undefined }
  if (x.idol !== null) out.idol = x.idol
  if (x.items !== null) out.items = x.items.slice(0, 4)
  if (x.main !== null) out.main = x.main.slice(0, 6)
  if (x.sub !== null) out.sub = x.sub.slice(0, 6)
  return out
}

/** 一个模拟任务：排队 / 运行时每 0.7 秒取一次，结束后不再取 */
export function useSim(id: string | null) {
  return useQuery({
    queryKey: ['contest-sim', id],
    queryFn: () => api<SimState>(`api/contest/sims/${id}`),
    enabled: !!id,
    refetchInterval: (q) => {
      const s = q.state.data?.state
      return s === 'queued' || s === 'running' || s === undefined ? 700 : false
    },
    staleTime: Infinity,
  })
}

/** 跑 runs 局预计几秒、前面有几个任务、要等几秒（服务器按最近的任务估） */
export function useEstimate(runs: number) {
  return useQuery({
    queryKey: ['contest-estimate', runs],
    queryFn: () => api<{ seconds: number; wait: number; ahead: number }>(`api/contest/estimate?runs=${runs}`),
    staleTime: 5_000,
    refetchInterval: 15_000,
    retry: false,
  })
}

/** 秒数说成「约 N 秒 / 约 N 分钟」 */
export function aboutSeconds(s: number) {
  if (s < 90) return `约 ${Math.max(1, Math.round(s))} 秒`
  return `约 ${Math.round(s / 60)} 分钟`
}

// ---------------------------------------------------------------- 编成码 GKMSCode
/** 分享的结果：编成、局数、跑的时候的数据版本和统计值。种子起点固定，同一包版本按同样局数重跑结果完全一样 */
export type SharedResult = { l: ContestLoadout; runs: number; pkg: string; stats: Pick<SimStats, 'n' | 'min' | 'mean' | 'median' | 'p10' | 'p90' | 'max'> }

/** 编成 → 统合码（一百来个字符以内）；给了结果就把几个统计值一起带上 */
export const packCode = (l: ContestLoadout, result?: Pick<SharedResult, 'runs' | 'stats' | 'pkg'>) =>
  post<{ text: string }>('api/contest/code', { op: 'encode', doc: toCodeDoc(l), note: result ? resultNote(result) : '' }).then((r) => r.text)

/** 读统合码：编成；分享结果的码还带 shared；notes 是要告诉玩家的 */
export async function openCode(text: string): Promise<{ l: ContestLoadout; shared: SharedResult | null; notes: string[] }> {
  const r = await post<{ doc: CodeDoc; note: string | null }>('api/contest/code', { op: 'decode', text })
  const l = sanitizeLoadout(fromCodeDoc(r.doc))
  if (!l) throw new Error('码里没有编成')
  const x = readResultNote(r.note)
  const notes = r.doc.mode === '%' ? ['这份码填的是得分百分比，本站按三维算：三维用的是码里带的数，核对一下'] : []
  return { l, shared: x ? { l, ...x } : null, notes }
}

/** 分享时的数据版本和现在的是不是同一版（旧的 GS1 带整串，统合码带记号） */
export const samePackage = (shared: string, now: string) => !shared || shared === now || shared === pkgTag(now)

/** 复制还没拿到的文字（码要先问服务器）。Safari 只认点击当下发起的复制，所以把「稍后给」的内容直接交给剪贴板；
 *  不支持的浏览器等拿到再写。写不进去时弹出来让玩家自己复制 */
export async function copyLater(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
      return
    } catch { /* 有的浏览器不收 Promise：走下面 */ }
  }
  const t = await text
  try {
    await navigator.clipboard.writeText(t)
  } catch {
    window.prompt('浏览器不让自动复制，长按复制这一段', t)
  }
}

// ---------------------------------------------------------------- 旧的结果分享码 GS1（只读）
export async function parseGS1(input: string): Promise<SharedResult> {
  const code = input.trim()
  if (!code.startsWith('GS1') || code.length < 8) throw new Error('这不是竞技场结果分享码（GS1 开头）')
  let o: { l?: unknown; runs?: unknown; pkg?: unknown; s?: Record<string, unknown> }
  try {
    o = JSON.parse(new TextDecoder().decode(await inflateRaw(unb64url(code.slice(3)))))
  } catch {
    throw new Error('码读不出来，可能没复制全')
  }
  const l = sanitizeLoadout(o?.l)
  if (!l) throw new Error('码里没有编成')
  const st = o.s ?? {}
  const stats = { n: num(st.n), min: num(st.min), mean: num(st.mean), median: num(st.median), p10: num(st.p10), p90: num(st.p90), max: num(st.max) }
  return { l, runs: Math.max(10, Math.min(10000, Math.trunc(num(o.runs, 1000)))), pkg: str(o.pkg).slice(0, 80), stats }
}

/** 结果里的卡牌 id 末尾的 + 表示强化次数 */
export function splitCardId(raw: string): [string, number] {
  const m = raw.match(/^(.*?)(\+*)$/)
  return m ? [m[1], m[2].length] : [raw, 0]
}

// ---------------------------------------------------------------- 本机保存和历史
const SAVES = 'gkb-contest-saves'
const HISTORY = 'gkb-contest-history'
export type ContestSaved = { name: string; code: string; season: string; stage: number; idol: string; at: string }
export type ContestHistory = { at: string; code: string; season: string; stage: number; idol: string; name: string; runs: number; stats: Pick<SimStats, 'n' | 'mean' | 'median' | 'p10' | 'p90'> }

function readList<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
function writeList(key: string, xs: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(xs))
    return true
  } catch {
    return false // 存满了或者浏览器不让存
  }
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object'
export const listSaved = () =>
  readList<unknown>(SAVES).filter((s): s is ContestSaved => isObj(s) && typeof s.name === 'string' && typeof s.code === 'string' && typeof s.season === 'string')
export async function saveLoadout(l: ContestLoadout, name: string) {
  const s: ContestSaved = { name, code: await packGC1({ ...l, name }), season: l.season, stage: l.stage, idol: l.idol, at: new Date().toISOString() }
  return writeList(SAVES, [s, ...listSaved().filter((x) => x.name !== name)].slice(0, 50))
}
export const dropSaved = (name: string) => writeList(SAVES, listSaved().filter((x) => x.name !== name))

export const listHistory = () =>
  readList<unknown>(HISTORY).filter((h): h is ContestHistory =>
    isObj(h) && typeof h.code === 'string' && typeof h.season === 'string' && typeof h.at === 'string' && isObj(h.stats) && typeof h.stats.mean === 'number' && typeof h.stats.p10 === 'number' && typeof h.stats.p90 === 'number')
export async function pushHistory(l: ContestLoadout, runs: number, s: SimStats) {
  const h: ContestHistory = {
    at: new Date().toISOString(), code: await packGC1(l), season: l.season, stage: l.stage, idol: l.idol, name: l.name, runs,
    stats: { n: s.n, mean: s.mean, median: s.median, p10: s.p10, p90: s.p90 },
  }
  // 同一份编成再跑一次（结果是现成的）只留最新的一条
  writeList(HISTORY, [h, ...listHistory().filter((x) => !(x.code === h.code && x.runs === h.runs && x.stats.mean === h.stats.mean))].slice(0, 30))
}
export const clearHistory = () => writeList(HISTORY, [])
