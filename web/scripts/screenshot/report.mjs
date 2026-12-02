// 对照页：对一个目录里的截图跑识别，生成本地 HTML，每个格子「截图里裁出来的样子 | 认成的那张卡 / 道具的图」并排，
// 给没有人工标注的新截图（如实机采的验证集）逐格目测核对用。
//
//   node scripts/screenshot/report.mjs <截图目录> <输出目录>
// 环境变量同 eval.mjs：CATALOG、ICON_INDEX（必需）、OCR_MODEL、SEASONS；SPRITES（卡面小图目录，默认 $GKBENCH_DATA/static/sprites）
import './register.mjs'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { decodeImage } from './decode.mjs'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) { console.error('用法：report.mjs <截图目录> <输出目录>'); process.exit(2) }
const DATA = process.env.GKBENCH_DATA ?? path.join(homedir(), 'github/gakumas-bench-data')
const CATALOG = process.env.CATALOG ?? path.join(DATA, 'static/catalog.json')
const SPRITES = process.env.SPRITES ?? path.join(DATA, 'static/sprites')
const INDEX = process.env.ICON_INDEX
if (!INDEX || !existsSync(INDEX)) { console.error('ICON_INDEX 指向 build-icon-index.mjs 生成的特征索引'); process.exit(2) }

const { recognize } = await import('../../src/lib/screenshot/recognize.ts')
const { loadIconIndex } = await import('../../src/lib/screenshot/icons.ts')
const { createOcr } = await import('../../src/lib/screenshot/ocr.ts')
const cat = JSON.parse(readFileSync(CATALOG, 'utf8'))
const index = loadIconIndex(JSON.parse(readFileSync(INDEX, 'utf8')))
const seasons = process.env.SEASONS ? JSON.parse(readFileSync(process.env.SEASONS, 'utf8')) : undefined
let ocr = null
if (process.env.OCR_MODEL) {
  const ort = await import('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  ocr = await createOcr({ model: readFileSync(process.env.OCR_MODEL), ort })
}

mkdirSync(path.join(out, 'img'), { recursive: true })
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const sprite = (asset) => {
  if (!asset) return ''
  for (const ext of ['.png', '.webp']) {
    const f = path.join(SPRITES, asset + ext)
    if (existsSync(f)) return `file://${f}`
  }
  return ''
}
const SCALE = 0.75
const crop = (src, img, b, size = 64) => {
  const k = size / Math.max(b.w, b.h)
  return `<span class="crop" style="width:${Math.round(b.w * k)}px;height:${Math.round(b.h * k)}px;background-image:url('${src}');background-size:${Math.round(img.width * k)}px ${Math.round(img.height * k)}px;background-position:-${Math.round(b.x * k)}px -${Math.round(b.y * k)}px"></span>`
}
const STATE = { ok: '有把握', unsure: '没把握', empty: '空', cropped: '裁掉', duplicate: '重复', restricted: '制限', unknown: '认不出' }

const files = readdirSync(dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort()
const pages = []
const summary = []
for (const file of files) {
  const src = path.join(dir, file)
  copyFileSync(src, path.join(out, 'img', file))
  const rel = `img/${file}`
  const img = decodeImage(src)
  const t = performance.now()
  const r = await recognize(img, { catalog: cat, index, seasons, ocr })
  const ms = Math.round(performance.now() - t)
  if (!r.ok) {
    summary.push({ file, ok: false, error: r.error, ms })
    pages.push(`<section><h2>${esc(file)}</h2><p class="bad">认不了：${esc(r.error)}</p><img src="${rel}" width="${img.width * SCALE / 2}"></section>`)
    continue
  }
  const boxes = Object.fromEntries(r.debug.boxes.map((b) => [b.label, b.box]))
  const cardRow = (rk, fields) => fields.map((f, j) => {
    const b = r.debug.layout?.[rk]?.boxes?.[j]
    const c = f.value ? cat.cards[f.value.id] : null
    const name = c ? `${c.up?.[f.value.up]?.name ?? c.name}` : '—'
    const alts = (f.alts ?? []).slice(0, 3).map((a) => esc(cat.cards[a.value.id]?.up?.[a.value.up]?.name ?? cat.cards[a.value.id]?.name)).join(' / ')
    return `<div class="cell ${f.state}">${b ? crop(rel, img, b) : ''}<img class="spr" src="${sprite(c?.asset)}"><div class="nm">${esc(name)}</div><div class="st">${STATE[f.state] ?? f.state}${f.value ? ` ${f.score.toFixed(2)}` : ''}</div>${alts ? `<div class="alt">备选：${alts}</div>` : ''}${f.why && !f.value ? `<div class="alt">${esc(f.why)}</div>` : ''}</div>`
  }).join('')
  const items = r.fields.items.map((f, j) => {
    const b = r.debug.layout?.items?.boxes?.[j]
    const it = f.value ? cat.items[f.value] : null
    return `<div class="cell ${f.state}">${b ? crop(rel, img, b) : ''}<img class="spr" src="${sprite(it?.asset)}"><div class="nm">${esc(it?.name ?? '—')}</div><div class="st">${STATE[f.state] ?? f.state}${f.value ? ` ${f.score.toFixed(2)}` : ''}</div></div>`
  }).join('')
  const nums = ['Vo', 'Da', 'Vi'].map((k, i) => `${k} <b>${r.fields.params[i].value ?? '?'}</b>`).join(' · ') +
    ` · 体力 <b>${r.fields.stamina.value ?? '?'}</b> · 倍率 ${r.fields.percents.map((f) => `<b>${f.value ?? '?'}</b>%`).join(' / ')}`
  const numCrops = ['Vo', 'Da', 'Vi', '体力'].map((k) => boxes[k] ? crop(rel, img, boxes[k], 90) : '').join(' ')
  const idol = r.fields.idol.value ? cat.idols[r.fields.idol.value] : null
  const stage = r.fields.stage.candidates.map((c) => `${c.season.split('-').pop()} 季 舞台 ${c.stage + 1}`).join('、') || '（没有候选）'
  summary.push({
    file, ok: true, ms, idol: idol?.name, params: r.fields.params.map((f) => f.value), stamina: r.fields.stamina.value,
    percents: r.fields.percents.map((f) => f.value),
    items: r.fields.items.map((f) => (f.value ? `${cat.items[f.value]?.name} [${f.state}]` : `— [${f.state}]`)),
    main: r.fields.main.map((f) => (f.value ? `${cat.cards[f.value.id]?.up?.[f.value.up]?.name ?? cat.cards[f.value.id]?.name} [${f.state} ${f.score.toFixed(2)}]` : `— [${f.state}]`)),
    sub: r.fields.sub.map((f) => (f.value ? `${cat.cards[f.value.id]?.up?.[f.value.up]?.name ?? cat.cards[f.value.id]?.name} [${f.state} ${f.score.toFixed(2)}]` : `— [${f.state}]`)),
    cells: ['main', 'sub', 'items'].flatMap((rk) => (rk === 'items' ? r.fields.items : r.fields[rk]).map((f, j) => ({
      slot: `${rk}${j}`, box: r.debug.layout?.[rk]?.boxes?.[j] ?? null, state: f.state,
      asset: rk === 'items' ? (f.value ? cat.items[f.value]?.asset : null) : (f.value ? cat.cards[f.value.id]?.asset : null),
    }))),
  })
  pages.push(`<section><h2>${esc(file)} <small>${ms} ms</small></h2>
<div class="row"><img class="full" src="${rel}"><div class="info">
<p>偶像：<b>${esc(idol?.name ?? '—')}</b>（${esc(r.fields.idol.why ?? '')}）</p>
<p>${nums}</p><p class="crops">${numCrops}</p><p>舞台：${esc(stage)}</p>
<h3>P 道具</h3><div class="cells">${items}</div>
<h3>主回忆技能卡</h3><div class="cells">${cardRow('main', r.fields.main)}</div>
<h3>副回忆技能卡</h3><div class="cells">${cardRow('sub', r.fields.sub)}</div>
</div></div></section>`)
  console.log(file, ms, 'ms', idol?.name ?? '—')
}
writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2))
writeFileSync(path.join(out, 'report.html'), `<!doctype html><meta charset="utf-8"><title>竞技场截图识别对照</title>
<style>
body{font:14px/1.5 system-ui,-apple-system,"PingFang SC",sans-serif;margin:24px;color:#222;background:#fafaf8}
section{background:#fff;border:1px solid #e5e2dc;border-radius:10px;padding:16px;margin-bottom:24px}
h2{margin:0 0 8px;font-size:17px}h2 small{color:#888;font-weight:400}h3{margin:14px 0 6px;font-size:14px}
.row{display:flex;gap:20px;align-items:flex-start}.full{width:270px;border-radius:6px;border:1px solid #ddd}
.cells{display:flex;flex-wrap:wrap;gap:8px}.cell{width:150px;border:1px solid #ddd;border-radius:8px;padding:6px;display:grid;grid-template-columns:auto auto;gap:4px;align-items:center}
.cell .nm,.cell .st,.cell .alt{grid-column:1/3}.cell .nm{font-weight:600}.cell .st,.cell .alt{color:#666;font-size:12px}
.cell.unsure{background:#fff7df;border-color:#e8c45c}.cell.unknown{background:#fde8e6;border-color:#d9776b}.cell.empty,.cell.cropped,.cell.restricted{opacity:.6}
.crop{display:inline-block;background-repeat:no-repeat;border-radius:4px;outline:1px solid #ccc}.spr{width:64px;height:64px;object-fit:contain}
.crops .crop{margin-right:6px}.bad{color:#b3261e}
</style>
<h1>竞技场截图识别对照（${files.length} 张）</h1>
<p>每格左边是截图里裁出来的样子，右边是认成的那张卡 / 道具的图；黄 = 没把握，红 = 认不出。数字下面是截图里对应的数字框。</p>
${pages.join('\n')}`)
console.log('写到', path.join(out, 'report.html'))
