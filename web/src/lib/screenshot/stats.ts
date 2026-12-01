// 右上角数字区：四个大数字（Vo / Da / Vi / 体力，深灰字）和三个百分比胶囊（粉 / 蓝 / 橙底）。
// 在 locate 给的大框里按行找深灰字：每行最左边那团是数字；同一行右边有颜色的胶囊是百分比。
// 比较模式（编成变更画面）数字和胶囊中间还夹着彩色的 +151 / -117：它们没有胶囊的底色，按「整列都是彩色」区分开。
import { chroma, clampBox, luminance, type Box, type Img } from './image'

export type StatLine = { value: Box; pill?: Box }
export type StatsLayout = { lines: StatLine[]; textH: number; reason?: string }

type Span = { a: number; b: number }

function spans(flags: ArrayLike<number>, minVal: number, maxGap: number): Span[] {
  const out: Span[] = []
  let i = 0
  while (i < flags.length) {
    while (i < flags.length && flags[i] < minVal) i++
    if (i >= flags.length) break
    const a = i
    while (i < flags.length && flags[i] >= minVal) i++
    const last = out[out.length - 1]
    if (last && a - last.b <= maxGap) last.b = i
    else out.push({ a, b: i })
  }
  return out
}

export function findStats(img: Img, region: Box, pitch: number): StatsLayout {
  const R = clampBox(region, img)
  if (R.w < pitch || R.h < pitch * 0.5) return { lines: [], textH: 0, reason: '数字区在图外' }
  const W = img.width
  const L = luminance(img), C = chroma(img)
  const dark = (x: number, y: number) => { const p = y * W + x; return L[p] < 115 && C[p] < 60 }
  // 1. 行：深灰像素的横向投影。只数左边一段（数字从这里开始），免得右边的滚动条、窗口边框把所有行连成一片
  const rowCount = new Float32Array(R.h)
  const projW = Math.min(R.w, Math.round(pitch * 1.6))
  for (let y = 0; y < R.h; y++) for (let x = 0; x < projW; x++) if (dark(R.x + x, R.y + y)) rowCount[y]++
  const minH = pitch * 0.17, maxH = pitch * 0.5
  const rows = spans(rowCount, 1, Math.max(1, Math.round(pitch * 0.02))).filter((s) => s.b - s.a >= minH && s.b - s.a <= maxH)
  // 2. 每行最左边那团深灰字
  const cand: (StatLine & { y: number; h: number })[] = []
  for (const r of rows) {
    const h = r.b - r.a
    const colCount = new Float32Array(R.w)
    for (let y = r.a; y < r.b; y++) for (let x = 0; x < R.w; x++) if (dark(R.x + x, R.y + y)) colCount[x]++
    const groups = spans(colCount, 1, Math.round(h * 0.45))
    if (!groups.length) continue
    const g = groups[0]
    // 数字串宽度：1 位（体力最少两位，但留余地）到 5 位
    if (g.b - g.a < h * 0.35 || g.b - g.a > h * 4.5) continue
    // 数字列起点应该在数字区左边一带
    if (g.a > pitch * 1.6) continue
    const pad = Math.round(h * 0.25)
    const value: Box = { x: R.x + g.a - pad, y: R.y + r.a - pad, w: g.b - g.a + 2 * pad, h: h + 2 * pad }
    cand.push({ value, y: R.y + r.a, h })
  }
  // 3. 取最下面 4 行（上面可能有注释小字、标题等）且行高相近
  if (cand.length < 4) return { lines: cand.map(({ value }) => ({ value })), textH: 0, reason: `只找到 ${cand.length} 行数字` }
  let pick = cand.slice(-4)
  // 行距应该差不多均匀；不均匀时从所有 4 行组合里挑最均匀的
  const spread = (ls: typeof cand) => {
    const d = [ls[1].y - ls[0].y, ls[2].y - ls[1].y, ls[3].y - ls[2].y]
    return Math.max(...d) / Math.min(...d)
  }
  if (spread(pick) > 1.25 && cand.length > 4) {
    let best = pick, bs = spread(pick)
    for (let a = 0; a < cand.length; a++) for (let b = a + 1; b < cand.length; b++) for (let c = b + 1; c < cand.length; c++) for (let d = c + 1; d < cand.length; d++) {
      const ls = [cand[a], cand[b], cand[c], cand[d]], s = spread(ls)
      if (s < bs - 0.05) { bs = s; best = ls }
    }
    pick = best
  }
  const textH = pick.reduce((s, l) => s + l.h, 0) / 4
  // 4. 前三行右边的胶囊：整列（行高范围内）都是彩色的那一段，取最右边一段
  const lines: StatLine[] = pick.map((l, i) => {
    if (i === 3) return { value: l.value }
    const y0 = Math.max(0, Math.round(l.y - l.h * 0.3)), y1 = Math.min(img.height, Math.round(l.y + l.h * 1.3))
    const x0 = Math.round(l.value.x + l.value.w), x1 = Math.min(W, R.x + R.w + Math.round(pitch))
    const col = new Float32Array(Math.max(0, x1 - x0))
    for (let x = x0; x < x1; x++) {
      let n = 0
      for (let y = y0; y < y1; y++) { const p = y * W + x; if (C[p] >= 18 && L[p] > 90) n++ }
      col[x - x0] = n / (y1 - y0)
    }
    const segs = spans(col, 0.55, Math.round(l.h * 0.15)).filter((s) => s.b - s.a >= l.h * 1.5)
    if (!segs.length) return { value: l.value }
    const s = segs[segs.length - 1]
    // 竖直范围：这段里彩色像素的上下界
    let top = y1, bot = y0
    for (let y = y0; y < y1; y++) {
      let n = 0
      for (let x = x0 + s.a; x < x0 + s.b; x++) { const p = y * W + x; if (C[p] >= 18 && L[p] > 90) n++ }
      if (n > (s.b - s.a) * 0.5) { top = Math.min(top, y); bot = Math.max(bot, y + 1) }
    }
    if (bot <= top) { top = y0; bot = y1 }
    return { value: l.value, pill: { x: x0 + s.a, y: top, w: s.b - s.a, h: bot - top } }
  })
  return { lines, textH }
}
