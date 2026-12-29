// 从游戏截图导入编成：选图 / 拖进来 / 粘贴 → 识别（全部在浏览器里跑，图不上传）→ 核对面板 → 填进编辑器。
// 识别器（lib/screenshot）和 onnxruntime 只在这里动态 import，首屏包里没有；只 import 类型。
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ImagePlus, RotateCcw, X } from 'lucide-react'
import { cardName, spriteUrl, useCatalog } from '../../lib/catalog'
import type { Catalog } from '../../lib/api'
import type { DeckCard } from '../../lib/assist'
import { fetchApi } from '../../lib/query'
import { useKept } from '../../lib/keep'
import { seasonLabel, srcOf, withSrc, type ContestLoadout, type ContestSeasons, type Quad } from '../../lib/contest'
import type { Box, CardField, Field, ItemField, KitProgress, Recognition, StageCandidate } from '../../lib/screenshot'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cx, IdolThumb } from '../ui'
import { PlanText } from './Common'

// ---------------------------------------------------------------- 识别器：第一次用时下载，之后整页共用
type Lib = typeof import('../../lib/screenshot')
type Kit = { lib: Lib; kit: Awaited<ReturnType<Lib['loadScreenshotKit']>> }
let kitP: Promise<Kit> | null = null
let onKitProgress: ((p: KitProgress) => void) | null = null
function loadKit(onProgress: (p: KitProgress) => void): Promise<Kit> {
  onKitProgress = onProgress
  if (!kitP) {
    kitP = (async () => {
      const lib = await import('../../lib/screenshot')
      const kit = await lib.loadScreenshotKit({ onProgress: (p) => onKitProgress?.(p) })
      return { lib, kit }
    })()
    kitP.catch(() => { kitP = null }) // 失败了下次重下
  }
  return kitP
}

/** 剪贴板 / 拖进来的东西里第一张图 */
export function imageFrom(list: FileList | DataTransferItemList | null | undefined): File | null {
  if (!list) return null
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === 'file' ? x.getAsFile() : null
    if (f && f.type.startsWith('image/')) return f
  }
  return null
}

// ---------------------------------------------------------------- 核对用的草稿
type Level = 'ok' | 'unsure' | 'bad' | 'none'
type Draft = {
  /** 舞台候选的下标；-1 = 不改，用现在的舞台 */
  stage: number
  idol: string | null
  /** 主回忆一行：Vo Da Vi 体力 */
  nums: (number | null)[]
  items: (string | null)[]
  main: (DeckCard | null)[]
  sub: (DeckCard | null)[]
  /** 玩家在面板里改过的项（改过就不再标黄 / 红） */
  fixed: Set<string>
}
export type ShotNotice = { fromShot: true; unsure: number; missing: number }

function initDraft(r: Recognition, current: ContestLoadout): Draft {
  const c = r.fields.stage.candidates
  const same = c.findIndex((x) => x.season === current.season)
  return {
    stage: c.length ? (same >= 0 ? same : 0) : -1,
    idol: r.fields.idol.value,
    nums: [...r.fields.params.map((f) => f.value), r.fields.stamina.value],
    items: r.fields.items.map((f) => f.value),
    main: r.fields.main.map((f) => f.value),
    sub: r.fields.sub.map((f) => f.value),
    fixed: new Set(),
  }
}

const cardLevel = (f: CardField | ItemField): Level =>
  f.state === 'empty' || f.state === 'restricted' ? 'none'
    : !f.value ? 'bad'
      : f.state === 'unsure' ? 'unsure' : 'ok'
const numLevel = (f: Field<number>): Level => (f.value === null ? 'bad' : f.why ? 'unsure' : 'ok')

const LEVEL_BOX: Record<Level, string> = {
  ok: 'border-line bg-surface',
  unsure: 'border-amber-300 bg-amber-50',
  bad: 'border-red-300 bg-red-50',
  none: 'border-dashed border-line bg-surface',
}
const LEVEL_NOTE: Record<Level, string> = { ok: 'text-ink-3', unsure: 'text-amber-900', bad: 'text-red-700', none: 'text-ink-3' }
const LEVEL_STROKE: Record<Level, string> = { ok: 'var(--color-brand)', unsure: '#f59e0b', bad: '#ef4444', none: '#a3a3a3' }

/** 草稿 → 编成：没认出来的数值沿用编辑器里原来的；副回忆数值截图上看不到，记 0 */
function toLoadout(d: Draft, cands: StageCandidate[], base: ContestLoadout): ContestLoadout {
  const items = [...new Set(d.items.filter((x): x is string => !!x))].slice(0, 4)
  let l: ContestLoadout = {
    ...base, name: '', idol: d.idol ?? '', items,
    main: d.main.filter((x): x is DeckCard => !!x).slice(0, 6),
    sub: d.sub.filter((x): x is DeckCard => !!x).slice(0, 6),
  }
  const c = d.stage >= 0 ? cands[d.stage] : null
  if (c) l = { ...l, season: c.season, stage: c.stage, support: c.supportPermyriad[0] / 100 }
  const old = srcOf(base).main
  const main = [0, 1, 2, 3].map((i) => d.nums[i] ?? old[i]) as Quad
  return withSrc(l, { main, sub: [0, 0, 0, 0] })
}

/** 还要玩家看一眼的项数：黄的、红的（玩家在面板里改过的不算） */
function countLeft(r: Recognition, d: Draft) {
  let unsure = 0, missing = 0
  const add = (key: string, lv: Level) => {
    if (d.fixed.has(key)) return
    if (lv === 'unsure') unsure++
    if (lv === 'bad') missing++
  }
  const f = r.fields
  f.params.forEach((x, i) => add(`num.${i}`, numLevel(x)))
  add('num.3', numLevel(f.stamina))
  add('idol', !f.idol.value ? 'bad' : f.idol.conf < 0.9 ? 'unsure' : 'ok')
  add('stage', !f.stage.candidates.length ? 'bad' : f.stage.candidates.length > 1 ? 'unsure' : 'ok')
  f.items.forEach((x, i) => add(`items.${i}`, cardLevel(x)))
  f.main.forEach((x, i) => add(`main.${i}`, cardLevel(x)))
  f.sub.forEach((x, i) => add(`sub.${i}`, cardLevel(x)))
  return { unsure, missing }
}

// ---------------------------------------------------------------- 核对到一半刷新了也接着来
/** 读到的内容、改到一半的草稿、缩小过的截图（核对时对照用） */
type KeptReview = { r: Recognition; w: number; h: number; url: string; d: Omit<Draft, 'fixed'> & { fixed: string[] } }
const isKeptReview = (x: unknown): x is KeptReview => {
  const k = x as KeptReview | null
  return !!k && typeof k === 'object' && !!k.r?.fields && !!k.d && Array.isArray(k.d.fixed) && typeof k.url === 'string' && k.url.startsWith('data:image/')
}

/** 截图缩到高 1000 以内的 JPEG：原图几 MB，标签页存不下 */
function thumb(bmp: ImageBitmap) {
  const k = Math.min(1, 1000 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.75)
}

// ---------------------------------------------------------------- 弹窗
type Phase =
  | { k: 'pick' }
  | { k: 'loading'; p: KitProgress | null }
  | { k: 'reading' }
  | { k: 'error'; title: string; next: string; retry?: boolean; guide?: boolean }
  | { k: 'review'; r: Recognition; w: number; h: number }

export function ScreenshotImport({ open, file, seasons, current, onClose, onFill }: {
  open: boolean
  /** 拖进来 / 粘贴的图：一打开就开始读 */
  file: File | null
  seasons: ContestSeasons
  current: ContestLoadout
  onClose: () => void
  onFill: (l: ContestLoadout, n: ShotNotice) => void
}) {
  const [kept, setKept] = useKept<KeptReview | null>('contest.shot.review', null, isKeptReview)
  const [phase, setPhase] = useState<Phase>(() => (kept ? { k: 'review', r: kept.r, w: kept.w, h: kept.h } : { k: 'pick' }))
  const [img, setImg] = useState<{ url: string; file: File | null } | null>(() => (kept ? { url: kept.url, file: null } : null))
  const [draft, setDraftState] = useState<Draft | null>(() => (kept ? { ...kept.d, fixed: new Set(kept.d.fixed) } : null))
  const setDraft = (d: Draft | null) => {
    setDraftState(d)
    setKept((k) => (d && k ? { ...k, d: { ...d, fixed: [...d.fixed] } } : null))
  }
  const token = useRef(0)

  const go = async (f: File) => {
    const my = ++token.current
    const alive = () => my === token.current
    setDraft(null)
    setImg((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(f), file: f } })
    setPhase({ k: 'loading', p: null })
    let bmp: ImageBitmap
    try {
      bmp = await createImageBitmap(f)
    } catch {
      if (alive()) setPhase({ k: 'error', title: '这张图打不开', next: '换成 PNG 或 JPG 格式的截图再试（iPhone 的 HEIC 照片先截屏或转成 JPG）' })
      return
    }
    let k: Kit, catalog: Catalog
    try {
      ;[k, catalog] = await Promise.all([loadKit((p) => alive() && setPhase({ k: 'loading', p })), fetchApi<Catalog>('api/catalog')])
    } catch {
      if (alive()) setPhase({ k: 'error', title: '识别工具没下载下来', next: '可能是网络断了一下，点「重试」再来一次', retry: true })
      return
    }
    if (!alive()) return
    setPhase({ k: 'reading' })
    await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 0))) // 先把「读取中」画出来
    let r: Recognition
    try {
      r = await k.lib.recognize(bmp, { catalog, seasons, ...k.kit })
    } catch {
      if (alive()) setPhase({ k: 'error', title: '这张图没读出来', next: '换一张清楚一点的整屏截图再试', guide: true })
      return
    }
    if (!alive()) return
    if (!r.ok) {
      setPhase({ k: 'error', title: r.error ?? '这张图没读出来', next: '照下面的样子截好，再点「换一张截图」', guide: true })
      return
    }
    const d = initDraft(r, current)
    setDraftState(d)
    setKept({ r: { ...r, debug: { ...r.debug, boxes: [] } }, w: bmp.width, h: bmp.height, url: thumb(bmp), d: { ...d, fixed: [] } })
    setPhase({ k: 'review', r, w: bmp.width, h: bmp.height })
  }

  // 拖进来 / 粘贴进来的图
  useEffect(() => {
    if (open && file) void go(file)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, file])

  const close = () => {
    token.current++
    setPhase({ k: 'pick' })
    setDraft(null)
    setImg((old) => { if (old) URL.revokeObjectURL(old.url); return null })
    onClose()
  }

  const review = phase.k === 'review' ? phase : null
  const left = review && draft ? countLeft(review.r, draft) : null

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent className={cx('flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0', review ? 'sm:max-w-5xl' : 'sm:max-w-2xl')}>
        <div className="border-b border-line px-4 pt-4 pb-3 pr-12">
          <DialogTitle className="text-[16px] font-bold">{review ? '核对截图读到的编成' : '从截图导入'}</DialogTitle>
          <DialogDescription className="mt-0.5">
            {review ? '黄的是没把握的，看一下或换成下面的候选；红的是没认出来的，填进去后自己补' : '在你的浏览器里读图，截图不会上传'}
          </DialogDescription>
        </div>

        {review && draft && img ? (
          <Review r={review.r} w={review.w} h={review.h} url={img.url} d={draft} setD={setDraft} seasons={seasons} current={current} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {phase.k === 'pick' && <PickZone onFile={(f) => void go(f)} />}
            {(phase.k === 'loading' || phase.k === 'reading') && <Working phase={phase} url={img?.url} />}
            {phase.k === 'error' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3" role="alert">
                  <p className="flex items-start gap-2 text-[14px] font-semibold text-red-700"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{phase.title}</p>
                  <p className="mt-1 pl-6 text-[13px] text-red-700">{phase.next}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {phase.retry && img?.file && <Button className="h-[44px]" onClick={() => void go(img.file!)}><RotateCcw size={15} />重试</Button>}
                  <PickButton onFile={(f) => void go(f)} primary={!phase.retry}>换一张截图</PickButton>
                </div>
                {phase.guide && <Guide />}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
          {left && (left.unsure > 0 || left.missing > 0) && (
            <p className="mr-auto text-[12.5px] text-ink-3">
              {left.unsure > 0 && <span className="text-amber-900">{left.unsure} 处没把握</span>}
              {left.unsure > 0 && left.missing > 0 && '，'}
              {left.missing > 0 && <span className="text-red-700">{left.missing} 处没认出来</span>}
            </p>
          )}
          {review && <PickButton onFile={(f) => void go(f)} className="max-sm:hidden">换一张</PickButton>}
          <Button variant="outline" className="h-[44px]" onClick={close}>取消</Button>
          {review && draft && (
            <Button className="h-[44px]" onClick={() => {
              const l = toLoadout(draft, review.r.fields.stage.candidates, current)
              const n = countLeft(review.r, draft)
              close()
              onFill(l, { fromShot: true, ...n })
            }}>填进编辑器</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- 选图
function PickButton({ onFile, children, primary, className }: { onFile: (f: File) => void; children: React.ReactNode; primary?: boolean; className?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button variant={primary ? 'default' : 'outline'} className={cx('h-[44px]', className)} onClick={() => ref.current?.click()}><ImagePlus size={15} />{children}</Button>
      <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = imageFrom(e.target.files); e.target.value = ''; if (f) onFile(f) }} />
    </>
  )
}

function PickZone({ onFile }: { onFile: (f: File) => void }) {
  const [over, setOver] = useState(false)
  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = imageFrom(e.dataTransfer.files); if (f) onFile(f) }}
        className={cx('flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors',
          over ? 'border-brand bg-brand-tint' : 'border-line-strong bg-surface-2')}>
        <PickButton onFile={onFile} primary>选一张截图</PickButton>
        <p className="text-[13px] text-ink-2">也可以把图拖到这里，或者复制截图后按 <kbd className="rounded border border-line bg-surface px-1 text-[12px]">Ctrl</kbd>+<kbd className="rounded border border-line bg-surface px-1 text-[12px]">V</kbd> 粘贴</p>
      </div>
      <Guide />
    </div>
  )
}

/** 示意：要截的是哪一屏、哪些地方要在图里 */
function Guide() {
  return (
    <div className="grid items-center gap-4 rounded-xl border border-line p-3 sm:grid-cols-[200px_1fr]">
      <ShotSketch />
      <div className="text-[13px] leading-relaxed text-ink-2">
        <p className="font-semibold text-ink">要截的是这一屏</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
          <li>游戏里进竞技场，打开「ユニット編成」</li>
          <li>点 P 道具右边的「詳細」</li>
          <li>截整屏：偶像、数值、P 道具和两排技能卡都要在图里，不要裁</li>
        </ol>
        <p className="mt-2 text-[12.5px] text-ink-3">手机、电脑的截图都行。舞台和支援加成按截图上的百分比推出来，副回忆的数值截图上看不到，填进去后记 0。</p>
      </div>
    </div>
  )
}

function ShotSketch() {
  const cell = (x: number, y: number, k: string) => <rect key={k} x={x} y={y} width={22} height={22} rx={4} className="fill-surface-3 stroke-line-strong" />
  return (
    <svg viewBox="0 0 200 230" role="img" aria-label="示意：ユニット編成点开詳細后的一屏" className="mx-auto w-full max-w-[220px]">
      <rect x="1" y="1" width="198" height="228" rx="10" className="fill-surface stroke-line-strong" />
      <rect x="1" y="160" width="198" height="69" rx="0" className="fill-surface-3" />
      {/* 偶像 */}
      <rect x="10" y="10" width="30" height="30" rx="5" className="fill-surface-3 stroke-line-strong" />
      <rect x="46" y="14" width="40" height="6" rx="3" className="fill-line-strong" />
      <rect x="46" y="26" width="30" height="6" rx="3" className="fill-line-strong" />
      {/* 数值 + 百分比 */}
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x="112" y={10 + i * 13} width="26" height="8" rx="2" className="fill-ink-3" />
          {i < 3 && <rect x="142" y={10 + i * 13} width="28" height="8" rx="4" className={['fill-vo', 'fill-da', 'fill-vi'][i]} />}
        </g>
      ))}
      <rect x="106" y="5" width="70" height="54" rx="5" fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeDasharray="4 3" />
      <text x="191" y="35" textAnchor="end" className="fill-brand-ink text-[9px] font-bold" style={{ writingMode: 'vertical-rl' }}>数值</text>
      {/* P 道具 + 詳細 */}
      {[0, 1, 2, 3].map((i) => cell(10 + i * 26, 64, `i${i}`))}
      <rect x="118" y="69" width="38" height="14" rx="7" className="fill-surface stroke-brand" strokeWidth="2" />
      <text x="137" y="79.5" textAnchor="middle" className="fill-brand-ink text-[8px] font-bold">詳細</text>
      <text x="162" y="80" className="fill-brand-ink text-[9px] font-bold">← 点</text>
      <rect x="6" y="60" width="106" height="30" rx="5" fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeDasharray="4 3" />
      {/* 两排技能卡 */}
      {[0, 1, 2, 3, 4, 5].map((i) => cell(10 + i * 25, 100, `m${i}`))}
      {[0, 1, 2, 3, 4, 5].map((i) => cell(42 + i * 25, 128, `s${i}`))}
      <rect x="6" y="96" width="190" height="58" rx="5" fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeDasharray="4 3" />
      <text x="12" y="146" className="fill-brand-ink text-[9px] font-bold">技能卡</text>
      <text x="100" y="200" textAnchor="middle" className="fill-ink-3 text-[9px]">下面的舞台、回忆可以带上</text>
    </svg>
  )
}

function Working({ phase, url }: { phase: { k: 'loading'; p: KitProgress | null } | { k: 'reading' }; url?: string }) {
  const frac = phase.k === 'reading' ? 1 : phase.p && phase.p.total ? Math.min(0.99, phase.p.loaded / phase.p.total) : 0
  const first = phase.k === 'loading' && phase.p !== null
  return (
    <div className="flex flex-col items-center gap-4 py-4 sm:flex-row sm:items-start" aria-live="polite">
      {url && <img src={url} alt="" className="max-h-[220px] w-auto max-w-[160px] rounded-lg border border-line object-contain" />}
      <div className="w-full min-w-0 flex-1">
        <p className="text-[14px] font-semibold text-ink">
          {phase.k === 'reading' ? '读取中…' : first ? `准备识别工具 ${Math.round(frac * 100)}%` : '准备中…'}
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
          <div className={cx('h-full rounded-full bg-brand transition-[width]', phase.k === 'reading' && 'animate-pulse')} style={{ width: `${Math.max(4, frac * 100)}%` }} />
        </div>
        <p className="mt-2 text-[12.5px] text-ink-3">
          {phase.k === 'reading' ? '一般一秒内读完' : '第一次要下载约 13 MB，之后打开就快了'}
        </p>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- 核对面板
function Review({ r, w, h, url, d, setD, seasons, current }: {
  r: Recognition; w: number; h: number; url: string; d: Draft; setD: (d: Draft) => void; seasons: ContestSeasons; current: ContestLoadout
}) {
  const cat = useCatalog()
  const [active, setActive] = useState<string | null>(null)
  const f = r.fields
  const patch = (key: string, p: Partial<Draft>) => setD({ ...d, ...p, fixed: new Set([...d.fixed, key]) })
  const lv = (key: string, base: Level): Level => (d.fixed.has(key) && base !== 'none' ? 'ok' : base)

  // 左边截图上的框：每格的位置和颜色
  const boxes = useMemo(() => {
    const out: { key: string; box: Box; level: Level }[] = []
    const push = (key: string, box: Box | undefined, level: Level) => { if (box) out.push({ key, box, level }) }
    f.params.forEach((x, i) => push(`num.${i}`, x.box, lv(`num.${i}`, numLevel(x))))
    push('num.3', f.stamina.box, lv('num.3', numLevel(f.stamina)))
    f.items.forEach((x, i) => push(`items.${i}`, x.box, lv(`items.${i}`, cardLevel(x))))
    f.main.forEach((x, i) => push(`main.${i}`, x.box, lv(`main.${i}`, cardLevel(x))))
    f.sub.forEach((x, i) => push(`sub.${i}`, x.box, lv(`sub.${i}`, cardLevel(x))))
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, d.fixed])
  const jump = (key: string) => {
    setActive(key)
    document.getElementById(`shot-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const cands = f.stage.candidates
  const idolLevel = lv('idol', !f.idol.value ? 'bad' : f.idol.conf < 0.9 ? 'unsure' : 'ok')
  const idolAlts = [...new Set([f.idol.value, ...(f.idol.alts ?? []).map((a) => a.value)].filter((x): x is string => !!x && x !== d.idol))]

  return (
    <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[auto_minmax(0,1fr)] lg:overflow-hidden">
      {/* 左：截图 + 框 */}
      <div className="border-line bg-surface-2 p-3 [--shot-h:38dvh] max-lg:border-b lg:overflow-y-auto lg:border-r lg:[--shot-h:calc(100dvh-12rem)]">
        <div className="relative mx-auto" style={{ width: `min(100%, calc(var(--shot-h) * ${w / h}), ${Math.max(w, 300)}px)`, aspectRatio: `${w} / ${h}` }}>
          <img src={url} alt="你的截图" className="absolute inset-0 size-full rounded-md" />
          <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full" aria-hidden>
            {boxes.map((b) => (
              <rect key={b.key} x={b.box.x} y={b.box.y} width={b.box.w} height={b.box.h} rx={Math.min(b.box.w, b.box.h) * 0.08}
                fill={active === b.key ? 'rgba(255,255,255,.35)' : 'transparent'} stroke={LEVEL_STROKE[b.level]}
                strokeWidth={active === b.key ? 4 : b.level === 'ok' ? 2 : 3} vectorEffect="non-scaling-stroke"
                strokeDasharray={b.level === 'none' ? '4 3' : undefined} className="cursor-pointer" onClick={() => jump(b.key)}
                onMouseEnter={() => setActive(b.key)} onMouseLeave={() => setActive(null)} />
            ))}
          </svg>
        </div>
        <Legend />
      </div>

      {/* 右：识别结果 */}
      <div className="space-y-5 p-4 lg:overflow-y-auto">
        <Sec title="舞台" hint="按截图上的得分倍率推出来的">
          {cands.length === 0 ? (
            <Note level="bad">{f.stage.why ?? '没推出舞台'}；填进去后保持现在的舞台</Note>
          ) : (
            <div className="space-y-1.5">
              {cands.length > 1 && d.stage >= 0 && !d.fixed.has('stage') && <Note level="unsure">有 {cands.length} 个舞台都对得上，确认一下是哪个</Note>}
              <div className="grid gap-1.5 sm:grid-cols-2">
                {cands.map((c, i) => {
                  const s = seasons.seasons.find((x) => x.id === c.season)
                  const st = s?.stages[c.stage]
                  const [lo, hi] = c.supportPermyriad
                  return (
                    <button key={i} type="button" aria-pressed={d.stage === i} onClick={() => patch('stage', { stage: i })}
                      className={cx('min-h-[44px] cursor-pointer rounded-xl border px-3 py-2 text-left text-[13px] transition-colors',
                        d.stage === i ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong')}>
                      <span className="block font-semibold text-ink">{s ? seasonLabel(s) : c.season} · 舞台 {c.stage + 1}{st && <span className="font-normal text-ink-2"> · <PlanText stage={st} /></span>}</span>
                      <span className="num block text-[12px] text-ink-3">支援加成 {(lo / 100).toFixed(2)}%{hi > lo && `～${(hi / 100).toFixed(2)}%（结果一样）`}{c.season === current.season && ' · 当前赛季'}</span>
                    </button>
                  )
                })}
                <button type="button" aria-pressed={d.stage === -1} onClick={() => patch('stage', { stage: -1 })}
                  className={cx('min-h-[44px] cursor-pointer rounded-xl border px-3 py-2 text-left text-[13px] text-ink-2 transition-colors',
                    d.stage === -1 ? 'border-brand bg-brand-tint' : 'border-dashed border-line hover:border-line-strong')}>
                  不改，用现在的舞台和支援加成
                </button>
              </div>
            </div>
          )}
        </Sec>

        <Sec title="偶像卡">
          <div className={cx('rounded-xl border p-2', LEVEL_BOX[idolLevel])}>
            <div className="flex items-center gap-2.5">
              {d.idol ? <IdolThumb id={d.idol} size={40} /> : <span className="size-10 shrink-0 rounded-lg bg-surface-3" />}
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold text-ink">{d.idol ? cat?.idols[d.idol]?.name ?? d.idol : '没认出来'}</span>
                <span className={cx('block text-[12px]', LEVEL_NOTE[idolLevel])}>
                  {idolLevel === 'bad' ? '主回忆里没找到偶像的固有技能卡，填进去后自己选' : idolLevel === 'unsure' ? '按固有技能卡 / P 道具推的，不太确定' : '按固有技能卡认的'}
                </span>
              </span>
            </div>
            {(!f.idol.value || f.idol.conf < 0.9) && idolAlts.length > 0 && (
              <Alts>{idolAlts.map((id) => <Chip key={id} img={<IdolThumb id={id} size={20} title={false} />} name={cat?.idols[id]?.name ?? id} onClick={() => patch('idol', { idol: id })} />)}</Alts>
            )}
          </div>
        </Sec>

        <Sec title="数值" hint="截图上是主副回忆合起来的数，填在主回忆一行">
          <div className="grid grid-cols-4 gap-2">
            {(['Vo', 'Da', 'Vi', '体力'] as const).map((k, i) => {
              const src = i < 3 ? f.params[i] : f.stamina
              const level = lv(`num.${i}`, numLevel(src))
              return (
                <label key={k} id={`shot-num.${i}`} className="block min-w-0" onMouseEnter={() => setActive(`num.${i}`)} onMouseLeave={() => setActive(null)}>
                  <span className="mb-0.5 block text-[11.5px] text-ink-3">{k}</span>
                  <Input type="number" inputMode="numeric" value={d.nums[i] ?? ''} placeholder="?" aria-invalid={level === 'bad' || undefined}
                    onFocus={() => setActive(`num.${i}`)}
                    onChange={(e) => { const nums = d.nums.slice(); nums[i] = e.target.value === '' ? null : Number(e.target.value) || 0; patch(`num.${i}`, { nums }) }}
                    className={cx('num h-[44px]', level === 'unsure' && 'border-amber-300 bg-amber-50', level === 'bad' && 'border-red-300 bg-red-50')} />
                </label>
              )
            })}
          </div>
          {f.params.some((x, i) => lv(`num.${i}`, numLevel(x)) === 'bad') || lv('num.3', numLevel(f.stamina)) === 'bad'
            ? <p className="mt-1.5 text-[12.5px] text-red-700">问号的格子没读出来，照截图填上；空着就沿用编辑器里现在的数</p>
            : f.params.some((x, i) => lv(`num.${i}`, numLevel(x)) === 'unsure') && <p className="mt-1.5 text-[12.5px] text-amber-900">黄的数字对一下截图</p>}
          {f.percents.every((p) => p.value !== null) && (
            <p className="num mt-1.5 text-[12.5px] text-ink-3">截图上的得分倍率：Vo {f.percents[0].value}% · Da {f.percents[1].value}% · Vi {f.percents[2].value}%</p>
          )}
        </Sec>

        <Sec title={`P 道具 ${d.items.filter(Boolean).length} / 4`}>
          <div className="grid items-start gap-1.5 sm:grid-cols-2">
            {f.items.map((x, i) => (
              <Slot key={i} id={`items.${i}`} label={`${i + 1}`} field={x} level={lv(`items.${i}`, cardLevel(x))} active={active === `items.${i}`} setActive={setActive}
                img={d.items[i] && cat?.items[d.items[i]!]?.asset} name={d.items[i] ? cat?.items[d.items[i]!]?.name ?? d.items[i]! : null}
                alts={uniq((x.alts ?? []).map((a) => a.value)).filter((id) => id !== d.items[i]).slice(0, 4).map((id) => ({
                  key: id, name: cat?.items[id]?.name ?? id, img: cat?.items[id]?.asset,
                  pick: () => { const items = d.items.slice(); items[i] = id; patch(`items.${i}`, { items }) },
                }))}
                onRemove={d.items[i] ? () => { const items = d.items.slice(); items[i] = null; patch(`items.${i}`, { items }) } : undefined} />
            ))}
            {f.items.length === 0 && <p className="text-[12.5px] text-ink-3">没找到 P 道具那一排</p>}
          </div>
        </Sec>

        {(['main', 'sub'] as const).map((g) => (
          <Sec key={g} title={`${g === 'main' ? '主回忆' : '副回忆'}技能卡 ${d[g].filter(Boolean).length} / 6`}>
            <div className="grid items-start gap-1.5 sm:grid-cols-2">
              {f[g].map((x, i) => {
                const c = d[g][i]
                const setCard = (v: DeckCard | null) => { const xs = d[g].slice(); xs[i] = v; patch(`${g}.${i}`, { [g]: xs } as Partial<Draft>) }
                return (
                  <Slot key={i} id={`${g}.${i}`} label={`${i + 1}`} field={x} level={lv(`${g}.${i}`, cardLevel(x))} active={active === `${g}.${i}`} setActive={setActive}
                    img={c && cat?.cards[c.id]?.asset} name={c ? cardName(cat, c.id, c.up) : null}
                    up={c && cat?.cards[c.id]?.up['1'] ? { on: c.up > 0, toggle: () => setCard({ ...c, up: c.up ? 0 : 1 }) } : undefined}
                    alts={x.state === 'restricted' ? [] : uniqBy((x.alts ?? []).map((a) => a.value), (v) => v.id).filter((v) => v.id !== c?.id).slice(0, 4).map((v) => ({
                      key: v.id, name: cardName(cat, v.id, c?.up ?? v.up), img: cat?.cards[v.id]?.asset,
                      pick: () => setCard({ ...v, up: c?.up ?? v.up }),
                    }))}
                    onRemove={c ? () => setCard(null) : undefined} />
                )
              })}
              {f[g].length === 0 && <p className="text-[12.5px] text-ink-3">没找到这一排</p>}
            </div>
          </Sec>
        ))}
      </div>
    </div>
  )
}

/** 识别器给的原因里卡名是日文（识别用日文目录），这里换成不带卡名的说法，免得和中文卡名混着 */
function unsureNote(why?: string) {
  if (!why) return '不太确定'
  if (why.includes('分不太开')) return '和下面几张长得像，看一下'
  const m = why.match(/不可能出现在这一排（(.+?)）/)
  if (m) return `最像的那张不会出现在这一排（${m[1]}），换成了下一个，看一下`
  if (why.includes('对不上')) return '和这一排其他卡的计划 / 偶像对不上，看一下'
  const vis = why.match(/只露出 (\d+%)/)
  if (vis) return `格子没露全（只露出 ${vis[1]}），按露出的部分认的，看一下`
  return why
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)]
const uniqBy = <T,>(xs: T[], k: (x: T) => string) => { const seen = new Set<string>(); return xs.filter((x) => (seen.has(k(x)) ? false : (seen.add(k(x)), true))) }

function Legend() {
  const dot = (c: string) => <span className="inline-block size-2.5 rounded-sm border-2" style={{ borderColor: c }} />
  return (
    <p className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
      <span className="flex items-center gap-1">{dot(LEVEL_STROKE.ok)}有把握</span>
      <span className="flex items-center gap-1">{dot(LEVEL_STROKE.unsure)}没把握</span>
      <span className="flex items-center gap-1">{dot(LEVEL_STROKE.bad)}没认出来</span>
      <span className="max-lg:hidden">点框看对应的项</span>
    </p>
  )
}

function Sec({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[14px] font-bold text-ink">
        {title}{hint && <span className="text-[12px] font-normal text-ink-3">{hint}</span>}
      </h3>
      {children}
    </div>
  )
}

function Note({ level, children }: { level: Level; children: React.ReactNode }) {
  return <p className={cx('rounded-lg border px-3 py-2 text-[12.5px]', LEVEL_BOX[level], LEVEL_NOTE[level])}>{children}</p>
}

function Alts({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="text-[11.5px] text-ink-3">换成：</span>
      {children}
    </div>
  )
}

function Chip({ img, name, onClick }: { img: React.ReactNode; name: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={`换成「${name}」`}
      className="flex min-h-[32px] max-w-full cursor-pointer items-center gap-1 rounded-full border border-line bg-surface py-0.5 pr-2.5 pl-1 text-[12px] text-ink-2 hover:border-brand hover:text-brand-ink">
      {img}<span className="max-w-[10em] truncate">{name}</span>
    </button>
  )
}

/** 一格（技能卡 / P 道具）：图、名字、状态说明、强化开关、删掉；没把握 / 没认出来时下面一排候选 */
function Slot({ id, label, field, level, active, setActive, img, name, up, alts, onRemove }: {
  id: string; label: string; field: CardField | ItemField
  /** 现在的标色（玩家改过的算有把握）；候选按识别时的把握决定显不显示，换过以后也留着，能换回去 */
  level: Level; active: boolean; setActive: (k: string | null) => void
  img?: string | null | false; name: string | null; up?: { on: boolean; toggle: () => void }
  alts: { key: string; name: string; img?: string; pick: () => void }[]
  onRemove?: () => void
}) {
  const base = cardLevel(field)
  const note = level === 'ok' ? (base !== 'ok' ? '你改过了' : null)
    : field.state === 'empty' ? '空格'
      : field.state === 'restricted' ? '这一格被压暗（这个舞台不能用），不带进编成'
        : field.state === 'cropped' ? (field.why?.includes('面板') ? '这一格被面板下沿挡住一大半，没认' : '这一格没截进来')
          : level === 'bad' ? (name ? '认不出' : '认不出，可以从下面挑，或者填进去后自己加')
            : unsureNote(field.why)
  const showAlts = base !== 'ok' && base !== 'none' && alts.length > 0
  return (
    <div id={`shot-${id}`} onMouseEnter={() => setActive(id)} onMouseLeave={() => setActive(null)}
      className={cx('scroll-mt-2 rounded-lg border p-1.5 transition-shadow', LEVEL_BOX[level], active && 'ring-2 ring-brand/50')}>
      <div className="flex min-h-[40px] items-center gap-1.5">
        <span className="num w-3 shrink-0 text-center text-[11px] text-ink-3">{label}</span>
        {img ? <img src={spriteUrl(img)} alt="" width={36} height={36} className="size-9 shrink-0 rounded-md bg-surface-3" />
          : <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-3 text-ink-3">{level === 'bad' ? '?' : ''}</span>}
        <span className="min-w-0 flex-1">
          {name && <span className="block truncate text-[13px] font-semibold text-ink">{name}</span>}
          {note && <span className={cx('block text-[11.5px] leading-snug', LEVEL_NOTE[level])}>{note}</span>}
          {!name && !note && <span className="block text-[12px] text-ink-3">—</span>}
        </span>
        {level === 'ok' && name && <Check size={14} className="shrink-0 text-ink-3" aria-label="有把握" />}
        {up && (
          <button type="button" aria-pressed={up.on} onClick={up.toggle} title="强化"
            className={cx('grid h-[32px] min-w-[32px] shrink-0 cursor-pointer place-items-center rounded-md border px-1.5 text-[13px] font-bold',
              up.on ? 'border-brand bg-brand-tint text-brand-ink' : 'border-line bg-surface text-ink-3 hover:border-line-strong')}>+</button>
        )}
        {onRemove && (
          <button type="button" aria-label="删掉" title="删掉" onClick={onRemove}
            className="grid size-[32px] shrink-0 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink"><X size={14} /></button>
        )}
      </div>
      {showAlts && (
        <Alts>
          {alts.map((a) => (
            <Chip key={a.key} name={a.name} onClick={a.pick}
              img={a.img ? <img src={spriteUrl(a.img)} alt="" width={22} height={22} className="size-[22px] rounded-full bg-surface-3" /> : <span className="size-[22px] rounded-full bg-surface-3" />} />
          ))}
        </Alts>
      )}
    </div>
  )
}
