// 技能卡 / P 道具格子 → 攻略站卡面小图的最近邻。
// 截图里的格子：外面一圈深灰描边 + 稀有度彩框，里面是卡面；左边一列蓝色菱形（定制方向）、下边一排数字徽章、
// 右边红色「+」、左上费用数字、右上青色标签会盖住卡面，所以技能卡只比卡面中间偏右那块「干净区」，并挖掉右上标签和「+」。
// P 道具：小图是透明底的物件，画在格子中间偏小的位置；按 alpha 把小图合成到这个格子自己的底色上，再整块比相关。
// 特征：区域按面积平均缩到 G×G 的 RGB；比较用相关系数（三通道共用一个均值：颜色差也算）。
// 几何参数是在 55 张玩家截图上网格搜索定的（测试台 scripts/screenshot/eval.mjs 复核）。
import { resampleArea, type Box, type Img } from './image'

export type Geom = {
  /** 小图在格子里的边距（格子边长的比例） */
  inset: number
  /** 比较的区域（小图自己的 0–1 坐标） */
  region: { u0: number; u1: number; v0: number; v1: number }
  grid: number
  /** 区域里要挖掉的块（小图 0–1 坐标）：右上标签、右边「+」等 */
  exclude?: [number, number, number, number][]
}
export const CARD_GEOM: Geom = {
  inset: 0.04, region: { u0: 0.3, u1: 0.95, v0: 0.08, v1: 0.7 }, grid: 10,
  exclude: [[0.68, 1, 0, 0.3], [0.74, 1, 0.3, 0.64]],
}
/** 重複 / 制限 的格子：上面压着一块深色标签，只比下半（卡面特征的第 DIM_ROW0 行起） */
export const DIM_ROW0 = 4
export const ITEM_GEOM: Geom = { inset: 0.16, region: { u0: 0, u1: 1, v0: 0, v1: 1 }, grid: 12, exclude: [[0.62, 1, 0, 0.38]] }

/** 几何里固定的遮罩（exclude 挖掉的格子 = 0）；row0 > 0 时前几行也挖掉 */
export function geomMask(g: Geom, row0 = 0): Uint8Array {
  const { u0, u1, v0, v1 } = g.region, G = g.grid
  const m = new Uint8Array(G * G)
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const u = u0 + ((x + 0.5) / G) * (u1 - u0), v = v0 + ((y + 0.5) / G) * (v1 - v0)
    m[y * G + x] = y >= row0 && !(g.exclude ?? []).some(([a, b, c, d]) => u >= a && u <= b && v >= c && v <= d) ? 1 : 0
  }
  return m
}

/** 一张小图的特征：RGB 三通道 G×G（量化到 0–255，透明处是不透明部分的颜色），P 道具另带 alpha */
export type IconFeature = { rgb: Uint8Array; alpha?: Uint8Array }

/** 从小图（RGBA，任意边长）取特征。按预乘 alpha 做面积平均，透明像素的 RGB 不掺进来 */
export function spriteFeature(img: Img, g: Geom, withAlpha: boolean): IconFeature {
  const { u0, u1, v0, v1 } = g.region
  const G = g.grid
  const pre = new Uint8ClampedArray(img.data.length)
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255
    pre[i] = img.data[i] * a; pre[i + 1] = img.data[i + 1] * a; pre[i + 2] = img.data[i + 2] * a; pre[i + 3] = img.data[i + 3]
  }
  const f = resampleArea({ width: img.width, height: img.height, data: pre }, u0 * img.width, v0 * img.height, (u1 - u0) * img.width, (v1 - v0) * img.height, G, G)
  const rgb = new Uint8Array(G * G * 3), alpha = new Uint8Array(G * G)
  for (let i = 0; i < G * G; i++) {
    const a = f[i * 4 + 3] / 255
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = a > 0.02 ? Math.min(255, Math.round(f[i * 4 + c] / a)) : 128
    alpha[i] = Math.round(a * 255)
  }
  return withAlpha ? { rgb, alpha } : { rgb }
}

/** 从截图里的一个格子取特征：先按 inset 去掉外框，剩下的当作小图的 0–1 坐标 */
export function cellFeature(img: Img, box: Box, g: Geom): Float32Array {
  const { u0, u1, v0, v1 } = g.region
  const G = g.grid
  const ax = box.x + box.w * g.inset, ay = box.y + box.h * g.inset
  const aw = box.w * (1 - 2 * g.inset), ah = box.h * (1 - 2 * g.inset)
  const f = resampleArea(img, ax + u0 * aw, ay + v0 * ah, (u1 - u0) * aw, (v1 - v0) * ah, G, G)
  const out = new Float32Array(G * G * 3)
  for (let i = 0; i < G * G; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = f[i * 4 + c]
  return out
}

/** 相关系数（带遮罩），三通道共用一个均值：图案和颜色都算 */
export function corr(q: ArrayLike<number>, t: ArrayLike<number>, mask?: Uint8Array): number {
  const n = q.length / 3
  let mq = 0, mt = 0, cnt = 0
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue
    cnt++
    mq += q[i * 3] + q[i * 3 + 1] + q[i * 3 + 2]
    mt += t[i * 3] + t[i * 3 + 1] + t[i * 3 + 2]
  }
  if (cnt < 4) return -1
  mq /= cnt * 3; mt /= cnt * 3
  let sqt = 0, sqq = 0, stt = 0
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue
    for (let c = 0; c < 3; c++) {
      const a = q[i * 3 + c] - mq, b = t[i * 3 + c] - mt
      sqt += a * b; sqq += a * a; stt += b * b
    }
  }
  return sqt / Math.sqrt(sqq * stt + 1e-6)
}

/**
 * P 道具：把小图按 alpha 合成到「这个格子自己的底色」上再比相关。
 * 底色取查询格子最上、最下一行的中位色，按行线性插值（格子底是上粉下白的竖向渐变）。
 * 比只在小图不透明处比的遮罩相关强：形状对不上的候选（物件盖住了本该是底色的地方）会被扣分。
 */
export function corrComposite(q: Float32Array, t: IconFeature, G: number, mask?: Uint8Array): number {
  // 下半被挡住时（mask 后几行全是 0），底色的「最下一行」取最后一行还露着的
  let last = G - 1
  while (mask && last > 1 && !mask.subarray(last * G, (last + 1) * G).some((v) => v)) last--
  const bgTop = rowMedian(q, G, 0), bgBot = rowMedian(q, G, last)
  const comp = new Float32Array(G * G * 3)
  const a = t.alpha!
  for (let y = 0; y < G; y++) {
    const w = Math.min(1, y / last)
    for (let x = 0; x < G; x++) {
      const i = y * G + x, al = a[i] / 255
      for (let c = 0; c < 3; c++) comp[i * 3 + c] = t.rgb[i * 3 + c] * al + (bgTop[c] * (1 - w) + bgBot[c] * w) * (1 - al)
    }
  }
  return corr(q, comp, mask)
}

function rowMedian(q: Float32Array, G: number, y: number): number[] {
  const out: number[] = []
  for (let c = 0; c < 3; c++) {
    const v: number[] = []
    for (let x = 0; x < G; x++) v.push(q[(y * G + x) * 3 + c])
    v.sort((a, b) => a - b)
    out.push(v[v.length >> 1])
  }
  return out
}

// ---------------------------------------------------------------- 特征索引（构建期生成，见 scripts/screenshot/build-icon-index.mjs）

/** catalog.icons.json：每张卡（含按角色分的卡面变体）、每种 P 道具小图一条特征，base64 */
export type IconIndexFile = {
  schema: 'gkbench.icons.v1'
  card: { geom: Geom; dimRow0: number; entries: { id: string; asset: string; f: string }[] }
  item: { geom: Geom; entries: { asset: string; ids: string[]; f: string; a: string }[] }
}
export type IconIndex = {
  card: { geom: Geom; mask: Uint8Array; dimMask: Uint8Array; ids: string[]; assets: string[]; feats: Uint8Array[] }
  item: { geom: Geom; mask: Uint8Array; assets: string[]; ids: string[][]; feats: IconFeature[] }
}

export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export function toB64(u: Uint8Array): string {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

export function loadIconIndex(f: IconIndexFile): IconIndex {
  if (f?.schema !== 'gkbench.icons.v1') throw new Error('卡面特征索引格式不对')
  return {
    card: {
      geom: f.card.geom, mask: geomMask(f.card.geom), dimMask: geomMask(f.card.geom, f.card.dimRow0),
      ids: f.card.entries.map((e) => e.id), assets: f.card.entries.map((e) => e.asset), feats: f.card.entries.map((e) => fromB64(e.f)),
    },
    item: {
      geom: f.item.geom, mask: geomMask(f.item.geom), assets: f.item.entries.map((e) => e.asset), ids: f.item.entries.map((e) => e.ids),
      feats: f.item.entries.map((e) => ({ rgb: fromB64(e.f), alpha: fromB64(e.a) })),
    },
  }
}

export type Ranked<T> = { key: T; score: number }[]

/** 格子露出来的那段（绝对像素 y 范围）；格子下半被面板外的深色栏挡住时只看这一段 */
export type Band = { y0: number; y1: number }

/** 特征网格里落在露出部分外的行挖掉（行的上下沿换算回截图坐标，伸出 band 半像素以上就不要） */
export function bandMask(g: Geom, base: Uint8Array, box: Box, band?: Band): Uint8Array {
  if (!band || (band.y0 <= box.y + 0.5 && band.y1 >= box.y + box.h - 0.5)) return base
  const { v0, v1 } = g.region, G = g.grid
  const at = (v: number) => box.y + box.h * (g.inset + v * (1 - 2 * g.inset))
  const m = base.slice()
  for (let y = 0; y < G; y++) {
    const top = at(v0 + (y / G) * (v1 - v0)), bot = at(v0 + ((y + 1) / G) * (v1 - v0))
    if (top < band.y0 - 0.5 || bot > band.y1 + 0.5) m.fill(0, y * G, (y + 1) * G)
  }
  return m
}

/** 技能卡：每个卡 id 取它所有卡面变体里最高的分，按分排序。dim = 只比下半 */
export function rankCards(idx: IconIndex, img: Img, box: Box, dim: boolean, topK = 5, band?: Band): Ranked<string> {
  const q = cellFeature(img, box, idx.card.geom)
  const mask = bandMask(idx.card.geom, dim ? idx.card.dimMask : idx.card.mask, box, band)
  const best = new Map<string, number>()
  idx.card.feats.forEach((t, i) => {
    const s = corr(q, t, mask), id = idx.card.ids[i]
    if (!((best.get(id) ?? -2) >= s)) best.set(id, s)
  })
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK).map(([key, score]) => ({ key, score }))
}

/** P 道具：按小图（asset）排序；一个 asset 可能对应几个道具 id（「+」前后、不同模式的同名道具） */
export function rankItems(idx: IconIndex, img: Img, box: Box, topK = 5, band?: Band): Ranked<number> {
  const q = cellFeature(img, box, idx.item.geom)
  const mask = bandMask(idx.item.geom, idx.item.mask, box, band)
  const sc = idx.item.feats.map((t, i) => ({ key: i, score: corrComposite(q, t, idx.item.geom.grid, mask) }))
  return sc.sort((a, b) => b.score - a.score).slice(0, topK)
}

// ---------------------------------------------------------------- 格子状态

/** 「+」（强化）的位置（格子边长的比例）和十字半臂长范围：技能卡在右边中间（避开右边的稀有度框），P 道具在右上角 */
export const PLUS_GEOM = {
  card: { region: [0.66, 0.95, 0.28, 0.7], arm: [0.045, 0.1] },
  item: { region: [0.45, 1.06, -0.08, 0.5], arm: [0.08, 0.2] },
} as const
/** 十字程度超过它算有「+」（实测：卡有「+」≥ 0.35、没有 0；道具有 ≥ 0.79、没有 ≤ 0.43） */
export const PLUS_THRESHOLD = { card: 0.2, item: 0.6 } as const

/**
 * 红色「+」：红到橙的像素做一张掩码，在这块里滑一个十字模板（横竖两条臂 − 四个角），取最高分（0–1）。
 * 一大块红色（卡面本身是红的）臂和角都满，分数接近 0；稀有度框的竖条只占半个十字。
 * dim = 格子整体被压暗（重複 / 制限），红色也暗，放宽颜色阈值
 */
export function plusScore(img: Img, box: Box, kind: 'card' | 'item', dim = false, band?: Band): number {
  const { region: [u0, u1, v0, v1], arm: [a0, a1] } = PLUS_GEOM[kind]
  const x0 = Math.max(0, Math.round(box.x + u0 * box.w)), x1 = Math.min(img.width, Math.round(box.x + u1 * box.w))
  const y0 = Math.max(0, Math.round(box.y + v0 * box.h), band ? Math.ceil(band.y0) : 0)
  const y1 = Math.min(img.height, Math.round(box.y + v1 * box.h), band ? Math.floor(band.y1) : img.height)
  const W = x1 - x0, H = y1 - y0
  if (W < 4 || H < 4) return 0
  const I = new Float32Array((W + 1) * (H + 1)) // 积分图
  for (let y = 0; y < H; y++) {
    let row = 0
    for (let x = 0; x < W; x++) {
      const i = ((y0 + y) * img.width + x0 + x) * 4, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2]
      const red = dim ? r > 85 && r - b > 50 && r - g > 20 : r > 170 && r - b > 100 && r - g > 40
      row += red ? 1 : 0
      I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row
    }
  }
  const sum = (xa: number, ya: number, xb: number, yb: number): [number, number] => {
    xa = Math.max(0, Math.min(W, xa)); xb = Math.max(0, Math.min(W, xb)); ya = Math.max(0, Math.min(H, ya)); yb = Math.max(0, Math.min(H, yb))
    if (xb <= xa || yb <= ya) return [0, 0]
    return [I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa], (xb - xa) * (yb - ya)]
  }
  let best = 0
  const steps = 4
  for (let k = 0; k <= steps; k++) {
    const L = Math.max(2, Math.round(box.w * (a0 + ((a1 - a0) * k) / steps)))
    const T = Math.max(1, Math.round(L * 0.33))
    for (let cy = L; cy <= H - L; cy++) for (let cx = L; cx <= W - L; cx++) {
      const [h, ha] = sum(cx - L, cy - T, cx + L, cy + T)
      const [v, va] = sum(cx - T, cy - L, cx + T, cy + L)
      const [c, ca] = sum(cx - T, cy - T, cx + T, cy + T)
      const arms = (h + v - c) / (ha + va - ca)
      if (arms < 0.5) continue
      let corner = 0, cornerArea = 0
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const xa = sx < 0 ? cx - L : cx + T, ya = sy < 0 ? cy - L : cy + T
        const [n, a] = sum(xa, ya, xa + L - T, ya + L - T)
        corner += n; cornerArea += a
      }
      const s = arms - (corner / Math.max(1, cornerArea)) * 1.5
      if (s > best) best = s
    }
  }
  return Math.min(1, best)
}

/** 格子外圈（稀有度框那一圈）的平均亮度：重複 / 制限 的格子整块被压暗，框也暗（实测 ≤ 101，正常 ≥ 143） */
export const DIM_RING_LUMA = 120
export function ringLuma(img: Img, box: Box, band?: Band): number {
  let s = 0, n = 0
  for (let y = Math.max(0, Math.round(box.y), band ? Math.ceil(band.y0) : 0); y < Math.min(img.height, box.y + box.h, band?.y1 ?? Infinity); y++)
    for (let x = Math.max(0, Math.round(box.x)); x < Math.min(img.width, box.x + box.w); x++) {
      const u = (x - box.x) / box.w, v = (y - box.y) / box.h
      const ring = Math.min(u, v, 1 - u, 1 - v)
      if (ring < 0.03 || ring > 0.08) continue
      const i = (y * img.width + x) * 4
      s += (img.data[i] * 299 + img.data[i + 1] * 587 + img.data[i + 2] * 114) / 1000
      n++
    }
  return n ? s / n : 0
}

/** 格子在图里的比例（被截图边缘切掉的部分不算） */
export function visibleFraction(img: Img, box: Box): number {
  const w = Math.max(0, Math.min(img.width, box.x + box.w) - Math.max(0, box.x))
  const h = Math.max(0, Math.min(img.height, box.y + box.h) - Math.max(0, box.y))
  return (w * h) / (box.w * box.h)
}

/** 格子中间那块的亮度标准差和平均色度：空格子是一块均匀的浅灰（实测 std ≤ 3.2、色度 0；有东西的 std ≥ 24）。band = 只看露出来的那段 */
export function isEmptyCell(img: Img, box: Box, band?: Band): boolean {
  let s = 0, s2 = 0, c = 0, n = 0
  const ya = Math.max(0, Math.round(box.y + box.h * 0.18), band ? Math.ceil(band.y0) : 0)
  const yb = Math.min(img.height, box.y + box.h * 0.82, band?.y1 ?? Infinity)
  for (let y = ya; y < yb; y++)
    for (let x = Math.max(0, Math.round(box.x + box.w * 0.18)); x < Math.min(img.width, box.x + box.w * 0.82); x++) {
      const i = (y * img.width + x) * 4, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2]
      const l = (r * 299 + g * 587 + b * 114) / 1000
      s += l; s2 += l * l; c += Math.max(r, g, b) - Math.min(r, g, b); n++
    }
  if (!n) return false
  const mean = s / n, std = Math.sqrt(Math.max(0, s2 / n - mean * mean))
  return std < 10 && c / n < 8 && mean > 150
}
