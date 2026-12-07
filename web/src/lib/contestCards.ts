// 竞技场编成里技能卡的纯逻辑：选卡范围和分组顺序、换位置、强化和定制的约束。
// 不引 React、不引别的运行时模块（只有 type），tests/contestCards.test.ts 用 node --test 直接跑。
import type { Catalog } from './api'
import type { DeckCard } from './assist'

const RARITY_ORDER = ['LEGEND', 'SSR', 'SR', 'R', 'N']
export const rarityRank = (r?: string) => { const i = RARITY_ORDER.indexOf(r ?? ''); return i < 0 ? RARITY_ORDER.length : i }

/** 偶像卡 id 里的角色：i_card-amao-3-017 → amao */
export const idolChar = (idolId: string) => idolId.split('-')[1] ?? ''

/** 所有偶像卡的固有技能卡（两张）和固有 P 道具，以及有偶像卡的角色；cardChar：固有卡 → 角色（旧目录没有 own 字段时用） */
export function signatures(cat: Catalog | null) {
  const cards = new Set<string>(), items = new Set<string>(), chars = new Set<string>(), cardChar = new Map<string, string>()
  for (const [id, d] of Object.entries(cat?.idols ?? {})) {
    for (const c of [d.card, d.card2]) if (c) { cards.add(c); cardChar.set(c, idolChar(id)) }
    if (d.item) items.add(d.item)
    if (d.item_up) items.add(d.item_up)
    chars.add(idolChar(id))
  }
  return { cards, items, chars, cardChar }
}

/** 选卡弹窗里的分组，按这个顺序排（12-06 群友反馈：支援卡的卡放前面；基础卡 / 睡意 / 老师 / 传说这些干扰项放最后、默认折叠）。
 *  12-07 用户定：这张偶像卡的和这个角色其他偶像卡的专属卡并成一组「这个角色的偶像卡」放最前，组内这张自己的在前 */
export type CardGroup = 'own' | 'support' | 'base' | 'extra'
export const CARD_GROUPS: Record<CardGroup, { order: number; label: string; folded?: boolean }> = {
  own: { order: 0, label: '这个角色的偶像卡' },
  support: { order: 1, label: '支援卡的卡' },
  base: { order: 2, label: '培育卡' },
  extra: { order: 4, label: '基础卡 · 睡意 · 老师 · 传说', folded: true },
}

/** 选卡的范围和顺序。plan：偶像卡的计划，没选偶像卡时用舞台的（通用卡都能用）。
 *  专属卡只认这个角色的：竞技场的主 / 副回忆都是同一个角色，所以这个角色其他偶像卡的固有卡能选（12-06 群友：原来找不到是 bug），
 *  别的角色的不能选；没有偶像卡的角色（老师）的卡谁都能用。 */
export function cardRules(cat: Catalog | null, idolId: string, plan: string | null | undefined) {
  const sig = signatures(cat)
  const idol = cat?.idols[idolId]
  const ch = idolId ? idolChar(idolId) : ''
  /** 专属卡属于哪个角色：own 是偶像卡编号或 char:角色；旧目录没有 own 时按偶像卡的固有卡反查；不是专属卡回 '' */
  const ownerChar = (id: string) => {
    const own = cat?.cards[id]?.own
    if (own) return own.startsWith('char:') ? own.slice(5) : idolChar(own)
    return sig.cardChar.get(id) ?? ''
  }
  const fits = (p?: string) => !plan || !p || p === plan || p === 'COMMON'
  const ownCard = (id: string) => {
    const own = cat?.cards[id]?.own
    return !!idolId && (id === idol?.card || id === idol?.card2 || own === idolId || own === `char:${idolChar(idolId)}`)
  }
  const ownItem = (id: string) => !!idol && (id === idol.item || id === idol.item_up)
  const cardOk = (id: string) => {
    const c = cat?.cards[id]
    if (!c || !fits(c.plan)) return false
    const o = ownerChar(id)
    return !o || o === ch || !sig.chars.has(o)
  }
  /** 新目录给道具标了 exam（考试里有效果）和 src（support = 支援卡发的）；旧目录没有这两项时不按它们筛 */
  const tagged = Object.values(cat?.items ?? {}).some((d) => 'exam' in d || 'src' in d)
  /** P 道具：这张偶像卡自带的，或支援卡发的、考试里有效果的（育成道具、剧本道具、舞台道具、别人的固有道具都不列，12-06 群友反馈） */
  const itemOk = (id: string) => {
    const d = cat?.items[id] as (NonNullable<Catalog['items'][string]> & { exam?: boolean; src?: string }) | undefined
    if (!d || !fits(d.plan)) return false
    if (ownItem(id)) return true
    if (sig.items.has(id)) return false
    return !tagged || (d.exam === true && d.src === 'support')
  }
  /** 干扰项：基础卡（N）、睡意（TROUBLE）、没有偶像卡的角色（老师）的卡、别人的 / 通用的传说卡 */
  const extra = (id: string) => {
    const c = cat?.cards[id]
    if (!c) return false
    if (c.rarity === 'N' || c.category === 'TROUBLE') return true
    if (c.own?.startsWith('char:') && !sig.chars.has(c.own.slice(5))) return true
    return c.rarity === 'LEGEND' && !c.own
  }
  const cardGroup = (id: string): CardGroup => {
    if (ownCard(id)) return 'own'
    if (extra(id)) return 'extra'
    const c = cat?.cards[id]
    if (c?.src === 'support') return 'support'
    if (ownerChar(id)) return 'own'   // 这个角色其他偶像卡的专属卡，和这张偶像卡的在同一组（排在后面）
    return 'base'
  }
  const cardOrder = (a: string, b: string) =>
    CARD_GROUPS[cardGroup(a)].order - CARD_GROUPS[cardGroup(b)].order || Number(ownCard(b)) - Number(ownCard(a)) ||
    rarityRank(cat?.cards[a]?.rarity) - rarityRank(cat?.cards[b]?.rarity)
  return { plan, cardOk, itemOk, ownCard, ownItem, cardGroup, cardOrder }
}

/** P 道具的排序：这张偶像卡自带的在前；其余按使用率（share：道具 → 比例）从高到低；都没数据的按稀有度 */
export function itemOrder(cat: Catalog | null, rules: ReturnType<typeof cardRules>, share: Record<string, number>) {
  return (a: string, b: string) =>
    Number(rules.ownItem(b)) - Number(rules.ownItem(a)) ||
    (share[b] ?? 0) - (share[a] ?? 0) ||
    rarityRank(cat?.items[a]?.rarity) - rarityRank(cat?.items[b]?.rarity)
}

/** 编成里一张卡的位置：哪份回忆、第几格（格子序号可以超过已有张数 = 那份回忆的空格） */
export type Slot = { g: 'main' | 'sub'; i: number }
const MAX = 6

/** 拖动换位置：落到有卡的格子 = 两张互换；落到空格 = 放到那份回忆的末尾（满了就不动，原样返回） */
export function swapCards<T extends { main: DeckCard[]; sub: DeckCard[] }>(l: T, from: Slot, to: Slot): T {
  const src = l[from.g][from.i]
  if (!src || (from.g === to.g && from.i === to.i)) return l
  const next = { main: [...l.main], sub: [...l.sub] }
  const dst = l[to.g][to.i]
  if (dst) {
    next[from.g][from.i] = dst
    next[to.g][to.i] = src
    return { ...l, ...next }
  }
  if (from.g !== to.g && l[to.g].length >= MAX) return l
  next[from.g].splice(from.i, 1)
  next[to.g].push(src)
  return { ...l, ...next }
}

/** 强化开关。游戏里只有强化过的卡才能定制：退回未强化时定制一起清掉（cleared 告诉界面要提示一句） */
export function setUp(card: DeckCard, up: number): { card: DeckCard; cleared: boolean } {
  if (up > 0) return { card: { ...card, up }, cleared: false }
  return { card: { ...card, up: 0, cz: [] }, cleared: card.cz.length > 0 }
}

/** 改定制：定制了就一定是强化过的 */
export function setCustom(card: DeckCard, cz: [string, number][]): DeckCard {
  return { ...card, cz, up: cz.length > 0 ? Math.max(card.up, 1) : card.up }
}

/** 读进来的卡（编成码、本机草稿、截图识别）：「定制了却没强化」游戏里不存在，按强化过算 */
export function normalizeCard(card: DeckCard): DeckCard {
  return card.cz.length > 0 && card.up < 1 ? { ...card, up: 1 } : card
}

/** 选偶像卡的列表：舞台限定了培育计划，默认只列能上的（12-06 群友反馈）；showAll 时全列出来，能上的排前面（选了上不了的会自动换舞台） */
export function idolChoices<T extends { fits: boolean }>(xs: T[], showAll: boolean): T[] {
  return showAll ? [...xs].sort((a, b) => Number(b.fits) - Number(a.fits)) : xs.filter((x) => x.fits)
}

/** 最近选过的技能卡（12-07 用户：选卡弹窗里「这个角色的偶像卡」下面放一组，可以删、可以清空）：新的在前、不重复、最多 HISTORY_MAX 张 */
export const HISTORY_MAX = 30
export const pushHistory = (h: string[], id: string): string[] => [id, ...h.filter((x) => x !== id)].slice(0, HISTORY_MAX)
export const removeHistory = (h: string[], id: string): string[] => h.filter((x) => x !== id)

/** 竞技场的 P 道具 = 舞台自带的 + 主回忆的（副回忆不带道具，模拟包 formation.py 按实战抓包核对过）。
 *  主回忆就是这张偶像卡的一次培育：固有 P 道具只有一个版本（二花前或二花后），加另一个版本时原位换掉；同一个道具不重复；最多 4 个 */
export const ITEM_MAX = 4
export const ITEM_GROUPS = { own: '这张偶像卡的', support: '支援卡的道具' } as const
export function addItem(items: string[], id: string, idol: { item?: string; item_up?: string } | undefined): string[] {
  if (items.includes(id)) return items
  const versions = [idol?.item, idol?.item_up].filter((x): x is string => !!x)
  if (versions.includes(id)) {
    const i = items.findIndex((x) => versions.includes(x))
    if (i >= 0) return items.map((x, j) => (j === i ? id : x))
  }
  return items.length < ITEM_MAX ? [...items, id] : items
}

// ---------------------------------------------------------------- 不可重复的卡（12-07 用户：一份回忆里不能重复选）
/** 这张卡这一档是不是不可重复（目录 up[档].nodup，主数据 ProduceCard.noDeckDuplication；旧目录没有这一项当可重复） */
export function isNoDup(cat: Catalog | null, id: string, up = 0) {
  const lv = cat?.cards[id]?.up
  return !!(lv?.[String(up)]?.nodup ?? lv?.['0']?.nodup)
}

/** 往一份回忆里加这张卡（未强化）：不可重复、这份回忆里已经有了就不行，回原因；能加回 null。
 *  一次培育里不可重复的卡只能拿到一张，所以一份回忆里不会有两张 */
export function blockAdd(cat: Catalog | null, xs: DeckCard[], id: string): string | null {
  return isNoDup(cat, id) && xs.some((c) => c.id === id) ? '这份回忆里已经有了（不可重复）' : null
}

/** 不进卡组的格子（"main:2" → 原因）。不可重复的卡在主 / 副回忆里出现不止一张时，游戏只留一张：
 *  强化次数最多的，一样就定制次数最多的，再一样就排在前面的（主回忆在前，从左到右）。
 *  GKMS 偶像之路实测（GakumasCLI/scenario/tower_formation.py _kept_copies，rev188）；竞技场模拟包 formation.py 还是只留第一张，
 *  所以交给模拟前用 forSim 先挑好（12-07 用户：强化的覆盖没强化的，一样取主回忆） */
export function leftOut(cat: Catalog | null, deck: { main: DeckCard[]; sub: DeckCard[] }): Map<string, string> {
  const out = new Map<string, string>()
  const rank = (c: DeckCard) => [c.up, c.cz.reduce((n, [, x]) => n + x, 0)]
  const better = (a: DeckCard, b: DeckCard) => { const [x, y] = [rank(a), rank(b)]; return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1] }
  const best = new Map<string, { g: 'main' | 'sub'; i: number; c: DeckCard }>()
  const slots: { g: 'main' | 'sub'; i: number; c: DeckCard }[] = []
  for (const g of ['main', 'sub'] as const) {
    deck[g].forEach((c, i) => {
      if (!isNoDup(cat, c.id, c.up)) return
      slots.push({ g, i, c })
      const b = best.get(c.id)
      if (!b || better(c, b.c)) best.set(c.id, { g, i, c })
    })
  }
  const name = (g: 'main' | 'sub') => (g === 'main' ? '主回忆' : '副回忆')
  for (const s of slots) {
    const b = best.get(s.c.id)!
    if (b.g === s.g && b.i === s.i) continue
    const why = rank(b.c)[0] > rank(s.c)[0] ? '强化更多' : rank(b.c)[1] > rank(s.c)[1] ? '定制更多' : '排在前面'
    out.set(`${s.g}:${s.i}`, `${b.g === s.g ? '这份回忆里' : name(b.g)}还有一张（${why}），不可重复的卡只算那张`)
  }
  return out
}

/** 交给模拟的编成：不进卡组的那几张拿掉（模拟包只留第一张，不看强化，所以页面先按游戏规则挑好）；没有冲突原样返回 */
export function forSim<T extends { main: DeckCard[]; sub: DeckCard[] }>(cat: Catalog | null, l: T): T {
  const drop = leftOut(cat, l)
  if (!drop.size) return l
  return { ...l, main: l.main.filter((_, i) => !drop.has(`main:${i}`)), sub: l.sub.filter((_, i) => !drop.has(`sub:${i}`)) }
}

/** 按名字批量加：一张张往主 / 副回忆放，会和这份回忆已有的（含这次先放进去的）撞上不可重复的就不放，记进 skipped */
export function fitBatch(cat: Catalog | null, deck: { main: DeckCard[]; sub: DeckCard[] }, main: DeckCard[], sub: DeckCard[]) {
  const skipped: string[] = []
  const take = (have: DeckCard[], xs: DeckCard[]) => {
    const out: DeckCard[] = []
    for (const c of xs) {
      if (blockAdd(cat, [...have, ...out], c.id)) skipped.push(c.id)
      else out.push(c)
    }
    return out
  }
  return { main: take(deck.main, main), sub: take(deck.sub, sub), skipped }
}
