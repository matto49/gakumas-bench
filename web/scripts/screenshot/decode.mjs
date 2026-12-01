// Node 侧解码截图成 ImageData 同形对象（RGBA）：用 ffmpeg，免装 sharp / canvas
import { execFileSync } from 'node:child_process'

export function decodeImage(file) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim()
  const [width, height] = probe.split(/[,\n]/).map(Number)
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  if (buf.length !== width * height * 4) throw new Error(`decode ${file}: ${buf.length} bytes for ${width}x${height}`)
  return { width, height, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length) }
}

/** RGBA → PNG 文件（调试图） */
export function writePng(file, img) {
  execFileSync('magick', ['-size', `${img.width}x${img.height}`, '-depth', '8', 'rgba:-', file], { input: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length) })
}
