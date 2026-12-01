// 截图识别用的小图像工具：只用 ImageData 语义（width / height / RGBA 字节），浏览器和 Node 都能原样跑

/** 和浏览器 ImageData 同形的图：RGBA，每像素 4 字节，行优先 */
export type Img = { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export type Box = { x: number; y: number; w: number; h: number }

export const lumAt = (d: Img['data'], i: number) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000

/** 每像素亮度（0–255），Float32 */
export function luminance(img: Img): Float32Array {
  const n = img.width * img.height, out = new Float32Array(n), d = img.data
  for (let p = 0, i = 0; p < n; p++, i += 4) out[p] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000
  return out
}

/** 每像素饱和度（max - min，0–255） */
export function chroma(img: Img): Uint8Array {
  const n = img.width * img.height, out = new Uint8Array(n), d = img.data
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2]
    out[p] = Math.max(r, g, b) - Math.min(r, g, b)
  }
  return out
}

export const clampBox = (b: Box, img: { width: number; height: number }): Box => {
  const x0 = Math.max(0, Math.round(b.x)), y0 = Math.max(0, Math.round(b.y))
  const x1 = Math.min(img.width, Math.round(b.x + b.w)), y1 = Math.min(img.height, Math.round(b.y + b.h))
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}

/** 裁一块（出界的部分填白） */
export function crop(img: Img, b: Box, fill = 255): Img {
  const x0 = Math.round(b.x), y0 = Math.round(b.y), w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h))
  const out = new Uint8ClampedArray(w * h * 4).fill(fill)
  for (let y = 0; y < h; y++) {
    const sy = y0 + y
    if (sy < 0 || sy >= img.height) continue
    for (let x = 0; x < w; x++) {
      const sx = x0 + x
      if (sx < 0 || sx >= img.width) continue
      const i = (sy * img.width + sx) * 4, o = (y * w + x) * 4
      out[o] = img.data[i]; out[o + 1] = img.data[i + 1]; out[o + 2] = img.data[i + 2]; out[o + 3] = 255
    }
  }
  return { width: w, height: h, data: out }
}

/**
 * 区域平均缩放：源里的浮点矩形 (sx, sy, sw, sh) 缩到 dw × dh，每个目标像素取它覆盖的源像素按面积加权平均。
 * 只取 RGB，透明像素按 alpha 混到 bg 上（bg = null 时保留 alpha 通道，输出 4 通道）
 */
export function resampleArea(img: Img, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh * 4)
  const fx = sw / dw, fy = sh / dh
  for (let oy = 0; oy < dh; oy++) {
    const ya = sy + oy * fy, yb = ya + fy
    for (let ox = 0; ox < dw; ox++) {
      const xa = sx + ox * fx, xb = xa + fx
      let r = 0, g = 0, b = 0, a = 0, wsum = 0
      for (let y = Math.floor(ya); y < Math.ceil(yb); y++) {
        const wy = Math.min(yb, y + 1) - Math.max(ya, y)
        if (wy <= 0) continue
        const cy = Math.min(img.height - 1, Math.max(0, y))
        for (let x = Math.floor(xa); x < Math.ceil(xb); x++) {
          const wx = Math.min(xb, x + 1) - Math.max(xa, x)
          if (wx <= 0) continue
          const cx = Math.min(img.width - 1, Math.max(0, x))
          const i = (cy * img.width + cx) * 4, w = wx * wy
          r += img.data[i] * w; g += img.data[i + 1] * w; b += img.data[i + 2] * w; a += img.data[i + 3] * w; wsum += w
        }
      }
      const o = (oy * dw + ox) * 4
      if (wsum > 0) { out[o] = r / wsum; out[o + 1] = g / wsum; out[o + 2] = b / wsum; out[o + 3] = a / wsum }
    }
  }
  return out
}

/** 双线性缩放成整数 RGBA 图（OCR 输入用） */
export function resizeBilinear(img: Img, dw: number, dh: number): Img {
  const out = new Uint8ClampedArray(dw * dh * 4)
  const fx = img.width / dw, fy = img.height / dh
  for (let y = 0; y < dh; y++) {
    const sy = Math.max(0, Math.min(img.height - 1, (y + 0.5) * fy - 0.5))
    const y0 = Math.floor(sy), y1 = Math.min(img.height - 1, y0 + 1), ty = sy - y0
    for (let x = 0; x < dw; x++) {
      const sx = Math.max(0, Math.min(img.width - 1, (x + 0.5) * fx - 0.5))
      const x0 = Math.floor(sx), x1 = Math.min(img.width - 1, x0 + 1), tx = sx - x0
      const i00 = (y0 * img.width + x0) * 4, i01 = (y0 * img.width + x1) * 4, i10 = (y1 * img.width + x0) * 4, i11 = (y1 * img.width + x1) * 4
      const o = (y * dw + x) * 4
      for (let c = 0; c < 4; c++) {
        const a = img.data[i00 + c] * (1 - tx) + img.data[i01 + c] * tx
        const b = img.data[i10 + c] * (1 - tx) + img.data[i11 + c] * tx
        out[o + c] = a * (1 - ty) + b * ty
      }
    }
  }
  return { width: dw, height: dh, data: out }
}

/** 整张图缩小（面积平均），给定位用；factor >= 1 */
export function downscale(img: Img, factor: number): Img {
  if (factor <= 1) return img
  const dw = Math.max(1, Math.round(img.width / factor)), dh = Math.max(1, Math.round(img.height / factor))
  const f = resampleArea(img, 0, 0, img.width, img.height, dw, dh)
  const out = new Uint8ClampedArray(f.length)
  for (let i = 0; i < f.length; i++) out[i] = f[i]
  return { width: dw, height: dh, data: out }
}

export const median = (xs: number[]) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
