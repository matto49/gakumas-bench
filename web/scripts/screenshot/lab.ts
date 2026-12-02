// lab.html 的脚本：逐张识别，结果放在 window.__lab（给自动化读），框画在 canvas 上
import { recognize } from '../../src/lib/screenshot/recognize'
import { loadScreenshotKit } from '../../src/lib/screenshot'
import type { Catalog } from '../../src/lib/api'
import type { ContestSeasons } from '../../src/lib/contest'

const q = new URLSearchParams(location.search)
const data = (q.get('data') ?? 'http://127.0.0.1:8811/').replace(/\/?$/, '/')
const files = (q.get('files') ?? '01.webp').split(',').filter(Boolean)
const status = document.getElementById('status')!
const out = document.getElementById('out')!
type LabResult = { file: string; ms: number[]; fields: unknown; loadout: unknown; error?: string }
const lab: { ready: boolean; done: boolean; loadMs: Record<string, number>; results: LabResult[]; error?: string } = { ready: false, done: false, loadMs: {}, results: [] }
;(window as unknown as { __lab: typeof lab }).__lab = lab

async function main() {
  let t = performance.now()
  const [catalog, seasons] = await Promise.all([
    fetch(data + 'catalog.json').then((r) => r.json() as Promise<Catalog>),
    fetch(data + 'seasons.json').then((r) => r.json() as Promise<ContestSeasons>),
  ])
  lab.loadMs.catalog = performance.now() - t
  t = performance.now()
  const kit = await loadScreenshotKit({ indexUrl: data + 'catalog.icons.json', modelUrl: data + 'en_PP-OCRv3_rec_infer.onnx' })
  lab.loadMs.kit = performance.now() - t
  lab.ready = true
  for (const f of files) {
    status.textContent = `识别 ${f}…`
    const blob = await fetch(data + 'fixtures/' + f).then((r) => r.blob())
    const bmp = await createImageBitmap(blob)
    const ms: number[] = []
    let r = null
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now()
      r = await recognize(bmp, { catalog, seasons, ...kit })
      ms.push(performance.now() - t0)
    }
    if (!r) continue
    const name = (id: string, up = 0) => (catalog.cards[id]?.up[String(up)]?.name ?? id)
    const fields = {
      params: r.fields.params.map((x) => x.value), stamina: r.fields.stamina.value, percents: r.fields.percents.map((x) => x.value),
      idol: r.fields.idol.value, main: r.fields.main.map((x) => (x.value ? name(x.value.id, x.value.up) : `— ${x.state}`)),
      sub: r.fields.sub.map((x) => (x.value ? name(x.value.id, x.value.up) : `— ${x.state}`)),
      items: r.fields.items.map((x) => (x.value ? catalog.items[x.value]?.name : `— ${x.state}`)),
      stage: r.fields.stage.candidates.map((c) => `${c.season.split('-').pop()}/${c.stage + 1}/${c.supportPermyriad.join('-')}`),
    }
    lab.results.push({ file: f, ms, fields, loadout: r.loadout, error: r.error })
    // 框
    const c = document.createElement('canvas')
    c.width = bmp.width; c.height = bmp.height
    const g = c.getContext('2d')!
    g.drawImage(bmp, 0, 0)
    g.lineWidth = Math.max(2, bmp.width / 300)
    const color: Record<string, string> = { card: '#e00', item: '#00f', number: '#c0c', percent: '#0a0' }
    for (const b of r.debug.boxes) { g.strokeStyle = color[b.kind] ?? '#000'; g.strokeRect(b.box.x, b.box.y, b.box.w, b.box.h) }
    document.getElementById('shots')!.append(c)
    out.textContent = JSON.stringify(lab, null, 1)
  }
  lab.done = true
  status.textContent = '完成'
  out.textContent = JSON.stringify(lab, null, 1)
}
main().catch((e) => { lab.error = String(e?.stack ?? e); lab.done = true; status.textContent = '出错：' + e })
