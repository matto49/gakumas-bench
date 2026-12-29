import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ClipboardPaste, Copy, ImagePlus, Link2, ListPlus, Plus, Save, Trash2 } from 'lucide-react'
import { idolThumbUrl, spriteUrl, useAltCatalog, useCatalog, useLang, useTerms } from '../../lib/catalog'
import type { Catalog } from '../../lib/api'
import type { DeckCard } from '../../lib/assist'
import {
  aboutSeconds, applyGktools, bonusPermils, copyLater, defaultLoadout, defaultParams, firstFittingStage, importGktools, isDefaultParams, isGktoolsLink, openCode, packCode, parseGC1, planFits, saveLoadout, seasonLabel,
  srcOf, stagePlan, useEstimate, withSrc, DEFAULT_STAMINA, type ContestLoadout, type ContestSeasons, type IssueField, type Quad,
} from '../../lib/contest'
import { addItem, blockAdd, cardRules, fitBatch, CARD_GROUPS, ITEM_GROUPS, idolChar, idolChoices, itemOrder, pushHistory, removeHistory, normalizeCard, setCustom as withCustom, signatures } from '../../lib/contestCards'
import { findCode } from '../../lib/contestCode'
import { draftKey, hasContent, moveDraft, type Drafts } from '../../lib/contestDrafts'
import { isFlag, isText, useKept } from '../../lib/keep'
import { useApi } from '../../lib/hooks'
import { aggregate, type UsageData } from '../../lib/usage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Picker, type PickItem } from '../assist/Picker'
import { CustomizeDialog } from '../assist/Editor'
import { Select } from '../Select'
import { cx, IdolThumb } from '../ui'
import { PlanText, StageBar, StageItems } from './Common'
import { BatchAddDialog } from './BatchAdd'
import { CardBoard, ItemTiles } from './CardBoard'
import { imageFrom, ScreenshotImport, type ShotNotice } from './ScreenshotImport'

type Pick = null | 'idol' | 'item' | 'main' | 'sub'
const isPick = (x: unknown): x is Pick => x === 'idol' || x === 'item' || x === 'main' || x === 'sub'
const CARD_HISTORY_KEY = 'gkbench.contest.cardHistory'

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

/** 偶像卡名里的角色名：目录写成「【卡名】角色名」 */
const charOf = (name: string) => name.split('】')[1]?.trim() || name

/** 竞技场编成：舞台 → 偶像卡 → 数值 → P 道具 → 主 / 副回忆技能卡 → 局数和操作 */
export function Editor({ seasons, value, onChange, book, runs, setRuns, onRun, problems, busy, stale, linkNotes, onLinkNotes }: {
  seasons: ContestSeasons
  value: ContestLoadout
  /** 写一份编成：按它自己的赛季和舞台存，并切到那个舞台 */
  onChange: (l: ContestLoadout) => void
  /** 每个舞台各一份编成（12-07 用户）：drafts 全部草稿；blank 没配过的舞台的空编成；stage 切舞台（编成不动）；
   *  restore 整份换回去（撤销用）；ran 这个舞台有没有模拟结果 */
  book: { drafts: Drafts; blank: (season: string, stage: number) => ContestLoadout; stage: (season: string, stage: number) => void; restore: (d: Drafts) => void; ran: (season: string, stage: number) => boolean }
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
  // 开着的弹窗和里面填了一半的东西刷新后接着来（lib/keep.ts）
  const [pick, setPick] = useKept<Pick>('contest.pick', null, isPick)
  // 选偶像卡时显示其他计划的偶像（默认只列能上当前舞台的）；每次打开选择框都从「只看能上的」开始
  const [otherPlans, setOtherPlans] = useState(false)
  // 最近选过的技能卡（存在浏览器本地）：选卡弹窗里「这个角色的偶像卡」下面一组，可以删、可以清空（12-07 用户）
  const [history, setHistoryState] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(CARD_HISTORY_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
  })
  const setHistory = (f: (h: string[]) => string[]) => setHistoryState((h) => {
    const next = f(h)
    try { localStorage.setItem(CARD_HISTORY_KEY, JSON.stringify(next)) } catch { /* 隐私模式等存不了：只在这次打开里记着 */ }
    return next
  })
  useEffect(() => { if (pick !== 'idol') setOtherPlans(false) }, [pick])
  const [custom, setCustom] = useKept<{ group: 'main' | 'sub'; i: number } | null>('contest.custom', null, (x): x is { group: 'main' | 'sub'; i: number } =>
    !!x && typeof x === 'object' && ['main', 'sub'].includes((x as { group: string }).group) && Number.isInteger((x as { i: number }).i))
  const [importing, setImporting] = useKept('contest.import', false, isFlag)
  const [batch, setBatch] = useKept('contest.batch', false, isFlag)
  // 从截图导入：弹窗开没开、拖进来 / 粘贴的图；填进去后的提醒（模拟或清空后收起）
  const [shotOpen, setShotOpen] = useKept('contest.shot', false, isFlag)
  const [shotFile, setShotFile] = useState<File | null>(null)
  const [shotNote, setShotNote] = useKept<ShotNotice | null>('contest.shotNote', null, (x): x is ShotNotice => !!x && typeof x === 'object' && (x as ShotNotice).fromShot === true)
  const [dragging, setDragging] = useState(false)
  const openShot = (file: File | null) => { setShotFile(file); setShotOpen(true) }
  // 在模拟器页上任何地方粘贴图片都当作截图导入（粘贴的是文字就不管）
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = imageFrom(e.clipboardData?.items)
      if (!f) return
      e.preventDefault()
      openShot(f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [runsText, setRunsText] = useKept<string | null>('contest.runs', null, isText)
  const maxRuns = seasons.max_runs ?? 2000
  const est = useEstimate(runs)
  const permils = bonusPermils(stage?.curve, l.params, l.support)
  // 另一种语言的目录一打开页面就取：搜索从第一个字起中日文都认
  const alt = useAltCatalog(true)
  const sig = useMemo(() => signatures(cat), [cat])
  const rules = useMemo(() => cardRules(cat, l.idol, idol?.plan ?? stagePlan(stage)), [cat, l.idol, idol?.plan, stage])
  // P 道具按使用率排：H.I.F 排行榜前 100 名记录里回忆带的 P 道具（配置强度榜同一份数据）；这张偶像卡有记录就用它的，
  // 没有就用同计划偶像卡的平均（12-06 群友反馈）
  const usage = useApi<UsageData>(pick === 'item' ? 'api/usage/hif' : null)
  const itemShare = useMemo((): Record<string, number> => {
    const u = usage.data
    if (!u) return {}
    const rows = (x: UsageData['idols'][string]) => x.mem_items ?? x.items
    const mine = u.idols[l.idol]
    if (mine) return Object.fromEntries(rows(mine).map((r) => [r.id, r.share]))
    const plan = rules.plan
    const same = Object.entries(u.idols).filter(([id]) => !plan || cat?.idols[id]?.plan === plan).map(([, x]) => rows(x))
    return Object.fromEntries(aggregate(same).map((a) => [a.id, a.mean]))
  }, [usage.data, l.idol, rules, cat])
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

  const draftOf = (seasonId: string, i: number) => book.drafts.drafts[draftKey(seasonId, i)] ?? book.blank(seasonId, i)

  /** 选偶像卡：换掉上一张的固有 P 道具和固有技能卡，放进这张的。
   *  舞台的计划不合时放进这个赛季第一个合的舞台的那份编成、切过去；现在这个舞台的编成不动 */
  const pickIdol = (id: string) => {
    const next = cat?.idols[id]
    const to = season && !planFits(season.stages[l.stage], next?.plan) ? firstFittingStage(season, next?.plan) : null
    const base = to !== null ? draftOf(season.id, to) : l
    const prev = cat?.idols[base.idol]
    const prevSig = [prev?.item, prev?.item_up].filter(Boolean)
    const wasUp = !!prev?.item_up && base.items.includes(prev.item_up)
    let items = base.items.filter((x) => !prevSig.includes(x))
    const own = wasUp && next?.item_up ? next.item_up : next?.item
    const dropped: string[] = []
    if (own) {
      const all = [own, ...items.filter((x) => x !== next?.item && x !== next?.item_up)]
      if (all.length > 4) dropped.push('P 道具最后一个')
      items = all.slice(0, 4)
    }
    // 上一张偶像卡的专属卡（两张固有、启明星）都拿掉
    const prevOwn = (cid: string) => cid === prev?.card || cid === prev?.card2 || (!!base.idol && cat?.cards[cid]?.own === base.idol)
    // 换了角色：上一个角色的专属卡（别的偶像卡的固有卡等）也拿掉，竞技场的回忆都是同一个角色
    const nextRules = cardRules(cat, id, next?.plan ?? stagePlan(season?.stages[base.stage]))
    const otherChar = (cid: string) => idolChar(base.idol) !== idolChar(id) && !!cat?.cards[cid]?.own && !nextRules.cardOk(cid)
    const drop = (xs: DeckCard[]) => xs.filter((c) => !prevOwn(c.id) && !otherChar(c.id))
    let main = drop(base.main)
    let sub = drop(base.sub)
    if (next?.card && !main.some((c) => c.id === next.card) && !sub.some((c) => c.id === next.card)) {
      const sig = { id: next.card, up: 0, cz: [] }
      if (main.length < 6) main = [sig, ...main]
      else if (sub.length < 6) sub = [sig, ...sub] // 主回忆满了：固有技能卡放副回忆，不挤掉已选的卡
      else { main = [sig, ...main].slice(0, 6); dropped.push('主回忆最后一张技能卡') }
    }
    if (dropped.length) toast.message('放不下，换掉了一些', { description: `为了放进固有 P 道具 / 技能卡，去掉了${dropped.join('、')}` })
    onChange({ ...base, idol: id, items, main, sub })
    if (to !== null) toast.message(`换到了舞台 ${to + 1}`, { description: `这张偶像卡是${planName(next?.plan)}，舞台 ${l.stage + 1} 上不了；舞台 ${l.stage + 1} 的编成还留着` })
  }

  /** 这份编成整个挪到同赛季的另一个舞台（偶像卡上不了现在的舞台时）：原舞台清空，目标舞台原来有编成的话可以撤销 */
  const moveHere = (to: number) => {
    const before = book.drafts
    const had = hasContent(draftOf(season.id, to))
    book.restore(moveDraftOf(before, moveTo(season.id, to)))
    toast.message(`编成挪到了舞台 ${to + 1}`, {
      description: had ? `舞台 ${to + 1} 原来的编成被替换了` : undefined,
      action: { label: '撤销', onClick: () => book.restore(before) },
    })
  }
  const moveDraftOf = (d: Drafts, moved: ContestLoadout) => moveDraft(d, draftKey(l.season, l.stage), moved)

  const items = useMemo((): PickItem[] => {
    if (!cat || !pick) return []
    const altName = (kind: 'idols' | 'items' | 'cards', id: string) => (alt?.[kind] as Record<string, { name: string }> | undefined)?.[id]?.name
    if (pick === 'idol') {
      const all = Object.entries(cat.idols).map(([id, d]) => {
        const fits = planFits(stage, d.plan)
        const to = fits ? null : firstFittingStage(season, d.plan)
        return { id, d, fits, to }
      })
      return idolChoices(all, otherPlans)
        .map(({ id, d, fits, to }) => ({
          id, name: d.name, alt: altName('idols', id), img: idolThumbUrl(id), group: charOf(d.name),
          sub: [d.rarity, planName(d.plan), fits ? '' : to !== null ? `选了会换到舞台 ${to + 1}` : '这个赛季没有合的舞台'].filter(Boolean).join(' · '),
        }))
    }
    if (pick === 'item') {
      const ord = itemOrder(cat, rules, itemShare)
      return Object.keys(cat.items)
        .filter(rules.itemOk)
        .sort(ord)
        .map((id) => {
          const d = cat.items[id], sh = itemShare[id]
          return {
            id, name: d.name, alt: altName('items', id), text: d.text, img: d.asset ? spriteUrl(d.asset) : undefined,
            group: rules.ownItem(id) ? ITEM_GROUPS.own : ITEM_GROUPS.support,
            sub: [d.rarity, sh ? `排行榜回忆里 ${Math.round(sh * 100)}% 带` : ''].filter(Boolean).join(' · '),
          }
        })
    }
    return Object.keys(cat.cards)
      .filter(rules.cardOk)
      .sort(rules.cardOrder)
      .map((id) => {
        const c = cat.cards[id]
        return {
          id, name: c.name, alt: altName('cards', id), group: CARD_GROUPS[rules.cardGroup(id)].label,
          sub: [c.rarity, c.plan && planName(c.plan), c.src === 'support' ? '支援卡' : ''].filter(Boolean).join(' · '), text: c.up['0']?.text, img: c.asset ? spriteUrl(c.asset) : undefined,
          disabled: blockAdd(cat, l[pick], id) ?? undefined,
        }
      })
  }, [cat, alt, pick, stage, season, rules, terms, itemShare, otherPlans, l.main, l.sub])

  const onPick = (id: string) => {
    if (pick === 'idol') { pickIdol(id); setPick(null); return }
    if (pick === 'item') { set({ items: addItem(l.items, id, idol) }); return }
    if (pick === 'main' || pick === 'sub') {
      const xs = l[pick]
      if (xs.length < 6 && !blockAdd(cat, xs, id)) {
        set({ [pick]: [...xs, { id, up: 0, cz: [] }] } as Partial<ContestLoadout>)
        setHistory((h) => pushHistory(h, id))
      }
    }
  }

  const setSrc = (row: 'main' | 'sub', i: number, v: number) => {
    const s = srcOf(l)
    const next: { main: Quad; sub: Quad } = { main: s.main.slice() as Quad, sub: s.sub.slice() as Quad }
    next[row][i] = v
    onChange(withSrc(l, next))
  }

  const clear = () => {
    const before = book.drafts
    setShotNote(null)
    onLinkNotes(null)
    onChange(defaultLoadout(l.season, l.stage, stage))
    toast(`舞台 ${l.stage + 1} 的编成已清空`, { action: { label: '撤销', onClick: () => book.restore(before) } })
  }
  // 分享用统合码（Gkmscode 开头，一百来个字符以内，和 GKMS 网站通用）：编码在服务器上，所以是「稍后给」
  const share = (text: Promise<string>, done: string, description: string) =>
    copyLater(text).then(() => toast.success(done, { description }), (e: Error) => toast.error('编成码没生成出来', { description: e.message }))
  const copyCode = () => share(packCode(l), '编成码已复制', '发给别人，或者在「导入编成码」里贴回来；GKMS 网站也能读')
  const copyLink = () => share(packCode(l).then((c) => `${location.origin}/contest?c=${c}`), '分享链接已复制', '打开就是这份编成和舞台')
  const save = async () => {
    const name = l.name.trim() || `${idol?.name ?? '编成'} · ${seasonLabel(season)} 舞台 ${l.stage + 1}`
    if (await saveLoadout(l, name)) toast.success('存到本机了', { description: name })
    else toast.error('浏览器不让存', { description: '可能是隐私模式或者存储满了' })
  }

  const src = srcOf(l)
  const guess = isDefaultParams(l, stage)

  const fillFromLink = (next: ContestLoadout, notes: string[]) => {
    const before = book.drafts
    onChange({ ...next, main: next.main.map(normalizeCard), sub: next.sub.map(normalizeCard) })
    onLinkNotes(notes.length ? notes : null)
    toast.success('编成已从 gktools 链接填好', {
      description: notes.length ? `有 ${notes.length} 处没带上或要看一下，写在编成上面` : undefined,
      action: { label: '撤销', onClick: () => { book.restore(before); onLinkNotes(null) } },
    })
  }

  const fillFromShot = (next: ContestLoadout, n: ShotNotice) => {
    const before = book.drafts
    onChange({ ...next, main: next.main.map(normalizeCard), sub: next.sub.map(normalizeCard) })
    setShotNote(n)
    toast.success('编成已从截图填好', {
      description: '这些是从截图读的，模拟前看一下',
      action: { label: '撤销', onClick: () => { book.restore(before); setShotNote(null) } },
    })
  }

  return (
    <section className="relative space-y-5 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files') && !shotOpen) { e.preventDefault(); setDragging(true) } }}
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
            <b>导入的编成，这些没带上或要看一下：</b>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{linkNotes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul>
          </div>
          <button type="button" onClick={() => onLinkNotes(null)} className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-[12.5px] font-semibold hover:bg-amber-100">知道了</button>
        </div>
      )}

      {/* 1. 舞台 */}
      <Block title="舞台" problem={bad('stage')}>
        <div className="mb-2.5 max-w-xs">
          <Select label="赛季" value={season?.id ?? ''} onChange={(v) => book.stage(v, l.stage)}
            options={seasons.seasons.map((s, i) => ({ value: s.id, label: seasonLabel(s), hint: i === 0 ? '最新' : '卡牌效果按现在的版本' }))} />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {season?.stages.map((st, i) => {
            const d = book.drafts.drafts[draftKey(season.id, i)]
            const dIdol = d?.idol ? cat?.idols[d.idol] : undefined
            return (
            <button key={i} type="button" aria-pressed={l.stage === i} onClick={() => book.stage(season.id, i)}
              className={cx('min-h-[44px] cursor-pointer rounded-xl border p-3 text-left transition-colors',
                l.stage === i ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong')}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-ink">舞台 {i + 1}</span>
                <span className="text-[12.5px] text-ink-2"><PlanText stage={st} /> · <span className="num">{st.turn}</span> 回合</span>
              </span>
              <StageBar stage={st} className="mt-2" />
              <span className="mt-2 flex items-center gap-1.5 text-[11.5px] text-ink-3">舞台道具 <StageItems ids={st.produceItemIds} /></span>
              {/* 这个舞台存着的编成：每个舞台各一份，切过去就是它 */}
              <span className="mt-2 flex min-h-[28px] items-center gap-1.5 border-t border-line pt-2 text-[12px]">
                {d?.idol ? <IdolThumb id={d.idol} size={24} /> : null}
                <span className={cx('min-w-0 truncate', d && hasContent(d) ? 'text-ink-2' : 'text-ink-3')}>
                  {dIdol ? charOf(dIdol.name) : d && hasContent(d) ? '还没选偶像卡' : '还没配'}
                  {d && hasContent(d) && <span className="num text-ink-3"> · {d.main.length + d.sub.length} 张卡</span>}
                </span>
                {book.ran(season.id, i) && <span className="ml-auto shrink-0 text-[11px] text-ink-3">有结果</span>}
              </span>
            </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-[12px] text-ink-3">三个舞台各存各的编成，切舞台不会带过去；右边的结果也是各舞台自己的</p>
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
            <Button variant="outline" className="h-[44px]" onClick={() => moveHere(fitIdx)}>挪到舞台 {fitIdx + 1}</Button>
          )}
          {idol?.item && idol.item_up && (
            <div role="group" aria-label="固有 P 道具" title="固有 P 道具在才能开花第 2 阶段（二花）换成升级版；特训只影响固有技能卡" className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 p-1 text-[12.5px]">
              <span className="px-2 text-ink-3">固有 P 道具</span>
              {([['二花前', idol.item, idol.item_up], ['二花后', idol.item_up, idol.item]] as const).map(([label, on, off]) => (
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
        <ItemTiles ids={l.items} onRemove={(i) => set({ items: l.items.filter((_, j) => j !== i) })} onAdd={() => setPick('item')}
          altName={(id) => altTitle(alt, 'items', id, cat?.items[id]?.name)} />
      </Block>

      {/* 5. 技能卡：两行 6 格（主 / 副回忆），可拖动互换 */}
      <div>
        <CardBoard deck={{ main: l.main, sub: l.sub }} onChange={(d) => set(d)} onAdd={(g) => setPick(g)} onCustom={(s) => setCustom({ group: s.g, i: s.i })}
          altName={(id) => altTitle(alt, 'cards', id)} problem={bad('cards')}
          hints={Object.fromEntries((['main', 'sub'] as const).map((g) => [g, capacity(cat, l[g], sig.cards) != null ? `容量 ${capacity(cat, l[g], sig.cards)}` : undefined]))} />
        {(l.main.length < 6 || l.sub.length < 6) && (
          <div className="mt-2">
            <AddBtn icon={<ListPlus size={15} />} onClick={() => setBatch(true)}>按名字一次加好几张（中文、日文都行）</AddBtn>
          </div>
        )}
        <p className="mt-2 text-[12px] text-ink-3">电脑上拖动卡片互换位置，手机上点卡片选「换位置」；卡的顺序不影响模拟。不可重复的卡一份回忆只能放一张；主、副回忆都放了的话按游戏规则只算一张（强化多的优先，再看定制，一样就算主回忆的），另一张标「不进卡组」</p>
      </div>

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

      <Picker open={pick !== null} title={pick === 'idol' ? '选偶像卡' : pick === 'item' ? '加 P 道具' : `给${pick === 'sub' ? '副' : '主'}回忆加技能卡`} items={items}
        multi={pick === 'item' || pick === 'main' || pick === 'sub'} onPick={onPick} onClose={() => setPick(null)}
        wide={pick === 'main' || pick === 'sub' || pick === 'item'}
        pinned={pick === 'main' || pick === 'sub' ? {
          after: CARD_GROUPS.own.label, label: '最近选过', ids: history,
          onRemove: (id) => setHistory((h) => removeHistory(h, id)), onClear: () => setHistory(() => []),
        } : undefined}
        selected={pick === 'main' || pick === 'sub' ? {
          label: `${pick === 'sub' ? '副' : '主'}回忆已选`, max: 6, onRemove: (i) => set({ [pick]: l[pick].filter((_, j) => j !== i) } as Partial<ContestLoadout>),
          xs: l[pick].map((c) => {
            const d = cat?.cards[c.id]
            return { id: c.id, name: (d?.up[String(c.up)]?.name ?? d?.name ?? c.id) + (c.cz.some(([, n]) => n > 0) ? '（定制）' : ''), img: d?.asset ? spriteUrl(d.asset) : undefined, alt: altTitle(alt, 'cards', c.id) }
          }),
        } : pick === 'item' ? {
          label: 'P 道具已选', max: 4, onRemove: (i) => set({ items: l.items.filter((_, j) => j !== i) }),
          xs: l.items.map((id) => ({ id, name: cat?.items[id]?.name ?? id, img: cat?.items[id]?.asset ? spriteUrl(cat.items[id].asset!) : undefined })),
        } : undefined}
        sections={pick === 'main' || pick === 'sub' ? Object.values(CARD_GROUPS).map((x) => ({ label: x.label, folded: x.folded }))
          : pick === 'item' ? Object.values(ITEM_GROUPS).map((label) => ({ label })) : undefined}
        footer={pick === 'idol' && stagePlan(stage) ? (
          <button type="button" onClick={() => setOtherPlans((v) => !v)}
            className="min-h-[40px] w-full cursor-pointer rounded-lg border border-dashed border-line-strong text-[13px] text-ink-2 hover:border-brand hover:text-brand-ink">
            {otherPlans ? '只看能上这个舞台的偶像' : `显示其他计划的偶像（${Object.values(cat?.idols ?? {}).filter((d) => !planFits(stage, d.plan)).length} 张，选了会自动换到合的舞台）`}
          </button>
        ) : undefined}
        note={pick === 'idol' ? (otherPlans ? '能上当前舞台的排在前面；选了上不了的会自动换舞台' : `只列能上舞台 ${l.stage + 1}（${planName(stagePlan(stage) ?? '')}）的偶像卡`)
          : pick === 'main' || pick === 'sub' ? '点一张加一张，可以连续加（最多 6 张）；搜索框里按回车加排第一的。基础卡、睡意、老师和传说卡收在最后，搜索时照样能搜到；强化和定制加完后点格子里的卡改'
            : pick === 'item' ? '竞技场只带主回忆的 P 道具（副回忆不带），所以只列这张偶像卡的固有道具（二花前、二花后选一个，加另一个会换掉）和支援卡发的、考试里有效果的道具；舞台道具自动带上，不用加。按 H.I.F 排行榜回忆里带的比例排；搜索框里按回车加排第一的' : undefined} />
      <BatchAddDialog open={batch} onClose={() => setBatch(false)} allowed={allowedCards} cat={cat} alt={alt}
        free={{ main: 6 - l.main.length, sub: 6 - l.sub.length }}
        onAdd={(main0, sub0) => {
          // 不可重复的卡：撞上这份回忆里已有的就不加（12-07 用户：一份回忆不能重复选）
          const { main, sub, skipped } = fitBatch(cat, l, main0, sub0)
          set({ main: [...l.main, ...main], sub: [...l.sub, ...sub] })
          setHistory((h) => [...main, ...sub].reduce((acc, c) => pushHistory(acc, c.id), h))
          if (skipped.length) toast.message(`有 ${skipped.length} 张没加`, { description: `不可重复的卡一份回忆只能放一张：${[...new Set(skipped)].map((id) => cat?.cards[id]?.name ?? id).join('、')}` })
        }} />
      {custom && l[custom.group][custom.i] && (
        <CustomizeDialog card={l[custom.group][custom.i]} onClose={() => setCustom(null)}
          onChange={(c) => set({ [custom.group]: l[custom.group].map((x, j) => (j === custom.i ? withCustom(c, c.cz) : x)) } as Partial<ContestLoadout>)} />
      )}
      <ScreenshotImport open={shotOpen} file={shotFile} seasons={seasons} current={l}
        onClose={() => { setShotOpen(false); setShotFile(null) }} onFill={fillFromShot} />
      <ImportDialog open={importing} current={l} onClose={() => setImporting(false)}
        onLoad={(x, notes) => { onChange(x); onLinkNotes(notes.length ? notes : null); setImporting(false) }}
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

function AddBtn({ onClick, children, icon }: { onClick: () => void; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong px-3 text-[13px] text-ink-2 hover:border-brand hover:text-brand-ink">
      {icon ?? <Plus size={15} />}{children}
    </button>
  )
}

/** 导入：贴编成码（Gkmscode 开头的统合码；以前的 GC1 也认）、分享链接（带 ?c=）或 gktools 模拟器的链接（服务器换算，链接里没有的字段保持现在的） */
function ImportDialog({ open, current, onClose, onLoad, onLink }: {
  open: boolean; current: ContestLoadout; onClose: () => void
  onLoad: (l: ContestLoadout, notes: string[]) => void; onLink: (l: ContestLoadout, notes: string[]) => void
}) {
  const [text, setText] = useKept('contest.import.text', '', isText)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const go = async () => {
    const t = text.trim()
    const code = findCode(t)
    if (code) {
      setLoading(true)
      try {
        const x = await openCode(code)
        onLoad(x.l, x.notes)
        toast.success('编成已带入')
        setText(''); setErr(null)
      } catch (e) {
        setErr((e as Error).message)
      } finally {
        setLoading(false)
      }
      return
    }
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
      let old = t
      if (m) {
        try { old = decodeURIComponent(m[1]) } catch { throw new Error('码读不出来，可能没复制全') }
      }
      const l = await parseGC1(old)
      onLoad(l, [])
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
          <DialogDescription className="mt-0.5">贴别人发来的编成码（Gkmscode 开头，GKMS 网站复制的也行；以前 GC1 开头的照样能用）、本站的分享链接，或 gktools 模拟器的链接（gktools.ris.moe/simulator/?…），会替换现在的编成</DialogDescription>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="编成码或链接" placeholder={'GkmscodeC…\nhttps://gakumas.wiki/contest?c=GkmscodeC…\nhttps://gktools.ris.moe/simulator/?stage=…'}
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
