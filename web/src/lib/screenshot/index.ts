// 竞技场编成截图识别：对外入口。界面接入时：
//   const kit = await loadScreenshotKit({ onProgress })  // 点「从截图导入」时才调用：取特征索引、下载数字识别模型和 wasm
//   const r = await recognize(file 或 ImageBitmap, { catalog, seasons, ...kit })
//   r.loadout 填进编辑器，r.fields 里逐项的 conf / why / alts 用来标黄和给候选
// 页面只能 import('…/lib/screenshot') 动态引入这个模块，不要静态 import：识别器和 onnxruntime 不进首屏包。
import { BASE } from '../api'
import { loadIconIndex, type IconIndex, type IconIndexFile } from './icons'
import { createOcr, type Ocr } from './ocr'

export { recognize, toImg, type Recognition, type RecognizeContext, type Field, type CardField, type ItemField, type CellState } from './recognize'
export { createOcr, type Ocr } from './ocr'
export { loadIconIndex, type IconIndex } from './icons'
export type { StageCandidate } from './infer'
export type { Box } from './image'

/**
 * 线上模型文件（$GKBENCH_DATA/static/models/，路由 /models/*，缓存 30 天）。
 * 文件名就是版本：换模型时换个文件名（同时改这里），不要原地覆盖同名文件
 */
export const OCR_MODEL_URL = `${BASE}models/en_PP-OCRv3_rec_infer.onnx`

/** 下载进度：已下载 / 预计总量（字节）。各部分没有 Content-Length（比如被 gzip）时按预计大小算，没下完前不到 100% */
export type KitProgress = { loaded: number; total: number }

/** 各部分解压后的大致大小（没有 Content-Length 时用来估进度） */
const EXPECT = { index: 1_100_000, wasm: 14_900_000, model: 9_000_000 }

async function fetchBytes(url: string, onBytes: (loaded: number, total: number) => void, expect: number): Promise<Uint8Array> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`下载失败（${r.status}）`)
  const len = Number(r.headers.get('content-length')) || 0
  // 压缩过的响应 Content-Length 是压缩后的大小，读出来的是解压后的字节，不能拿来当总量
  const total = len && !r.headers.get('content-encoding') ? len : expect
  if (!r.body) {
    const b = new Uint8Array(await r.arrayBuffer())
    onBytes(b.length, b.length)
    return b
  }
  const reader = r.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    onBytes(loaded, Math.max(total, loaded))
  }
  const out = new Uint8Array(loaded)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  onBytes(loaded, loaded)
  return out
}

export async function loadScreenshotKit(opts: { modelUrl?: string; indexUrl?: string; onProgress?: (p: KitProgress) => void } = {}): Promise<{ index: IconIndex; ocr: Ocr }> {
  const parts: Record<keyof typeof EXPECT, KitProgress> = {
    index: { loaded: 0, total: EXPECT.index }, wasm: { loaded: 0, total: EXPECT.wasm }, model: { loaded: 0, total: EXPECT.model },
  }
  const report = (part: keyof typeof EXPECT) => (loaded: number, total: number) => {
    parts[part] = { loaded, total }
    if (!opts.onProgress) return
    let l = 0, t = 0
    for (const p of Object.values(parts)) { l += p.loaded; t += p.total }
    opts.onProgress({ loaded: l, total: t })
  }
  const [index, ocr] = await Promise.all([
    fetchBytes(opts.indexUrl ?? `${BASE}api/catalog/icons`, report('index'), EXPECT.index).then(
      (b) => loadIconIndex(JSON.parse(new TextDecoder().decode(b)) as IconIndexFile),
      (e: Error) => { throw new Error(`卡面资料取不到：${e.message}`) },
    ),
    createOcr({
      model: opts.modelUrl ?? OCR_MODEL_URL,
      fetchBytes: (url, part) => fetchBytes(url, report(part), EXPECT[part]),
    }),
  ])
  return { index, ocr }
}
