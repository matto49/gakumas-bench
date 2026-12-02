// 开发用：给 lab.html 提供本机数据（只听 127.0.0.1，带 CORS）。
//   node lab-server.mjs <端口> 名字=路径 …   例：fixtures=<截图目录> catalog.json=<文件> …
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
const port = Number(process.argv[2] ?? 8811)
const routes = Object.fromEntries(process.argv.slice(3).map((a) => a.split('=')))
const types = { '.json': 'application/json', '.onnx': 'application/octet-stream', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' }
createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '')
  const [head, ...rest] = p.split('/')
  const base = routes[head]
  let file = base && (rest.length ? path.join(base, ...rest) : base)
  if (file && rest.some((s) => s === '..')) file = null
  try {
    if (!file || !statSync(file).isFile()) throw new Error()
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  } catch {
    res.writeHead(404); res.end('not found')
  }
}).listen(port, '127.0.0.1', () => console.log(`lab 数据 http://127.0.0.1:${port}/`, Object.keys(routes).join(' ')))
