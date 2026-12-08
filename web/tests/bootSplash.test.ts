// 进站动画的退场时机（src/lib/bootTimers.ts）：停够 MIN 且首页头图好了就擦走，最晚 MAX 一定擦走。
// 2026-12-08 晚：头图慢于 MIN 时进了「等头图」阶段，旧写法把 MAX 兜底和 gkb-ready 监听一起清掉了，动画永远不走。
// 跑法：cd web && pnpm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startBootTimers, BOOT_MIN, BOOT_MAX } from '../src/lib/bootTimers.ts'

/** 假时钟 + 假的 ready 事件源 */
function harness(readyAtStart: boolean) {
  let now = 0
  const timers: { at: number; fn: () => void; id: number }[] = []
  let nextId = 1
  const listeners = new Set<() => void>()
  const phases: string[] = []
  const stop = startBootTimers({
    isReady: () => readyAtStart,
    onReady: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    setPhase: (p) => phases.push(p),
    setTimeout: (fn, ms) => {
      const id = nextId++
      timers.push({ at: now + ms, fn, id })
      return id
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id)
      if (i >= 0) timers.splice(i, 1)
    },
  })
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const t = timers[0]
      if (!t || t.at > end) break
      timers.shift()
      now = t.at
      t.fn()
    }
    now = end
  }
  const fireReady = () => [...listeners].forEach((fn) => fn())
  return { phases, advance, fireReady, stop, listeners }
}

test('不在首页（一开始就 ready）：停够 MIN 就擦走', () => {
  const h = harness(true)
  h.advance(BOOT_MIN - 1)
  assert.deepEqual(h.phases, [])
  h.advance(1)
  assert.deepEqual(h.phases, ['out'])
})

test('首页头图在 MIN 之前好了：到 MIN 擦走', () => {
  const h = harness(false)
  h.advance(500)
  h.fireReady()
  assert.deepEqual(h.phases, [])
  h.advance(BOOT_MIN - 500)
  assert.deepEqual(h.phases, ['out'])
})

test('首页头图慢于 MIN：先进等待，头图好了马上擦走', () => {
  const h = harness(false)
  h.advance(BOOT_MIN)
  assert.deepEqual(h.phases, ['wait'])
  h.advance(300)
  h.fireReady()
  assert.deepEqual(h.phases, ['wait', 'out'])
})

test('首页头图一直不好：最晚 MAX 也要擦走（12-08 晚卡死的情形）', () => {
  const h = harness(false)
  h.advance(BOOT_MAX)
  assert.deepEqual(h.phases, ['wait', 'out'])
})

test('只擦一次；卸载后不再改状态、不留监听', () => {
  const h = harness(false)
  h.advance(BOOT_MIN)
  h.fireReady()
  h.advance(BOOT_MAX)
  assert.deepEqual(h.phases, ['wait', 'out'])
  const h2 = harness(false)
  h2.stop()
  h2.advance(BOOT_MAX * 2)
  h2.fireReady()
  assert.deepEqual(h2.phases, [])
  assert.equal(h2.listeners.size, 0)
})
