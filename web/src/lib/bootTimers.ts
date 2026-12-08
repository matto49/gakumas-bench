/** 进站动画（components/BootSplash.tsx）什么时候擦走。抽出来是为了能用假时钟测（tests/bootSplash.test.ts）。
 *
 * 停够 BOOT_MIN 且 ready（首页 = 头图卡面加载完，别的页面一开始就 ready）就擦走；
 * 停够 BOOT_MIN 还没 ready 先进「等待」（斜杠轻轻闪），ready 了马上擦走；最晚 BOOT_MAX 一定擦走。
 *
 * 定时器和监听在挂载时开一次、卸载时才清：别跟着阶段变化重开。2026-12-08 晚的事故就是 effect 依赖阶段，
 * 进「等待」时 cleanup 把 MAX 兜底和 ready 监听一起清了，头图一慢动画就永远不走。 */

export const BOOT_MIN = 1450 // 最短停留：五个字 1.06 秒才全部弹完，再留 0.4 秒看清
export const BOOT_MAX = 2600 // 头图再慢也不挡着

export type BootPhase = 'wait' | 'out'

export interface BootTimerDeps {
  isReady: () => boolean
  /** 订阅 ready，返回取消订阅 */
  onReady: (fn: () => void) => () => void
  setPhase: (p: BootPhase) => void
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
}

/** 开始计时，返回清理函数（卸载时调用） */
export function startBootTimers(d: BootTimerDeps): () => void {
  let ready = d.isReady()
  let minDone = false
  let gone = false
  const go = () => {
    if (gone) return
    gone = true
    stop()
    d.setPhase('out')
  }
  const off = d.onReady(() => {
    ready = true
    if (minDone) go()
  })
  const t1 = d.setTimeout(() => {
    minDone = true
    if (ready) go()
    else d.setPhase('wait')
  }, BOOT_MIN)
  const t2 = d.setTimeout(go, BOOT_MAX)
  function stop() {
    off()
    d.clearTimeout(t1)
    d.clearTimeout(t2)
  }
  return () => {
    gone = true
    stop()
  }
}
