// 初星助手插件市场：接口类型和网页用的纯逻辑（服务器见 server/plugins*.go，设计见 hiro-gakumas-hero
// docs/ryugi/specs/2026-12-07-plugin-market-design.md 第 5 节）。

export type AdvisorDecl = { kind: string; modes?: string[]; pages?: string[]; trust?: string }

export type PluginManifest = {
  id: string
  name: string
  version: string
  description?: string
  category?: string
  uses_hidden?: boolean
  requires?: { hiro?: string }
  contributes?: { advisors?: AdvisorDecl[] }
}

export type PluginEntry = {
  id: string
  name: string
  description?: string
  author: string
  category: string
  tier: 'official' | 'community'
  homepage?: string
  repo?: string
  version: string
  updated: string
  sha256: string
  size: number
  manifest: PluginManifest
  rating: { avg: number; count: number }
  downloads: number
}

export type VersionMeta = {
  version: string
  sha256: string
  size: number
  uploaded: string
  notes?: string
  status: 'pending' | 'approved' | 'rejected'
  reviewer?: string
  reviewed?: string
  review_note?: string
}

export type PluginDetail = PluginEntry & { readme?: string; versions: VersionMeta[] }

export type MyPlugin = {
  id: string
  owner: string
  name: string
  description?: string
  category: string
  tier: 'official' | 'community'
  created: string
  blocked?: { reason: string; at: string }
  versions?: VersionMeta[]
}

export type PendingItem = { plugin: MyPlugin; version: VersionMeta; manifest: PluginManifest; previous?: PluginManifest }

export const CATEGORIES: { id: string; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'exam', label: '考试出牌' },
  { id: 'produce', label: '育成' },
  { id: 'source', label: '数据来源' },
  { id: 'tools', label: '面板与工具' },
]

export const categoryLabel = (id?: string) => CATEGORIES.find((c) => c.id === id)?.label ?? '面板与工具'

const KIND_LABEL: Record<string, string> = { exam_advisor: '考试出牌', produce_advisor: '育成', observation_source: '数据来源' }
const MODE_LABEL: Record<string, string> = { hif: 'H.I.F', hajime: '初', nia: 'N.I.A', tower: '偶像之路' }

/** 审核页 / 详情里的权限变化：只列「新增」的（新种类、新模式、新页面、开始用隐藏信息）——这些要用户重新同意 */
export function permissionDiff(prev: PluginManifest | null | undefined, cur: PluginManifest): string[] {
  const out: string[] = []
  const before = new Map((prev?.contributes?.advisors ?? []).map((a) => [a.kind, a]))
  for (const a of cur.contributes?.advisors ?? []) {
    const kind = KIND_LABEL[a.kind] ?? a.kind
    const old = before.get(a.kind)
    const newModes = (a.modes ?? []).filter((x) => !old?.modes?.includes(x))
    const newPages = (a.pages ?? []).filter((x) => !old?.pages?.includes(x))
    if (!old) {
      const modes = (a.modes ?? []).map((x) => MODE_LABEL[x] ?? x).join(' / ')
      out.push(`新增接管：${kind}${modes ? ' · ' + modes : ''}`)
      continue
    }
    for (const md of newModes) out.push(`新增接管：${kind} · ${MODE_LABEL[md] ?? md}`)
    for (const p of newPages) out.push(`新增接管：${kind} · 页面 ${p}`)
  }
  if (cur.uses_hidden && !prev?.uses_hidden) out.push('开始使用隐藏信息')
  return out
}

/** 市场列表：按名称 / 作者 / 简介 / id 搜（不分大小写），再按分类筛 */
export function filterPlugins(list: PluginEntry[], q: string, category: string): PluginEntry[] {
  const needle = q.trim().toLowerCase()
  return list.filter((p) => {
    if (category !== 'all' && p.category !== category) return false
    if (!needle) return true
    return [p.name, p.author, p.description ?? '', p.id].some((s) => s.toLowerCase().includes(needle))
  })
}

/** 下载量：999 以内原样，往上 1.2k、12k */
export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  const k = n / 1000
  return (k < 10 ? k.toFixed(1).replace(/\.0$/, '') : String(Math.round(k))) + 'k'
}
