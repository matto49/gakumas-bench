import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeftRight, ClipboardPaste, Copy, ImagePlus, Link2, ListPlus, Plus, Save, Trash2, X } from 'lucide-react'
import { cardName, idolThumbUrl, spriteUrl, useAltCatalog, useCatalog, useLang, useTerms } from '../../lib/catalog'
import type { Catalog } from '../../lib/api'
import type { DeckCard } from '../../lib/assist'
import {
  aboutSeconds, applyGktools, bonusPermils, defaultLoadout, defaultParams, firstFittingStage, importGktools, isDefaultParams, isGktoolsLink, packGC1, parseGC1, planFits, saveLoadout, seasonLabel,
  srcOf, stagePlan, useEstimate, withSrc, DEFAULT_STAMINA, type ContestLoadout, type ContestSeasons, type ContestStage, type IssueField, type Quad,
} from '../../lib/contest'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Picker, type PickItem } from '../assist/Picker'
import { CustomizeDialog } from '../assist/Editor'
import { Select } from '../Select'
import { cx, IdolThumb } from '../ui'
import { PlanText, StageBar, StageItems } from './Common'
import { BatchAddDialog } from './BatchAdd'
import { imageFrom, ScreenshotImport, type ShotNotice } from './ScreenshotImport'

type Pick = null | 'idol' | 'item' | 'main' | 'sub'

/** 局数：常用几档 + 手填；上限由服务器按模拟包版本给（server/contest.go contestMaxRuns：新包 10000，旧包 2000） */
export const runPresets = (max: number) => [100, 500, 1000, 2000, 5000, 10000].filter((n) => n <= max)
export const clampRuns = (n: number, max = 2000) => Math.max(10, Math.min(max, Math.round(Number.isFinite(n) ? n : 1000)))
/** 手填的局数：空着或不是数字就保留原来的局数（Number('') 是 0，原来会被夹成 10 局还记进本机设置） */
const runsFrom = (text: string, prev: number, max: number) => {
  const n = Number(text)
  return text.trim() === '' || !Number.isFinite(n) ? prev : clampRuns(n, max)
}

/** 一份回忆技能卡的容量：主数据每张卡这一档的评价值（ev）× 3，和 gktools 的「容量」同一口径；偶像固有卡和定制不算。
 *  目录还没有评价值（旧目录）时回 null */
function capacity(cat: Catalog | null, cards: DeckCard[], sigCards: Set<string>) {
  let total = 0, known = false
  for (const c of cards) {
    if (sigCards.has(c.id)) continue
    const lv = cat?.cards[c.id]?.up as Record<string, { ev?: number }> | undefined
    const ev = lv?.[String(c.up)]?.ev ?? lv?.['0']?.ev
    if (ev != null) { total += ev * 3; known = true }
  }
  return known ? total : null
}

const RARITY_ORDER = ['LEGEND', 'SSR', 'SR', 'R', 'N']
const rarityRank = (r?: string) => { const i = RARITY_ORDER.indexOf(r ?? ''); return i < 0 ? RARITY_ORDER.length : i }

/** 偶像卡名里的角色名：目录写成「【卡名】角色名」 */
const charOf = (name: string) => name.split('】')[1]?.trim() || name

/** 所有偶像卡的固有技能卡（两张）和固有 P 道具，以及培育偶像的角色：选卡时别的偶像的专属物不列出来。
 *  目录有 own 字段时以它为准（还管启明星卡和角色专属卡），旧目录没有时退回这里的固有卡 */
function signatures(cat: Catalog | null) {
  const cards = new Set<string>(), items = new Set<string>(), chars = new Set<string>()
  for (const [id, d] of Object.entries(cat?.idols ?? {})) {
    if (d.card) cards.add(d.card)
    if (d.card2) cards.add(d.card2)
    if (d.item) items.add(d.item)
    if (d.item_up) items.add(d.item_up)
    chars.add(idolChar(id))
  }
  return { cards, items, chars }
}

/** 偶像卡 id 里的角色：i_card-amao-3-017 → amao */
const idolChar = (idolId: string) => idolId.split('-')[1] ?? ''

/** 选卡的范围和顺序：计划用偶像卡的，没选偶像卡时用舞台的（通用卡都能用）；专属卡只留这张偶像卡自己的；
 *  顺序是这张偶像卡的专属卡 → 培育卡（基础卡）→ 支援卡带来的卡，每组里按稀有度 */
function cardRules(cat: Catalog | null, idolId: string, stage: ContestStage | undefined) {
  const sig = signatures(cat)
  const idol = cat?.idols[idolId]
  const plan = idol?.plan ?? stagePlan(stage) ?? undefined
  const fits = (p?: string) => !plan || !p || p === plan || p === 'COMMON'
  const ownCard = (id: string) => {
    const own = cat?.cards[id]?.own
    return !!idolId && (id === idol?.card || id === idol?.card2 || own === idolId || own === `char:${idolChar(idolId)}`)
  }
  const ownItem = (id: string) => !!idol && (id === idol.item || id === idol.item_up)
  /** 能不能选：计划合，且不是别人的专属卡（角色专属卡的角色不是培育偶像时谁都能用） */
  const cardOk = (id: string) => {
    const c = cat?.cards[id]
    if (!c || !fits(c.plan)) return false
    if (ownCard(id)) return true
    if (c.own) return c.own.startsWith('char:') && !sig.chars.has(c.own.slice(5))
    return !sig.cards.has(id)
  }
  const itemOk = (id: string) => { const d = cat?.items[id]; return !!d && fits(d.plan) && (!sig.items.has(id) || ownItem(id)) }
  const tier = (id: string) => (ownCard(id) ? 0 : cat?.cards[id]?.src === 'support' ? 2 : 1)
  const cardOrder = (a: string, b: string) => tier(a) - tier(b) || rarityRank(cat?.cards[a]?.rarity) - rarityRank(cat?.cards[b]?.rarity)
  const cardGroup = (id: string) => (ownCard(id) ? '固有' : cat?.cards[id]?.src === 'support' ? '支援卡的卡' : cat?.cards[id]?.rarity ?? '')
  return { plan, cardOk, itemOk, ownCard, ownItem, cardOrder, cardGroup }
}

/** 竞技场编成：舞台 → 偶像卡 → 数值 → P 道具 → 主 / 副回忆技能卡 → 局数和操作 */
export function Editor({ seasons, value, onChange, runs, setRuns, onRun, problems, busy, stale, linkNotes, onLinkNotes }: {
  seasons: ContestSeasons
  value: ContestLoadout
  onChange: (l: ContestLoadout) => void
  runs: number
  setRuns: (n: number) => void
  /** 局数随按下时的手填值一起给 */
  onRun: (runs: number) => void
  /** 不能模拟的地方（空 = 可以），每条标在对应的输入上 */
  problems: { field: IssueField; text: string }[]
  busy: boolean
  /** 下面的结果是改编成之前算的 */
  stale: boolean
  /** 从 gktools 链接导入时没带上 / 要看一下的地方（null = 不显示）；打开带链接的页面时由外面填 */
  linkNotes: string[] | null
  onLinkNotes: (n: string[] | null) => void
}) {
  const cat = useCatalog()
  const terms = useTerms()
  const l = value
  const set = (p: Partial<ContestLoadout>) => onChange({ ...l, ...p })
  const season = seasons.seasons.find((s) => s.id === l.season) ?? seasons.seasons[0]
  const stage = season?.stages[l.stage]
  const idol = cat?.idols[l.idol]
  const idolOk = !l.idol || planFits(stage, idol?.plan)
  const fitIdx = l.idol && !idolOk ? firstFittingStage(season, idol?.plan) : null
  const [pick, setPick] = useState<Pick>(null)
  const [custom, setCustom] = useState<{ group: 'main' | 'sub'; i: number } | null>(null)
  const [importing, setImporting] = useState(false)
  const [batch, setBatch] = useState(false)
  // 从截图导入：弹窗开没开、拖进来 / 粘贴的图；填进去后的提醒（模拟或清空后收起）
  const [shot, setShot] = useState<{ open: boolean; file: File | null }>({ open: false, file: null })
  const [shotNote, setShotNote] = useState<ShotNotice | null>(null)
  const [dragging, setDragging] = useState(false)
  const openShot = (file: File | null) => setShot({ open: true, file })
  // 在模拟器页上任何地方粘贴图片都当作截图导入（粘贴的是文字就不管）
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = imageFrom(e.clipboardData?.items)
      if (!f) return
      e.preventDefault()
      setShot({ open: true, file: f })
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])
  const [runsText, setRunsText] = useState<string | null>(null)
  const maxRuns = seasons.max_runs ?? 2000
  const est = useEstimate(runs)
  const permils = bonusPermils(stage?.curve, l.params, l.support)
  // 另一种语言的目录一打开页面就取：搜索从第一个字起中日文都认
  const alt = useAltCatalog(true)
  const sig = useMemo(() => signatures(cat), [cat])
  const rules = useMemo(() => cardRules(cat, l.idol, stage), [cat, l.idol, stage])
  const allowedCards = useMemo(() => Object.keys(cat?.cards ?? {}).filter(rules.cardOk).sort(rules.cardOrder), [cat, rules])
  const bad = (f: IssueField) => problems.find((p) => p.field === f)?.text
  const planName = (p?: string) => (p ? (terms.plan as Record<string, string>)[p] ?? p : '')

  /** 换舞台：数值还是旧舞台的示例值时，跟着换成新舞台的示例值 */
  const moveTo = (seasonId: string, stageIdx: number, base: ContestLoadout = l): ContestLoadout => {
    const next = { ...base, season: seasonId, stage: stageIdx }
    const oldSt = seasons.seasons.find((s) => s.id === base.season)?.stages[base.stage]
    const newSt = seasons.seasons.find((s) => s.id === seasonId)?.stages[stageIdx]
    if (isDefaultParams(base, oldSt)) {
      const p = defaultParams(newSt)
      return withSrc(next, { main: [p[0], p[1], p[2], DEFAULT_STAMINA], sub: [0, 0, 0, 0] })
    }
    return next
  }

  /** 选偶像卡：换掉上一张的固有 P 道具和固有技能卡，放进这张的；舞台的计划不合时切到这个赛季第一个合的舞台 */
  const pickIdol = (id: string) => {
    const prev = cat?.idols[l.idol], next = cat?.idols[id]
    const prevSig = [prev?.item, prev?.item_up].filter(Boolean)
    const wasUp = !!prev?.item_up && l.items.includes(prev.item_up)
    let items = l.items.filter((x) => !prevSig.includes(x))
    const own = wasUp && next?.item_up ? next.item_up : next?.item
    const dropped: string[] = []
    if (own) {
      const all = [own, ...items.filter((x) => x !== next?.item && x !== next?.item_up)]
      if (all.length > 4) dropped.push('P 道具最后一个')
      items = all.slice(0, 4)
    }
    // 上一张偶像卡的专属卡（两张固有、启明星）都拿掉
    const prevOwn = (cid: string) => cid === prev?.card || cid === prev?.card2 || (!!l.idol && cat?.cards[cid]?.own === l.idol)
    const drop = (xs: DeckCard[]) => xs.filter((c) => !prevOwn(c.id))
    let main = drop(l.main)
    let sub = drop(l.sub)
    if (next?.card && !main.some((c) => c.id === next.card) && !sub.some((c) => c.id === next.card)) {
      const sig = { id: next.card, up: 0, cz: [] }
      if (main.length < 6) main = [sig, ...main]
      else if (sub.length < 6) sub = [sig, ...sub] // 主回忆满了：固有技能卡放副回忆，不挤掉已选的卡
      else { main = [sig, ...main].slice(0, 6); dropped.push('主回忆最后一张技能卡') }
    }
    if (dropped.length) toast.message('放不下，换掉了一些', { description: `为了放进固有 P 道具 / 技能卡，去掉了${dropped.join('、')}` })
    let out: ContestLoadout = { ...l, idol: id, items, main, sub }
    if (season && !planFits(season.stages[l.stage], next?.plan)) {
      const f = firstFittingStage(season, next?.plan)
      if (f !== null) {
        out = moveTo(season.id, f, out)
        toast.message(`换到了舞台 ${f + 1}`, { description: `这张偶像卡是${planName(next?.plan)}，舞台 ${l.stage + 1} 上不了` })
      }
    }
    onChange(out)
  }

  const items = useMemo((): PickItem[] => {
    if (!cat || !pick) return []
    const altName = (kind: 'idols' | 'items' | 'cards', id: string) => (alt?.[kind] as Record<string, { name: string }> | undefined)?.[id]?.name
    if (pick === 'idol') {
      return Object.entries(cat.idols)
        .map(([id, d]) => {
          const fits = planFits(stage, d.plan)
          const to = fits ? null : firstFittingStage(season, d.plan)
          return { id, d, fits, to }
        })
        .sort((a, b) => Number(b.fits) - Number(a.fits))
        .map(({ id, d, fits, to }) => ({
          id, name: d.name, alt: altName('idols', id), img: idolThumbUrl(id), group: charOf(d.name),
          sub: [d.rarity, planName(d.plan), fits ? '' : to !== null ? `选了会换到舞台 ${to + 1}` : '这个赛季没有合的舞台'].filter(Boolean).join(' · '),
        }))
    }
    if (pick === 'item') {
      return Object.entries(cat.items)
        .filter(([id]) => rules.itemOk(id))
        .sort(([a, x], [b, y]) => Number(rules.ownItem(b)) - Number(rules.ownItem(a)) || rarityRank(x.rarity) - rarityRank(y.rarity))
        .map(([id, d]) => ({ id, name: d.name, alt: altName('items', id), sub: d.rarity, text: d.text, img: d.asset ? spriteUrl(d.asset) : undefined, group: rules.ownItem(id) ? '这张偶像卡的' : d.rarity }))
    }
    return Object.keys(cat.cards)
      .filter(rules.cardOk)
      .sort(rules.cardOrder)
      .map((id) => {
        const c = cat.cards[id]
        return {
          id, name: c.name, alt: altName('cards', id), group: rules.cardGroup(id),
          sub: [c.rarity, c.plan && planName(c.plan), c.src === 'support' ? '支援卡' : ''].filter(Boolean).join(' · '), text: c.up['0']?.text, img: c.asset ? spriteUrl(c.asset) : undefined,
        }
      })
  }, [cat, alt, pick, stage, season, rules, terms])

  const onPick = (id: string) => {
    if (pick === 'idol') { pickIdol(id); setPick(null); return }
    if (pick === 'item') { if (l.items.length < 4 && !l.items.includes(id)) set({ items: [...l.items, id] }); return }
    if (pick === 'main' || pick === 'sub') {
      const xs = l[pick]
      if (xs.length < 6) set({ [pick]: [...xs, { id, up: 0, cz: [] }] } as Partial<ContestLoadout>)
    }
  }

  const setSrc = (row: 'main' | 'sub', i: number, v: number) => {
    const s = srcOf(l)
    const next: { main: Quad; sub: Quad } = { main: s.main.slice() as Quad, sub: s.sub.slice() as Quad }
    next[row][i] = v
    onChange(withSrc(l, next))
  }

  const moveCard = (from: 'main' | 'sub', i: number) => {
    const to = from === 'main' ? 'sub' : 'main'
    if (l[to].length >= 6) { toast.error(`${to === 'main' ? '主' : '副'}回忆已经 6 张了`); return }
    onChange({ ...l, [from]: l[from].filter((_, j) => j !== i), [to]: [...l[to], l[from][i]] })
  }

  const clear = () => {
    const before = l
    setShotNote(null)
    onLinkNotes(null)
    onChange(defaultLoadout(l.season, l.stage, stage))
    toast('编成已清空', { action: { label: '撤销', onClick: () => onChange(before) } })
  }
  const copyCode = async () => {
    await navigator.clipboard.writeText(await packGC1(l))
    toast.success('编成码已复制', { description: '发给别人，或者在「导入编成码」里贴回来' })
  }
  const copyLink = async () => {
    const code = await packGC1(l)
    await navigator.clipboard.writeText(`${location.origin}/contest?c=${code}`)
    toast.success('分享链接已复制', { description: '打开就是这份编成和舞台' })
  }
  const save = async () => {
    const name = l.name.trim() || `${idol?.name ?? '编成'} · ${seasonLabel(season)} 舞台 ${l.stage + 1}`
    if (await saveLoadout(l, name)) toast.success('存到本机了', { description: name })
    else toast.error('浏览器不让存', { description: '可能是隐私模式或者存储满了' })
  }

  const src = srcOf(l)
  const guess = isDefaultParams(l, stage)

  const fillFromLink = (next: ContestLoadout, notes: string[]) => {
    const before = l
    onChange(next)
    onLinkNotes(notes.length ? notes : null)
    toast.success('编成已从 gktools 链接填好', {
      description: notes.length ? `有 ${notes.length} 处没带上或要看一下，写在编成上面` : undefined,
      action: { label: '撤销', onClick: () => { onChange(before); onLinkNotes(null) } },
    })
  }

  const fillFromShot = (next: ContestLoadout, n: ShotNotice) => {
    const before = l
    onChange(next)
    setShotNote(n)
    toast.success('编成已从截图填好', {
      description: '这些是从截图读的，模拟前看一下',
      action: { label: '撤销', onClick: () => { onChange(before); setShotNote(null) } },
    })
  }

  return (
    <section className="relative space-y-5 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files') && !shot.open) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={(e) => {
        if (!dragging) return
        e.preventDefault(); setDragging(false)
        const f = imageFrom(e.dataTransfer.files)
        if (f) openShot(f)
        else toast.error('只能拖图片进来', { description: '游戏截图（PNG、JPG、WebP）' })
      }}>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-brand bg-brand-tint/95">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-brand-ink"><ImagePlus size={18} />松开，从这张截图读编成</p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold text-ink">编成</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className="h-[40px]" onClick={() => openShot(null)} title="选一张游戏截图，也可以直接把图拖进来或粘贴">
            <ImagePlus size={15} />从截图导入
          </Button>
          <LangToggle />
        </div>
      </div>
      {shotNote && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900" role="status">
          <p>
            <b>这些是从截图读的，模拟前看一下。</b>
            {shotNote.unsure > 0 && ` 核对时标黄的 ${shotNote.unsure} 处尤其要看。`}
            {shotNote.missing > 0 && ` 有 ${shotNote.missing} 处没认出来，没填，要自己补。`}
          </p>
          <button type="button" onClick={() => setShotNote(null)} className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-[12.5px] font-semibold hover:bg-amber-100">知道了</button>
        </div>
      )}
      {linkNotes && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900" role="status">
          <div className="min-w-0">
            <b>从 gktools 链接导入的，这些没带上或要看一下：</b>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{linkNotes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul>
          </div>
          <button type="button" onClick={() => onLinkNotes(null)} className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-[12.5px] font-semibold hover:bg-amber-100">知道了</button>
        </div>
      )}

      {/* 1. 舞台 */}
      <Block title="舞台" problem={bad('stage')}>
        <div className="mb-2.5 max-w-xs">
          <Select label="赛季" value={season?.id ?? ''} onChange={(v) => {
            const s = seasons.seasons.find((x) => x.id === v)
            onChange(moveTo(v, (idol && firstFittingStage(s, idol.plan)) ?? 0))
          }}
            options={seasons.seasons.map((s, i) => ({ value: s.id, label: seasonLabel(s), hint: i === 0 ? '最新' : '卡牌效果按现在的版本' }))} />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {season?.stages.map((st, i) => (
            <button key={i} type="button" aria-pressed={l.stage === i} onClick={() => onChange(moveTo(season.id, i))}
              className={cx('min-h-[44px] cursor-pointer rounded-xl border p-3 text-left transition-colors',
                l.stage === i ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong')}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-ink">舞台 {i + 1}</span>
                <span className="text-[12.5px] text-ink-2"><PlanText stage={st} /> · <span className="num">{st.turn}</span> 回合</span>
              </span>
              <StageBar stage={st} className="mt-2" />
              <span className="mt-2 flex items-center gap-1.5 text-[11.5px] text-ink-3">舞台道具 <StageItems ids={st.produceItemIds} /></span>
            </button>
          ))}
        </div>
      </Block>

      {/* 2. 偶像卡 */}
      <Block title="偶像卡" hint="选了会放进它的固有 P 道具和固有技能卡" problem={bad('idol')}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setPick('idol')}
            className={cx('flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-left sm:max-w-md',
              idolOk ? 'border-line hover:border-line-strong' : 'border-red-500 bg-red-50')}>
            {l.idol ? <IdolThumb id={l.idol} size={36} /> : <span className="grid size-9 place-items-center rounded-lg bg-surface-3 text-ink-3"><Plus size={16} /></span>}
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink">{l.idol ? idol?.name ?? l.idol : '选偶像卡'}</span>
              {l.idol && idol?.plan && <span className="block text-[12px] text-ink-3">{planName(idol.plan)}</span>}
            </span>
          </button>
          {fitIdx !== null && (
            <Button variant="outline" className="h-[44px]" onClick={() => onChange(moveTo(season.id, fitIdx))}>换到舞台 {fitIdx + 1}</Button>
          )}
          {idol?.item && idol.item_up && (
            <div role="group" aria-label="固有 P 道具" className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 p-1 text-[12.5px]">
              <span className="px-2 text-ink-3">固有 P 道具</span>
              {([['特训前', idol.item, idol.item_up], ['特训后', idol.item_up, idol.item]] as const).map(([label, on, off]) => (
                <button key={label} type="button" aria-pressed={l.items.includes(on)}
                  onClick={() => set({ items: l.items.includes(on) ? l.items : [on, ...l.items.filter((x) => x !== off && x !== on)].slice(0, 4) })}
                  className={cx('min-h-[32px] cursor-pointer rounded-full px-3 font-semibold', l.items.includes(on) ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink')}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </Block>

      {/* 3. 数值 */}
      <Block title="数值" hint="主、副回忆各填自己的数值，副回忆按五分之一计入（向下取整）">
        <div className="space-y-2">
          {(['main', 'sub'] as const).map((row) => (
            <div key={row} className="grid grid-cols-[4em_repeat(4,minmax(0,1fr))] items-end gap-2">
              <span className="pb-3 text-[12.5px] text-ink-2">{row === 'main' ? '主回忆' : '副回忆'}</span>
              {['Vo', 'Da', 'Vi', '体力'].map((k, i) => (
                <Num key={k} label={k} value={src[row][i]} onChange={(v) => setSrc(row, i, v)} bad={!!(i < 3 ? bad('params') : bad('stamina'))} />
              ))}
            </div>
          ))}
        </div>
        <p className="num mt-2 text-[13px] text-ink-2">
          最终：Vo <b className="text-ink">{l.params[0]}</b> · Da <b className="text-ink">{l.params[1]}</b> · Vi <b className="text-ink">{l.params[2]}</b> · 体力 <b className="text-ink">{l.stamina}</b>
        </p>
        {guess && <p className="mt-1 text-[12.5px] text-brand-ink">现在是按这个舞台的审查基准给的示例值，换成你回忆的数值结果才准</p>}
        {(bad('params') || bad('stamina')) && <p className="mt-1 text-[12.5px] text-red-600">{bad('params') ?? bad('stamina')}</p>}
        <div className="mt-3 grid max-w-md grid-cols-[minmax(0,10em)_1fr] items-end gap-3">
          <Num label="支援加成 %" value={l.support} step={0.01} onChange={(v) => set({ support: v })} bad={!!bad('support')} />
          <p className="pb-1 text-[12px] leading-snug text-ink-3">支援卡强化解锁的「サポートボーナス」，按游戏里显示的百分比填，比如 1.88；不知道就填 0</p>
        </div>
        {permils && (
          <p className="num mt-2 text-[13px] text-ink-2" title="按这个舞台的得分曲线和支援加成算，和模拟器里一样">
            得分倍率：Vo <b className="text-ink">{permils[0] / 10}%</b> · Da <b className="text-ink">{permils[1] / 10}%</b> · Vi <b className="text-ink">{permils[2] / 10}%</b>
          </p>
        )}
        {bad('support') && <p className="mt-1 text-[12.5px] text-red-600">{bad('support')}</p>}
      </Block>

      {/* 4. P 道具 */}
      <Block title={`P 道具 ${l.items.length} / 4`}>
        <div className="flex flex-wrap gap-2">
          {l.items.map((id, i) => {
            const it = cat?.items[id]
            return (
              <span key={i} className="flex min-h-[44px] items-center gap-2 rounded-lg border border-line py-1 pr-1 pl-1.5 text-[13px]" title={altTitle(alt, 'items', id, it?.name)}>
                {it?.asset && <img src={spriteUrl(it.asset)} alt="" width={30} height={30} className="size-[30px] rounded" />}
                <span className="max-w-[12em] truncate">{it?.name ?? id}</span>
                <IconBtn label="删掉" onClick={() => set({ items: l.items.filter((_, j) => j !== i) })}><X size={14} /></IconBtn>
              </span>
            )
          })}
          {l.items.length < 4 && <AddBtn onClick={() => setPick('item')}>加 P 道具</AddBtn>}
        </div>
      </Block>

      {/* 5. 技能卡 */}
      {(['main', 'sub'] as const).map((g) => (
        <Block key={g} title={`${g === 'main' ? '主回忆' : '副回忆'}技能卡 ${l[g].length} / 6`} problem={g === 'main' ? bad('cards') : undefined}
          hint={capacity(cat, l[g], sig.cards) != null ? `容量 ${capacity(cat, l[g], sig.cards)}` : undefined}
          hintTitle="主数据里每张卡的评价值 × 3（和 gktools 的「容量」同一口径）；不算偶像固有卡和定制">
          <div className="grid gap-2 xl:grid-cols-2">
            {l[g].map((c, i) => (
              <CardRow key={i} card={c} altName={altTitle(alt, 'cards', c.id)} moveLabel={g === 'main' ? '移到副回忆' : '移到主回忆'}
                onUp={() => set({ [g]: l[g].map((x, j) => (j === i ? { ...x, up: x.up ? 0 : 1 } : x)) } as Partial<ContestLoadout>)}
                onCustom={cat?.cards[c.id]?.custom ? () => setCustom({ group: g, i }) : undefined}
                onMove={() => moveCard(g, i)}
                onRemove={() => set({ [g]: l[g].filter((_, j) => j !== i) } as Partial<ContestLoadout>)} />
            ))}
            {l[g].length < 6 && <AddBtn onClick={() => setPick(g)}>加技能卡</AddBtn>}
            {/* 按名字批量加：先填主回忆再填副回忆，放在第一个还有空位的那块里 */}
            {l[g].length < 6 && (g === 'main' || l.main.length >= 6) && (
              <AddBtn icon={<ListPlus size={15} />} onClick={() => setBatch(true)}>按名字一次加好几张（中文、日文都行）</AddBtn>
            )}
          </div>
        </Block>
      ))}
      <p className="-mt-2 text-[12px] text-ink-3">卡的顺序不影响模拟（卡组按卡牌编号排）；同一张不可重复的卡只算主回忆那张</p>

      {/* 6. 局数和操作 */}
      <div className="space-y-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-ink">模拟局数</span>
          <div role="group" aria-label="模拟局数" className="inline-flex gap-0.5 rounded-full bg-surface-2 p-1">
            {runPresets(maxRuns).map((n) => (
              <button key={n} type="button" aria-pressed={runs === n} onClick={() => { setRuns(n); setRunsText(null) }}
                className={cx('num min-h-[36px] cursor-pointer rounded-full px-3 text-[13px] font-semibold', runs === n ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink')}>
                {n}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
            <Input type="number" inputMode="numeric" min={10} max={maxRuns} step={10} aria-label={`模拟局数（手填 10–${maxRuns}）`}
              value={runsText ?? String(runs)} onChange={(e) => setRunsText(e.target.value)}
              onBlur={() => { if (runsText !== null) { setRuns(runsFrom(runsText, runs, maxRuns)); setRunsText(null) } }}
              className="num h-[40px] w-[6.5em]" />
            局
          </label>
        </div>
        <label className="block w-full sm:max-w-xs">
          <span className="sr-only">编成名</span>
          <Input value={l.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} placeholder="编成名（保存时用，可不填）" className="h-[44px]" />
        </label>
        <Button className="h-[48px] w-full text-[15px]" disabled={problems.length > 0 || busy}
          onClick={() => { const n = runsText !== null ? runsFrom(runsText, runs, maxRuns) : runs; setRuns(n); setRunsText(null); setShotNote(null); onLinkNotes(null); onRun(n) }}>
          {busy ? '模拟中…' : stale ? '重新模拟' : '模拟'}
        </Button>
        {!busy && est.data && (
          <p className="num -mt-1 text-center text-[12.5px] text-ink-3">
            {runs} 局预计{aboutSeconds(est.data.seconds)}
            {est.data.ahead > 0 && `；前面还有 ${est.data.ahead} 个任务，要先等${aboutSeconds(est.data.wait)}`}
          </p>
        )}
        {problems.length > 0 && (
          <ul className="space-y-0.5 text-center text-[12.5px] text-red-600">{problems.map((p) => <li key={p.field}>{p.text}</li>)}</ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-[44px]" onClick={clear}><Trash2 size={15} />清空</Button>
          <Button variant="outline" className="h-[44px]" onClick={save}><Save size={15} />保存到本机</Button>
          <Button variant="outline" className="h-[44px]" onClick={() => setImporting(true)}><ClipboardPaste size={15} />导入编成码或链接</Button>
          <Button variant="outline" className="h-[44px]" onClick={copyLink}><Link2 size={15} />复制分享链接</Button>
          <Button variant="outline" className="h-[44px]" onClick={copyCode}><Copy size={15} />复制编成码</Button>
        </div>
      </div>

      <Picker open={pick !== null} title={pick === 'idol' ? '选偶像卡' : pick === 'item' ? '加 P 道具' : '加技能卡'} items={items}
        multi={pick === 'item' || pick === 'main' || pick === 'sub'} onPick={onPick} onClose={() => setPick(null)}
        note={pick === 'idol' ? '能上当前舞台的排在前面；选了上不了的会自动换舞台'
          : pick === 'main' || pick === 'sub' ? '点一张加一张，可以连续加（最多 6 张）；搜索框里按回车加排第一的。顺序是这张偶像卡的专属卡、培育卡、支援卡带来的卡；别的偶像的专属卡和别的计划的卡不列；强化和定制加完后在格子里改'
            : pick === 'item' ? '搜索框里按回车加排第一的；这张偶像卡的固有 P 道具排最前，别的偶像的固有 P 道具和别的计划的不列' : undefined} />
      <BatchAddDialog open={batch} onClose={() => setBatch(false)} allowed={allowedCards} cat={cat} alt={alt}
        free={{ main: 6 - l.main.length, sub: 6 - l.sub.length }}
        onAdd={(main, sub) => set({ main: [...l.main, ...main], sub: [...l.sub, ...sub] })} />
      {custom && l[custom.group][custom.i] && (
        <CustomizeDialog card={l[custom.group][custom.i]} onClose={() => setCustom(null)}
          onChange={(c) => set({ [custom.group]: l[custom.group].map((x, j) => (j === custom.i ? c : x)) } as Partial<ContestLoadout>)} />
      )}
      <ScreenshotImport open={shot.open} file={shot.file} seasons={seasons} current={l}
        onClose={() => setShot({ open: false, file: null })} onFill={fillFromShot} />
      <ImportDialog open={importing} current={l} onClose={() => setImporting(false)}
        onLoad={(x) => { onChange(x); onLinkNotes(null); setImporting(false) }}
        onLink={(x, notes) => { fillFromLink(x, notes); setImporting(false) }} />
    </section>
  )
}

/** 另一种语言的名字（取到了才有），给悬停提示用 */
function altTitle(alt: Catalog | null, kind: 'cards' | 'items', id: string, name?: string) {
  const a = (alt?.[kind] as Record<string, { name: string }> | undefined)?.[id]?.name
  return a && a !== name ? a : undefined
}

/** 卡名、效果用中文还是日文：和顶栏的「中 / 日」是同一个设置 */
function LangToggle() {
  const { lang, setLang } = useLang()
  return (
    <div role="group" aria-label="卡名语言" className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 p-1 text-[12.5px]">
      <span className="px-2 text-ink-3">卡名</span>
      {([['zh', '中文'], ['ja', '日文']] as const).map(([k, label]) => (
        <button key={k} type="button" aria-pressed={lang === k} onClick={() => setLang(k)}
          className={cx('min-h-[32px] cursor-pointer rounded-full px-3 font-semibold', lang === k ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink')}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Block({ title, hint, hintTitle, problem, children }: { title: string; hint?: string; hintTitle?: string; problem?: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[14px] font-bold text-ink">
        {title}{hint && <span className="text-[12px] font-normal text-ink-3" title={hintTitle}>{hint}</span>}
        {problem && <span className="text-[12px] font-normal text-red-600">{problem}</span>}
      </h3>
      {children}
    </div>
  )
}

function Num({ label, value, onChange, step = 1, bad }: { label: string; value: number; onChange: (v: number) => void; step?: number; bad?: boolean }) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-[11.5px] text-ink-3">{label}</span>
      <Input type="number" inputMode="decimal" step={step} value={Number.isFinite(value) ? value : 0} aria-invalid={bad || undefined}
        onChange={(e) => onChange(Number(e.target.value) || 0)} className={cx('num h-[44px]', bad && 'border-red-500 bg-red-50')} />
    </label>
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="grid size-[36px] shrink-0 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">{children}</button>
  )
}

function AddBtn({ onClick, children, icon }: { onClick: () => void; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong px-3 text-[13px] text-ink-2 hover:border-brand hover:text-brand-ink">
      {icon ?? <Plus size={15} />}{children}
    </button>
  )
}

/** 一张技能卡：图标、名字（随强化变）、强化开关、定制、移到另一份回忆、删掉 */
function CardRow({ card, altName, moveLabel, onUp, onCustom, onMove, onRemove }: {
  card: DeckCard; altName?: string; moveLabel: string; onUp: () => void; onCustom?: () => void; onMove: () => void; onRemove: () => void
}) {
  const cat = useCatalog()
  const c = cat?.cards[card.id]
  const canUp = !!c?.up['1']
  const cz = card.cz.reduce((s, [, n]) => s + n, 0)
  return (
    <div className="flex min-h-[52px] items-center gap-1.5 rounded-lg border border-line py-1 pr-1 pl-1.5" title={altName}>
      {c?.asset ? <img src={spriteUrl(c.asset)} alt="" width={36} height={36} className="size-9 shrink-0 rounded-md bg-surface-3" /> : <span className="size-9 shrink-0 rounded-md bg-surface-3" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-ink">{cardName(cat, card.id, card.up)}</span>
        {cz > 0 && <span className="block text-[11.5px] text-brand-ink">定制 {cz} 次</span>}
      </span>
      {canUp && (
        <button type="button" aria-pressed={card.up > 0} onClick={onUp} title="强化"
          className={cx('grid h-[36px] min-w-[36px] shrink-0 cursor-pointer place-items-center rounded-md border px-1.5 text-[13px] font-bold',
            card.up ? 'border-brand bg-brand-tint text-brand-ink' : 'border-line text-ink-3 hover:border-line-strong')}>+</button>
      )}
      {onCustom && <button type="button" onClick={onCustom} className="h-[36px] shrink-0 cursor-pointer rounded-md border border-line px-2 text-[12px] text-ink-2 hover:border-line-strong">定制</button>}
      <IconBtn label={moveLabel} onClick={onMove}><ArrowLeftRight size={14} /></IconBtn>
      <IconBtn label="删掉" onClick={onRemove}><X size={14} /></IconBtn>
    </div>
  )
}

/** 导入：贴编成码（GC1 开头）、分享链接（带 ?c=）或 gktools 模拟器的链接（服务器换算，链接里没有的字段保持现在的） */
function ImportDialog({ open, current, onClose, onLoad, onLink }: {
  open: boolean; current: ContestLoadout; onClose: () => void
  onLoad: (l: ContestLoadout) => void; onLink: (l: ContestLoadout, notes: string[]) => void
}) {
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const go = async () => {
    const t = text.trim()
    const m = t.match(/[?&]c=([^&#\s]+)/)
    if (!m && !/^GC1/i.test(t) && isGktoolsLink(t)) {
      setLoading(true)
      try {
        const x = await importGktools(t)
        onLink(applyGktools(current, x), x.notes)
        setText(''); setErr(null)
      } catch (e) {
        setErr((e as Error).message)
      } finally {
        setLoading(false)
      }
      return
    }
    try {
      let code = t
      if (m) {
        try { code = decodeURIComponent(m[1]) } catch { throw new Error('码读不出来，可能没复制全') }
      }
      const l = await parseGC1(code)
      onLoad(l)
      toast.success('编成已带入', { description: l.name || undefined })
      setText(''); setErr(null)
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); setErr(null) } }}>
      <DialogContent className="flex flex-col gap-3 p-4 sm:max-w-lg">
        <div>
          <DialogTitle className="text-[16px] font-bold">导入编成码或链接</DialogTitle>
          <DialogDescription className="mt-0.5">贴别人发来的编成码（GC1 开头）、本站的分享链接，或 gktools 模拟器的链接（gktools.ris.moe/simulator/?…），会替换现在的编成</DialogDescription>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="编成码或链接" placeholder={'GC1…\nhttps://gakumas.wiki/contest?c=GC1…\nhttps://gktools.ris.moe/simulator/?stage=…'}
          className="w-full resize-y rounded-xl border border-line bg-surface px-3 py-2 font-mono text-[12.5px] text-ink outline-none focus:border-brand" />
        {err && <p className="text-[12.5px] text-red-600">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-[44px]" onClick={onClose}>取消</Button>
          <Button className="h-[44px]" disabled={!text.trim() || loading} onClick={() => void go()}>{loading ? '导入中…' : '导入'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
