// 竞技场编成里技能卡的纯逻辑（src/lib/contestCards.ts）：选卡范围和分组顺序、换位置、强化和定制的约束。
// 跑法：cd web && pnpm test（node --test，Node 22 自带去类型）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addItem, blockAdd, cardRules, fitBatch, forSim, leftOut, CARD_GROUPS, HISTORY_MAX, idolChoices, itemOrder, pushHistory, removeHistory, normalizeCard, setCustom, setUp, swapCards } from '../src/lib/contestCards.ts'

const card = (name: string, extra: Record<string, unknown> = {}) => ({ name, rarity: 'SSR', plan: 'PLAN1', category: 'ACTIVE_SKILL', up: { '0': { name, text: '' }, '1': { name: name + '+', text: '' } }, ...extra })

// 两个偶像（amao、hski），老师（nasr，没有偶像卡）的角色卡，基础卡、睡意、传说卡、支援卡的卡、普通培育卡
const cat = {
  cards: {
    'amao-own': card('手毬固有', { own: 'i_card-amao-3-001' }),
    'hski-own': card('咲季固有', { own: 'i_card-hski-3-001' }),
    'amao-star': card('手毬启明星', { rarity: 'LEGEND', own: 'i_card-amao-3-001' }),
    'amao2-own': card('手毬另一张偶像卡的固有', { own: 'i_card-amao-2-005' }),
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
    'i_card-amao-3-001': { name: '【A】月村手毬', plan: 'PLAN1', card: 'amao-own', item: 'amao-item', item_up: 'amao-item+' },
    'i_card-amao-2-005': { name: '【C】月村手毬', plan: 'PLAN1', card: 'amao2-own' },
    'i_card-hski-3-001': { name: '【B】花海咲季', plan: 'PLAN1', card: 'hski-own' },
  },
  items: {
    'amao-item': { name: '手毬固有道具', plan: 'PLAN1', exam: true },
    'amao-item+': { name: '手毬固有道具+', plan: 'PLAN1', exam: true },
    'hski-item': { name: '咲季固有道具', plan: 'PLAN1', exam: true },
    'three-color': { name: '三色再動', rarity: 'SSR', plan: 'PLAN1', exam: true, src: 'support' },
    'common-support': { name: '支援卡打分道具（通用）', rarity: 'SR', plan: 'COMMON', exam: true, src: 'support' },
    'heal': { name: '支援卡育成道具（回体力）', rarity: 'SSR', plan: 'PLAN1', src: 'support' },
    'hif-stick': { name: 'H.I.F応援棒（剧本）', rarity: 'SR', plan: 'PLAN1', exam: true },
    'other-plan-item': { name: '别的计划', plan: 'PLAN2', exam: true, src: 'support' },
  },
} as never

test('专属卡只认这个角色的：别的角色的不能选（竞技场的回忆都是同一个角色），这个角色其他偶像卡的能选', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  assert.ok(r.cardOk('amao2-own'), '同一角色另一张偶像卡的固有卡应能选')
  assert.ok(!r.cardOk('hski-own'), '别的角色的固有卡不能选')
  assert.ok(!r.cardOk('hski-star'), '别的角色的启明星不能选')
  assert.ok(!r.cardOk('other-plan'), '别的计划的卡仍不列')
  assert.ok(r.cardOk('teacher'), '老师（没有偶像卡的角色）的卡谁都能选，收在干扰项里')
})

test('顺序：这个角色的偶像卡（这张自己的在前，再是同角色其他偶像卡的）→ 支援卡的卡 → 培育卡 → 基础卡 / 睡意 / 老师 / 传说', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  const ids = Object.keys((cat as { cards: object }).cards).filter(r.cardOk).sort(r.cardOrder)
  const groups = ids.map(r.cardGroup)
  assert.deepEqual([...new Set(groups)], ['own', 'support', 'base', 'extra'])
  assert.deepEqual(ids.filter((id) => r.cardGroup(id) === 'own'), ['amao-star', 'amao-own', 'amao2-own'],
    '这张偶像卡自己的（启明星是传说也算自己的）排前面，同角色其他偶像卡的排后面')
  assert.equal(CARD_GROUPS.own.label, '这个角色的偶像卡')
  assert.deepEqual(ids.filter((id) => r.cardGroup(id) === 'base'), ['plain-ssr', 'plain-sr'], '组内按稀有度')
  for (const id of ['basic', 'sleepy', 'legend', 'teacher']) assert.equal(r.cardGroup(id), 'extra', id)
  assert.equal(CARD_GROUPS.extra.folded, true, '干扰项默认折叠')
})

test('P 道具只列考试里有效果的、这张偶像卡自带的和支援卡发的（育成道具、剧本道具、别人的固有道具都不列）', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  const ok = Object.keys((cat as { items: object }).items).filter(r.itemOk).sort()
  assert.deepEqual(ok, ['amao-item', 'amao-item+', 'common-support', 'three-color'])
})

test('P 道具排序：自带的在前，其余按使用率从高到低，没数据的按稀有度', () => {
  const r = cardRules(cat, 'i_card-amao-3-001', 'PLAN1')
  const ids = ['common-support', 'three-color', 'amao-item']
  assert.deepEqual([...ids].sort(itemOrder(cat, r, { 'common-support': 0.6, 'three-color': 0.2 })), ['amao-item', 'common-support', 'three-color'])
  assert.deepEqual([...ids].sort(itemOrder(cat, r, {})), ['amao-item', 'three-color', 'common-support'], '没有使用率时 SSR 在 SR 前')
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

test('选偶像卡：默认只列能上当前舞台的；打开「显示其他计划」后全列出来，能上的排前面（12-06 群友：舞台已经限定计划）', () => {
  const xs = [{ id: 'a', fits: false }, { id: 'b', fits: true }, { id: 'c', fits: true }, { id: 'd', fits: false }]
  assert.deepEqual(idolChoices(xs, false).map((x) => x.id), ['b', 'c'])
  assert.deepEqual(idolChoices(xs, true).map((x) => x.id), ['b', 'c', 'a', 'd'])
})

test('最近选过的技能卡：新选的放最前、重复的挪到最前不重复记、最多记 HISTORY_MAX 张；可以删一张', () => {
  let h: string[] = []
  for (const id of ['a', 'b', 'c', 'a']) h = pushHistory(h, id)
  assert.deepEqual(h, ['a', 'c', 'b'])
  for (let i = 0; i < HISTORY_MAX + 5; i++) h = pushHistory(h, `x${i}`)
  assert.equal(h.length, HISTORY_MAX)
  assert.equal(h[0], `x${HISTORY_MAX + 4}`)
  assert.deepEqual(removeHistory(['a', 'b', 'c'], 'b'), ['a', 'c'])
})

test('加 P 道具：固有道具二花前 / 二花后只能有一个，加另一个就原位换掉；重复的不加；满 4 个不加', () => {
  const idol = { item: 'amao-item', item_up: 'amao-item+' }
  assert.deepEqual(addItem(['amao-item', 'x'], 'amao-item+', idol), ['amao-item+', 'x'])
  assert.deepEqual(addItem(['x', 'amao-item+'], 'amao-item', idol), ['x', 'amao-item'])
  assert.deepEqual(addItem(['x'], 'x', idol), ['x'])
  assert.deepEqual(addItem(['a', 'b', 'c', 'd'], 'e', idol), ['a', 'b', 'c', 'd'])
  assert.deepEqual(addItem(['a', 'b', 'c', 'amao-item'], 'amao-item+', idol), ['a', 'b', 'c', 'amao-item+'], '满了也能换版本')
  assert.deepEqual(addItem(['a'], 'b', undefined), ['a', 'b'])
})

// 不可重复（目录每档的 nodup，主数据 noDeckDuplication）：一份回忆里只能有一张；主副都有时只有主回忆那张进卡组（模拟包 build_player）
const ndCat = {
  cards: {
    nd: { name: '随心悸动', up: { '0': { name: '随心悸动', text: '', nodup: true }, '1': { name: '随心悸动+', text: '', nodup: true } } },
    rep: { name: '可重复', up: { '0': { name: '可重复', text: '' } } },
  },
  idols: {}, items: {},
} as unknown as Parameters<typeof blockAdd>[0]
const dc = (id: string, up = 0) => ({ id, up, cz: [] as [string, number][] })

test('不可重复的卡：这份回忆里已经有了就不能再加；另一份回忆、可重复的卡都能加', () => {
  assert.match(blockAdd(ndCat, [dc('nd')], 'nd') ?? '', /不可重复/)
  assert.equal(blockAdd(ndCat, [dc('rep')], 'nd'), null)
  assert.equal(blockAdd(ndCat, [dc('rep')], 'rep'), null)
  assert.equal(blockAdd(null, [dc('nd')], 'nd'), null, '没有目录时不拦')
})

test('不进卡组：不可重复的卡留强化最多的，一样就留定制最多的，再一样留主回忆那张（偶像之路实测，GKMS tower_formation _kept_copies）', () => {
  // 主回忆 +0、副回忆 +1：留副回忆那张
  let m = leftOut(ndCat, { main: [dc('nd')], sub: [dc('nd', 1)] })
  assert.deepEqual([...m.keys()], ['main:0'])
  assert.match(m.get('main:0')!, /副回忆/)
  // 强化一样、副回忆定制过：留副回忆那张
  m = leftOut(ndCat, { main: [dc('nd', 1)], sub: [{ id: 'nd', up: 1, cz: [['x', 1]] }] })
  assert.deepEqual([...m.keys()], ['main:0'])
  // 完全一样：留主回忆那张
  m = leftOut(ndCat, { main: [dc('nd')], sub: [dc('nd')] })
  assert.deepEqual([...m.keys()], ['sub:0'])
  assert.match(m.get('sub:0')!, /主回忆/)
  // 同一份回忆里两张（导入 / 拖动造成的）：同样只留一张
  m = leftOut(ndCat, { main: [dc('nd'), dc('rep'), dc('nd')], sub: [] })
  assert.deepEqual([...m.keys()], ['main:2'])
  // 可重复的卡都进
  assert.equal(leftOut(ndCat, { main: [dc('rep')], sub: [dc('rep')] }).size, 0)
})

test('交给模拟的编成：不进卡组的那几张拿掉（模拟包只会留第一张，页面先按游戏规则挑好）', () => {
  const d = forSim(ndCat, { main: [dc('nd'), dc('rep')], sub: [dc('nd', 1), dc('rep')] })
  assert.deepEqual(d.main.map((c) => c.id), ['rep'])
  assert.deepEqual(d.sub.map((c) => [c.id, c.up]), [['nd', 1], ['rep', 0]])
  const same = { main: [dc('rep')], sub: [] as ReturnType<typeof dc>[] }
  assert.equal(forSim(ndCat, same), same, '没冲突时原样返回')
})

test('按名字批量加：会撞上不可重复的卡不加，报出来', () => {
  const r = fitBatch(ndCat, { main: [dc('nd')], sub: [] }, [dc('nd'), dc('rep')], [dc('nd'), dc('nd')])
  assert.deepEqual(r.main.map((c) => c.id), ['rep'])
  assert.deepEqual(r.sub.map((c) => c.id), ['nd'])
  assert.deepEqual(r.skipped, ['nd', 'nd'])
})
