import { Fragment, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cx } from '../ui'

/** 一个可选的东西：图标、名字、一行说明。group：弹窗上方按它分组筛选（有两组以上才出现）；alt：另一种语言的名字（也能搜） */
export type PickItem = { id: string; name: string; sub?: string; img?: string; text?: string; group?: string; alt?: string
  /** 现在不能选的原因（比如这份回忆里已经有这张不可重复的卡）：格子变灰、点不了，回车也跳过 */
  disabled?: string }

/** 搜索时名字对得上的排前面：名字一样 → 名字开头 → 名字里有 → 只是效果或编号里有 */
function rank(x: PickItem, t: string) {
  const names = [x.name, x.alt ?? ''].map((n) => n.toLowerCase())
  if (names.includes(t)) return 0
  if (names.some((n) => n.startsWith(t))) return 1
  if (names.some((n) => n.includes(t))) return 2
  return 3
}

/** 选择弹窗：上面搜索（和分组筛选），下面图标网格；点一个就加（multi：弹窗不关，可以连续加）；
 *  搜索框里按回车加排第一的那个，multi 时清空搜索框接着输下一个。
 *  wide：弹窗更宽、图标更大（竞技场选技能卡 / P 道具）。sections：不搜索、看「全部」时按这几组分段显示（顺序照给的），
 *  folded 的组默认收起、点了展开；搜索时照样搜得到（12-06 群友反馈：基础卡这些干扰项放最后、默认折叠） */
export function Picker({ open, title, items, onPick, onClose, multi, note, wide, sections, footer, pinned, selected }: {
  open: boolean; title: string; items: PickItem[]; onPick: (id: string) => void; onClose: () => void; multi?: boolean; note?: string
  wide?: boolean; sections?: { label: string; folded?: boolean }[]
  /** 列表下面的一块（比如「显示其他计划的偶像」开关） */
  footer?: React.ReactNode
  /** 分段显示时插在 after 这一组下面的一组（比如「最近选过」）：ids 按给的顺序，只列 items 里有的；每张可以删、整组可以清空。
   *  after 这一组不在时放最前 */
  pinned?: { after: string; label: string; ids: string[]; onRemove: (id: string) => void; onClear: () => void }
  /** 已经选上的（比如这一组回忆里现在的技能卡）：列在搜索框下面，每个可以删；同一张可以出现两次，按位置删 */
  selected?: { label: string; xs: PickItem[]; max: number; onRemove: (i: number) => void }
}) {
  const [q, setQ] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [added, setAdded] = useState<string[]>([])
  const [unfolded, setUnfolded] = useState<string[]>([])
  const groups = useMemo(() => [...new Set(items.map((x) => x.group).filter((g): g is string => !!g))], [items])
  const bilingual = items.some((x) => x.alt)
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    let xs = group && groups.includes(group) ? items.filter((x) => x.group === group) : items
    if (t) {
      xs = xs.filter((x) => (x.name + ' ' + (x.alt ?? '') + ' ' + (x.sub ?? '') + ' ' + (x.text ?? '') + ' ' + x.id).toLowerCase().includes(t))
      const r = new Map(xs.map((x) => [x.id, rank(x, t)]))
      xs = [...xs].sort((a, b) => r.get(a.id)! - r.get(b.id)!)
    }
    return xs.slice(0, 240)
  }, [items, q, group, groups])
  // 分段显示：没在搜、看的是「全部」时才分段；收起的组不出格子（回车也不会加到它）
  const segmented = !!sections && !q.trim() && !(group && groups.includes(group))
  const segs = useMemo(() => !segmented || !sections ? [] : sections
    .map((sec) => ({ ...sec, xs: items.filter((x) => x.group === sec.label), open: !sec.folded || unfolded.includes(sec.label) }))
    .filter((sec) => sec.xs.length > 0), [segmented, sections, items, unfolded])
  const first = segmented ? segs.find((sec) => sec.open && sec.xs.some((x) => !x.disabled))?.xs.find((x) => !x.disabled) : shown.find((x) => !x.disabled)
  const pinnedXs = useMemo(() => {
    if (!pinned) return []
    const by = new Map(items.map((x) => [x.id, x]))
    return pinned.ids.map((id) => by.get(id)).filter((x): x is PickItem => !!x)
  }, [pinned, items])
  const reset = () => { setQ(''); setGroup(null); setAdded([]); setUnfolded([]) }
  const take = (id: string) => { if (items.find((x) => x.id === id)?.disabled) return; onPick(id); setAdded((a) => [...a, id]); if (!multi) { onClose(); reset() } }
  const pinnedBlock = segmented && pinned && pinnedXs.length > 0 && (
    <section key="__pinned" aria-label={pinned.label}>
      <h4 className="sticky top-0 z-10 mb-1.5 flex items-center gap-2 bg-surface py-1 text-[12.5px] font-bold text-ink-2">
        {pinned.label}<span className="num font-normal text-ink-3">{pinnedXs.length}</span>
        <button type="button" onClick={pinned.onClear}
          className="min-h-[32px] cursor-pointer rounded-full border border-line px-3 text-[12px] font-semibold text-ink-2 hover:border-line-strong">清空</button>
      </h4>
      <Grid xs={pinnedXs} wide={wide} added={added} take={take} onRemove={pinned.onRemove} />
    </section>
  )
  const pinnedFirst = !!pinnedBlock && !segs.some((sec) => sec.label === pinned?.after)
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); reset() } }}>
      <DialogContent className={cx('flex max-h-[calc(100dvh-2rem)] flex-col gap-3 p-4', wide ? 'sm:max-w-5xl' : 'sm:max-w-3xl')}>
        <div>
          <DialogTitle className="text-[16px] font-bold">{title}</DialogTitle>
          <DialogDescription className="mt-0.5">{note ?? (multi ? '点一个加一个，可以连续加；搜索框里按回车加排第一的；加完点右上角关掉' : '点一个选上；搜索框里按回车选排第一的')}</DialogDescription>
        </div>
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !q.trim() || !first) return
              e.preventDefault(); take(first.id); setQ('')
            }}
            placeholder={bilingual ? '搜名字（中文、日文都行）、效果或编号' : '搜名字、效果或编号'} aria-label="搜索" className="h-[44px] rounded-full pl-8" />
        </div>
        {/* 分组多时（选偶像卡按角色约 25 个）换行，最多约三行，再多就在这一块里滚动（12-06 群友：一行太窄） */}
        {groups.length > 1 && (
          <div role="group" aria-label="分组" className="-mx-1 flex max-h-[128px] shrink-0 flex-wrap gap-1.5 overflow-y-auto px-1 pb-0.5 [scrollbar-width:thin]">
            {[null, ...groups].map((g) => (
              <button key={g ?? ''} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}
                className={cx('min-h-[36px] shrink-0 cursor-pointer rounded-full border px-3 text-[12.5px] font-semibold whitespace-nowrap transition-colors',
                  group === g ? 'border-brand bg-brand-tint text-brand-ink' : 'border-line text-ink-2 hover:border-line-strong')}>
                {g ?? '全部'}
              </button>
            ))}
          </div>
        )}
        {selected ? <Selected {...selected} /> : added.length > 0 && <p className="text-[12.5px] text-brand-ink">已加 {added.length} 个</p>}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {segmented ? (
            <div className="space-y-4">
              {pinnedFirst && pinnedBlock}
              {segs.map((sec) => (
                <Fragment key={sec.label}>
                <section aria-label={sec.label}>
                  <h4 className="sticky top-0 z-10 mb-1.5 flex items-center gap-2 bg-surface py-1 text-[12.5px] font-bold text-ink-2">
                    {sec.label}<span className="num font-normal text-ink-3">{sec.xs.length}</span>
                    {sec.folded && (
                      <button type="button" aria-expanded={sec.open} onClick={() => setUnfolded((u) => (u.includes(sec.label) ? u.filter((x) => x !== sec.label) : [...u, sec.label]))}
                        className="min-h-[32px] cursor-pointer rounded-full border border-line px-3 text-[12px] font-semibold text-ink-2 hover:border-line-strong">
                        {sec.open ? '收起' : '展开'}
                      </button>
                    )}
                  </h4>
                  {sec.open && <Grid xs={sec.xs} wide={wide} added={added} take={take} />}
                </section>
                {!pinnedFirst && sec.label === pinned?.after && pinnedBlock}
                </Fragment>
              ))}
            </div>
          ) : (
            <>
              <Grid xs={shown} wide={wide} added={added} take={take} />
              {shown.length === 0 && <p className="py-8 text-center text-ink-3">没找到</p>}
              {shown.length === 240 && <p className="py-2 text-center text-[12px] text-ink-3">只列前 240 个，搜一下或选个分组缩小范围</p>}
            </>
          )}
        </div>
      {footer && <div className="shrink-0">{footer}</div>}
      </DialogContent>
    </Dialog>
  )
}

/** 一格一个可选的东西。wide 时图标大（64px）、格子宽，名字和效果都看得清 */
function Grid({ xs, wide, added, take, onRemove }: { xs: PickItem[]; wide?: boolean; added: string[]; take: (id: string) => void; onRemove?: (id: string) => void }) {
  return (
    <div className={cx('grid gap-2', wide ? 'grid-cols-[repeat(auto-fill,minmax(230px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(170px,1fr))]')}>
      {xs.map((x) => (
        <div key={x.id} className="relative">
        <button type="button" title={[x.name, x.alt, x.disabled, x.text].filter(Boolean).join('\n')}
          onClick={() => take(x.id)} disabled={!!x.disabled} aria-disabled={!!x.disabled || undefined}
          className={cx('flex h-full min-h-[44px] w-full items-center gap-2 rounded-lg border border-line bg-surface p-1.5 text-left transition-colors duration-150',
            x.disabled ? 'cursor-not-allowed bg-surface-2 opacity-55' : 'cursor-pointer hover:border-brand hover:bg-brand-tint',
            wide && 'items-start gap-2.5 p-2', added.includes(x.id) && !x.disabled && 'border-brand')}>
          {x.img ? <img src={x.img} alt="" width={wide ? 64 : 36} height={wide ? 64 : 36} loading="lazy" className={cx('shrink-0 rounded-md bg-surface-3 object-cover', wide ? 'size-16' : 'size-9')} />
            : <span className={cx('shrink-0 rounded-md bg-surface-3', wide ? 'size-16' : 'size-9')} />}
          <span className="min-w-0">
            <span className={cx('block truncate font-semibold text-ink', wide ? 'text-[13.5px]' : 'text-[12.5px]')}>{x.name || x.id}</span>
            {x.alt && x.alt !== x.name && <span className="block truncate text-[11px] text-ink-3">{x.alt}</span>}
            {x.disabled && <span className="block text-[11px] font-semibold text-red-700">{x.disabled}</span>}
            {wide && x.sub && <span className="block truncate text-[11px] text-ink-3">{x.sub}</span>}
            {x.text ? <span className={cx('text-[11px] leading-snug text-ink-3', wide ? 'line-clamp-3' : 'line-clamp-2')}>{x.text.replace(/\n/g, ' ')}</span>
              : !wide && x.sub && <span className="block truncate text-[11px] text-ink-3">{x.sub}</span>}
          </span>
        </button>
        {onRemove && (
          <button type="button" aria-label={`从最近选过里删掉 ${x.name}`} title="从最近选过里删掉" onClick={() => onRemove(x.id)}
            className="absolute -top-1.5 -right-1.5 grid size-[26px] cursor-pointer place-items-center rounded-full border border-line bg-surface text-ink-3 shadow-sm hover:text-ink">
            <X size={13} />
          </button>
        )}
        </div>
      ))}
    </div>
  )
}

/** 弹窗里「已选」一行：小图标 + 名字 + 删除（12-07 用户：选卡弹窗里也能看到、删掉已选的） */
function Selected({ label, xs, max, onRemove }: { label: string; xs: PickItem[]; max: number; onRemove: (i: number) => void }) {
  return (
    <section aria-label={label} className="shrink-0 rounded-xl bg-surface-2 px-2.5 py-2">
      <h4 className="mb-1.5 text-[12.5px] font-bold text-ink-2">{label} <span className="num font-normal text-ink-3">{xs.length} / {max}</span></h4>
      {xs.length === 0 ? <p className="text-[12px] text-ink-3">还没选，点下面的加</p> : (
        <ul className="flex flex-wrap gap-1.5">
          {xs.map((x, i) => (
            <li key={`${x.id}-${i}`} title={[x.name, x.alt].filter(Boolean).join('\n')}
              className="flex min-h-[40px] max-w-[17em] items-center gap-1.5 rounded-lg border border-line bg-surface py-1 pr-0.5 pl-1">
              {x.img ? <img src={x.img} alt="" width={30} height={30} className="size-[30px] shrink-0 rounded bg-surface-3 object-cover" />
                : <span className="size-[30px] shrink-0 rounded bg-surface-3" />}
              <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink">{x.name || x.id}</span>
              <button type="button" aria-label={`去掉 ${x.name}`} title="去掉" onClick={() => onRemove(i)}
                className="grid size-[32px] shrink-0 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
