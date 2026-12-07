// 竞技场模拟器的本机草稿：每个赛季的每个舞台各存一份编成，切舞台只换当前舞台，不把编成带过去（12-07 用户）。
// 纯逻辑，不碰 localStorage，方便测（tests/contestDrafts.test.ts）；空编成怎么生成、怎么清洗由调用方给
import type { ContestLoadout } from './contest'

export type StageRef = { season: string; stage: number }
export type Drafts = { active: StageRef; drafts: Record<string, ContestLoadout> }

export const draftKey = (season: string, stage: number) => `${season}:${stage}`
const keyOf = (r: StageRef) => draftKey(r.season, r.stage)

/** 选了偶像、P 道具或技能卡才算配过（数值改没改不看） */
export const hasContent = (l: ContestLoadout) => !!l.idol || l.items.length > 0 || l.main.length > 0 || l.sub.length > 0

/** 当前舞台的编成；这个舞台还没配过就是 blank 给的空编成 */
export const activeDraft = (d: Drafts, blank: (season: string, stage: number) => ContestLoadout) =>
  d.drafts[keyOf(d.active)] ?? blank(d.active.season, d.active.stage)

/** 切到某个舞台（编成不动） */
export const switchStage = (d: Drafts, season: string, stage: number): Drafts => ({ ...d, active: { season, stage } })

/** 写一份编成：按它自己的赛季和舞台存，并切到那个舞台 */
export const putDraft = (d: Drafts, l: ContestLoadout): Drafts => ({
  active: { season: l.season, stage: l.stage },
  drafts: { ...d.drafts, [draftKey(l.season, l.stage)]: l },
})

/** 把 from 那个舞台的编成挪成 l（l 带着新的舞台）：原舞台清空，目标舞台被替换 */
export function moveDraft(d: Drafts, from: string, l: ContestLoadout): Drafts {
  const rest = { ...d.drafts }
  delete rest[from]
  return putDraft({ ...d, drafts: rest }, l)
}

/** 读本机存的：新格式 {v:2, active, drafts}；旧格式是一份编成，放到它自己的舞台。读不出来就是 fallbackSeason 的舞台 1、没有编成 */
export function readDrafts(raw: string | null, sanitize: (x: unknown) => ContestLoadout | null, fallbackSeason: string): Drafts {
  const empty: Drafts = { active: { season: fallbackSeason, stage: 0 }, drafts: {} }
  let v: unknown
  try { v = JSON.parse(raw ?? 'null') } catch { return empty }
  if (!v || typeof v !== 'object') return empty
  const o = v as { v?: unknown; active?: { season?: unknown; stage?: unknown }; drafts?: unknown }
  if (o.v !== 2) {
    const l = sanitize(v)
    return l ? putDraft(empty, l) : empty
  }
  if (!o.drafts || typeof o.drafts !== 'object' || Array.isArray(o.drafts)) return empty
  const drafts: Record<string, ContestLoadout> = {}
  for (const x of Object.values(o.drafts as Record<string, unknown>)) {
    const l = sanitize(x)
    if (l) drafts[draftKey(l.season, l.stage)] = l
  }
  const a = o.active
  const active = typeof a?.season === 'string' && typeof a.stage === 'number' && a.stage >= 0 && a.stage <= 2
    ? { season: a.season, stage: Math.trunc(a.stage) } : empty.active
  return { active, drafts }
}

/** 存本机用的字符串；keep 为 false 的（没动过的空编成）不存 */
export function writeDrafts(d: Drafts, keep: (l: ContestLoadout) => boolean) {
  return JSON.stringify({ v: 2, active: d.active, drafts: Object.fromEntries(Object.entries(d.drafts).filter(([, l]) => keep(l))) })
}
