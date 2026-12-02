// 回归：没调过参数的实机截图（竞技场「对手编成」长按回忆弹出的详情面板，9 张）逐字段对照期望值，外加一组合成遮挡。
// 截图只在本机，不进仓库；目录不存在时跳过。期望值在同目录 holdout-expect.json（名字按 catalog 里的写法）。
//
//   node scripts/screenshot/holdout.mjs [截图目录]
// 环境变量：HOLDOUT_DIR（截图目录，也可以用第一个参数给）；CATALOG、ICON_INDEX（必需）、OCR_MODEL（不给就不查数字）同 eval.mjs。
// 合成遮挡：拿测试台的几张编成截图（labels.mjs 的 FIXTURES，不在就跳过），把副排下半涂成面板外那种深色栏：
//   露出 70% → 照常认、卡和不遮挡时一样，但必须标「不太确定」；露出 50% → 一律不给值。
import './register.mjs'
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeImage } from './decode.mjs'
import { FIXTURES } from './labels.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIR = process.argv[2] ?? process.env.HOLDOUT_DIR
const DATA = process.env.GKBENCH_DATA ?? path.join(homedir(), 'github/gakumas-bench-data')
const CATALOG = process.env.CATALOG ?? path.join(DATA, 'static/catalog.json')
const INDEX = process.env.ICON_INDEX
if (!INDEX || !existsSync(INDEX)) { console.error('ICON_INDEX 指向 build-icon-index.mjs 生成的特征索引'); process.exit(2) }

const { recognize } = await import('../../src/lib/screenshot/recognize.ts')
const { loadIconIndex } = await import('../../src/lib/screenshot/icons.ts')
const { createOcr } = await import('../../src/lib/screenshot/ocr.ts')
const cat = JSON.parse(readFileSync(CATALOG, 'utf8'))
const index = loadIconIndex(JSON.parse(readFileSync(INDEX, 'utf8')))
let ocr = null
if (process.env.OCR_MODEL) {
  const ort = await import('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  ocr = await createOcr({ model: readFileSync(process.env.OCR_MODEL), ort })
}
const expect = JSON.parse(readFileSync(path.join(HERE, 'holdout-expect.json'), 'utf8')).files

const cardName = (v) => (v ? cat.cards[v.id]?.up?.[v.up]?.name ?? cat.cards[v.id]?.name ?? v.id : null)
const itemName = (v) => (v ? cat.items[v]?.name ?? v : null)
/** 一格的实际结果写成和期望一样的形式：有值写名字，没值写「-状态」 */
const show = (f, name) => (f.value ? name(f.value) : `-${f.state}`)

let fails = 0, checks = 0
const check = (ok, msg, bad) => { checks++; if (!ok) { fails++; bad.push(msg) } }

// ---------------------------------------------------------------- 实机截图
if (!DIR || !existsSync(DIR)) console.log(`没有本机验证集截图（${DIR ?? '没给 HOLDOUT_DIR'}），跳过`)
else {
  for (const [file, want] of Object.entries(expect)) {
    const src = path.join(DIR, file)
    if (!existsSync(src)) { console.log(file.padEnd(12), '图不在，跳过'); continue }
    const r = await recognize(decodeImage(src), { catalog: cat, index, ocr })
    const bad = []
    check(r.ok, `认不了：${r.error}`, bad)
    if (r.ok) {
      check((r.fields.idol.value ? cat.idols[r.fields.idol.value]?.name : null) === want.idol, `偶像 ${r.fields.idol.value ? cat.idols[r.fields.idol.value]?.name : '空'} ≠ ${want.idol}`, bad)
      if (ocr) {
        const got = [...r.fields.params.map((f) => f.value), r.fields.stamina.value, ...r.fields.percents.map((f) => f.value)]
        const exp = [...want.params, want.stamina, ...want.percents]
        ;['Vo', 'Da', 'Vi', '体力', 'Vo%', 'Da%', 'Vi%'].forEach((k, i) => check(got[i] === exp[i], `${k} ${got[i]} ≠ ${exp[i]}`, bad))
      }
      for (const [rk, name] of [['items', itemName], ['main', cardName], ['sub', cardName]]) {
        want[rk].forEach((w, j) => {
          const f = r.fields[rk][j]
          const got = f ? show(f, name) : '（没有这一格）'
          check(got === w, `${rk}${j} ${got} ≠ ${w}`, bad)
        })
      }
    }
    console.log(file.padEnd(12), bad.length ? `✗ ${bad.join('；')}` : '全对')
  }
}

// ---------------------------------------------------------------- 合成遮挡
const SYNTH = ['04.webp', '13.webp', '44.webp'].filter((f) => existsSync(path.join(FIXTURES, f)))
if (!SYNTH.length) console.log('没有测试台截图，跳过合成遮挡')
for (const f of SYNTH) {
  const base = decodeImage(path.join(FIXTURES, f))
  const ref = await recognize(base, { catalog: cat, index })
  if (!ref.ok) { check(false, `${f} 不遮挡也认不了`, []); console.log(f, '✗ 不遮挡也认不了'); continue }
  const b0 = ref.debug.layout.sub.boxes[0]
  for (const frac of [0.7, 0.5]) {
    // 从副排第 frac 高度起往下一格高涂成深色栏（整行，和面板外的「ステージN 審査基準」栏一样）
    const img = { width: base.width, height: base.height, data: base.data.slice() }
    const y0 = Math.round(b0.y + b0.h * frac)
    for (let y = y0; y < Math.min(img.height, y0 + b0.h); y++)
      for (let x = 0, i = y * img.width * 4; x < img.width; x++, i += 4) { img.data[i] = 42; img.data[i + 1] = 44; img.data[i + 2] = 50 }
    const r = await recognize(img, { catalog: cat, index })
    const bad = []
    r.fields.sub.forEach((c, j) => {
      const was = ref.fields.sub[j]
      if (frac >= 0.6) {
        if (!was.value) return
        check(c.value?.id === was.value.id, `sub${j} ${cardName(c.value) ?? `-${c.state}`} ≠ 不遮挡时的 ${cardName(was.value)}`, bad)
        check(c.state === 'unsure', `sub${j} 露出 ${frac * 100}% 却标 ${c.state}`, bad)
      } else check(!c.value, `sub${j} 只露出 ${frac * 100}% 却给了值 ${cardName(c.value)}（${c.state}）`, bad)
    })
    r.fields.main.forEach((c, j) => check(c.value?.id === ref.fields.main[j].value?.id, `主排 main${j} 跟着变了`, bad))
    console.log(`合成 ${f} 露出 ${frac * 100}%`.padEnd(26), bad.length ? `✗ ${bad.join('；')}` : '对')
  }
}

console.log(`\n${checks - fails}/${checks} 项对`)
process.exit(fails ? 1 : 0)
