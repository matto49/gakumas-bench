// 测试台：竞技场编成截图识别逐字段对照人工标注。
// 截图和标注只在本机（gakumas-tools 的 tests/fixtures/contest_loadout 和 tests/contestLoadout.jsonl），不进仓库；不存在时跳过。
//
//   node scripts/screenshot/eval.mjs
// 环境变量：
//   GKTOOLS_DIR / CONTEST_FIXTURES / CONTEST_LABELS  标注和截图（默认 ~/github/_ext/gakumas-tools 下）
//   CATALOG      catalog.json（默认 $GKBENCH_DATA/static/catalog.json）
//   ICON_INDEX   build-icon-index.mjs 生成的 catalog.icons.json（必需）
//   SEASONS      /api/contest/seasons 的 JSON（可选，给了才评舞台反推）
//   OCR_MODEL    en_PP-OCRv3_rec_infer.onnx（不给就不评数字）
//   OUT          逐张结果和汇总写到这里（默认不写）
//   LABEL_FIXES  标注更正（默认同目录 label-fixes.json；FIXES=0 不用）
import './register.mjs'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeImage } from './decode.mjs'
import { available, loadLabels, norm, FIXTURES } from './labels.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
if (!available()) { console.log('没有本机标注截图（', FIXTURES, '），跳过'); process.exit(0) }
const DATA = process.env.GKBENCH_DATA ?? path.join(homedir(), 'github/gakumas-bench-data')
const CATALOG = process.env.CATALOG ?? path.join(DATA, 'static/catalog.json')
const INDEX = process.env.ICON_INDEX
if (!INDEX || !existsSync(INDEX)) { console.error('先用 build-icon-index.mjs 生成特征索引，ICON_INDEX 指过去'); process.exit(2) }
const OUT = process.env.OUT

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
  const t = performance.now()
  ocr = await createOcr({ model: readFileSync(process.env.OCR_MODEL), ort })
  console.log(`OCR 模型加载 ${(performance.now() - t).toFixed(0)} ms`)
}
const { labels, missing } = loadLabels(cat)
if (missing.length) console.log('标注里映射不到 catalog 的名字：', missing)
// 标注更正：标注本身错了的格子（理由写在文件里），汇总时「原标注」「更正后」两个数都给
const fixFile = process.env.LABEL_FIXES ?? path.join(HERE, 'label-fixes.json')
const fixes = process.env.FIXES === '0' || !existsSync(fixFile) ? [] : JSON.parse(readFileSync(fixFile, 'utf8')).fixes
const cardByName = new Map()
for (const [id, c] of Object.entries(cat.cards)) for (const [u, lv] of Object.entries(c.up)) cardByName.set(norm(lv.name), { id, up: Number(u) })

const only = process.argv[2]
const per = []
const tally = {}
const add = (k, ok) => { tally[k] ??= [0, 0]; tally[k][1]++; if (ok) tally[k][0]++ }
const times = []
const idolOf = new Map(Object.entries(cat.idols).map(([id, d]) => [d.card, id]))
const baseName = (s) => norm(s).replace(/\++$/, '')

for (const lab of labels) {
  if (only && !lab.file.startsWith(only)) continue
  const img = decodeImage(`${FIXTURES}/${lab.file}`)
  const t = performance.now()
  const r = await recognize(img, { catalog: cat, index, seasons, ocr })
  const ms = performance.now() - t
  times.push({ file: lab.file, ms, parts: r.debug.ms })
  const row = { file: lab.file, size: `${img.width}x${img.height}`, ms: Math.round(ms), ok: r.ok, error: r.error, wrong: [] }
  add('定位', r.ok && !!r.debug.layout && r.debug.stats?.lines.length === 4)
  if (r.ok) {
    if (ocr) {
      const want = [...lab.params, lab.stamina, ...lab.percents]
      const got = [...r.fields.params.map((f) => f.value), r.fields.stamina.value, ...r.fields.percents.map((f) => f.value)]
      const names = ['Vo', 'Da', 'Vi', '体力', 'Vo%', 'Da%', 'Vi%']
      want.forEach((w, i) => { const ok = got[i] === w; add('数字', ok); add(`数字·${names[i]}`, ok); if (!ok) row.wrong.push(`${names[i]} ${got[i]}≠${w}（${[...r.fields.params, r.fields.stamina, ...r.fields.percents][i].raw ?? ''}）`) })
    }
    for (const rk of ['main', 'sub']) lab[rk].forEach((want, j) => {
      const f = r.fields[rk][j]
      const slot = `${rk}${j}`
      const fix = fixes.find((x) => x.file === lab.file && x.slot === slot)
      if (!want) { const ok = !f.value; add('空格子 / 制限 / 裁掉', ok); if (!ok) row.wrong.push(`${slot} 应为空，认成 ${cat.cards[f.value.id]?.name}`); return }
      const gotName = f.value ? cat.cards[f.value.id]?.name : null
      const okRaw = f.value?.id === want.id
      add('技能卡 top-1（原标注）', okRaw)
      const fixedId = fix ? cardByName.get(norm(fix.to))?.id : want.id
      const ok = f.value?.id === fixedId
      add('技能卡 top-1', ok)
      add('技能卡 top-5', !!f.alts?.some((a) => a.value.id === fixedId))
      if (f.value) add('技能卡「+」', (f.value.up > 0) === (want.up > 0))
      if (!ok) row.wrong.push(`${slot} ${want.name}${fix ? `（更正为 ${fix.to}）` : ''} → ${gotName ?? `空：${f.why}`}${f.value ? ` ${f.score.toFixed(2)}` : ''}`)
      else if (fix) row.wrong.push(`（${slot} 原标注 ${want.name}，按更正 ${fix.to} 算对）`)
      if (f.value && (f.value.up > 0) !== (want.up > 0)) row.wrong.push(`${slot}「+」判成 ${f.value.up}（十字 ${f.plus.toFixed(2)}），标注 ${want.up}`)
      if (f.value && f.state === 'unsure') add('技能卡标「不确定」时其实错了', !ok)
    })
    lab.items.forEach((want, j) => {
      const f = r.fields.items[j]
      if (!want) { const ok = !f.value; add('空格子 / 制限 / 裁掉', ok); if (!ok) row.wrong.push(`P${j + 1} 应为空，认成 ${cat.items[f.value]?.name}`); return }
      const got = f.value ? cat.items[f.value]?.name : null
      const ok = got !== null && baseName(got) === baseName(want.name)
      add('P 道具 top-1', ok)
      if (ok) add('P 道具「+」', norm(got).endsWith('+') === norm(want.name).endsWith('+'))
      add('P 道具 id 完全一致', !!f.value && want.ids.includes(f.value))
      if (!ok) row.wrong.push(`P${j + 1} ${want.name} → ${got ?? `空：${f.why}`}`)
      else if (norm(got).endsWith('+') !== norm(want.name).endsWith('+')) row.wrong.push(`P${j + 1}「+」：${want.name} → ${got}（十字 ${f.plus.toFixed(2)}）`)
    })
    // 偶像：标注没有偶像，按标注主排里的固有技能卡定真值
    const truthIdols = lab.main.map((c) => c && idolOf.get(c.id)).filter(Boolean)
    if (truthIdols.length) {
      const ok = r.fields.idol.value === truthIdols[0]
      add('偶像卡反推', ok)
      if (!ok) row.wrong.push(`偶像 ${cat.idols[truthIdols[0]]?.name} → ${r.fields.idol.value ? cat.idols[r.fields.idol.value]?.name : `空：${r.fields.idol.why}`}`)
    }
    if (seasons) {
      add('舞台反推有候选', r.fields.stage.candidates.length > 0)
      add('舞台反推只有一个候选', r.fields.stage.candidates.length === 1)
      row.stage = r.fields.stage.candidates.map((c) => `${c.season.split('-').pop()}/${c.stage + 1}/${c.supportPermyriad.join('-')}`)
    }
    row.fields = {
      params: r.fields.params.map((f) => f.value), stamina: r.fields.stamina.value, percents: r.fields.percents.map((f) => f.value),
      idol: r.fields.idol.value,
      main: r.fields.main.map((f) => f.value ? `${cat.cards[f.value.id]?.name}${'+'.repeat(f.value.up)} ${f.score.toFixed(2)} ${f.state}` : `— ${f.state} ${f.why ?? ''}`),
      sub: r.fields.sub.map((f) => f.value ? `${cat.cards[f.value.id]?.name}${'+'.repeat(f.value.up)} ${f.score.toFixed(2)} ${f.state}` : `— ${f.state} ${f.why ?? ''}`),
      items: r.fields.items.map((f) => f.value ? `${cat.items[f.value]?.name} ${f.score.toFixed(2)} ${f.state}` : `— ${f.state} ${f.why ?? ''}`),
    }
  }
  per.push(row)
  console.log(lab.file.padEnd(8), `${row.ms}ms`.padStart(6), row.ok ? (row.wrong.length ? row.wrong.join('；') : '全对') : `失败：${row.error}`)
}

const pct = ([a, b]) => `${a}/${b}（${((a / b) * 100).toFixed(1)}%）`
console.log('\n汇总')
for (const [k, v] of Object.entries(tally)) console.log(' ', k.padEnd(22), pct(v))
const ms = times.map((x) => x.ms).sort((a, b) => a - b)
const q = (f) => ms[Math.min(ms.length - 1, Math.floor(ms.length * f))]
console.log(`  单张耗时（Node，含 OCR ${ocr ? '' : '：未加载'}）中位 ${q(0.5).toFixed(0)} ms，p90 ${q(0.9).toFixed(0)} ms，最大 ${ms[ms.length - 1].toFixed(0)} ms`)
const partKeys = [...new Set(times.flatMap((x) => Object.keys(x.parts)))]
console.log('  各段中位：' + partKeys.map((k) => { const v = times.map((x) => x.parts[k] ?? 0).sort((a, b) => a - b); return `${k} ${v[v.length >> 1].toFixed(0)}` }).join('，') + ' ms')
if (OUT) {
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'per-image.json'), JSON.stringify(per, null, 1))
  writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ when: new Date().toISOString(), catalog: CATALOG, index: INDEX, tally, ms: { median: q(0.5), p90: q(0.9), max: ms[ms.length - 1] }, fixes }, null, 1))
  console.log('逐张结果写在', OUT)
}

