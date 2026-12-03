import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { pick } from '../lib/supports'
import { ART_LABEL, bustupUrl, iconUrl, type GalleryChar } from '../lib/gallery'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cx } from './ui'

/** 美术资源页（pages/Gallery.tsx、GalleryExtra.tsx）共用的：选角色的一排小头像、放大看的弹窗 */

/** 放大看的一张图。arts：偶像卡卡面可以切特训前 / 后；plain 图四周留白（衣装、部件）；dark 深色底（白字的签名、标志）；wide 横图撑满宽 */
export type ViewItem = { key: string; title: string; sub?: string; note?: ReactNode; src: (v: number) => string; arts?: number[]; wide?: boolean; plain?: boolean; dark?: boolean }
export type ViewState = { list: ViewItem[]; i: number; v: number }

/** 角色一排：小头像 + 名字，第一个是「全部」（回到立绘墙） */
export function CharPicker({ chars, cur, lang, onPick }: { chars: GalleryChar[]; cur: string; lang: 'ja' | 'zh'; onPick: (id: string) => void }) {
  const chip = (on: boolean) => cx(
    'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-[13px] font-semibold transition-colors duration-150',
    on ? 'bg-ink text-white' : 'bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink',
  )
  return (
    <div className="mb-6 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]" role="tablist" aria-label="选偶像">
      <button type="button" role="tab" aria-selected={!cur} onClick={() => onPick('')} className={cx(chip(!cur), 'pl-3')}>全部</button>
      {chars.map((x) => (
        <button key={x.id} type="button" role="tab" aria-selected={cur === x.id} onClick={() => onPick(x.id)} className={chip(cur === x.id)}>
          {/* 游戏自带的圆形头像；没有的话用半身像放大取头部 */}
          {x.icon ? <img src={iconUrl(x.id)} alt="" loading="lazy" className="size-8 shrink-0 rounded-full" />
            : <span className="size-8 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-line">
                {x.bustup && <img src={bustupUrl(x.id)} alt="" loading="lazy" className="size-full origin-[50%_22%] scale-[2.2] object-cover object-top" />}
              </span>}
          {pick(x.name, lang)}
        </button>
      ))}
    </div>
  )
}

/** 放大看：左右键 / 按钮翻；偶像卡卡面能切特训前 / 后 / 第三张；「原图」在新标签页打开 */
export function Viewer({ view, onChange, onClose }: { view: ViewState; onChange: (v: ViewState) => void; onClose: () => void }) {
  const it = view.list[view.i]
  const go = (d: number) => {
    const i = (view.i + d + view.list.length) % view.list.length
    const nx = view.list[i]
    onChange({ ...view, i, v: nx.arts ? (nx.arts.includes(view.v) ? view.v : nx.arts[0]) : 0 })
  }
  // 左右键翻页：挂在弹窗自己身上（焦点在弹窗里，按键不一定冒泡到 window）
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') (e.preventDefault(), go(-1))
    if (e.key === 'ArrowRight') (e.preventDefault(), go(1))
  }
  const src = it.src(view.v)
  const many = view.list.length > 1
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent onKeyDown={onKey} className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto p-3 sm:max-w-[min(1100px,calc(100%-2rem))] sm:p-4">
        <div className="pr-8">
          <DialogTitle className="text-[16px] font-bold">{it.title}</DialogTitle>
          <DialogDescription className="mt-0.5">{[it.sub, many && `${view.i + 1} / ${view.list.length}`].filter(Boolean).join(' · ')}</DialogDescription>
        </div>
        <div className={cx('relative flex min-h-[200px] items-center justify-center rounded-lg', it.dark ? 'bg-ink' : 'bg-surface-2')}>
          <img key={src} src={src} alt={it.title}
            className={cx('max-h-[72dvh] w-auto max-w-full object-contain', it.plain && 'p-3', it.wide && 'w-full')} />
          {many && (
            <>
              <button type="button" aria-label="上一张" onClick={() => go(-1)} className="absolute top-1/2 left-2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-white/85 text-ink shadow ring-1 ring-line hover:bg-white"><ChevronLeft size={18} /></button>
              <button type="button" aria-label="下一张" onClick={() => go(1)} className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-white/85 text-ink shadow ring-1 ring-line hover:bg-white"><ChevronRight size={18} /></button>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {it.arts && it.arts.length > 1 ? (
            <div role="group" aria-label="卡面" className="flex rounded-full bg-surface-2 p-0.5 text-[13px] font-semibold">
              {it.arts.map((v) => (
                <button key={v} type="button" aria-pressed={view.v === v} onClick={() => onChange({ ...view, v })}
                  className={cx('cursor-pointer rounded-full px-3 py-1', view.v === v ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-3 hover:text-ink')}>{ART_LABEL[v]}</button>
              ))}
            </div>
          ) : <p className="text-[12.5px] text-ink-2">{it.note}</p>}
          <a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-ink hover:underline">原图 <ExternalLink size={13} aria-hidden /></a>
        </div>
      </DialogContent>
    </Dialog>
  )
}
