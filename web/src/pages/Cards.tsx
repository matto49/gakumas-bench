import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import type { Catalog, CatalogCard, CatalogThing } from '../lib/api'
import { idolShort, idolThumbUrl, spriteUrl, useAltCatalog, useCatalog, useLang, useTerms } from '../lib/catalog'
import { useApi } from '../lib/hooks'
import { SUPPORT_TYPE_LABEL, type SupportCatalog } from '../lib/supports'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, type SelectOption } from '../components/Select'
import { CopyId, Empty, PageHeader, Skeleton } from '../components/ui'
import { CardDetail, CardImage, isTops, Meta, RarityTag, SOURCE, sourceOf, UnlockTag, UP_LABEL } from '../components/CardDetail'
import { IdolDetail, IdolTile, MemoryTile } from '../components/IdolCard'
import { SCENARIO } from '../lib/game'
import { FilterPanel, SortControl, type Filter } from '../components/CardFilters'
import { SupportDetail, SupportTile } from '../components/SupportCard'
import { ItemDetail } from '../components/ItemDetail'

/** 卡牌图鉴（原「游戏资源一览」「牌库」，路由 /cards）：游戏里的技能卡、饮料、P 道具、偶像卡、支援卡、回忆能力，带编号（上传编成时要填）。
 * 数据是 GKMS 主数据生成的 catalog.json（server/cmd/catalog）。中文界面下卡名下面带一行日文原文（另一份目录，useAltCatalog）。
 * 宽屏上常用筛选摊开成胶囊（components/CardFilters），窄屏收成下拉框；排序和筛选都在 URL 参数里，链接能分享 */

const RARITY_ORDER = ['LEGEND', 'UR', 'SSR', 'SR', 'R', 'N']
const PLAN_ORDER = ['PLAN1', 'PLAN2', 'PLAN3', 'COMMON']
/** P 等级筛选（只留在饮料页）：只看到这个制作人等级为止能拿到的（解锁等级不超过它，或不靠等级解锁）。
 * 技能卡页 12-03 起去掉了这个筛选，改成卡上直接标「PLv N」、按解锁等级排序 */
const LV_STEPS = [10, 20, 30, 40, 50, 60, 70]
const withinLv = (unlock: number | undefined, lv: number) => !lv || !unlock || unlock <= lv
/** 稀有度名次：越稀有越小，不认识的排最后 */
const rarityRank = (r?: string) => {
  const i = RARITY_ORDER.indexOf(r ?? '')
  return i < 0 ? RARITY_ORDER.length : i
}
/** 技能卡类型的日常简称：主动 (A) / 精神 (M) / 干扰 (T) */
const CAT_ABBR: Record<string, string> = { ACTIVE_SKILL: 'A', MENTAL_SKILL: 'M', TROUBLE: 'T' }
/** 技能卡分三组：基础卡（通用，带解锁 P 等级，开局就有的算 0）→ 角色卡（偶像固有）→ 特殊卡（支援卡事件、传说、トラブル）。组内按选的排序 */
const GROUPS = [
  { key: 'base', title: '基础卡', note: '通用卡，卡上标着解锁 P 等级' },
  { key: 'idol', title: '角色卡', note: '偶像固有' },
  { key: 'special', title: '特殊卡', note: '支援卡事件、传说、トラブル' },
] as const
/** 各页的排序方式，第一个是默认；默认降序（等级高、稀有、新的在前） */
const SORTS: Record<string, { value: string; label: string }[]> = {
  cards: [{ value: 'unlock', label: '解锁等级' }, { value: 'rarity', label: '稀有度' }],
  idols: [{ value: 'rel', label: '实装日期' }, { value: 'rarity', label: '稀有度' }],
}
/** 偶像卡编号 i_card-<角色>-<稀有度>-<序号> 里的角色 */
const charaOf = (id: string, chara?: string) => chara ?? id.split('-')[1] ?? ''

/** 筛选用的角色列表：新目录带 charas（游戏里的顺序）；旧目录没有时从偶像卡编号里凑 */
function charaList(cat: Catalog): { id: string; name: string; thumb: string }[] {
  const firstCard = new Map<string, string>() // 角色 → 编号最小的那张卡（一般是初始 R 卡），当小头像
  for (const id of Object.keys(cat.idols).sort()) {
    const c = charaOf(id, cat.idols[id].chara)
    if (!firstCard.has(c)) firstCard.set(c, id)
  }
  const list = cat.charas ?? [...firstCard.keys()].map((c) => ({ id: c, name: idolShort(cat, firstCard.get(c)!) }))
  return list.filter((c) => firstCard.has(c.id)).map((c) => ({ ...c, thumb: firstCard.get(c.id)! }))
}
function groupOf(id: string, c: CatalogCard): { g: number; sub: number } {
  if (c.category === 'TROUBLE') return { g: 2, sub: 2 }
  if (c.rarity === 'LEGEND') return { g: 2, sub: 1 }
  const src = sourceOf(id)
  if (src === 'support') return { g: 2, sub: 0 }
  if (src === 'idol') return { g: 1, sub: 0 }
  return { g: 0, sub: 0 }
}

export function Cards() {
  const cat = useCatalog()
  const terms = useTerms()
  const { lang } = useLang()
  // 中文界面：卡名下面放日文原文，照顾没装汉化插件、游戏里看日文的玩家（日文目录和切语言共用缓存）
  const ja = useAltCatalog(lang === 'zh')
  const [q, setQ] = useSearchParams()
  const tab = q.get('tab') ?? 'cards'
  // 支援卡目录单独一份（完整主数据生成，约 700 KB），只在用到时取
  // P 道具详情要列「哪些支援卡事件给它」，也用这份
  const sup = useApi<SupportCatalog>(tab === 'supports' || q.get('support') || q.get('item') ? 'api/supports' : null)
  const get = (k: string) => q.get(k) ?? ''
  // flushSync：搜索框的值来自 URL，同步更新才不会打断输入法组字（默认走 startTransition，React 会把输入框值改回旧值）
  const update = (patch: Record<string, string>, flushSync = false) => {
    const n = new URLSearchParams(q)
    for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k))
    setQ(n, { replace: true, flushSync })
  }
  const text = get('q').trim().toLowerCase()
  const hit = (...xs: (string | undefined)[]) => xs.some((x) => x && x.toLowerCase().includes(text))
  // 排序：sort 空 = 这一页的默认（SORTS 第一个）；dir=asc 升序，空 = 降序
  const sorts = SORTS[tab]
  const sortKey = sorts?.some((s) => s.value === get('sort')) ? get('sort') : (sorts?.[0].value ?? '')
  const desc = get('dir') !== 'asc'
  const sgn = desc ? 1 : -1

  const cards = useMemo(() => {
    if (!cat) return []
    const up = Number(get('up') || 0)
    return Object.entries(cat.cards)
      .filter(([, c]) => c.category !== 'TROUBLE' || get('cat') === 'TROUBLE')
      .filter(([id, c]) =>
        (!get('plan') || c.plan === get('plan')) &&
        (!get('rarity') || c.rarity === get('rarity')) &&
        (!get('cat') || c.category === get('cat')) &&
        (!get('src') || sourceOf(id) === get('src')),
      )
      .map(([id, c]) => {
        const lv = c.up[String(up)] ?? c.up['0'] ?? { name: c.name, text: '' }
        const jl = ja?.cards[id]?.up[String(up)] ?? ja?.cards[id]?.up['0']
        return { id, c, name: lv.name, text: lv.text, ja: jl?.name, jaText: jl?.text, ...groupOf(id, c) }
      })
      .filter((x) => !text || hit(x.name, x.text, x.ja, x.jaText))
      .sort((a, b) => {
        const byUnlock = (b.c.unlock ?? 0) - (a.c.unlock ?? 0)
        const byRarity = rarityRank(a.c.rarity) - rarityRank(b.c.rarity)
        return a.g - b.g || a.sub - b.sub ||
          (sortKey === 'rarity' ? sgn * byRarity || sgn * byUnlock : sgn * byUnlock || sgn * byRarity) ||
          PLAN_ORDER.indexOf(a.c.plan) - PLAN_ORDER.indexOf(b.c.plan) ||
          a.id.localeCompare(b.id)
      })
  }, [cat, ja, q])

  const things = (m: Record<string, CatalogThing> | undefined, alt: Record<string, CatalogThing> | undefined) =>
    Object.entries(m ?? {})
      .filter(([, d]) => (!get('plan') || d.plan === get('plan')) && (!get('rarity') || d.rarity === get('rarity')) && withinLv(d.unlock, Number(get('lv') || 0)))
      .filter(([id, d]) => !text || hit(d.name, d.text, alt?.[id]?.name, alt?.[id]?.text))
      .sort(([a, x], [b, y]) => RARITY_ORDER.indexOf(x.rarity ?? '') - RARITY_ORDER.indexOf(y.rarity ?? '') || a.localeCompare(b))
  const drinks = useMemo(() => things(cat?.drinks, ja?.drinks), [cat, ja, q])
  // P 道具：同一个道具按偶像分了很多份，名字和效果都一样，只留一条
  const items = useMemo(() => {
    const seen = new Set<string>()
    return things(cat?.items, ja?.items).filter(([, d]) => {
      const k = `${d.name}\u0000${d.text}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }, [cat, ja, q])

  const charas = useMemo(() => (cat ? charaList(cat) : []), [cat])
  // 偶像卡：默认新实装的在前（rel 越大越新；旧目录没有 rel 时按编号）。名字（含日文原文）、编号、固有技能卡和 P 道具的名字都能搜
  const idols = useMemo(() => Object.entries(cat?.idols ?? {})
    .filter(([id, d]) => (!get('plan') || d.plan === get('plan')) && (!get('rarity') || d.rarity === get('rarity')) && (!get('style') || d.style === get('style')) &&
      (!get('chara') || charaOf(id, d.chara) === get('chara')))
    .filter(([id, d]) => !text || hit(d.name, ja?.idols[id]?.name, id, d.card && cat?.cards[d.card]?.name, d.item && cat?.items[d.item]?.name, d.item_up && cat?.items[d.item_up]?.name))
    .sort(([a, x], [b, y]) => {
      const byRel = (y.rel ?? 0) - (x.rel ?? 0)
      const byRarity = rarityRank(x.rarity) - rarityRank(y.rarity)
      return (sortKey === 'rarity' ? sgn * byRarity || byRel : sgn * byRel) || a.localeCompare(b)
    }), [cat, ja, q])
  // 回忆能力：只有效果文字，没有名字。通用的计划是空，筛选里叫 COMMON；剧本看 scen（主数据没标的只在「全部剧本」里）
  const memories = useMemo(() => Object.entries(cat?.memories ?? {})
    .filter(([, d]) => (!get('plan') || (d.plan || 'COMMON') === get('plan')) && (!get('rarity') || d.rarity === get('rarity')) && (!get('scen') || !!d.scen?.includes(get('scen'))))
    .filter(([id, d]) => !text || hit(d.text, ja?.memories?.[id]?.text) || id.includes(text))
    .sort(([a], [b]) => a.localeCompare(b)), [cat, ja, q])

  // 支援卡：SSR 在前，同稀有度里新卡在前（编号大的新）。名字（日、中）、技能、事件文字都能搜
  const supports = useMemo(() => Object.entries(sup.data?.cards ?? {})
    .filter(([, d]) => (!get('plan') || d.plan === get('plan')) && (!get('rarity') || d.rarity === get('rarity')) && (!get('type') || d.type === get('type')))
    .filter(([id, d]) => !text || hit(id, d.name.ja, d.name.zh, ...d.abilities.flatMap((a) => a.steps.flatMap((s) => [s.ja, s.zh])), ...d.events.flatMap((e) => [e.ja, e.zh, e.card && cat?.cards[e.card]?.name, e.item && cat?.items[e.item]?.name])))
    .sort(([a, x], [b, y]) => RARITY_ORDER.indexOf(x.rarity) - RARITY_ORDER.indexOf(y.rarity) || b.localeCompare(a)), [sup.data, cat, q])

  const counts = { cards: cards.length, drinks: drinks.length, items: items.length, idols: idols.length, supports: supports.length, memories: memories.length }
  const open = get('card')
  const openIdol = get('idol')
  const openSupport = get('support')
  const openItem = get('item')

  // 筛选：宽屏摊开成胶囊，窄屏是下拉框（CardFilters）
  const opts = (all: string, entries: [string, string][]): SelectOption[] => [{ value: '', label: all }, ...entries.map(([value, label]) => ({ value, label }))]
  const filter = (key: string, label: string, options: SelectOption[]): Filter => ({ key, label, value: get(key), options, onChange: (v) => update({ [key]: v }) })
  const plans = PLAN_ORDER.filter((p) => tab !== 'idols' || p !== 'COMMON')
  const planF = filter('plan', '培育计划', opts('全部计划', plans.map((p) => [p, p === 'COMMON' ? '通用' : terms.plan[p]])))
  const rarities = tab === 'cards' ? ['LEGEND', 'SSR', 'SR', 'R', 'N'] : tab === 'memories' ? ['UR', 'SSR', 'SR', 'R'] : tab === 'idols' || tab === 'supports' ? ['SSR', 'SR', 'R'] : ['SSR', 'SR', 'R', 'N']
  const rarityF = filter('rarity', '稀有度', opts('全部稀有度', rarities.map((r) => [r, r])))
  const filters: Filter[] =
    tab === 'cards' ? [
      planF, rarityF,
      filter('cat', '类型', opts('全部类型', Object.entries(terms.category).map(([k, v]) => [k, CAT_ABBR[k] ? `${v} (${CAT_ABBR[k]})` : v]))),
      filter('src', '来源', opts('全部来源', Object.entries(SOURCE))),
    ]
    : tab === 'idols' ? [
      filter('chara', '偶像', [
        { value: '', label: '全部偶像' },
        ...charas.map((c) => ({ value: c.id, label: c.name, icon: <img src={idolThumbUrl(c.thumb)} alt="" width={18} height={18} loading="lazy" className="-ml-1 size-[18px] rounded-full bg-surface-3 object-cover" /> })),
      ]),
      planF, rarityF,
      filter('style', '流派', opts('全部流派', Object.entries(terms.style))),
    ]
    : tab === 'supports' ? [planF, rarityF, filter('type', '属性', opts('全部属性', Object.entries(SUPPORT_TYPE_LABEL[lang])))]
    : tab === 'memories' ? [
      planF, rarityF,
      // 旧目录没有剧本字段时不出这一项
      ...(Object.values(cat?.memories ?? {}).some((d) => d.scen) ? [filter('scen', '剧本', opts('全部剧本', Object.entries(SCENARIO)))] : []),
    ]
    : tab === 'drinks' ? [planF, rarityF, filter('lv', 'P 等级', [{ value: '', label: '全部 P 等级' }, ...LV_STEPS.map((n) => ({ value: String(n), label: `到 PLv ${n} 能拿到的`, short: `≤ PLv ${n}` }))])]
    : [planF, rarityF]

  return (
    <div>
      <PageHeader title="卡牌图鉴" sub="技能卡、饮料、P 道具、偶像卡、支援卡和回忆能力，数据直接取自游戏。编号可以复制，上传编成时要填。" />

      <Tabs value={tab} onValueChange={(v) => update({ tab: v === 'cards' ? '' : String(v), rarity: '', cat: '', src: '', up: '', style: '', type: '', chara: '', scen: '', lv: '', sort: '', dir: '' })}>
        <TabsList className="mb-4">
          <TabsTrigger value="cards">技能卡</TabsTrigger>
          <TabsTrigger value="drinks">饮料</TabsTrigger>
          <TabsTrigger value="items">P 道具</TabsTrigger>
          <TabsTrigger value="idols">偶像卡</TabsTrigger>
          <TabsTrigger value="supports">支援卡</TabsTrigger>
          <TabsTrigger value="memories">回忆能力</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-64 max-w-full">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input value={get('q')} onChange={(e) => update({ q: e.target.value }, true)} placeholder={tab === 'idols' ? '搜名字、编号或固有卡 / P 道具' : tab === 'supports' ? '搜名字、技能或事件，如 SP レッスン' : tab === 'memories' ? '搜效果，如 体力回復' : '搜名字或效果，中日文都行'} aria-label="搜索" className="h-8 rounded-full pl-8" />
        </div>
        {sorts && <SortControl keys={sorts} value={sortKey} desc={desc} onChange={(k, d) => update({ sort: k === sorts[0].value ? '' : k, dir: d ? '' : 'asc' })} />}
        {tab === 'cards' && (
          <div className="flex items-center gap-1.5">
            <span className="text-[12.5px] text-ink-3">显示</span>
            <Select label="强化" value={get('up')} onChange={(v) => update({ up: v })} options={UP_LABEL.map((l, i) => ({ value: i ? String(i) : '', label: l }))} />
          </div>
        )}
        <span className="num ml-auto text-[12.5px] text-ink-3">{counts[tab as keyof typeof counts]} 条</span>
      </div>
      <FilterPanel filters={filters} />

      {!cat && <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>}

      {cat && tab === 'cards' && (
        cards.length === 0 ? <Empty>没有符合条件的技能卡，换个关键词或放宽筛选。</Empty> : (
          <div className="space-y-6">
            {GROUPS.map((grp, gi) => {
              const list = cards.filter((x) => x.g === gi)
              if (list.length === 0) return null
              return (
                <section key={grp.key} aria-labelledby={`grp-${grp.key}`}>
                  <h2 id={`grp-${grp.key}`} className="mb-2 flex items-baseline gap-2 text-[14px] font-bold text-ink">
                    {grp.title}<span className="num text-[12px] font-normal text-ink-3">{list.length} 张 · {grp.note}</span>
                  </h2>
                  <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
                    {list.map(({ id, c, name, text: t, ja: jn, g }) => <CardTile key={id} id={id} c={c} name={name} sub={jn} base={g === 0} text={t} onOpen={() => update({ card: id })} />)}
                  </div>
                </section>
              )
            })}
          </div>
        )
      )}

      {cat && open && cat.cards[open] && <CardDetail id={open} c={cat.cards[open]} onClose={() => update({ card: '' })} />}

      {cat && tab === 'idols' && (
        idols.length === 0 ? <Empty>没有符合条件的偶像卡。</Empty> : (
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
            {idols.map(([id, d]) => <IdolTile key={id} id={id} d={d} cat={cat} sub={ja?.idols[id]?.name} onOpen={() => update({ idol: id })} />)}
          </div>
        )
      )}

      {cat && openIdol && cat.idols[openIdol] && (
        <IdolDetail id={openIdol} d={cat.idols[openIdol]} cat={cat} onClose={() => update({ idol: '' })} onOpenCard={(c) => update({ idol: '', card: c })} />
      )}

      {tab === 'supports' && (
        sup.error ? <Empty>支援卡目录没取到：{sup.error.message}</Empty>
          : !sup.data || !cat ? <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
          : supports.length === 0 ? <Empty>没有符合条件的支援卡。</Empty> : (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
              {supports.map(([id, d]) => <SupportTile key={id} id={id} d={d} cat={cat} onOpen={() => update({ support: id })} />)}
            </div>
          )
      )}

      {cat && sup.data && openSupport && sup.data.cards[openSupport] && (
        <SupportDetail id={openSupport} d={sup.data.cards[openSupport]} all={sup.data} cat={cat} onClose={() => update({ support: '' })} />
      )}

      {cat && openItem && cat.items[openItem] && <ItemDetail id={openItem} cat={cat} supports={sup.data} onClose={() => update({ item: '' })} />}

      {cat && tab === 'memories' && (
        memories.length === 0 ? <Empty>没有符合条件的回忆能力。</Empty> : (
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
            {memories.map(([id, d]) => <MemoryTile key={id} id={id} d={d} />)}
          </div>
        )
      )}

      {cat && (tab === 'drinks' || tab === 'items') && (
        (tab === 'drinks' ? drinks : items).length === 0 ? <Empty>没有符合条件的{tab === 'drinks' ? '饮料' : 'P 道具'}。</Empty> : (
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
            {(tab === 'drinks' ? drinks : items).map(([id, d]) => <ThingTile key={id} id={id} d={d} sub={(tab === 'drinks' ? ja?.drinks : ja?.items)?.[id]?.name} onOpen={tab === 'items' ? () => update({ item: id }) : undefined} />)}
          </div>
        )
      )}
    </div>
  )
}

/** 名字下面的日文原文（中文界面才有；和名字一样时不出） */
function SubName({ sub, main }: { sub?: string; main: string }) {
  if (!sub || sub === main) return null
  return <p lang="ja" className="truncate text-[11.5px] leading-snug text-ink-3" title={sub}>{sub}</p>
}

/** 技能卡一格。右上角标解锁 P 等级（基础卡里开局就有的写「初始」，TOPS 专用的写「TOPS」）；sub 是日文原文 */
function CardTile({ id, c, name, sub, base, text, onOpen }: { id: string; c: CatalogCard; name: string; sub?: string; base: boolean; text: string; onOpen: () => void }) {
  const terms = useTerms()
  const src = sourceOf(id)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${name}，看强化前后的效果`}
      className="flex cursor-pointer gap-3 rounded-xl border border-line bg-surface p-3 text-left transition-colors duration-150 hover:border-brand focus-visible:border-brand"
    >
      <CardImage c={c} size={64} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-ink" title={id}>{name}</p>
            <SubName sub={sub} main={name} />
          </div>
          {c.unlock ? (
            <span className="num shrink-0 rounded-[4px] bg-surface-2 px-1.5 py-px text-[11.5px] font-semibold text-ink-2" title={`制作人等级 ${c.unlock} 解锁`}>PLv {c.unlock}</span>
          ) : isTops(id) ? (
            <span className="shrink-0 rounded-[4px] bg-surface-2 px-1.5 py-px text-[11.5px] text-ink-3" title="只在 TOPS 里出现">TOPS</span>
          ) : base ? (
            <span className="shrink-0 rounded-[4px] bg-surface-2 px-1.5 py-px text-[11.5px] text-ink-3" title="不用升级，开局就有">初始</span>
          ) : null}
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          <RarityTag r={c.rarity} />
          <Meta>{terms.plan[c.plan] ?? c.plan}</Meta>
          <Meta>{terms.category[c.category] ?? c.category}</Meta>
          {src !== 'common' && <Meta>{SOURCE[src]}</Meta>}
          {c.from && <Meta>换卡</Meta>}
        </div>
        {text && <p className="mt-1.5 text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2">{text}</p>}
      </div>
    </button>
  )
}

function ThingTile({ id, d, sub, onOpen }: { id: string; d: CatalogThing; sub?: string; onOpen?: () => void }) {
  const terms = useTerms()
  return (
    <div className="group relative flex gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:border-line-strong">
      {d.asset && (
        <img src={spriteUrl(d.asset)} alt="" width={48} height={48} loading="lazy" className="size-12 shrink-0 rounded-lg bg-surface-2 object-contain p-0.5 ring-1 ring-line" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-bold text-ink">
          {onOpen ? <button type="button" onClick={onOpen} className="cursor-pointer text-left after:absolute after:inset-0 after:rounded-xl group-hover:text-brand-ink">{d.name}</button> : d.name}
        </p>
        <SubName sub={sub} main={d.name} />
        <div className="mt-1 flex flex-wrap gap-1">
          <RarityTag r={d.rarity} />
          {d.plan && <Meta>{terms.plan[d.plan] ?? d.plan}</Meta>}
          {d.unlock ? <UnlockTag lv={d.unlock} /> : null}
        </div>
        {d.text && <p className="mt-1.5 text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2">{d.text}</p>}
        <CopyId id={id} className="relative z-10 mt-1" />
      </div>
    </div>
  )
}
