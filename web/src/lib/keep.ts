// 刷新不丢：没填完的弹窗、贴了一半的字、页面滚到哪，记在这个标签页的 sessionStorage 里，刷新（或手机浏览器在后台把页面回收了再打开）
// 接着来；正常离开页面时清掉，下次进来是干净的。编成本身在 localStorage（contestDrafts.ts）
import { useEffect, useLayoutEffect, useState } from 'react'

const PREFIX = 'gkb-keep.'

export function readKept<T>(key: string, ok: (x: unknown) => x is T): T | null {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(PREFIX + key) ?? 'null')
    return ok(v) ? v : null
  } catch {
    return null
  }
}
function writeKept(key: string, v: unknown) {
  try {
    if (v === null || v === undefined || v === '' || v === false) sessionStorage.removeItem(PREFIX + key)
    else sessionStorage.setItem(PREFIX + key, JSON.stringify(v))
  } catch { /* 存满了或不让存：只在这次打开里有 */ }
}

/** 和 useState 一样，多记一份：刷新后从记着的开始。ok 认不认得读出来的东西，不认得就用 init */
export function useKept<T>(key: string, init: T, ok: (x: unknown) => x is T) {
  const [v, set] = useState<T>(() => readKept(key, ok) ?? init)
  useEffect(() => writeKept(key, v), [key, v])
  useEffect(() => () => writeKept(key, null), [key]) // 刷新时不会跑到这里，只有在站内离开才会
  return [v, set] as const
}

export const isText = (x: unknown): x is string => typeof x === 'string'
export const isFlag = (x: unknown): x is boolean => typeof x === 'boolean'

/** 刷新后滚回原来的地方：内容要等数据到了才有，浏览器自己恢复不了 */
export function useKeptScroll(key: string) {
  useLayoutEffect(() => {
    const y = readKept(key, (x): x is number => typeof x === 'number')
    if (y) window.scrollTo(0, y)
    const save = () => writeKept(key, Math.round(window.scrollY))
    // 手机上切走时页面可能直接被回收，只有 visibilitychange 一定会来
    const hide = () => { if (document.visibilityState === 'hidden') save() }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', hide)
      writeKept(key, null)
    }
  }, [key])
}
