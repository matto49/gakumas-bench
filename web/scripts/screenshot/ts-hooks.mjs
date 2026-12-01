// Node 跑 web/src 里的 TS：import 不带扩展名（Vite / bundler 写法），这里补上 .ts；@/ 指向 src/
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src')

export async function resolve(spec, ctx, next) {
  let s = spec
  if (s.startsWith('@/')) s = pathToFileURL(path.join(SRC, s.slice(2))).href
  if ((s.startsWith('.') || s.startsWith('file:')) && !/\.[cm]?[jt]sx?$|\.json$/.test(s) && ctx.parentURL) {
    const base = new URL(s, ctx.parentURL)
    for (const ext of ['.ts', '.tsx', '/index.ts']) {
      const u = new URL(base.href + ext)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(s, ctx)
}

// web/src 里个别模块在顶层读 import.meta.env（Vite 注入）；Node 里补一个最小的
export async function load(url, ctx, next) {
  const r = await next(url, ctx)
  if (url.startsWith('file:') && url.includes('/web/src/') && r.source) {
    const src = String(r.source)
    if (src.includes('import.meta.env')) return { ...r, source: src.replaceAll('import.meta.env', '({ BASE_URL: "/", DEV: false, PROD: true })') }
  }
  return r
}
