// 生成截图识别用的卡面特征索引 catalog.icons.json（放在 $GKBENCH_DATA/static/，接口 /api/catalog/icons）。
// 浏览器只下这个小文件，不下全部小图。特征的算法和浏览器里识别时完全是同一份代码（src/lib/screenshot/icons.ts）。
//
//   node scripts/screenshot/build-icon-index.mjs --catalog $GKBENCH_DATA/static/catalog.json \
//       --sprites $GKBENCH_DATA/static/sprites --variants <素材>/skill_cards[,<补的卡面目录>] --out $GKBENCH_DATA/static/catalog.icons.json
//
// --variants：cmd/catalog 的 -cards 素材目录。按角色分图的卡（…_038-amao / -jsna …）目录里只放了一张，
// 截图里显示的是这名偶像自己的那张，所以要把各角色的卡面都算进来（不带时只用 sprites 里那一张，准确率会掉，见测试台）。
// 解码图片用 ffmpeg（构建机上有），不用装 sharp。
import './register.mjs'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const I = await import('../../src/lib/screenshot/icons.ts')
const run = promisify(execFile)

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]]] : a), []))
if (!args.catalog || !args.sprites || !args.out) {
  console.error('用法：build-icon-index.mjs --catalog catalog.json --sprites sprites/ [--variants 目录,目录] --out catalog.icons.json')
  process.exit(2)
}

async function decode(file) {
  const probe = (await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])).stdout.trim()
  const [width, height] = probe.split(/[,\n]/).map(Number)
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { encoding: 'buffer', maxBuffer: 1 << 28 })
  return { width, height, data: new Uint8ClampedArray(stdout.buffer, stdout.byteOffset, stdout.length) }
}

async function pool(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) }
  }))
  return out
}

const cat = JSON.parse(readFileSync(args.catalog, 'utf8'))
const t0 = performance.now()

// 卡：catalog 里那张小图 + 素材目录里同一张卡的各角色版本（文件名 <基名>-<角色 4 字母>.png）
const variantDirs = (args.variants ?? '').split(',').filter(Boolean)
const variantFiles = new Map() // 基名 → [文件]
for (const d of variantDirs) {
  if (!existsSync(d)) { console.error('没有这个目录', d); process.exit(2) }
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.png') || !f.includes('skillcard')) continue
    const name = f.slice(0, -4)
    const m = /^(.*)-([a-z]{4})$/.exec(name)
    const base = m ? m[1] : name
    if (!variantFiles.has(base)) variantFiles.set(base, [])
    variantFiles.get(base).push(path.join(d, f))
  }
}
const baseOf = (asset) => /^(.*)-([a-z]{4})$/.exec(asset)?.[1] ?? asset
const cardJobs = []
for (const [id, c] of Object.entries(cat.cards)) {
  if (!c.asset) continue
  const seen = new Set()
  const add = (file, asset) => { if (!seen.has(asset) && existsSync(file)) { seen.add(asset); cardJobs.push({ id, asset, file }) } }
  add(path.join(args.sprites, c.asset + '.png'), c.asset)
  for (const f of variantFiles.get(baseOf(c.asset)) ?? []) add(f, path.basename(f, '.png'))
}
const cardFeats = await pool(cardJobs, 8, async (j) => I.spriteFeature(await decode(j.file), I.CARD_GEOM, false).rgb)
// 同一张卡的变体里几乎一样的（只差一点底色）只留一份
const mask = I.geomMask(I.CARD_GEOM)
const cardEntries = []
const kept = new Map()
cardJobs.forEach((j, k) => {
  const f = cardFeats[k]
  const mine = kept.get(j.id) ?? []
  if (mine.some((g) => I.corr(f, g, mask) > 0.985)) return
  mine.push(f); kept.set(j.id, mine)
  cardEntries.push({ id: j.id, asset: j.asset, f: I.toB64(f) })
})

// P 道具：一种小图一条，带上用这张图的全部道具 id
const byAsset = new Map()
for (const [id, it] of Object.entries(cat.items)) {
  if (!it.asset) continue
  if (!byAsset.has(it.asset)) byAsset.set(it.asset, [])
  byAsset.get(it.asset).push(id)
}
const itemAssets = [...byAsset.keys()].filter((a) => existsSync(path.join(args.sprites, a + '.png'))).sort()
const itemFeats = await pool(itemAssets, 8, async (a) => I.spriteFeature(await decode(path.join(args.sprites, a + '.png')), I.ITEM_GEOM, true))
const itemEntries = itemAssets.map((a, k) => ({ asset: a, ids: byAsset.get(a).sort(), f: I.toB64(itemFeats[k].rgb), a: I.toB64(itemFeats[k].alpha) }))

const doc = {
  schema: 'gkbench.icons.v1',
  card: { geom: I.CARD_GEOM, dimRow0: I.DIM_ROW0, entries: cardEntries },
  item: { geom: I.ITEM_GEOM, entries: itemEntries },
}
const json = JSON.stringify(doc)
writeFileSync(args.out, json)
const missing = Object.values(cat.cards).filter((c) => c.asset && !existsSync(path.join(args.sprites, c.asset + '.png'))).length
console.log(`卡 ${Object.keys(cat.cards).length} 张 → 特征 ${cardEntries.length} 条（候选卡面 ${cardJobs.length}，去掉几乎一样的变体后），缺小图 ${missing}；` +
  `P 道具小图 ${itemEntries.length} 种；${args.out} ${(json.length / 1024).toFixed(0)} KB，${((performance.now() - t0) / 1000).toFixed(1)} 秒`)
