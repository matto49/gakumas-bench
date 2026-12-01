// 数字识别：只跑 PP-OCR 的英文识别模型（en_PP-OCRv3_rec，CTC），不跑检测模型——数字区由 stats.ts 自己裁好。
// onnxruntime-web 按需动态 import（只有真的要识别时才下载 wasm 和模型）；Node 里可以把 ort 模块直接传进来。
import { resizeBilinear, type Img } from './image'

/** en_PP-OCRv3_rec 的字典（PaddleOCR en_dict.txt 的顺序）；类 0 是 CTC blank，最后一类是空格 */
const EN_DICT = '0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~!"#$%&\'()*+,-./'
const CLASSES = ['', ...EN_DICT.split(''), ' ']

// onnxruntime-web 里用到的那一小块接口（浏览器和 Node 两种构建都满足）
type OrtTensor = { data: unknown; dims: readonly number[] }
type OrtSession = { inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>> }
export type OrtModule = {
  InferenceSession: { create(model: string | Uint8Array, opts?: object): Promise<OrtSession> }
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => OrtTensor
  env: { wasm: { numThreads?: number; wasmPaths?: unknown; wasmBinary?: ArrayBuffer | Uint8Array } }
}

export type OcrRead = { text: string; conf: number; ms: number }
export type Ocr = {
  /** 读一块裁好的单行文字；allowed = 只在这些字符里选（加 CTC blank） */
  read(img: Img, allowed: string): Promise<OcrRead>
}

const H = 48

/** RGBA → [1, 3, 48, W]，BGR 顺序，(x / 255 − 0.5) / 0.5；左右补一点白边 */
function toTensorData(img: Img): { data: Float32Array; w: number } {
  const w = Math.max(16, Math.min(640, Math.ceil((img.width / img.height) * H)))
  const r = resizeBilinear(img, w, H)
  const W = Math.ceil(w / 8) * 8 + 16
  const plane = H * W
  const out = new Float32Array(3 * plane).fill(1) // 白
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, o = y * W + x + 8
      out[o] = r.data[i + 2] / 127.5 - 1
      out[o + plane] = r.data[i + 1] / 127.5 - 1
      out[o + 2 * plane] = r.data[i] / 127.5 - 1
    }
  return { data: out, w: W }
}

/** 限定字符集的 CTC 贪心解码。conf = 输出字符各自概率的最小值（一个字不确定，整串就不确定） */
export function ctcDecode(probs: Float32Array, T: number, C: number, allowed: string): { text: string; conf: number } {
  const ids = [0, ...[...new Set(allowed)].map((ch) => CLASSES.indexOf(ch)).filter((i) => i > 0)]
  let prev = -1, text = '', conf = 1
  for (let t = 0; t < T; t++) {
    let best = 0, bp = -1
    for (const c of ids) {
      const p = probs[t * C + c]
      if (p > bp) { bp = p; best = c }
    }
    if (best !== 0 && best !== prev) { text += CLASSES[best]; conf = Math.min(conf, bp) }
    prev = best
  }
  return { text, conf: text ? conf : 0 }
}

/**
 * 建识别器。浏览器里不传 ort：动态 import onnxruntime-web 的纯 wasm 版（只有这时才下载 JS 和约 15 MB 的 wasm），
 * wasm 文件地址交给 Vite 处理（带哈希的静态资源）。Node 里把 import('onnxruntime-web') 的模块传进来。
 * model：模型地址（浏览器，线上是 /models/en_PP-OCRv3_rec_infer.onnx）或模型字节
 */
export async function createOcr(opts: {
  model: string | Uint8Array
  ort?: OrtModule
  threads?: number
  /** 浏览器里自己下载 wasm 和模型（给界面报下载进度）；不给就交给 onnxruntime 自己取 */
  fetchBytes?: (url: string, part: 'wasm' | 'model') => Promise<Uint8Array>
}): Promise<Ocr> {
  let ort = opts.ort
  let model = opts.model
  if (!ort) {
    const [mod, wasm] = await Promise.all([import('onnxruntime-web/wasm'), import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')])
    ort = mod as unknown as OrtModule
    if (opts.fetchBytes) {
      const [bin, m] = await Promise.all([
        opts.fetchBytes(wasm.default, 'wasm'),
        typeof model === 'string' ? opts.fetchBytes(model, 'model') : Promise.resolve(model),
      ])
      ort.env.wasm.wasmBinary = bin
      model = m
    } else ort.env.wasm.wasmPaths = { wasm: wasm.default }
    // 没有跨源隔离（COOP / COEP）时多线程用不了，明说单线程，免得它去试
    ort.env.wasm.numThreads = opts.threads ?? (globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1)
  } else if (opts.threads) ort.env.wasm.numThreads = opts.threads
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  const input = session.inputNames[0], output = session.outputNames[0]
  return {
    async read(img, allowed) {
      const t0 = performance.now()
      const { data, w } = toTensorData(img)
      const res = await session.run({ [input]: new ort.Tensor('float32', data, [1, 3, H, w]) })
      const o = res[output]
      const [, T, C] = o.dims
      const r = ctcDecode(o.data as Float32Array, T, C, allowed)
      return { ...r, ms: performance.now() - t0 }
    },
  }
}
