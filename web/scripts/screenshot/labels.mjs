// 测试台的标注：gakumas-tools 的 contestLoadout.jsonl（只在本机，路径可用环境变量覆盖）。
// 标注里卡 / 道具是 gakumas-tools 自己的数字 id，这里按它的 csv 取名字，再按 NFKC 名字对到攻略站 catalog。
import { readFileSync, existsSync } from 'node:fs'

export const GK = process.env.GKTOOLS_DIR ?? '/Users/matto/github/_ext/gakumas-tools'
export const FIXTURES = process.env.CONTEST_FIXTURES ?? `${GK}/tests/fixtures/contest_loadout`
export const LABELS = process.env.CONTEST_LABELS ?? `${GK}/tests/contestLoadout.jsonl`

function parseCsv(text) {
  const rows = []
  let row = [], field = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ } else if (c === '"') q = false
      else field += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  const [head, ...rest] = rows
  return rest.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}

export const norm = (s) => s.normalize('NFKC').replace(/\s+/g, '').replace(/[~〜～]/g, '~')

export function available() {
  return existsSync(FIXTURES) && existsSync(LABELS) && existsSync(`${GK}/packages/gakumas-data/csv/skill_cards.csv`)
}

/** 读标注并映射到 catalog：返回每张图的期望值，以及映射不上的名字 */
export function loadLabels(catalog) {
  const gkCards = Object.fromEntries(parseCsv(readFileSync(`${GK}/packages/gakumas-data/csv/skill_cards.csv`, 'utf8')).map((r) => [r.id, r]))
  const gkItems = Object.fromEntries(parseCsv(readFileSync(`${GK}/packages/gakumas-data/csv/p_items.csv`, 'utf8')).map((r) => [r.id, r]))
  const cardByName = new Map()
  for (const [id, c] of Object.entries(catalog.cards))
    for (const [u, lv] of Object.entries(c.up)) if (!cardByName.has(norm(lv.name))) cardByName.set(norm(lv.name), { id, up: Number(u) })
  const itemsByName = new Map()
  for (const [id, it] of Object.entries(catalog.items)) {
    const k = norm(it.name)
    if (!itemsByName.has(k)) itemsByName.set(k, [])
    itemsByName.get(k).push(id)
  }
  const missing = new Set()
  const card = (gid) => {
    if (!gid) return null
    const r = gkCards[gid]
    const t = r && cardByName.get(norm(r.name))
    if (!t) { missing.add(`card ${gid} ${r?.name}`); return { name: r?.name ?? String(gid), id: null, up: null } }
    return { name: r.name, ...t }
  }
  const item = (gid) => {
    if (!gid) return null
    const r = gkItems[gid]
    const ids = r && itemsByName.get(norm(r.name))
    if (!ids) { missing.add(`item ${gid} ${r?.name}`); return { name: r?.name ?? String(gid), ids: [] } }
    return { name: r.name, ids }
  }
  const out = readFileSync(LABELS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((d) => ({
    file: d.file.split('/').pop(), note: d.note,
    params: d.params.slice(0, 3), stamina: d.params[3], percents: d.percents,
    items: d.pItems.map(item), main: d.skillCards[0].map(card), sub: d.skillCards[1].map(card),
  }))
  return { labels: out, missing: [...missing] }
}
