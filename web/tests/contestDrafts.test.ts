// 竞技场每个舞台一份编成（src/lib/contestDrafts.ts）：切舞台不带走编成，各舞台各存各的。
// 跑法：cd web && pnpm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeDraft, draftKey, hasContent, moveDraft, putDraft, readDrafts, switchStage, writeDrafts } from '../src/lib/contestDrafts.ts'
import type { ContestLoadout } from '../src/lib/contest.ts'

const blank = (season: string, stage: number): ContestLoadout => ({
  name: '', season, stage, idol: '', params: [2000, 2000, 2000], stamina: 50, support: 0, items: [], main: [], sub: [],
})
const lo = (stage: number, idol: string, season = 's57'): ContestLoadout => ({ ...blank(season, stage), idol })
const same = (x: unknown) => x as ContestLoadout | null

test('切舞台只换当前舞台：已配的舞台回来还是原样，没配过的是空的', () => {
  let d = putDraft(readDrafts(null, same, 's57'), lo(0, 'idol-a'))
  d = switchStage(d, 's57', 2)
  assert.equal(activeDraft(d, blank).idol, '')
  assert.equal(activeDraft(d, blank).stage, 2)
  d = putDraft(d, lo(2, 'idol-c'))
  d = switchStage(d, 's57', 0)
  assert.equal(activeDraft(d, blank).idol, 'idol-a')
  d = switchStage(d, 's57', 2)
  assert.equal(activeDraft(d, blank).idol, 'idol-c')
})

test('写进去的编成按它自己的赛季和舞台存，并切到那个舞台（导入别的舞台的编成码）', () => {
  let d = putDraft(readDrafts(null, same, 's57'), lo(0, 'idol-a'))
  d = putDraft(d, lo(1, 'idol-b'))
  assert.deepEqual(d.active, { season: 's57', stage: 1 })
  assert.equal(d.drafts[draftKey('s57', 0)].idol, 'idol-a')
})

test('不同赛季的同一个舞台是两份', () => {
  let d = putDraft(readDrafts(null, same, 's57'), lo(0, 'idol-a'))
  d = switchStage(d, 's56', 0)
  assert.equal(activeDraft(d, blank).idol, '')
  assert.equal(activeDraft(d, blank).season, 's56')
})

test('把编成挪到别的舞台：原舞台变空，目标舞台被替换', () => {
  let d = putDraft(readDrafts(null, same, 's57'), lo(2, 'idol-c'))
  d = putDraft(d, lo(0, 'idol-x'))
  d = moveDraft(d, draftKey('s57', 0), lo(2, 'idol-x'))
  assert.equal(d.drafts[draftKey('s57', 0)], undefined)
  assert.equal(d.drafts[draftKey('s57', 2)].idol, 'idol-x')
  assert.deepEqual(d.active, { season: 's57', stage: 2 })
})

test('旧版只存一份草稿：读进来放到它自己的舞台，并且是当前舞台', () => {
  const d = readDrafts(JSON.stringify(lo(1, 'idol-b')), same, 's57')
  assert.deepEqual(d.active, { season: 's57', stage: 1 })
  assert.equal(activeDraft(d, blank).idol, 'idol-b')
})

test('读不出来或没存过：当前是给的赛季的舞台 1，没有编成', () => {
  for (const raw of [null, 'not json', '{"v":2,"drafts":5}']) {
    const d = readDrafts(raw, same, 's57')
    assert.deepEqual(d.active, { season: 's57', stage: 0 })
    assert.deepEqual(d.drafts, {})
  }
})

test('坏掉的舞台草稿丢掉，好的留下', () => {
  const raw = JSON.stringify({ v: 2, active: { season: 's57', stage: 1 }, drafts: { 's57:0': lo(0, 'idol-a'), 's57:1': 'bad' } })
  const d = readDrafts(raw, (x) => (x && typeof x === 'object' ? (x as ContestLoadout) : null), 's57')
  assert.deepEqual(Object.keys(d.drafts), ['s57:0'])
  assert.equal(activeDraft(d, blank).idol, '')
})

test('存的时候没动过的空编成不存', () => {
  let d = putDraft(readDrafts(null, same, 's57'), blank('s57', 0))
  d = putDraft(d, lo(1, 'idol-b'))
  const back = JSON.parse(writeDrafts(d, (l) => l.idol !== ''))
  assert.deepEqual(Object.keys(back.drafts), ['s57:1'])
  assert.deepEqual(readDrafts(writeDrafts(d, (l) => l.idol !== ''), same, 's57').active, { season: 's57', stage: 1 })
})

test('hasContent：选了偶像、道具或卡才算配过', () => {
  assert.equal(hasContent(blank('s57', 0)), false)
  assert.equal(hasContent(lo(0, 'idol-a')), true)
  assert.equal(hasContent({ ...blank('s57', 0), items: ['x'] }), true)
  assert.equal(hasContent({ ...blank('s57', 0), sub: [{ id: 'c', up: 0, cz: [] }] }), true)
})
