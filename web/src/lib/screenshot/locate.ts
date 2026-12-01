// 定位：在「ユニット編成」点开「詳細」后的截图里找技能卡两排、P 道具一排和右上角的数字区。
// 不用绝对坐标。技能卡和 P 道具都是带深灰描边（偏蓝的灰，约 (83, 91, 110)）的圆角方块，横着等距排一排：
//   1. 逐行找「一串等长、等间距的描边段」——这是一排图标的上沿或下沿；
//   2. 相邻行聚成带，在带的上方 / 下方约一个边长处找另一条边，得到图标的上下沿；再在中间几行找左右竖边，得到边长；
//   3. 主排 = 最上面那条有 5–6 格的排，下方约 1.06 间距、右移约 1.4 间距的是副排；P 道具在主排上方，边长约 0.68 间距。
// 数字区不在这里细分（见 stats.ts），只按主排的比例给出一个大框。
import { chroma, luminance, median, type Box, type Img } from './image'

export type Row = {
  boxes: Box[]
  /** 每格的来历：found = 这一格的描边在图里找到了；predicted = 按同排的网格推算（被遮挡、空格、或在图外） */
  slot: ('found' | 'predicted')[]
}

export type Layout = {
  /** 技能卡格子边长（像素）和间距（相邻格子左边缘之差） */
  size: number
  pitch: number
  main: Row
  sub: Row
  items: Row
  /** 右上角数字区：Vo / Da / Vi / 体力 的大数字和三个百分比都在这里面 */
  stats: Box
  /** 副排、P 道具排是在图里找到的，还是按主排推的 */
  how: { sub: 'found' | 'predicted'; items: 'found' | 'predicted' }
}

type Run = { a: number; b: number }
type RowHit = { y: number; runs: Run[]; pitch: number; len: number }
type Band = { y0: number; y1: number; best: RowHit; rows: number }

/** 1 = 像描边的像素：较暗、颜色淡 */
export function outlineMask(img: Img): Uint8Array {
  const L = luminance(img), C = chroma(img), n = img.width * img.height
  const m = new Uint8Array(n)
  for (let i = 0; i < n; i++) m[i] = L[i] < 175 && C[i] < 60 ? 1 : 0
  return m
}

function rowRuns(m: Uint8Array, W: number, y: number, mergeGap: number): Run[] {
  const runs: Run[] = []
  const row = y * W
  let x = 0
  while (x < W) {
    while (x < W && !m[row + x]) x++
    if (x >= W) break
    const a = x
    while (x < W && m[row + x]) x++
    const last = runs[runs.length - 1]
    if (last && a - last.b <= mergeGap) last.b = x
    else runs.push({ a, b: x })
  }
  return runs
}

/** 一行里最长的「等长等距」段落（至少 minK 段） */
function bestPattern(runs: Run[], minK: number, minLen: number, maxLen: number): Omit<RowHit, 'y'> | null {
  let best: Omit<RowHit, 'y'> | null = null
  for (let i = 0; i + minK <= runs.length; i++) {
    const len0 = runs[i].b - runs[i].a
    if (len0 < minLen || len0 > maxLen) continue
    let k = 1, pitch = 0
    for (let j = i + 1; j < runs.length; j++) {
      const len = runs[j].b - runs[j].a, p = runs[j].a - runs[j - 1].a
      if (Math.abs(len - len0) > Math.max(2, len0 * 0.1)) break
      if (k === 1) {
        if (p < len0 * 1.03 || p > len0 * 1.75) break
        pitch = p
      } else if (Math.abs(p - pitch) > Math.max(2, pitch * 0.04)) break
      k++
    }
    if (k >= minK && (!best || k > best.runs.length)) {
      const seg = runs.slice(i, i + k)
      best = { runs: seg, pitch: (seg[k - 1].a - seg[0].a) / (k - 1), len: median(seg.map((r) => r.b - r.a)) }
    }
  }
  return best
}

/** 逐行命中聚成带：间距差不多、格子对得上、y 连续 */
function toBands(hits: RowHit[]): Band[] {
  const out: Band[] = []
  for (const h of hits) {
    const host = out.find((b) => {
      const p = b.best.pitch
      if (Math.abs(h.pitch - p) > p * 0.05 || h.y - b.y1 > Math.max(2, p * 0.06)) return false
      const off = (h.runs[0].a - b.best.runs[0].a) / p
      return Math.abs(off - Math.round(off)) < 0.12
    })
    if (!host) { out.push({ y0: h.y, y1: h.y, best: h, rows: 1 }); continue }
    host.y1 = h.y
    host.rows++
    if (h.runs.length > host.best.runs.length) host.best = h
  }
  return out
}

/** 一段水平范围里描边像素的比例（取 y±1 三行里最高的） */
function coverage(m: Uint8Array, W: number, H: number, y: number, a: number, b: number) {
  let best = 0
  for (let dy = -1; dy <= 1; dy++) {
    const yy = Math.round(y) + dy
    if (yy < 0 || yy >= H) continue
    let n = 0, t = 0
    for (let x = Math.max(0, Math.round(a)); x < Math.min(W, Math.round(b)); x++, t++) n += m[yy * W + x]
    if (t > 0) best = Math.max(best, n / t)
  }
  return best
}

type Grid = { left: number; pitch: number; size: number; top: number; slots: number[] }

/**
 * 从一条边（带）解出这一排的网格：另一条边在哪、左右竖边在哪、哪些格子有图标。
 * slots 是有图标的格子序号（相对 left 的第几格，可以是负数）
 */
function resolveRow(m: Uint8Array, W: number, H: number, band: Band): Grid | null {
  const { runs, pitch, len } = band.best
  const g0 = pitch - len
  // 这一行像不像这排图标的另一条边：格子范围里描边多，格子之间的缝里没有（副排的下沿和主排错开 0.4 格，缝里也有描边）
  const edgeScore = (y: number) =>
    median(runs.map((r) => coverage(m, W, H, y, r.a + len * 0.1, r.b - len * 0.1))) -
    median(runs.map((r) => coverage(m, W, H, y, r.b + g0 * 0.3, r.b + g0 * 0.7)))
  const L0 = len * 1.15
  // 另一条边：在这条边上下约一个边长处，找覆盖率最高的那行
  let bestDir = 0, bestY = 0, bestCov = -1
  for (const dir of [-1, 1]) {
    const yE = dir < 0 ? band.y0 : band.y1
    for (let y = Math.round(yE + dir * L0 * 0.75); dir < 0 ? y >= yE + dir * L0 * 1.25 : y <= yE + dir * L0 * 1.25; y += dir) {
      if (y < 0 || y >= H) continue
      const cov = edgeScore(y)
      if (cov > bestCov + 0.05) { bestCov = cov; bestDir = dir; bestY = y }
    }
  }
  let top: number, bottom: number
  if (bestCov >= 0.35) {
    top = bestDir < 0 ? bestY : band.y0
    bottom = bestDir < 0 ? band.y1 : bestY
  } else {
    // 另一条边找不到：按方块估（边长 ≈ 段长 / 0.9），方向按「带下面是不是浅色底」猜不准，先当它是下沿
    top = band.y1 - L0
    bottom = band.y1
  }
  // 左右竖边：在中间几行，从每段的两端往外找最外面的描边像素（不越过半个缝）
  const gap = g0
  const lefts: number[] = [], rights: number[] = []
  for (const f of [0.35, 0.5, 0.65]) {
    const y = Math.round(top + (bottom - top) * f)
    if (y < 0 || y >= H) continue
    runs.forEach((r, j) => {
      let l = -1, rr = -1
      for (let x = Math.max(0, Math.round(r.a - gap / 2)); x <= r.a; x++) if (m[y * W + x]) { l = x; break }
      for (let x = Math.min(W - 1, Math.round(r.b + gap / 2)); x >= r.b - 1; x--) if (m[y * W + x]) { rr = x; break }
      if (l >= 0) lefts.push(l - j * pitch - runs[0].a)
      if (rr >= 0) rights.push(rr - j * pitch - runs[0].a)
    })
  }
  const offL = lefts.length ? median(lefts) : -(L0 - len) / 2
  const offR = rights.length ? median(rights) : len + (L0 - len) / 2
  const left = runs[0].a + offL
  const sizeX = offR - offL + 1
  const sizeY = bottom - top + 1
  const size = Math.abs(sizeX - sizeY) < sizeX * 0.12 ? (sizeX + sizeY) / 2 : sizeX
  if (Math.abs(sizeX - sizeY) >= sizeX * 0.12) {
    // 上下沿不可信时按方块重算：保留离带近的那条边
    if (bestCov < 0.35 || Math.abs(sizeY - sizeX) > sizeX * 0.12) {
      if (bestDir > 0) bottom = top + size - 1
      else top = bottom - size + 1
    }
  }
  // 哪些格子有图标：上沿或下沿的描边覆盖率够高
  const slots: number[] = []
  for (let j = -3; j <= 8; j++) {
    const a = left + j * pitch + size * 0.15, b = left + j * pitch + size * 0.85
    if (a < 0 || b > W) continue
    const c = Math.max(coverage(m, W, H, top, a, b), coverage(m, W, H, bottom, a, b))
    if (c >= 0.55) slots.push(j)
  }
  return { left, pitch, size, top, slots }
}

/**
 * 没有描边的空格子：中间一块均匀的浅灰（实测 222 左右，无色），而且比格子之间的缝亮的底色暗一截（缝里是面板白底 ≈ 247）。
 * 只看格子中间那块会把白底也当成空格子，所以要和两侧的缝比。
 */
export function emptySlotLike(img: Img, box: Box, pitch: number): boolean {
  const W = img.width, H = img.height, d = img.data
  const stat = (x0: number, x1: number, y0: number, y1: number) => {
    let s = 0, s2 = 0, c = 0, n = 0
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) {
        const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]
        const l = (r * 299 + g * 587 + b * 114) / 1000
        s += l; s2 += l * l; c += Math.max(r, g, b) - Math.min(r, g, b); n++
      }
    const mean = n ? s / n : 0
    return { n, mean, std: n ? Math.sqrt(Math.max(0, s2 / n - mean * mean)) : 0, chroma: n ? c / n : 0 }
  }
  // 只看上半截：这种格子的下半可能被面板下沿的深色栏挡住
  const inner = stat(box.x + box.w * 0.2, box.x + box.w * 0.8, box.y + box.h * 0.15, box.y + box.h * 0.45)
  if (inner.n < 16 || inner.std > 6 || inner.chroma > 8 || inner.mean < 170 || inner.mean > 240) return false
  const gap = Math.max(2, pitch - box.w)
  const side = (x: number) => stat(x - gap * 0.25, x + gap * 0.25 + 1, box.y + box.h * 0.15, box.y + box.h * 0.45)
  const l = side(box.x - gap / 2), r = side(box.x + box.w + gap / 2)
  return Math.max(l.n ? l.mean : 0, r.n ? r.mean : 0) >= inner.mean + 12
}

/**
 * 一条网格能不能凑成主排：找连续 6 格的窗口，每格要么有描边（slots 里），要么像空格子；有描边的 ≥ 3、而且都在窗口里。
 * 返回窗口第一格的序号，凑不成返回 null
 */
function fillWithEmpty(img: Img, g: Grid): number | null {
  if (g.slots.length < 3) return null
  const lo = Math.min(...g.slots), hi = Math.max(...g.slots)
  if (hi - lo > 5) return null
  for (let k = hi - 5; k <= lo; k++) {
    let ok = true
    for (let j = k; j < k + 6 && ok; j++) {
      if (g.slots.includes(j)) continue
      const box = { x: g.left + j * g.pitch, y: g.top, w: g.size, h: g.size }
      if (box.x < 0 || box.x + box.w > img.width) ok = false
      else ok = emptySlotLike(img, box, g.pitch)
    }
    if (ok) return k
  }
  return null
}

const rowOf = (g: Grid, first: number, n: number, size = g.size): Row => {
  const boxes: Box[] = [], slot: Row['slot'] = []
  for (let j = 0; j < n; j++) {
    const k = first + j
    boxes.push({ x: g.left + k * g.pitch, y: g.top, w: size, h: size })
    slot.push(g.slots.includes(k) ? 'found' : 'predicted')
  }
  return { boxes, slot }
}

export function locate(img: Img): Layout | null {
  const W = img.width, H = img.height
  const m = outlineMask(img)
  const mergeGap = Math.max(1, Math.round(W / 450))
  const minLen = Math.max(8, W * 0.03), maxLen = W * 0.3
  const hits: RowHit[] = []
  for (let y = 0; y < H; y++) {
    const p = bestPattern(rowRuns(m, W, y, mergeGap), 3, minLen, maxLen)
    if (p) hits.push({ y, ...p })
  }
  const bands = toBands(hits)
  // 解出每条带的网格；同一排的上沿、下沿会各给一次，按位置去重
  const grids: Grid[] = []
  for (const b of bands) {
    const g = resolveRow(m, W, H, b)
    if (!g || g.slots.length < 3) continue
    const dup = grids.find((o) => Math.abs(o.top - g.top) < o.size * 0.3 && Math.abs(o.pitch - g.pitch) < o.pitch * 0.05)
    if (dup) { if (g.slots.length > dup.slots.length) Object.assign(dup, g); continue }
    grids.push(g)
  }
  grids.sort((a, b) => a.top - b.top)
  // 主排：有 ≥5 格、而且下面有一条同间距、右移约 1.4 格的副排；没有副排时取最上面一条 ≥6 格的
  let main: Grid | undefined, sub: Grid | undefined
  for (const a of grids) {
    if (a.slots.length < 5) continue
    const b = grids.find((b) => {
      if (b === a || Math.abs(b.pitch - a.pitch) > a.pitch * 0.05) return false
      const dy = b.top - a.top
      if (dy < a.pitch * 0.9 || dy > a.pitch * 1.25) return false
      const dx = (b.left - a.left) / a.pitch
      return Math.abs(dx - Math.round(dx) - 0.4) < 0.15 || Math.abs(dx - Math.round(dx) + 0.6) < 0.15
    })
    if (b) { main = a; sub = b; break }
  }
  main ??= grids.find((g) => g.slots.length >= 6)
  // 卡不满一排时（比如只编了 4 张）：有描边的格子 ≥ 3，同一排剩下的位置是空格子（没有描边的浅灰方块），凑满连续 6 格
  let first: number | undefined
  if (!main) {
    for (const g of grids) {
      const k = fillWithEmpty(img, g)
      if (k === null) continue
      main = g
      first = k
      break
    }
  }
  if (!main) return null
  const pitch = main.pitch, size = main.size
  // 主排从最左边那格开始，共 6 格
  first ??= Math.min(...main.slots)
  const mainRow = rowOf(main, first, 6)
  const x0 = main.left + first * pitch, top = main.top
  let subRow: Row
  if (sub) {
    // 副排第一格在主排起点右边约 1.4 格
    const k = Math.round((x0 + pitch * 1.4 - sub.left) / sub.pitch)
    subRow = rowOf(sub, k, 6)
  } else {
    subRow = rowOf({ left: x0 + pitch * 1.397, pitch, size, top: top + pitch * 1.06, slots: [] }, 0, 6)
  }
  // P 道具：主排上方，边长约 0.68 间距、间距约 0.77 间距、第一格比主排起点右移约 0.09 间距
  const ip = pitch * 0.769
  const pred: Grid = { left: x0 + pitch * 0.09, pitch: ip, size: pitch * 0.676, top: top - pitch * 1.06, slots: [] }
  const ig = grids.find((g) => Math.abs(g.pitch - ip) < ip * 0.07 && g.top < top && top - g.top < pitch * 1.4 && top - g.top > pitch * 0.7)
  let itemRow: Row
  if (ig) {
    const k = Math.round((pred.left - ig.left) / ig.pitch)
    itemRow = rowOf(ig, k, 4)
  } else itemRow = rowOf(pred, 0, 4)
  const stats: Box = { x: x0 + pitch * 4.2, y: top - pitch * 4.0, w: pitch * 4.6, h: pitch * 3.2 }
  return { size, pitch, main: mainRow, sub: subRow, items: itemRow, stats, how: { sub: sub ? 'found' : 'predicted', items: ig ? 'found' : 'predicted' } }
}


/**
 * 一个格子实际露出来的部分。fraction = 露出的面积比例；y0–y1 = 露出的那段（绝对像素，已和截图边缘取交）；
 * cut = 挡住它的是什么：image = 截图边缘，panel = 面板外的深色栏（对手编成的弹窗里，副排常被面板下沿的「ステージN 審査基準」栏盖住一大半）
 */
export type CellView = { fraction: number; y0: number; y1: number; cut: 'image' | 'panel' | null }

/** 深色栏：整排格子横向范围内 ≥ 90% 是暗、无色的像素（格子再暗，格子之间的缝、稀有度框也不会这么暗；实测编成里最高 0.32） */
const BAR_DARK = 0.9

/**
 * 按版面造一个「格子露出多少」的判定器。
 * 不靠坐标：逐行看两排技能卡横向范围（左右各放半格）里暗像素的比例，连续几行都 ≥ BAR_DARK 的就是面板外的深色栏；
 * 格子里不在深色栏、也不在截图外的最长一段就是露出来的部分。
 */
export function cellViewer(img: Img, layout: Layout): (box: Box) => CellView {
  const W = img.width, H = img.height, d = img.data
  const all = [...layout.main.boxes, ...layout.sub.boxes]
  const xa = Math.max(0, Math.round(Math.min(...all.map((b) => b.x)) - layout.pitch * 0.5))
  const xb = Math.min(W, Math.round(Math.max(...all.map((b) => b.x + b.w)) + layout.pitch * 0.5))
  const cache = new Float32Array(H).fill(-1)
  const dark = (y: number) => {
    if (cache[y] >= 0) return cache[y]
    let n = 0
    for (let x = xa, i = (y * W + xa) * 4; x < xb; x++, i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2]
      if ((r * 299 + g * 587 + b * 114) / 1000 < 90 && Math.max(r, g, b) - Math.min(r, g, b) < 40) n++
    }
    return (cache[y] = xb > xa ? n / (xb - xa) : 0)
  }
  const minRun = Math.max(3, Math.round(layout.size * 0.03))
  return (box: Box) => {
    const ya = Math.floor(box.y), yb = Math.ceil(box.y + box.h)
    // 每行：0 = 露出，1 = 截图外，2 = 深色栏（连续 minRun 行以上才算，可以伸出格子外面去数）
    const lo = ya - minRun, hi = yb + minRun
    const kind = new Uint8Array(hi - lo)
    for (let y = lo; y < hi; y++) kind[y - lo] = y < 0 || y >= H ? 1 : dark(y) >= BAR_DARK ? 2 : 0
    for (let i = 0; i < kind.length;) {
      if (kind[i] !== 2) { i++; continue }
      let j = i
      while (j < kind.length && kind[j] === 2) j++
      if (j - i < minRun) kind.fill(0, i, j)
      i = j
    }
    let best0 = ya, best1 = ya, cur = -1
    let sawPanel = false, sawImage = false
    for (let y = ya; y <= yb; y++) {
      const k = y < yb ? kind[y - lo] : 1
      if (y < yb && k === 2) sawPanel = true
      if (y < yb && k === 1) sawImage = true
      if (k === 0) { if (cur < 0) cur = y; continue }
      if (cur >= 0 && y - cur > best1 - best0) { best0 = cur; best1 = y }
      cur = -1
    }
    const y0 = Math.max(box.y, best0), y1 = Math.min(box.y + box.h, best1)
    const fy = Math.max(0, y1 - y0) / box.h
    const fx = Math.max(0, Math.min(W, box.x + box.w) - Math.max(0, box.x)) / box.w
    const fraction = fx * fy
    const cut = fraction >= 0.999 ? null : sawPanel ? 'panel' : sawImage || fx < 1 ? 'image' : null
    return { fraction, y0, y1, cut }
  }
}
