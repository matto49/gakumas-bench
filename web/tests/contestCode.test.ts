// 竞技场编成的统合码（src/lib/contestCode.ts）：页面编成 ⇄ 码里的编成、结果附带的数字。编码本身在服务器上，见 tests/test_codes.py
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findCode, fromCodeDoc, pkgTag, readResultNote, resultNote, toCodeDoc } from '../src/lib/contestCode.ts'
import type { ContestLoadout } from '../src/lib/contest.ts'

const lo: ContestLoadout = {
  name: '名字不进码', season: 'pvp_rate_config-58', stage: 2, idol: 'i_card-hmsz-3-018', params: [2100, 2700, 1200], stamina: 57, support: 1.88,
  items: ['pitem_a'], main: [{ id: 'p_card-1', up: 1, cz: [['z1', 2], ['z2', 0]] }], sub: [],
  src: { main: [2000, 2600, 1100, 50], sub: [500, 500, 500, 35] },
}

test('编成 → 码里的编成：空位补齐，没做的定制不写，名字和主副两行的数值不带', () => {
  const d = toCodeDoc(lo)
  assert.deepEqual(d.items, ['pitem_a', null, null, null])
  assert.equal(d.main.length, 6)
  assert.deepEqual(d.main[0], ['p_card-1', 1, { z1: 2 }])
  assert.deepEqual([d.support, d.stamina, d.mode, 'name' in d, 'src' in d], [1.88, 57, '#', false, false])
})

test('支援加成留两位小数，数值取整：不然码会变长', () => {
  const d = toCodeDoc({ ...lo, support: 0.1 + 0.2, params: [2100.6, NaN, -3] })
  assert.equal(d.support, 0.3)
  assert.deepEqual(d.params, [2101, 0, 0])
})

test('码里的编成 → 页面编成：空位去掉', () => {
  const l = fromCodeDoc(toCodeDoc(lo))
  assert.deepEqual([l.season, l.stage, l.idol, l.support, l.stamina], [lo.season, 2, lo.idol, 1.88, 57])
  assert.deepEqual(l.items, ['pitem_a'])
  assert.deepEqual(l.main, [{ id: 'p_card-1', up: 1, cz: [['z1', 2]] }])
  assert.deepEqual(l.sub, [])
})

test('从粘贴的文字里找码：光是码、本站和 GKMS 网站的链接、带结果的；别的不认', () => {
  const plain = 'GkmscodeCE_40ndZ5Hw-V6Dmqc', noted = 'GkmscodeCE_40ndZ5.R-rs-1a-2b.Dmqc-_'
  assert.equal(findCode(`  ${plain}\n`), plain)
  assert.equal(findCode(`看看这个 https://gakumas.wiki/contest?c=${plain}&x=1`), plain)
  assert.equal(findCode(`https://example.org/contest/sim#c=${plain}`), plain)
  assert.equal(findCode(`https://gakumas.wiki/contest?r=${encodeURIComponent(noted)}`), noted)
  assert.equal(findCode('GC1abcdef'), null)
  assert.equal(findCode('100%'), null)
})

test('结果的数字写进备注再读回来；不是结果的备注不认', () => {
  const x = { runs: 1000, pkg: 'a1019ca2 rev607 S58 · 镜像 41a909ee', stats: { n: 1000, min: 0, p10: 812345, median: 1000001, mean: 1012345.6, p90: 1200000, max: 1500000 } }
  const note = resultNote(x)
  assert.match(note, /^[0-9A-Za-z-]{1,160}$/) // 服务器只收这些字符（server/contest_code.go）
  assert.deepEqual(readResultNote(note), { runs: 1000, pkg: pkgTag(x.pkg), stats: { ...x.stats, mean: 1012346 } })
  for (const bad of [null, '', '我的编成', 'R-1-2', note + '-1', note.replace('R-', 'Q-')]) assert.equal(readResultNote(bad), null)
})
