// 调试：在 RGBA 图上画框
export function drawBox(img, b, rgb, t = 2) {
  const { width: W, height: H, data } = img
  const set = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255 }
  const x0 = Math.round(b.x), y0 = Math.round(b.y), x1 = Math.round(b.x + b.w), y1 = Math.round(b.y + b.h)
  for (let k = 0; k < t; k++) {
    for (let x = x0; x <= x1; x++) { set(x, y0 + k); set(x, y1 - k) }
    for (let y = y0; y <= y1; y++) { set(x0 + k, y); set(x1 - k, y) }
  }
}
