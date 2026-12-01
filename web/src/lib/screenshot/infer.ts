// 由识别结果反推：偶像卡（主排里的固有技能卡 / 固有 P 道具）、舞台和支援加成（三个百分比 + 舞台得分曲线）
import type { Catalog } from '../api'
import { bonusPermils, type ContestSeasons } from '../contest'

/** 偶像卡：catalog 里每张偶像卡有唯一的固有技能卡；主排里谁是固有卡就是谁（第一格最常见）。P 道具第一格是固有道具时互相印证 */
export function inferIdol(cat: Catalog, mainCards: (string | null)[], items: (string | null)[]): { idol: string | null; conf: number; why?: string; alts: string[] } {
  const byCard = new Map<string, string[]>(), byItem = new Map<string, string[]>()
  for (const [id, d] of Object.entries(cat.idols)) {
    if (d.card) byCard.set(d.card, [...(byCard.get(d.card) ?? []), id])
    for (const it of [d.item, d.item_up]) if (it) byItem.set(it, [...(byItem.get(it) ?? []), id])
  }
  const fromCards = mainCards.flatMap((c, i) => (c && byCard.has(c) ? byCard.get(c)!.map((id) => ({ id, i })) : []))
  const fromItems = new Set(items.flatMap((it) => (it && byItem.has(it) ? byItem.get(it)! : [])))
  if (!fromCards.length) {
    if (fromItems.size === 1) return { idol: [...fromItems][0], conf: 0.6, why: '主排没认出固有技能卡，按固有 P 道具推的', alts: [] }
    return { idol: null, conf: 0, why: '主排里没认出任何偶像的固有技能卡', alts: [...fromItems] }
  }
  fromCards.sort((a, b) => a.i - b.i)
  const ids = [...new Set(fromCards.map((x) => x.id))]
  const agree = ids.find((id) => fromItems.has(id))
  const idol = agree ?? ids[0]
  return { idol, conf: agree ? 1 : fromItems.size ? 0.6 : 0.85, why: agree ? undefined : fromItems.size ? '固有技能卡和固有 P 道具对不上' : undefined, alts: ids.filter((x) => x !== idol) }
}

export type StageCandidate = { season: string; stage: number; supportPermyriad: [number, number] }

/**
 * 舞台和支援加成：游戏显示的百分比 = bonusPermils(舞台曲线, 参数, 支援) / 10。
 * 对每个赛季的每个舞台，扫一遍支援加成 0–20%（万分比 0–2000），三个百分比都对上的记下来（连续的一段）。
 * percents 可以是小数（123.4%），按千分比比较
 */
export function inferStage(seasons: ContestSeasons, params: [number, number, number], percents: [number, number, number], onlySeason?: string): StageCandidate[] {
  const want = percents.map((p) => Math.round(p * 10))
  const out: StageCandidate[] = []
  for (const s of seasons.seasons) {
    if (onlySeason && s.id !== onlySeason) continue
    s.stages.forEach((st, i) => {
      if (!st.curve?.length) return
      let lo = -1, hi = -1
      for (let sp = 0; sp <= 2000; sp++) {
        const b = bonusPermils(st.curve, params, sp / 100)
        const ok = !!b && b[0] === want[0] && b[1] === want[1] && b[2] === want[2]
        if (ok) { if (lo < 0) lo = sp; hi = sp } else if (lo >= 0) break
      }
      if (lo >= 0) out.push({ season: s.id, stage: i, supportPermyriad: [lo, hi] })
    })
  }
  return out
}
