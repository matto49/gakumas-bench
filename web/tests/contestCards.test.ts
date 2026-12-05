// 竞技场编成里技能卡的纯逻辑（src/lib/contestCards.ts）：选卡范围和分组顺序、换位置、强化和定制的约束。
// 跑法：cd web && pnpm test（node --test，Node 22 自带去类型）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardRules, CARD_GROUPS, normalizeCard, setCustom, setUp, swapCards } from '../src/lib/contestCards.ts'

const card = (name: string, extra: Record<string, unknown> = {}) => ({ name, rarity: 'SSR', plan: 'PLAN1', category: 'ACTIVE_SKILL', up: { '0': { name, text: '' }, '1': { name: name + '+', text: '' } }, ...extra })

// 两个偶像（amao、hski），老师（nasr，没有偶像卡）的角色卡，基础卡、睡意、传说卡、支援卡的卡、普通培育卡
const cat = {
  cards: {
    'amao-own': card('手毬固有', { own: 'i_card-amao-3-001' }),
    'hski-own': card('咲季固有', { own: 'i_card-hski-3-001' }),
    'amao-star': card('手毬启明星', { rarity: 'LEGEND', own: 'i_card-amao-3-001' }),
    'hski-star': card('咲季启明星', { rarity: 'LEGEND', own: 'i_card-hski-3-001' }),
    'teacher': card('老师居然是偶像！', { own: 'char:nasr' }),
    'basic': card('魅力的基础', { rarity: 'N', plan: 'COMMON' }),
    'sleepy': card('睡意', { rarity: 'N', plan: 'COMMON', category: 'TROUBLE' }),
    'legend': card('天下无双', { rarity: 'LEGEND' }),
    'support-ssr': card('支援卡的卡', { src: 'support' }),
    'plain-sr': card('普通 SR', { rarity: 'SR' }),
    'plain-ssr': card('普通 SSR'),
    'other-plan': card('别的计划', { plan: 'PLAN2' }),
  },
  idols: {
    'i_card-amao-3-001': { name: '【A】月村手毬', plan: 'PLAN1', card: 'amao-own' },
    'i_card-hski-3-001': { name: '【B】花海咲季', plan: 'PLAN1', card: 'hski-own' },
  },
  items: {},
} as never

test('别的偶像的专属卡能选（竞技场的副回忆可以来自别的偶像）', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  assert.ok(r.cardOk('hski-own'), '别的偶像的固有卡应能选')
  assert.ok(r.cardOk('hski-star'), '别的偶像的启明星应能选')
  assert.ok(!r.cardOk('other-plan'), '别的计划的卡仍不列')
})

test('顺序：这张偶像卡的 → 支援卡的卡 → 培育卡 → 别的偶像的专属卡 → 基础卡 / 睡意 / 老师 / 传说', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  const ids = Object.keys((cat as { cards: object }).cards).filter(r.cardOk).sort(r.cardOrder)
  const groups = ids.map(r.cardGroup)
  assert.deepEqual([...new Set(groups)], ['own', 'support', 'base', 'others', 'extra'])
  assert.deepEqual(ids.filter((id) => r.cardGroup(id) === 'own'), ['amao-star', 'amao-own'], '自己的启明星（传说）也算自己的，不进干扰项')
  assert.deepEqual(ids.filter((id) => r.cardGroup(id) === 'base'), ['plain-ssr', 'plain-sr'], '组内按稀有度')
  for (const id of ['basic', 'sleepy', 'legend', 'teacher']) assert.equal(r.cardGroup(id), 'extra', id)
  assert.equal(r.cardGroup('hski-star'), 'others', '别人的启明星归别的偶像')
  assert.equal(CARD_GROUPS.extra.folded, true, '干扰项默认折叠')
})

test('换位置：同一份回忆里互换、主副回忆之间互换、拖到空格放到那份回忆末尾', () => {
  const c = (id: string) => ({ id, up: 0, cz: [] as [string, number][] })
  const l = { main: [c('a'), c('b'), c('c')], sub: [c('x')] }
  let r = swapCards(l, { g: 'main', i: 0 }, { g: 'main', i: 2 })
  assert.deepEqual(r.main.map((x) => x.id), ['c', 'b', 'a'])
  r = swapCards(l, { g: 'main', i: 1 }, { g: 'sub', i: 0 })
  assert.deepEqual([r.main.map((x) => x.id), r.sub.map((x) => x.id)], [['a', 'x', 'c'], ['b']])
  r = swapCards(l, { g: 'main', i: 0 }, { g: 'sub', i: 4 })
  assert.deepEqual([r.main.map((x) => x.id), r.sub.map((x) => x.id)], [['b', 'c'], ['x', 'a']])
  r = swapCards(l, { g: 'sub', i: 0 }, { g: 'main', i: 5 })
  assert.deepEqual([r.main.map((x) => x.id), r.sub.map((x) => x.id)], [['a', 'b', 'c', 'x'], []])
  const full = { main: 'abcdef'.split('').map(c), sub: [c('x')] }
  r = swapCards(full, { g: 'sub', i: 0 }, { g: 'main', i: 6 })
  assert.equal(r, full, '那份回忆满了：拖到空格不动')
})

test('定制必须先强化：定制时自动强化，退回未强化时定制一起清掉，读进来的「定制了没强化」也改成强化', () => {
  const plain = { id: 'a', up: 0, cz: [] as [string, number][] }
  assert.deepEqual(setCustom(plain, [['d1', 1]]), { id: 'a', up: 1, cz: [['d1', 1]] })
  const custom = { id: 'a', up: 1, cz: [['d1', 1]] as [string, number][] }
  assert.deepEqual(setUp(custom, 0), { card: { id: 'a', up: 0, cz: [] }, cleared: true })
  assert.deepEqual(setUp(plain, 1), { card: { id: 'a', up: 1, cz: [] }, cleared: false })
  assert.deepEqual(setCustom(custom, []), { id: 'a', up: 1, cz: [] }, '清空定制不动强化')
  assert.deepEqual(normalizeCard({ id: 'a', up: 0, cz: [['d1', 2]] }), { id: 'a', up: 1, cz: [['d1', 2]] })
})
