// 接口：和 Go 服务器（server/）一一对应
import { spritesBase } from './assetBase'

export const BASE = import.meta.env.BASE_URL // '/'
/** 静态图根地址：线上是 R2（VITE_SPRITES_BASE），没配走同源 /sprites/ */
export const SPRITES = spritesBase(import.meta.env.VITE_SPRITES_BASE, BASE)

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + path.replace(/^\//, ''), { credentials: 'same-origin', ...init })
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`
    try {
      const j = await r.json()
      if (j?.detail) msg = j.detail
    } catch {
      /* 不是 JSON */
    }
    throw new ApiError(r.status, msg)
  }
  return r.json() as Promise<T>
}

export type Ratio = { n: number; geo: number; se: number; win: number }

export type SetInfo = {
  set: string
  problems: number
  seeds: { dev: number; test: number }
  runs: number
  public_seeds: boolean
  template_seeds?: number
  idols?: string[]
  title?: string
  blurb?: string
  owner?: string
  /** official 官方；community 社区（用户自己建、自己传） */
  status?: 'official' | 'community'
  created?: string
  /** 场景分布：exam / stage / round / plan / mechanic / idol → 值 → 题数 */
  scenes?: Record<string, Record<string, number>>
  /** 跑过的算法（不含理论上限） */
  algos?: string[]
  can_edit?: boolean
  /** 核心题单：评测和排行缺省只看这些题、每题前 core_seeds 个牌序（没有时全部题 × 32） */
  core?: string[] | null
  core_seeds?: number
}

export type Engine = { engine?: string; gkms_commit?: string; rules_version?: number; master_version?: string | null }

export type Group = { n: number; mean: number; vs_oracle: Ratio | null; vs_base?: Ratio | null }

/** 审查存档表 6 的表头 mode：internal 内置、self 自报、hosted 托管、player 玩家实战 */
export type Mode = 'internal' | 'self' | 'hosted' | 'player'

/** 算法说明：内置算法由服务器按名字给；外部算法托管 / 评测时可以自己提交 */
export type AlgoDoc = {
  summary: string
  detail?: string[]
  sees?: 'screen' | 'seed'
  links?: { title: string; url: string }[]
  private?: string[]
  source: 'builtin' | 'submitter'
}

export type Row = {
  /** 按核心题单算时核心题的总数（problems 是这一行覆盖了几道）；没按核心题单时没有 */
  core_problems?: number
  /** 最新那次运行；同一算法的多次运行在服务器合成一行，runs 是全部（新的在前，只有一次时没有） */
  run: string
  runs?: string[]
  label: string
  algo: string
  params?: Record<string, unknown>
  mode: Mode
  kind: 'fixed' | 'template'
  by: string
  privileged: boolean
  step_seconds: number | null
  n: number
  problems: number
  seeds_per_problem?: number
  mean: number
  errors: number
  unfinished: number
  over: number
  p50_ms: number
  p95_ms: number
  max_ms: number
  ep_think_s: number
  rescore?: RunInfo['rescore']
  vs_oracle: Ratio | null
  vs_base?: Ratio | null
  groups?: Record<string, Group>
  engine: Engine
  about?: AlgoDoc
  /** 知道牌序的算法（表头 sees_seed、说明 sees=seed 或内置说明看牌序，服务器 seesSeedInfo 算）：排行按「只看画面 / 看牌序」双赛道展示 */
  sees_seed?: boolean
  /** 评测机在固定的一台 Mac 上跑的提交：耗时互相可比 */
  fixed_machine?: boolean
  machine?: string
  /** 提交人（评测机的运行由管理员上传，by 是管理员） */
  author?: string
  /** 算法家族：同一算法的各个版本 / 不同人跑的结果（服务器按标签或上传时写的 family 归类） */
  family?: string
  /** 家族显示名（有人起过名才有；没有就显示 family） */
  family_name?: string
}

export type EpisodeSummary = {
  id: string
  name?: string
  fixed_id?: string
  seed_index: number
  exam_sha?: string
  score: number
  finished: boolean
  decisions: number
  secs: number
  over_steps: number
  err?: string
  at?: string
  route?: string
  tags?: Record<string, string>
  types?: number[]
}

export type RunInfo = {
  run: string
  label: string
  set: string
  kind: 'fixed' | 'template'
  algo: string
  params?: Record<string, unknown>
  budget?: number
  seconds?: number
  step_seconds?: number
  rules?: number
  machine?: string
  mode: Mode
  by?: string
  privileged?: boolean
  claimed_mode?: string
  claimed_by?: string
  engine: Engine
  /** 换规则重算（gkbench.rerules）：旧规则下的路线在新裁判上重打；走不通的局后半由补完算法打完 */
  rescore?: { from_run: string; from_rules?: number; replayed: number; diverged: number; fallback: 'greedy' | 'search' }
  started?: string
  uploaded?: string
  finished?: string
  verified?: { accepted: number; rejected?: number }
  seeds_per_problem?: number
  template_seeds?: string
  episodes: EpisodeSummary[]
  mean_score?: number
  about?: AlgoDoc
}

export type Card = { id: string; u?: number; c?: [string, number][]; g?: string[]; p?: number }

export type Obs = {
  v: string
  i: number
  exam: { produce: string; step: string; plan: number; idol: string; turn: number; limit: number; types: number[]; permil: number[]; crit: number[] }
  num: { score: number; stamina: number; max_stamina: number; block: number; playable: number; plays: number }
  stance: [string | null, number]
  status: [string, number, number][]
  ench: [string, number, number][]
  hand: Card[]
  deck: Card[]
  grave: Card[]
  hold: Card[]
  lost: Card[]
  played: Card[]
  drinks: string[]
  legal: (string | number)[][]
}

export type Step = {
  i: number
  turn: number
  token: string
  obs: Obs | null
  action: (string | number)[]
  algo_meta: Record<string, unknown> | null
  step_ms: number
  cpu_ms?: number | null
  client_ms?: number | null
  worlds?: number
  over: boolean
  result: {
    after: Record<string, number | string | null>
    delta: Record<string, number>
    hand_before: string[]
    hand_after: string[]
    events: Record<string, unknown>[]
  }
}

export type Episode = {
  id: string
  name?: string
  family?: string
  fixed_id?: string
  set: string
  tags: Record<string, string>
  seed_index: number
  seed_label?: string
  seed_split?: string
  exam_sha?: string
  exam?: number
  meta: { produce_id?: string; step_type?: string; plan_type?: number; limit_turn?: number; criteria?: Record<string, number>; score_cap?: number; rival_scores?: number[]; round_label?: string }
  route: string
  steps: Step[]
  final: { score: number; finished: boolean; decisions: number; turns: number; secs: number; wall_s: number | null; over_steps: number; begin_s?: number }
  err: string | null
  at?: string
  run: string
}

export type Job = { job: string; run: string; status: 'queued' | 'running' | 'done' | 'rejected' | 'error'; done: number; total: number; accepted: number; rejected: { id: string; seed_index?: number; answer?: number; reason: string }[]; error?: string }

/** 卡的定制（カスタマイズ）：每张卡有自己的几个方向，每个方向 1～3 档（pp 是这一档花的 P 点，text 是到这一档为止的效果），一张卡总共能定制 max 次 */
export type CardCustom = { max: number; dirs: { id: string; levels: { pp: number; text: string }[] }[] }
/** own：专属（偶像卡 id，或 "char:" + 角色 id）；src "support"：支援卡带来的卡；ev：评价值（每档） */
export type CatalogCard = { name: string; rarity: string; plan: string; category: string; asset?: string; up: Record<string, { name: string; text: string; stamina?: number; force_stamina?: number; ev?: number; /** 不可重复（主数据 noDeckDuplication） */ nodup?: boolean }>; custom?: CardCustom; unlock?: number; own?: string; src?: string; /** 换卡：原来那张的编号（到了 unlock 那个 P 等级可以换成这张） */ from?: string }
/** unlock：解锁 P 等级（技能卡、饮料才有；没有 = 不靠等级解锁）；scen：回忆能力属于哪些剧本（FIRST_STAR 初、NEXT_IDOL_AUDITION、HATSUBOSHI_IDOL_FESTIVAL，主数据没标的没有） */
export type CatalogThing = { name: string; rarity?: string; plan?: string; text?: string; asset?: string; unlock?: number; scen?: string[] }
/** 特训 / 才能开花的一个阶段：这一阶段新加的量（p 三维、g 成长率千分比、st 体力），card / card2 固有技能卡强化，item 固有 P 道具换成 item_up，
 * illust 卡面换成特训后，skills 这一阶段得到或升级的能力（同一 k 在后面阶段出现 = 升级，取代前面的），other 目录还不认识的效果类型 */
export type IdolStage = { p?: [number, number, number]; g?: [number, number, number]; st?: number; card?: boolean; card2?: boolean; item?: boolean; illust?: boolean; skills?: { k: string; text: string }[]; other?: string[] }
/** 偶像卡：流派（style，如 EXAM_PARAMETER_BUFF）、初始 Vo/Da/Vi、成长率（千分比）、初始体力（都是特训 0、才能开花 0 的原值）、固有技能卡和 P 道具（item_up 是才能开花换过之后的）；
 * limit[i] 特训 i+1 阶段、potential[i] 才能开花 i+1 阶段（旧目录没有） */
export type CatalogIdol = {
  name: string
  rarity?: string
  plan?: string
  style?: string
  params?: [number, number, number]
  growth?: [number, number, number]
  stamina?: number
  card?: string
  /** 第二张固有技能卡（较新的偶像卡才有） */
  card2?: string
  item?: string
  item_up?: string
  /** 角色（characterId） */
  chara?: string
  /** 实装顺序，越大越新（主数据 order 换算，不同稀有度之间也能比） */
  rel?: number
  /** 实装日期（日本时间）；初始卡等主数据没写的没有 */
  date?: string
  limit?: IdolStage[]
  potential?: IdolStage[]
}
export type Catalog = {
  cards: Record<string, CatalogCard>
  drinks: Record<string, CatalogThing>
  items: Record<string, CatalogThing>
  enchants: Record<string, CatalogThing>
  idols: Record<string, CatalogIdol>
  /** 回忆（memory_ability_ids）→ 效果文字 */
  memories?: Record<string, CatalogThing>
  /** 有偶像卡的角色，按游戏里的顺序（名字跟着目录语言） */
  charas?: { id: string; name: string }[]
}

/** /api/sets/{set}/problems 的一项：题模板（审查存档原样）+ 便于展示的字段 + 自测牌序的公开信息 */
export type Problem = {
  id: string
  name: string
  family: string
  tags: Record<string, string>
  archive: Record<string, unknown>
  seeds: { index: number; split: string; label: string; exam_sha?: string; fixed_id?: string }[]
  scene?: Scene
  /** 在集合的核心题单里 */
  core?: boolean
}

/** 一道题的场景（服务器从编成和 meta 自动算） */
export type Scene = { kind?: string; by?: string; source?: string; exam?: string; stage?: string; round?: string; plan?: string; mechanic?: string; idol?: string; turns?: number; deck?: number; items?: string[]; drinks?: string[] }

/** 游戏官方 AI 的算法名（gkbench/algos/official_ai.py）：看牌序，但也留在「只看画面」榜里当参照 */
export const OFFICIAL_AI = 'external:official-ai'

/** 知道牌序的算法：表头 sees_seed，或算法说明里写了 sees=seed（从画面反推种子的也算）。
 *  排行拆成「只看画面 / 看牌序」双赛道，分母两边都显示；游戏官方 AI 在「只看画面」榜里留作参照，也会出现在「看牌序」榜 */
export function seesSeed(r: { sees_seed?: boolean | null; sees?: string | null; algo?: unknown }): boolean {
  return !!r.sees_seed || r.sees === 'seed'
}

/** 属于「只看画面」赛道（含游戏官方 AI 参照） */
export function inScreenTrack(r: { sees_seed?: boolean | null; sees?: string | null; algo?: unknown }): boolean {
  return !seesSeed(r) || r.algo === OFFICIAL_AI
}
