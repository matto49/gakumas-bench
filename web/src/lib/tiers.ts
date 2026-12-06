import { BASE } from './api'

/** 强度榜（gkbench.tierboard.v1）：gkbench/tierboard.py 从「六维强度榜」数据包导入，GET api/tiers/<id> */

export type Dim = 'ceiling' | 'practice' | 'stability' | 'card_dep' | 'formation' | 'play'
export type Tier = 'S' | 'A' | 'B' | 'C' | 'D'
export type Quant = { p10: number; p50: number; p90: number; mean: number }

export type Battle = {
  label: string
  best_drinks?: string[]
  best: Quant
  own: Quant
  gain?: number
  hist?: { edges: number[]; best: number[]; own: number[] }
  templates?: number
  play?: { budget: number; mean: number; keeps: number }
}

export type DeckRow = { id: string; name: string; kind: string; upgrade: number; customized: boolean; w: number; in_best: number; copies_best: number; adoption: number }
export type KeyCard = { id: string | null; name: string; kind: string; customized: boolean; w: number; se: number; gain: number }
type Stat = { min: number; max: number; mean: number }

export type TierCard = {
  id: string
  name: string
  character: string
  character_id: string
  rarity: string
  plan_label: string
  style_label: string
  rank: number
  total: number
  ratio: number
  tier: Tier
  rank_interval: [number, number]
  tier_share: Partial<Record<Tier, number>>
  first_share?: number | null
  score: Record<Dim, number>
  raw: Record<Dim, number>
  sim: { templates: number; spike: number; human: number; luck: number }
  low_confidence: boolean
  confident: boolean
  model: { held_spearman: number; r2_cv: number; train_games: number; vocabulary: number }
  counts: { templates: number; records: number; games: number }
  real: { n: number; median: number; p90?: number; max: number; score_first?: number; score_median?: number; potential?: Record<string, number>; rank?: number; tier?: Tier }
  deck: { arm: string; arm_label: string; measured: Record<'vbest' | 'local', { mean: number; ci95: [number, number]; pairs: number }>; rows: DeckRow[] }
  key_cards: { top: KeyCard[]; bottom: KeyCard[] }
  battles: { mid1: Battle; final: Battle; total: Battle }
  records: { best: number; own: number; recorded: number }[]
  usage: {
    n: number
    supports: { id: string; share: number }[]
    items: { id: string; share: number }[]
    deck_size: [number, number] | null
    support_limit: number | null
    params: Record<'vocal' | 'dance' | 'visual', Stat>
    growth: Record<'vocal' | 'dance' | 'visual', number>
    stamina: number
  } | null
}

/** v2（本站自跑，gkbench.tierboard.v2）：实战 / 上限按 H.I.F 评价分；没有 deck_value 模型 */
export type Reach = { both: number; mid1: number; final: number }
export type BattleV2 = { label: string; best_drinks?: string[]; sim_drinks?: string[]; own: Quant; best: Quant; hist: { edges: number[]; own: number[]; best: number[] }; templates: number }
export type TierCardV2 = Omit<TierCard, 'deck' | 'key_cards' | 'battles' | 'records' | 'usage' | 'model' | 'sim' | 'confident' | 'real'> & {
  z: number
  may_cross: boolean
  sim: { templates: number; human: number }
  real: { n: number; median: number; max: number; eval_mean: number; score_first: number | null; score_median: number | null }
  reach: { own: Reach; best: Reach }
  key_cards: { top: { id: string; retention: number }[]; bottom: [] }
  key2: { ids: string[]; retention: number }
  deck: { rows: { id: string; upgrade: number; in_best: number; copies_best: number; adoption: number }[]; n?: number }
  battles: { mid1: BattleV2; final: BattleV2; total: BattleV2 }
  usage: { n: number; supports: { id: string; share: number }[]; items: { id: string; share: number }[]; params: Record<'vocal' | 'dance' | 'visual', Stat>; stamina: number; deck_size: [number, number] }
}

export type TierBoard = {
  format: 'gkbench.tierboard.v1' | 'gkbench.tierboard.v2'
  id: string
  title: string
  scenario: string
  class: string
  source: { author?: string; video?: string; date?: string }
  weights: Record<Dim, number>
  tier_bars: number[]
  class_best: { ceiling: number; practice: number }
  counts: { cards: number; records: number; templates: number; games: number; sim_games: number }
  dims: Dim[]
  supports: Record<string, { name: string; zh?: string | null; asset?: string; rarity?: string }>
  names?: TierNames
  cards: TierCard[]
  /** v2：以本流派平均分为中心划档（总分的 z 值过 lines 依次为 S / A / B / C，其余 D）；cross：重采样留档比例低于它算可能跨档 */
  tiering?: { kind: 'z'; lines: number[]; mean: number; sd: number; cross: number }
  /** v2：评价分口径（打满线、超过后每 1 万分记几点） */
  eval?: { full: [number, number]; tail_per_10k: number; floor?: [number, number]; floor_per_10k?: [number, number] }
  dim_help?: Partial<Record<Dim, [string, string]>>
  /** v2：流派还没跑完时，已完成 / 总张数（档位和名次暂不可信） */
  partial?: { done: number; total: number }
}
/** styles：按培育计划合并的榜里有哪几个流派（12-06 起；卡上的 style_label 是各自的流派） */
export type TierBoardV2 = Omit<TierBoard, 'cards'> & { format: 'gkbench.tierboard.v2'; cards: TierCardV2[]; tiering: NonNullable<TierBoard['tiering']>; styles?: string[] }
export const isV2 = (b: TierBoard | TierBoardV2): b is TierBoardV2 => b.format === 'gkbench.tierboard.v2'

export type TierIndex = { boards: { id: string; title: string; scenario: string; class: string; source: TierBoard['source']; cards: number; top: string[]; format?: TierBoard['format']; partial?: { done: number; total: number } }[] }

/** index 读不到时的缺省榜 */
export const DEFAULT_BOARD = 'hif-sense-202612'

/** 流派的固定顺序：感性 好调 / 集中，理性 好印象 / 干劲，非凡 强气 / 全力 */
export const STYLE_ORDER = ['好调', '集中', '好印象', '干劲', '强气', '全力']
export const PLAN_ORDER = ['感性', '理性', '非凡']
/** 榜单切换的顺序：先按培育计划，同一计划里按流派（class 是「感性」或旧的「感性 · 好调」） */
export const boardOrder = (klass: string) => {
  const p = PLAN_ORDER.findIndex((x) => klass.startsWith(x)), s = STYLE_ORDER.findIndex((x) => klass.includes(x))
  return (p < 0 ? 9 : p) * 10 + (s < 0 ? 0 : s + 1)
}

/** 12-06 按培育计划合并（群友：集中、好调拆开排没有意义）之前的流派榜编号 → [计划榜, 流派]：旧链接跳到计划榜并带上流派筛选 */
export const MERGED_BOARDS: Record<string, [string, string]> = {
  'hif-parameter-buff-202612': ['hif-sense-202612', '好调'], 'hif-lesson-buff-202612': ['hif-sense-202612', '集中'],
  'hif-review-202612': ['hif-logic-202612', '好印象'], 'hif-aggressive-202612': ['hif-logic-202612', '干劲'],
  'hif-concentration-202612': ['hif-anomaly-202612', '强气'], 'hif-full-power-202612': ['hif-anomaly-202612', '全力'],
}

export const DIM_LABEL: Record<Dim, string> = {
  ceiling: '上限',
  practice: '实战',
  stability: '稳定',
  card_dep: '抗卡依赖',
  formation: '编成宽容',
  play: '操作容错',
}

/** 六维各自量的是什么（参考视频「六个维度怎么算」那一页） */
export const DIM_HELP: Record<Dim, [string, string]> = {
  ceiling: ['最好的牌组配上最优饮料，能打到多高', '最优牌组的本戦总分均值，本类最高记 100'],
  practice: ['玩家自己的牌组和饮料，正常能打多少', '每份编成模拟的期望成绩取中位，本类最高记 100'],
  stability: ['运气不好的那几把，还剩多少分', '同一编成换牌序，较差一成 ÷ 中位'],
  card_dep: ['少了最关键的 2 张卡，还剩多少分', '换掉贡献最大的 2 张卡后的保持率'],
  formation: ['编成练得一般，和练得好差多少', '各编成期望成绩的较差一成 ÷ 较好一成'],
  play: ['出牌想得浅一些，还剩多少分', '思考量降到约十二分之一后的保持率'],
}

export const TIER_STYLE: Record<Tier, string> = {
  S: 'bg-[oklch(0.76_0.16_75)] text-ink',
  A: 'bg-[oklch(0.62_0.17_35)] text-white',
  B: 'bg-[oklch(0.55_0.15_252)] text-white',
  C: 'bg-[oklch(0.55_0.1_180)] text-white',
  D: 'bg-[oklch(0.58_0.02_260)] text-white',
}

/** 档位线。v1：第一名的 95 / 85 / 75 / 65%；v2：本流派平均分 ± 几个标准差 */
export function tierLine(board: TierBoard | TierBoardV2, t: Tier) {
  const i = ['S', 'A', 'B', 'C'].indexOf(t)
  if (board.tiering) {
    const { lines, mean, sd } = board.tiering
    const fmt = (z: number) => (mean + z * sd).toFixed(1)
    return i < 0 ? `< ${fmt(lines[lines.length - 1])}` : `≥ ${fmt(lines[i])}`
  }
  return i < 0 ? `< ${Math.round(board.tier_bars[board.tier_bars.length - 1] * 100)}%` : `≥ ${Math.round(board.tier_bars[i] * 100)}%`
}

/** 档位规则的一句话说明 */
export function tierRule(board: TierBoard | TierBoardV2) {
  if (board.tiering) {
    const { mean, sd } = board.tiering
    return `档位以本榜所有卡的平均分（${mean.toFixed(1)}）为中心：高出 1.5 个标准差（σ = ${sd.toFixed(1)}）为 S，高出 0.5σ 为 A，±0.5σ 以内为 B，低 0.5～1σ 为 C，再低为 D`
  }
  return '档位 = 六维总分 ÷ 第一名'
}

/** 重采样时落在本档的比例不够：可能跨档。v1 按 95%，v2 按榜里给的线（70%） */
export const mayCross = (c: TierCard | TierCardV2, board?: TierBoard | TierBoardV2) =>
  'may_cross' in c ? c.may_cross : (c.tier_share[c.tier] ?? 0) < (board?.tiering?.cross ?? 0.95)

export const dimHelp = (board: TierBoard | TierBoardV2, d: Dim): [string, string] => board.dim_help?.[d] ?? DIM_HELP[d]

/** 百分比：0.448 → 45% */
export const pct = (x: number) => `${Math.round(x * 100)}%`

export const supportThumbUrl = (id: string) => `${BASE}sprites/support-${id}.webp`

/** 本戦分数：412 万 */
export const wan = (n: number, digits = 0) => `${(n / 10000).toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits })} 万`

/** 榜里带的日文和中文名（tierboard.py 的 names）。技能卡按强化档存一串 */
export type BiName = { ja?: string; zh?: string }
export type TierNames = {
  idols: Record<string, BiName>
  cards: Record<string, { ja?: string[]; zh?: string[] }>
  items: Record<string, BiName>
  drinks: Record<string, BiName>
  supports: Record<string, BiName>
}

/** 主名跟着「日 / 中」开关，另一种语言做对照；两种一样或缺一种时 sub 为空 */
export type Pair = { main: string; sub?: string }
export function pairOf(n: BiName | undefined, lang: 'ja' | 'zh', fallback: string): Pair {
  const main = (lang === 'zh' ? n?.zh ?? n?.ja : n?.ja ?? n?.zh) ?? fallback
  const other = lang === 'zh' ? n?.ja : n?.zh
  return { main, sub: other && other !== main ? other : undefined }
}

/** 「【卡名】人名」拆成卡名和人名 */
export function splitIdol(full: string) {
  return full.includes('】') ? { name: full.slice(1, full.indexOf('】')), character: full.slice(full.indexOf('】') + 1) } : { name: full, character: '' }
}

/** 玩家评级（server/tiervotes.go）：GET api/tiers/<榜>/votes。每人每卡一票 S–D，平均分 S=5…D=1 */
export type TierVoteSummary = { n: number; mean: number; dist: Partial<Record<Tier, number>> }
export type TierVotes = { cards: Record<string, TierVoteSummary>; mine: Record<string, Tier>; comments?: Record<string, number> }
/** 玩家评论（server/tiercomments.go）：GET api/tiers/<榜>/comments/<卡>，新的在前 */
export type TierComment = { id: string; user: string; name?: string; avatar?: string; text: string; created: string; edited?: string; tier?: Tier; can_delete?: boolean }
/** 票数到这个数才给出「玩家评级」的档位，之前只写票数 */
export const VOTE_MIN = 5
/** 平均分折回档位：≥4.5 S、≥3.5 A、≥2.5 B、≥1.5 C，其余 D */
export function voteTier(mean: number): Tier {
  return mean >= 4.5 ? 'S' : mean >= 3.5 ? 'A' : mean >= 2.5 ? 'B' : mean >= 1.5 ? 'C' : 'D'
}
