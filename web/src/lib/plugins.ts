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
  acts?: string[]
  command?: string[]
  requires?: { hiro?: string }
  contributes?: { advisors?: AdvisorDecl[]; tools?: unknown[]; context?: boolean; panels?: unknown[] }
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

/** 审核页 / 详情里的权限变化：只列「新增」的——新种类、新模式（含从具体几个改成全部）、新页面、trust 改了、开始用隐藏信息、
 *  新增游戏操作、新开 AI 工具 / 对话上下文、换了启动命令。这些都要用户重新同意（和客户端 app/extplugin 的同意范围一致）。 */
export function permissionDiff(prev: PluginManifest | null | undefined, cur: PluginManifest): string[] {
  const out: string[] = []
  const before = new Map((prev?.contributes?.advisors ?? []).map((a) => [a.kind, a]))
  // 不写 modes / pages = 全部：以前是具体几个、现在不写，算新增「全部」
  const added = (old: string[] | undefined, now: string[] | undefined): string[] | 'all' => {
    if (!old?.length) return []
    if (!now?.length) return 'all'
    return now.filter((x) => !old.includes(x))
  }
  for (const a of cur.contributes?.advisors ?? []) {
    const kind = KIND_LABEL[a.kind] ?? a.kind
    const old = before.get(a.kind)
    if (!old) {
      const modes = (a.modes ?? []).map((x) => MODE_LABEL[x] ?? x).join(' / ')
      out.push(`新增接管：${kind}${modes ? ' · ' + modes : ''}`)
      continue
    }
    const newModes = added(old.modes, a.modes)
    if (newModes === 'all') out.push(`新增接管：${kind} · 全部模式`)
    else for (const md of newModes) out.push(`新增接管：${kind} · ${MODE_LABEL[md] ?? md}`)
    const newPages = added(old.pages, a.pages)
    if (newPages === 'all') out.push(`新增接管：${kind} · 全部页面`)
    else for (const p of newPages) out.push(`新增接管：${kind} · 页面 ${p}`)
    if ((old.trust ?? '') !== (a.trust ?? '')) out.push(`${kind}的读数可信度：${old.trust || '未写'} → ${a.trust || '未写'}`)
  }
  if (cur.uses_hidden && !prev?.uses_hidden) out.push('开始使用隐藏信息')
  const newActs = (cur.acts ?? []).filter((x) => !(prev?.acts ?? []).includes(x))
  if (newActs.length) out.push('新增游戏操作：' + newActs.join('、'))
  if ((cur.contributes?.tools?.length ?? 0) > 0 && !(prev?.contributes?.tools?.length ?? 0)) out.push('新开给 AI 用的工具')
  if (cur.contributes?.context && !prev?.contributes?.context) out.push('新开对话上下文')
  if (prev && JSON.stringify(prev.command ?? []) !== JSON.stringify(cur.command ?? [])) out.push('换了启动命令')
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
