// 插件市场网页的纯逻辑（src/lib/plugins.ts）：审核页的权限变化、市场列表的搜索 / 分类过滤、下载量显示。
// 跑法：cd web && pnpm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterPlugins, formatCount, permissionDiff, type PluginEntry, type PluginManifest } from '../src/lib/plugins.ts'

const m = (advisors: PluginManifest['contributes'] extends infer C ? C extends { advisors?: infer A } ? A : never : never, extra: Partial<PluginManifest> = {}): PluginManifest => ({
  id: 'p', name: 'p', version: '1.0.0', contributes: { advisors }, ...extra,
})

test('第一次上架：所有接管都算新增', () => {
  const d = permissionDiff(null, m([{ kind: 'exam_advisor', modes: ['hif'] }]))
  assert.deepEqual(d, ['新增接管：考试出牌 · H.I.F'])
})

test('新版本加了育成页面和隐藏信息', () => {
  const prev = m([{ kind: 'produce_advisor', modes: ['hif'], pages: ['ACTION_SELECT'] }])
  const cur = m([{ kind: 'produce_advisor', modes: ['hif', 'nia'], pages: ['ACTION_SELECT', 'CONSULT'] }], { uses_hidden: true })
  assert.deepEqual(permissionDiff(prev, cur), ['新增接管：育成 · N.I.A', '新增接管：育成 · 页面 CONSULT', '开始使用隐藏信息'])
})

test('只减不增：没有需要重新同意的变化', () => {
  const prev = m([{ kind: 'exam_advisor', modes: ['hif', 'nia'] }])
  const cur = m([{ kind: 'exam_advisor', modes: ['hif'] }])
  assert.deepEqual(permissionDiff(prev, cur), [])
})

const entry = (id: string, extra: Partial<PluginEntry> = {}): PluginEntry => ({
  id, name: id, author: 'alice', category: 'exam', tier: 'community', version: '1.0.0', updated: '', sha256: '', size: 1,
  manifest: { id, name: id, version: '1.0.0' }, rating: { avg: 0, count: 0 }, downloads: 0, ...extra,
})

test('搜索按名称 / 作者 / 简介 / id，分类过滤', () => {
  const list = [entry('alpha', { description: '只看画面出牌' }), entry('beta', { author: 'bob', category: 'produce' }), entry('gamma', { name: '数据来源 X', category: 'source' })]
  assert.deepEqual(filterPlugins(list, '画面', 'all').map((p) => p.id), ['alpha'])
  assert.deepEqual(filterPlugins(list, 'BOB', 'all').map((p) => p.id), ['beta'])
  assert.deepEqual(filterPlugins(list, '', 'source').map((p) => p.id), ['gamma'])
  assert.deepEqual(filterPlugins(list, 'alp', 'exam').map((p) => p.id), ['alpha'])
})

test('下载量显示', () => {
  assert.equal(formatCount(0), '0')
  assert.equal(formatCount(999), '999')
  assert.equal(formatCount(1234), '1.2k')
  assert.equal(formatCount(12000), '12k')
})

test('扩权都要报：模式从具体改成全部、trust 变了、新增游戏操作 / 工具 / 上下文 / 换命令（终审 #6）', () => {
  const prev = m([{ kind: 'exam_advisor', modes: ['hif'] }, { kind: 'observation_source', trust: 'screen', pages: ['HIF_EXAM'] }], {
    acts: ['run start daily'], command: ['python', 'a.py'],
  })
  const cur = m([{ kind: 'exam_advisor' }, { kind: 'observation_source', trust: 'save', pages: ['HIF_EXAM'] }], {
    acts: ['run start daily', 'run start hajime'], command: ['python', 'b.py'],
    contributes: { advisors: [{ kind: 'exam_advisor' }, { kind: 'observation_source', trust: 'save', pages: ['HIF_EXAM'] }], tools: [{ name: 'x' }], context: true },
  })
  assert.deepEqual(permissionDiff(prev, cur), [
    '新增接管：考试出牌 · 全部模式',
    '数据来源的读数可信度：screen → save',
    '新增游戏操作：run start hajime',
    '新开给 AI 用的工具',
    '新开对话上下文',
    '换了启动命令',
  ])
})
