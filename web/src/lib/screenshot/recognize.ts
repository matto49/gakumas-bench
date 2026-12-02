// 竞技场编成截图识别（「ユニット編成」点开「詳細」后的那一屏）。纯 TS，只用 ImageData 语义，浏览器和 Node 原样跑。
//   recognize(图, { catalog, index, seasons?, ocr }) → { loadout（ContestLoadout 的局部字段）, fields（逐项置信度 / 备选 / 原因）, debug（各框） }
// 识别不了的字段留空并写原因，不猜。
import type { Catalog } from '../api'
import type { DeckCard } from '../assist'
import type { ContestLoadout, ContestSeasons } from '../contest'
import { crop, type Box, type Img } from './image'
import {
  DIM_RING_LUMA, PLUS_THRESHOLD, isEmptyCell, plusScore, rankCards, rankItems, ringLuma, type IconIndex,
} from './icons'
import { inferIdol, inferStage, type StageCandidate } from './infer'
import { cellViewer, locate, type CellView, type Layout } from './locate'
import type { Ocr } from './ocr'
import { findStats, type StatsLayout } from './stats'

export type Field<T> = {
  value: T | null
  /** 0–1，粗略的把握程度（不是概率）；value 为 null 时是 0 */
  conf: number
  /** 为什么留空 / 为什么不太有把握 */
  why?: string
  alts?: { value: T; score: number }[]
  box?: Box
  /** OCR 读出的原文 */
  raw?: string
}
export type CellState = 'ok' | 'unsure' | 'empty' | 'cropped' | 'duplicate' | 'restricted' | 'unknown'
export type CardField = Field<DeckCard> & { state: CellState; plus: number; score: number }
export type ItemField = Field<string> & { state: CellState; plus: number; score: number }

export type Recognition = {
  ok: boolean
  /** 整张图都认不了时的一句话（给玩家看） */
  error?: string
  /** 能填进 ContestLoadout 的字段（认不出的不带） */
  loadout: Partial<ContestLoadout>
  fields: {
    params: Field<number>[]
    stamina: Field<number>
    percents: Field<number>[]
    items: ItemField[]
    main: CardField[]
    sub: CardField[]
    idol: Field<string>
    /** 舞台和支援加成（由百分比反推；没给 seasons 或对不上时为空） */
    stage: Field<StageCandidate> & { candidates: StageCandidate[] }
  }
  debug: { width: number; height: number; layout: Layout | null; stats: StatsLayout | null; boxes: { kind: string; box: Box; label: string }[]; ms: Record<string, number> }
}

export type RecognizeContext = {
  catalog: Catalog
  index: IconIndex
  /** 舞台 / 支援加成反推用；不给就只输出百分比 */
  seasons?: ContestSeasons
  /** 只在这个赛季里找舞台（页面上已经选了赛季时） */
  season?: string
  /** 数字识别；不给则数字全部留空 */
  ocr?: Ocr | null
}

type Source = Img | ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas

/** 图 → ImageData 同形对象（浏览器里用 canvas 解；Node 里传进来的就已经是 RGBA） */
export function toImg(src: Source): Img {
  if ('data' in src && 'width' in src) return src as Img
  const s = src as Exclude<Source, Img>
  const w = 'naturalWidth' in s ? s.naturalWidth : s.width, h = 'naturalHeight' in s ? s.naturalHeight : s.height
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  g.drawImage(s as CanvasImageSource, 0, 0)
  return g.getImageData(0, 0, w, h)
}

const DIGITS = '0123456789'
/** 卡面相关分低于它不填（留空让玩家自己选），在它和 SURE 之间填但标「不太确定」 */
const CARD_MIN = 0.3, CARD_SURE = 0.45, MARGIN_SURE = 0.04
const ITEM_MIN = 0.3, ITEM_SURE = 0.5
/**
 * 格子露出的比例：低于 VIS_MIN 不认（cropped）；低于「够用」线照常认但最多标「不太确定」，把握按露出比例打折。
 * 「够用」线：截图边缘切掉的 0.95；面板深色栏挡住的 0.9（定位框的下沿常比真实格子多出几像素，编成截图里完整的副排实测 ≥ 0.92）
 */
const VIS_MIN = 0.6, VIS_FULL = { image: 0.95, panel: 0.9 } as const
/** 露出的部分只看得出是空的：露出 ≥ 这么多才按空格子算（空格子上半就是一块均匀的浅灰） */
const VIS_EMPTY = 0.45
const pctOf = (v: CellView) => `${Math.round(v.fraction * 100)}%`
const cutWhy = (v: CellView, what: string) =>
  v.cut === 'panel' ? `${what}被面板下沿的深色栏挡住，只露出 ${pctOf(v)}` : `${what}在截图外面（被裁掉了），只露出 ${pctOf(v)}`
const partial = (v: CellView) => v.cut !== null && v.fraction < VIS_FULL[v.cut]

const empty = <T,>(why: string): Field<T> => ({ value: null, conf: 0, why })

export async function recognize(src: Source, ctx: RecognizeContext): Promise<Recognition> {
  const t0 = performance.now()
  const ms: Record<string, number> = {}
  const img = toImg(src)
  ms.decode = performance.now() - t0
  const boxes: Recognition['debug']['boxes'] = []
  const blank = (error: string, layout: Layout | null = null): Recognition => ({
    ok: false, error, loadout: {},
    fields: {
      params: [0, 1, 2].map(() => empty(error)), stamina: empty(error), percents: [0, 1, 2].map(() => empty(error)),
      items: [], main: [], sub: [], idol: empty(error), stage: { ...empty(error), candidates: [] },
    },
    debug: { width: img.width, height: img.height, layout, stats: null, boxes, ms },
  })
  if (img.width < 200 || img.height < 150) return blank('图太小了：请用原尺寸的截图，不要用缩略图')

  let t = performance.now()
  const layout = locate(img)
  ms.locate = performance.now() - t
  if (!layout) return blank('没找到「詳細」面板：请在游戏的「ユニット編成」点开「詳細」后截整屏')

  // ---------------------------------------------------------------- 数字
  t = performance.now()
  const stats = findStats(img, layout.stats, layout.pitch)
  const params: Field<number>[] = [], percents: Field<number>[] = []
  let stamina: Field<number>
  if (!ctx.ocr) {
    for (let i = 0; i < 3; i++) { params.push(empty('没有加载数字识别')); percents.push(empty('没有加载数字识别')) }
    stamina = empty('没有加载数字识别')
  } else if (stats.lines.length < 4) {
    const why = `右上角的数字没找全（${stats.reason ?? '行数不够'}）`
    for (let i = 0; i < 3; i++) { params.push(empty(why)); percents.push(empty(why)) }
    stamina = empty(why)
  } else {
    const readInt = async (box: Box, lo: number, hi: number, what: string): Promise<Field<number>> => {
      boxes.push({ kind: 'number', box, label: what })
      const r = await ctx.ocr!.read(crop(img, box), DIGITS)
      const v = /^\d{1,5}$/.test(r.text) ? Number(r.text) : NaN
      if (!Number.isFinite(v)) return { value: null, conf: 0, why: `${what}读不出来（读成「${r.text}」）`, box, raw: r.text }
      if (v < lo || v > hi) return { value: null, conf: 0, why: `${what}读成 ${v}，不在 ${lo}–${hi} 之间`, box, raw: r.text }
      return { value: v, conf: r.conf, box, raw: r.text, why: r.conf < 0.8 ? `${what}不太确定` : undefined }
    }
    const readPct = async (box: Box | undefined, what: string): Promise<Field<number>> => {
      if (!box) return empty(`${what}的百分比框没找到`)
      boxes.push({ kind: 'percent', box, label: what })
      const r = await ctx.ocr!.read(crop(img, box), DIGITS + '%.')
      const m = /^(\d{2,5}(?:\.\d)?)%?$/.exec(r.text)
      if (!m) return { value: null, conf: 0, why: `${what}读不出来（读成「${r.text}」）`, box, raw: r.text }
      const v = Number(m[1])
      if (v < 100 || v > 20000) return { value: null, conf: 0, why: `${what}读成 ${v}%，不像得分倍率`, box, raw: r.text }
      return { value: v, conf: r.conf, box, raw: r.text, why: r.conf < 0.8 ? `${what}不太确定` : undefined }
    }
    const names = ['Vo', 'Da', 'Vi']
    for (let i = 0; i < 3; i++) params.push(await readInt(stats.lines[i].value, 0, 9999, names[i]))
    stamina = await readInt(stats.lines[3].value, 1, 999, '体力')
    for (let i = 0; i < 3; i++) percents.push(await readPct(stats.lines[i].pill, names[i]))
  }
  ms.digits = performance.now() - t

  // ---------------------------------------------------------------- 技能卡
  t = performance.now()
  const view = cellViewer(img, layout)
  const views = new Map<Box, CellView>()
  const viewOf = (box: Box) => { let v = views.get(box); if (!v) views.set(box, (v = view(box))); return v }
  const cardCell = (box: Box, row: 'main' | 'sub', j: number): CardField => {
    const label = `${row === 'main' ? '主' : '副'}${j + 1}`
    boxes.push({ kind: 'card', box, label })
    const v = viewOf(box)
    const band = v.cut ? { y0: v.y0, y1: v.y1 } : undefined
    if (v.fraction >= VIS_EMPTY && isEmptyCell(img, box, band))
      return { ...empty<DeckCard>(v.cut ? `空格子（${cutWhy(v, '下半')}）` : '空格子'), state: 'empty', plus: 0, score: 0, box }
    if (v.fraction < VIS_MIN) return { ...empty<DeckCard>(`${cutWhy(v, '格子')}，不认`), state: 'cropped', plus: 0, score: 0, box }
    const dim = ringLuma(img, box, band) < DIM_RING_LUMA
    const ranked = rankCards(ctx.index, img, box, dim, 10, band)
    const plus = plusScore(img, box, 'card', dim, band)
    const up = plus >= PLUS_THRESHOLD.card ? 1 : 0
    const top = ranked[0], second = ranked[1]
    const alts = ranked.map((r) => ({ value: { id: r.key, up, cz: [] } as DeckCard, score: r.score }))
    const field: CardField = { value: null, conf: 0, state: 'ok', plus, score: top?.score ?? 0, alts, box }
    if (!top || top.score < CARD_MIN) return { ...field, state: 'unknown', why: `卡面认不出（最像的是 ${top ? ctx.catalog.cards[top.key]?.name : '无'}，相似度 ${top?.score.toFixed(2)}）` }
    field.value = { id: top.key, up, cz: [] }
    const margin = top.score - (second?.score ?? 0)
    field.conf = Math.max(0, Math.min(1, (top.score - CARD_MIN) / (CARD_SURE - CARD_MIN) * 0.6 + Math.min(1, margin / 0.15) * 0.4))
    if (dim) field.state = 'duplicate' // 先当作重複，下面按主排再判
    else if (top.score < CARD_SURE || margin < MARGIN_SURE) { field.state = 'unsure'; field.why = `和「${ctx.catalog.cards[second?.key ?? '']?.name ?? '?'}」分不太开` }
    return field
  }
  const main = layout.main.boxes.map((b, j) => cardCell(b, 'main', j))
  const sub = layout.sub.boxes.map((b, j) => cardCell(b, 'sub', j))
  applyRowRules(ctx.catalog, main)
  applyRowRules(ctx.catalog, sub)
  // 压暗的格子：卡和主排某张一样 = 重複（照常带上）；否则 = 制限（这张卡在这个舞台不能用，游戏导入时也不带）
  const mainIds = new Set(main.map((f) => f.value?.id).filter(Boolean))
  for (const f of [...main, ...sub]) {
    if (f.state !== 'duplicate' || !f.value) continue
    if (sub.includes(f) && mainIds.has(f.value.id)) { f.why = '重複（和主排同一张卡）'; continue }
    f.state = 'restricted'
    f.why = `这一格被压暗（制限），看着像「${ctx.catalog.cards[f.value.id]?.name ?? f.value.id}」；游戏里这张卡在这个舞台不能用，不带进编成`
    f.alts = [{ value: f.value, score: f.score }, ...(f.alts ?? []).slice(1)]
    f.value = null
    f.conf = 0
  }
  for (const f of [...main, ...sub]) {
    const v = f.box ? viewOf(f.box) : null
    if (!f.value || !v || !partial(v)) continue
    f.state = 'unsure'
    f.why = `${cutWhy(v, '格子有一部分')}，按露出的部分认的`
    f.conf *= v.fraction
  }
  ms.cards = performance.now() - t

  // ---------------------------------------------------------------- P 道具
  t = performance.now()
  const items: ItemField[] = layout.items.boxes.map((box, j) => {
    boxes.push({ kind: 'item', box, label: `P${j + 1}` })
    const v = viewOf(box)
    const band = v.cut ? { y0: v.y0, y1: v.y1 } : undefined
    if (v.fraction >= VIS_EMPTY && isEmptyCell(img, box, band)) return { ...empty<string>('空格子'), state: 'empty', plus: 0, score: 0, box }
    if (v.fraction < VIS_MIN) return { ...empty<string>(`${cutWhy(v, '格子')}，不认`), state: 'cropped', plus: 0, score: 0, box }
    const ranked = rankItems(ctx.index, img, box, 5, band)
    const plus = plusScore(img, box, 'item', false, band)
    const pick = (assetIdx: number) => pickItemId(ctx.catalog, ctx.index.item.ids[assetIdx], plus >= PLUS_THRESHOLD.item)
    const top = ranked[0], second = ranked[1]
    const alts = ranked.map((r) => ({ value: pick(r.key), score: r.score }))
    if (!top || top.score < ITEM_MIN) return { value: null, conf: 0, state: 'unknown', plus, score: top?.score ?? 0, alts, box, why: '道具认不出' }
    const margin = top.score - (second?.score ?? 0)
    let conf = Math.max(0, Math.min(1, ((top.score - ITEM_MIN) / (ITEM_SURE - ITEM_MIN)) * 0.6 + Math.min(1, margin / 0.15) * 0.4))
    if (partial(v)) {
      conf *= v.fraction
      return { value: pick(top.key), conf, state: 'unsure', plus, score: top.score, alts, box, why: `${cutWhy(v, '格子有一部分')}，按露出的部分认的` }
    }
    const sure = top.score >= ITEM_SURE && margin >= MARGIN_SURE
    return { value: pick(top.key), conf, state: sure ? 'ok' : 'unsure', plus, score: top.score, alts, box, why: sure ? undefined : '和别的道具分不太开' }
  })
  ms.items = performance.now() - t

  // ---------------------------------------------------------------- 偶像、舞台
  t = performance.now()
  const ii = inferIdol(ctx.catalog, main.map((f) => f.value?.id ?? null), items.map((f) => f.value))
  const idol: Field<string> = ii.idol ? { value: ii.idol, conf: ii.conf, why: ii.why, alts: ii.alts.map((v) => ({ value: v, score: 0 })) } : empty(ii.why ?? '认不出偶像卡')
  let stage: Recognition['fields']['stage'] = { ...empty<StageCandidate>('没给赛季数据，只输出了百分比'), candidates: [] }
  const pv = params.map((p) => p.value), cv = percents.map((p) => p.value)
  if (ctx.seasons && pv.every((v) => v !== null) && cv.every((v) => v !== null)) {
    let cands = inferStage(ctx.seasons, pv as [number, number, number], cv as [number, number, number], ctx.season)
    // 偶像卡的计划和舞台计划对不上的去掉
    const plan = ii.idol ? ctx.catalog.idols[ii.idol]?.plan : undefined
    if (plan) {
      const fit = cands.filter((c) => {
        const st = ctx.seasons!.seasons.find((s) => s.id === c.season)?.stages[c.stage]
        const need = st?.planType.match(/Plan(\d)$/)
        return !need || `PLAN${need[1]}` === plan
      })
      if (fit.length) cands = fit
    }
    if (!cands.length) stage = { ...empty<StageCandidate>(ctx.season ? '这个赛季里没有哪个舞台的得分倍率和截图对得上' : '没有哪个赛季的舞台和截图的得分倍率对得上'), candidates: [] }
    else {
      // 最新赛季优先（seasons 按新到旧排）
      stage = { value: cands[0], conf: cands.length === 1 ? 1 : 0.7, why: cands.length > 1 ? `有 ${cands.length} 个舞台都对得上，取了最新的` : undefined, candidates: cands }
    }
  } else if (ctx.seasons) stage = { ...empty<StageCandidate>('数字没读全，反推不了舞台'), candidates: [] }
  ms.infer = performance.now() - t

  // ---------------------------------------------------------------- 汇总成编成
  const loadout: Partial<ContestLoadout> = {}
  if (pv.every((v) => v !== null)) loadout.params = pv as [number, number, number]
  if (stamina.value !== null) loadout.stamina = stamina.value
  if (pv.every((v) => v !== null) && stamina.value !== null) loadout.src = { main: [pv[0]!, pv[1]!, pv[2]!, stamina.value], sub: [0, 0, 0, 0] }
  loadout.items = items.map((f) => f.value).filter((x): x is string => !!x)
  loadout.main = main.map((f) => f.value).filter((x): x is DeckCard => !!x)
  loadout.sub = sub.map((f) => f.value).filter((x): x is DeckCard => !!x)
  if (idol.value) loadout.idol = idol.value
  if (stage.value) {
    loadout.season = stage.value.season
    loadout.stage = stage.value.stage
    loadout.support = stage.value.supportPermyriad[0] / 100
  }
  ms.total = performance.now() - t0
  return {
    ok: true, loadout,
    fields: { params, stamina, percents, items, main, sub, idol, stage },
    debug: { width: img.width, height: img.height, layout, stats, boxes, ms },
  }
}

/** 一张道具小图对应的几个 id 里挑一个：有「+」挑名字带 + 的；同名的（不同模式各一份）取编号最小的 */
export function pickItemId(cat: Catalog, ids: string[], plus: boolean): string {
  const named = ids.filter((id) => (cat.items[id]?.name ?? '').endsWith('+') === plus)
  const pool = named.length ? named : ids
  return [...pool].sort()[0]
}

/**
 * 一排 = 一个回忆 = 一次培育：里面的卡只能是这名偶像的计划（或通用），偶像固有卡只能是这名偶像自己的。
 * 先看这一排有把握的格子定下计划和偶像，再把每格里违反这两条的候选去掉（top-1 被换掉时写明原因）。
 */
export function applyRowRules(cat: Catalog, row: CardField[]) {
  const owner = new Map<string, string>()
  for (const [id, d] of Object.entries(cat.idols)) if (d.card) owner.set(d.card, id)
  const sure = row.filter((f) => f.value && f.score >= CARD_SURE && (f.state === 'ok' || f.state === 'duplicate'))
  const votes = new Map<string, number>()
  for (const f of sure) {
    const p = cat.cards[f.value!.id]?.plan
    if (p && p !== 'COMMON') votes.set(p, (votes.get(p) ?? 0) + 1)
  }
  const [plan, n] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
  const others = [...votes.values()].reduce((s, v) => s + v, 0) - n
  const rowPlan = plan && n >= 3 && n > others * 2 ? plan : null
  const idols = new Set(sure.map((f) => owner.get(f.value!.id)).filter((x): x is string => !!x))
  const rowIdol = idols.size === 1 ? [...idols][0] : null
  const allowed = (id: string) => {
    const c = cat.cards[id]
    if (rowPlan && c && c.plan !== 'COMMON' && c.plan !== rowPlan) return false
    const o = owner.get(id)
    if (rowIdol && o && o !== rowIdol) return false
    return true
  }
  for (const f of row) {
    if (!f.value || !f.alts?.length || allowed(f.value.id)) continue
    const alt = f.alts.find((a) => allowed(a.value.id) && a.score >= CARD_MIN)
    const was = cat.cards[f.value.id]?.name ?? f.value.id
    if (!alt) {
      f.state = 'unsure'
      f.why = `「${was}」和这一排的计划 / 偶像对不上，但也没有更像的候选`
      continue
    }
    f.value = { ...alt.value, up: f.value.up }
    f.score = alt.score
    f.state = f.state === 'duplicate' ? 'duplicate' : alt.score >= CARD_SURE ? 'ok' : 'unsure'
    f.why = `最像的「${was}」不可能出现在这一排（${rowIdol && owner.get(f.alts[0].value.id) ? '别的偶像的固有卡' : '计划不对'}），换成下一个候选`
    f.conf = Math.min(f.conf, 0.6)
  }
}
