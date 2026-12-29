// 竞技场编成的统合码 GKMSCode（Gkmscode 开头，和 GKMS 网站通用）：页面编成 ⇄ 码里的编成、结果分享附带的几个数字。
// 编码、解码在服务器上（api/contest/code，字典约 30 KB × 4 版，不进首屏）；这里只做换算，不碰网络，方便测（tests/contestCode.test.ts）
import type { ContestLoadout, SharedResult } from './contest'
import type { DeckCard } from './assist'

type CodeCard = [string, number, Record<string, number>] | null
/** 码里的编成。只有最终的三维和体力，不带编成名，也不分主、副回忆各自的数值；mode '%'：填的是得分百分比（GKMS 网站才有），params 照样带着 */
export type CodeDoc = {
  v: 1; season: string | null; stage: number; mode: '#' | '%'; support: number; params: number[]; pct?: number[]; stamina: number
  idol: string | null; items: (string | null)[]; main: CodeCard[]; sub: CodeCard[]
}

/** 一段文字里的统合码（整段是码、链接里带着 ?c= / ?r= / #c= 都行）；没有回 null */
export function findCode(text: string): string | null {
  let t = text
  try { t = decodeURIComponent(text) } catch { /* 有 % 但不是转义：照原样找 */ }
  return t.match(/Gkmscode[A-Za-z0-9_-]+(?:\.[^\s.&#?]+\.[A-Za-z0-9_-]{6})?/)?.[0] ?? null
}

const whole = (x: number) => Math.max(0, Math.round(Number.isFinite(x) ? x : 0))
/** 空位补成 null：P 道具 4 格、技能卡一排 6 格，和 GKMS 网站写出来的一样，同一份编成两边的码相同 */
const pad = <T,>(xs: T[], n: number): (T | null)[] => [...xs.slice(0, n), ...Array<null>(Math.max(0, n - xs.length)).fill(null)]
const card = (c: DeckCard): CodeCard => [c.id, c.up, Object.fromEntries(c.cz.filter(([, n]) => n > 0))]

export function toCodeDoc(l: ContestLoadout): CodeDoc {
  return {
    v: 1, season: l.season || null, stage: l.stage, mode: '#', support: whole(l.support * 100) / 100, params: l.params.map(whole), stamina: whole(l.stamina),
    idol: l.idol || null, items: pad(l.items, 4), main: pad(l.main.map(card), 6), sub: pad(l.sub.map(card), 6),
  }
}

/** 码里的编成 → 页面编成的字段（再由 contest.ts 的 sanitizeLoadout 逐个过一遍） */
export function fromCodeDoc(d: CodeDoc) {
  const cards = (xs: unknown) => (Array.isArray(xs) ? xs : []).flatMap((c) =>
    Array.isArray(c) && typeof c[0] === 'string' ? [{ id: c[0], up: c[1], cz: Object.entries((c[2] ?? {}) as Record<string, number>) }] : [])
  return {
    name: '', season: d.season ?? '', stage: d.stage, idol: d.idol ?? '', params: d.params, stamina: d.stamina, support: d.support,
    items: (Array.isArray(d.items) ? d.items : []).filter((x) => typeof x === 'string'), main: cards(d.main), sub: cards(d.sub),
  }
}

/** 数据版本的记号：分享时和现在是不是同一版，只要能比，不用带整串 */
export function pkgTag(pkg: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < pkg.length; i++) h = Math.imul(h ^ pkg.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(36)
}

const STATS = ['n', 'min', 'p10', 'median', 'mean', 'p90', 'max'] as const
/** 结果分享附带的数字，写在码的备注里（R-局数-各个统计-数据版本，三十六进制）；校验连它一起算，抄错会认出来 */
export const resultNote = (x: Pick<SharedResult, 'runs' | 'stats' | 'pkg'>) =>
  ['R', ...[x.runs, ...STATS.map((k) => x.stats[k])].map((v) => whole(v).toString(36)), pkgTag(x.pkg)].join('-')

export function readResultNote(note: string | null): Pick<SharedResult, 'runs' | 'stats' | 'pkg'> | null {
  const p = (note ?? '').split('-')
  if (p[0] !== 'R' || p.length !== STATS.length + 3 || p.slice(1).some((x) => !/^[0-9a-z]{1,10}$/.test(x))) return null
  const v = p.slice(1, -1).map((x) => parseInt(x, 36))
  const stats = Object.fromEntries(STATS.map((k, i) => [k, v[i + 1]])) as SharedResult['stats']
  return { runs: Math.max(10, Math.min(10000, v[0])), stats, pkg: p[p.length - 1] }
}
