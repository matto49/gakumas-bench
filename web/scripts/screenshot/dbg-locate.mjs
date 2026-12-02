// 调试定位：每张图画框，并和上一轮调研留下的参考框（boxes.json，只在本机）比 IoU
import './register.mjs'
import { readdirSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { decodeImage, writePng } from './decode.mjs'
import { drawBox } from './draw.mjs'
const { locate } = await import('../../src/lib/screenshot/locate.ts')
const FIX = process.env.CONTEST_FIXTURES ?? '/Users/matto/github/_ext/gakumas-tools/tests/fixtures/contest_loadout'
const OUT = process.env.OUT ?? '/Users/matto/github/digital-hiro/.temp/contest-screenshot-import-20261201/core-eval/locate'
const REF = '/Users/matto/github/digital-hiro/.temp/contest-screenshot-import-20261201/boxes.json'
const ref = existsSync(REF) ? Object.fromEntries(JSON.parse(readFileSync(REF, 'utf8')).map((b) => [b.file.split('/').pop(), b])) : {}
mkdirSync(OUT, { recursive: true })
const only = process.argv[2]
const iou = (a, b) => {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.width), y1 = Math.min(a.y + a.h, b.y + b.height)
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
  return i / (a.w * a.h + b.width * b.height - i)
}
let bad = 0
for (const f of readdirSync(FIX).sort()) {
  if (only && !f.startsWith(only)) continue
  const img = decodeImage(`${FIX}/${f}`)
  const t = performance.now()
  const L = locate(img)
  const ms = performance.now() - t
  if (!L) { console.log(f, 'FAIL', ms.toFixed(0)); bad++; continue }
  const r = ref[f]
  let ious = ''
  if (r) {
    const m = (row, rb) => Math.min(...row.boxes.map((b, i) => rb[i] ? iou(b, rb[i]) : 1)).toFixed(2)
    ious = `iou main ${m(L.main, r.m)} sub ${m(L.sub, r.s)} items ${m(L.items, r.p)}`
  }
  const fs = (row) => row.slot.map((s) => (s === 'found' ? 'F' : 'p')).join('')
  console.log(f, `${img.width}x${img.height}`, 'size', L.size.toFixed(1), 'pitch', L.pitch.toFixed(1), L.how.sub[0], L.how.items[0], fs(L.main), fs(L.sub), fs(L.items), ious, ms.toFixed(0) + 'ms')
  const t2 = Math.max(1, Math.round(img.width / 400))
  for (const b of L.main.boxes) drawBox(img, b, [255, 0, 0], t2)
  for (const b of L.sub.boxes) drawBox(img, b, [0, 160, 0], t2)
  for (const b of L.items.boxes) drawBox(img, b, [0, 0, 255], t2)
  drawBox(img, L.stats, [255, 0, 255], t2)
  writePng(`${OUT}/${f.replace(/\.\w+$/, '.png')}`, img)
}
console.log('fail', bad)
