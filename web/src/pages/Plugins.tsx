// 初星助手插件市场的网页：/plugins 列表、/plugins/:id 详情（评分）、/me/plugins 作者页（建插件、传版本）、
// /admin/plugins 审核页（管理员）。接口见 server/plugins*.go。
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Download, Puzzle, ShieldAlert, Star } from 'lucide-react'
import { toast } from 'sonner'
import { api, ApiError, BASE } from '../lib/api'
import { useApi } from '../lib/hooks'
import { when } from '../lib/format'
import {
  CATEGORIES,
  categoryLabel,
  filterPlugins,
  formatCount,
  permissionDiff,
  type MyPlugin,
  type PendingItem,
  type PluginDetail,
  type PluginEntry,
} from '../lib/plugins'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cx, Empty, ErrorState, PageHeader, SectionTitle, TableSkeleton } from '../components/ui'

type Catalog = { plugins: PluginEntry[]; blocked: { id: string; reason: string }[] }
type MeInfo = { user: string; admin?: boolean }

function Stars({ avg, count }: { avg: number; count: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <Star className="size-3.5 fill-amber-400 text-amber-400" />
      {count ? `${avg.toFixed(1)}（${count}）` : '暂无评分'}
    </span>
  )
}

function TierBadge({ tier }: { tier: string }) {
  return (
    <span className={cx('rounded px-1.5 py-0.5 text-xs', tier === 'official' ? 'bg-da/15 text-da' : 'bg-muted text-muted-foreground')}>
      {tier === 'official' ? '官方' : '社区'}
    </span>
  )
}

function PluginCard({ p }: { p: PluginEntry }) {
  return (
    <Link to={`/plugins/${p.id}`} className="flex flex-col gap-1.5 rounded-lg border p-4 hover:bg-muted/50">
      <div className="flex items-center gap-2">
        <Puzzle className="size-4 text-muted-foreground" />
        <b className="truncate">{p.name}</b>
        <span className="text-xs text-muted-foreground">v{p.version}</span>
        <TierBadge tier={p.tier} />
      </div>
      {p.description && <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span>{p.author}</span>
        <span>{categoryLabel(p.category)}</span>
        <Stars avg={p.rating.avg} count={p.rating.count} />
        <span className="inline-flex items-center gap-1">
          <Download className="size-3" />
          {formatCount(p.downloads)}
        </span>
      </div>
    </Link>
  )
}

export function PluginsIndex() {
  const cat = useApi<Catalog>('api/plugins')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('all')
  const list = useMemo(() => filterPlugins(cat.data?.plugins ?? [], q, category), [cat.data, q, category])
  if (cat.error) return <ErrorState error={cat.error} onRetry={cat.reload} />
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <PageHeader
        title="插件市场"
        sub="初星助手的插件：在助手的「插件」页里一键安装。所有插件都经过审核才上架。"
        right={<Link to="/me/plugins" className="text-sm underline">我要上传插件</Link>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索名称、作者、简介" className="max-w-xs" />
        {CATEGORIES.map((c) => (
          <Button key={c.id} size="sm" variant={category === c.id ? 'default' : 'outline'} onClick={() => setCategory(c.id)}>
            {c.label}
          </Button>
        ))}
      </div>
      {cat.loading && !cat.data ? (
        <TableSkeleton rows={4} />
      ) : list.length === 0 ? (
        <Empty>没有符合条件的插件</Empty>
      ) : (
        ['official', 'community'].map((tier) => {
          const group = list.filter((p) => p.tier === tier)
          if (!group.length) return null
          return (
            <section key={tier} className="mb-6">
              <SectionTitle>{tier === 'official' ? '官方' : '社区'}</SectionTitle>
              <div className="grid gap-3 sm:grid-cols-2">
                {group.map((p) => (
                  <PluginCard key={p.id} p={p} />
                ))}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}

export function PluginPage() {
  const { id = '' } = useParams()
  const d = useApi<PluginDetail>(`api/plugins/${id}`)
  const me = useApi<MeInfo>('api/me')
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />
  if (!d.data) return <TableSkeleton rows={4} />
  const p = d.data
  const loggedIn = !!me.data?.user
  const rate = async (stars: number) => {
    try {
      await api(`api/plugins/${id}/rating`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars }) })
      toast.success(`已评 ${stars} 星`)
      d.reload()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e))
    }
  }
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader
        crumb={<Link to="/plugins">插件市场</Link>}
        title={
          <span className="flex items-center gap-2">
            {p.name} <TierBadge tier={p.tier} />
          </span>
        }
        sub={`${p.author} · v${p.version} · ${categoryLabel(p.category)} · 更新于 ${when(p.updated)}`}
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <Stars avg={p.rating.avg} count={p.rating.count} />
        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <Download className="size-3.5" /> {formatCount(p.downloads)} 次下载
        </span>
        <span className="text-sm text-muted-foreground">在初星助手的「插件」页里搜「{p.name}」安装</span>
      </div>
      <div className="mb-6 flex items-center gap-2">
        <span className="text-sm">评分：</span>
        {loggedIn ? (
          [1, 2, 3, 4, 5].map((s) => (
            <Button key={s} size="sm" variant="outline" onClick={() => rate(s)} aria-label={`${s} 星`}>
              {s}★
            </Button>
          ))
        ) : (
          <Link to={`/me?next=/plugins/${id}`} className="text-sm underline">登录后评分</Link>
        )}
      </div>
      {(p.manifest.contributes?.advisors?.length || p.manifest.uses_hidden) && (
        <section className="mb-6">
          <SectionTitle>接管与权限</SectionTitle>
          <ul className="list-disc pl-5 text-sm">
            {permissionDiff(null, p.manifest).map((x) => (
              <li key={x}>{x.replace('新增接管：', '能接管：').replace('开始使用隐藏信息', '会用画面上看不到的信息（这类对局单独标记）')}</li>
            ))}
          </ul>
        </section>
      )}
      {p.readme && (
        <section className="mb-6">
          <SectionTitle>说明</SectionTitle>
          <div className="whitespace-pre-wrap rounded-lg border p-4 text-sm">{p.readme}</div>
        </section>
      )}
      <section className="mb-6">
        <SectionTitle>版本</SectionTitle>
        <ul className="space-y-2 text-sm">
          {p.versions.map((v) => (
            <li key={v.version} className="rounded border p-3">
              <b>v{v.version}</b> <span className="text-muted-foreground">· {when(v.uploaded)}</span>
              {v.notes && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{v.notes}</p>}
            </li>
          ))}
        </ul>
      </section>
      {me.data?.admin && <AdminActions id={id} tier={p.tier} onDone={d.reload} />}
    </div>
  )
}

function AdminActions({ id, tier, onDone }: { id: string; tier: string; onDone: () => void }) {
  const post = async (body: object, ok: string) => {
    try {
      await api(`api/admin/plugins/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      toast.success(ok)
      onDone()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e))
    }
  }
  return (
    <section className="rounded-lg border border-dashed p-4">
      <SectionTitle>管理员</SectionTitle>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => post({ tier: tier === 'official' ? 'community' : 'official' }, '已改档')}>
          {tier === 'official' ? '改成社区' : '标成官方'}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={() => {
            const reason = prompt('屏蔽原因（会显示给已安装的用户）')
            if (reason) void post({ blocked: { reason } }, '已屏蔽')
          }}
        >
          <ShieldAlert className="size-4" /> 屏蔽
        </Button>
      </div>
    </section>
  )
}

export function MyPlugins() {
  const me = useApi<MeInfo>('api/me')
  const mine = useApi<{ plugins: MyPlugin[] }>(me.data?.user ? 'api/me/plugins' : null)
  if (me.error instanceof ApiError && me.error.status === 401)
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Empty>
          上传插件要先 <Link to="/me?next=/me/plugins" className="underline">用 GitHub 登录</Link>
        </Empty>
      </div>
    )
  if (me.error) return <ErrorState error={me.error} onRetry={me.reload} />
  if (!me.data || mine.loading) return <TableSkeleton rows={3} />
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader crumb={<Link to="/plugins">插件市场</Link>} title="我的插件" sub="建插件、上传新版本；每个版本都要管理员审核通过才上架。" />
      <CreatePlugin onDone={mine.reload} />
      {(mine.data?.plugins ?? []).map((p) => (
        <MyPluginRow key={p.id} p={p} onDone={mine.reload} />
      ))}
    </div>
  )
}

function CreatePlugin({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ id: '', name: '', description: '', category: 'exam' })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api('api/plugins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      toast.success('已建好，下一步上传第一个版本')
      setF({ id: '', name: '', description: '', category: 'exam' })
      onDone()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : String(err))
    }
  }
  return (
    <form onSubmit={submit} className="mb-6 grid gap-2 rounded-lg border p-4 sm:grid-cols-2">
      <SectionTitle className="sm:col-span-2">新建插件</SectionTitle>
      <Input required value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })} placeholder="插件 id（小写字母、数字、-，和 plugin.json 一致）" />
      <Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="名称" />
      <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="一句话简介" className="sm:col-span-2" />
      <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className="rounded border px-2 py-1.5 text-sm">
        {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <Button type="submit">新建</Button>
    </form>
  )
}

const STATUS_LABEL: Record<string, string> = { pending: '待审核', approved: '已上架', rejected: '退回' }

function MyPluginRow({ p, onDone }: { p: MyPlugin; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [notes, setNotes] = useState('')
  const [readme, setReadme] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!file) return
    const fd = new FormData()
    fd.append('package', file)
    fd.append('notes', notes)
    fd.append('readme', readme)
    setBusy(true)
    try {
      const r = await fetch(BASE + `api/plugins/${p.id}/versions`, { method: 'POST', body: fd, credentials: 'same-origin' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.detail ?? `${r.status}`)
      toast.success(`v${j.version} 已上传，等审核`)
      setFile(null)
      setNotes('')
      onDone()
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mb-4 rounded-lg border p-4">
      <div className="mb-2 flex items-center gap-2">
        <b>{p.name}</b>
        <span className="text-xs text-muted-foreground">{p.id}</span>
        <TierBadge tier={p.tier} />
        {p.blocked && <span className="text-xs text-destructive">已屏蔽：{p.blocked.reason}</span>}
      </div>
      <ul className="mb-3 space-y-1 text-sm">
        {(p.versions ?? []).map((v) => (
          <li key={v.version}>
            v{v.version} · {STATUS_LABEL[v.status] ?? v.status} · {when(v.uploaded)}
            {v.review_note && <span className="text-muted-foreground"> · 审核意见：{v.review_note}</span>}
          </li>
        ))}
        {!p.versions?.length && <li className="text-muted-foreground">还没有版本</li>}
      </ul>
      <form onSubmit={submit} className="grid gap-2">
        <input type="file" accept=".zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="这个版本的更新说明" />
        <Textarea value={readme} onChange={(e) => setReadme(e.target.value)} placeholder="说明（README，可选）" rows={3} />
        <Button type="submit" disabled={!file || busy}>
          {busy ? '上传中…' : '上传新版本'}
        </Button>
      </form>
    </section>
  )
}

export function AdminPlugins() {
  const q = useApi<{ pending: PendingItem[] }>('api/admin/plugins/pending')
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />
  if (!q.data) return <TableSkeleton rows={3} />
  const review = async (it: PendingItem, approve: boolean) => {
    const note = approve ? '' : (prompt('退回原因（作者能看到）') ?? '')
    if (!approve && !note) return
    try {
      await api(`api/admin/plugins/${it.plugin.id}/versions/${it.version.version}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approve, note, sha256: it.version.sha256 }), // 绑定看过的那份包：作者中途重传会 409
      })
      toast.success(approve ? '已通过' : '已退回')
      q.reload()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e))
    }
  }
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader crumb={<Link to="/plugins">插件市场</Link>} title="插件审核" sub="通过后立刻上架；新版本要看权限变化。" />
      {q.data.pending.length === 0 && <Empty>没有待审的版本</Empty>}
      {q.data.pending.map((it) => {
        const diff = permissionDiff(it.previous, it.manifest)
        return (
          <section key={it.plugin.id + it.version.version} className="mb-4 rounded-lg border p-4">
            <div className="mb-1 flex items-center gap-2">
              <b>{it.plugin.name}</b> <span className="text-xs text-muted-foreground">{it.plugin.id} · v{it.version.version} · {it.plugin.owner}</span>
            </div>
            {it.version.notes && <p className="mb-2 whitespace-pre-wrap text-sm text-muted-foreground">{it.version.notes}</p>}
            <p className="mb-2 text-sm">
              {diff.length ? '权限变化：' + diff.join('；') : '权限没有新增'} · sha256 <code className="text-xs">{it.version.sha256.slice(0, 12)}</code> ·{' '}
              {(it.version.size / 1024).toFixed(0)} KB ·{' '}
              <a className="underline" href={BASE + `api/admin/plugins/${it.plugin.id}/versions/${it.version.version}/plugin.zip`}>
                下载包看代码
              </a>
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => review(it, true)}>
                通过
              </Button>
              <Button size="sm" variant="outline" onClick={() => review(it, false)}>
                退回
              </Button>
            </div>
          </section>
        )
      })}
    </div>
  )
}
