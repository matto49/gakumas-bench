import { useMemo, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, ChevronLeft, ExternalLink } from 'lucide-react'
import { useApi } from '../lib/hooks'
import { cardName, idolName, useCatalog, useLang, useTerms } from '../lib/catalog'
import { boardOrder, DEFAULT_BOARD, DIM_LABEL, dimHelp, isV2, MERGED_BOARDS, mayCross, pairOf, pct, splitIdol, tierLine, tierRule, TIER_STYLE, type Dim, type Pair, type Tier, type TierBoard, type TierBoardV2, type TierCard, type TierCardV2, type TierIndex } from '../lib/tiers'
import { cx, Empty, ErrorState, Help, IdolThumb, PageHeader, SectionTitle, Skeleton } from '../components/ui'
import { useTierVotes, VoteChip } from '../components/TierVote'
import type { TierVoteSummary } from '../lib/tiers'

/** 强度榜：一张榜按 S～D 分档，每张卡点进单卡页（TierCardPage）。数据见 lib/tiers.ts */

export function useTierBoard(id: string | undefined) {
  return useApi<TierBoard | TierBoardV2>(`api/tiers/${id ?? DEFAULT_BOARD}`)
}

/** 榜单目录（api/tiers/index），按培育计划、流派的固定顺序排 */
export function useTierIndex() {
  const r = useApi<TierIndex>('api/tiers/index')
  const boards = useMemo(() => [...(r.data?.boards ?? [])].sort((a, b) => boardOrder(a.class) - boardOrder(b.class)), [r.data])
  return { ...r, boards }
}

type AnyCard = TierCard | TierCardV2
type AnyBoard = TierBoard | TierBoardV2

/** 榜上各种名字：主名跟着「日 / 中」开关，另一种语言做对照（board.names）；榜里没有的退回目录或原始名 */
export function useTierNames(board: AnyBoard | null) {
  const { lang } = useLang()
  const cat = useCatalog()
  const terms = useTerms()
  const n = board?.names
  return {
    idol(c: AnyCard) {
      const p = pairOf(n?.idols[c.id], lang, idolName(cat, c.id) === c.id ? `【${c.name}】${c.character}` : idolName(cat, c.id))
      const m = splitIdol(p.main)
      const s = p.sub ? splitIdol(p.sub) : undefined
      return { name: m.name, character: m.character || c.character, nameSub: s && s.name !== m.name ? s.name : undefined }
    },
    card(id: string, u = 0): Pair {
      const e = n?.cards[id]
      return pairOf({ ja: e?.ja?.[u], zh: e?.zh?.[u] }, lang, cardName(cat, id, u))
    },
    item: (id: string) => pairOf(n?.items[id], lang, cat?.items[id]?.name ?? id),
    drink: (id: string) => pairOf(n?.drinks[id], lang, cat?.drinks[id]?.name ?? id),
    support: (id: string) => pairOf(n?.supports[id] ?? { ja: board?.supports[id]?.name, zh: board?.supports[id]?.zh ?? undefined }, lang, id),
    plan: (c: AnyCard) => { const k = cat?.idols[c.id]?.plan; return (k && terms.plan[k]) || c.plan_label },
    style: (c: AnyCard) => { const k = cat?.idols[c.id]?.style; return (k && terms.style[k]) || c.style_label },
  }
}

/** 主名 + 灰色小字的另一种语言 */
export function Bi({ p, className, subClass, inline = true }: { p: Pair; className?: string; subClass?: string; inline?: boolean }) {
  return (
    <span className={className}>
      {p.main}
      {p.sub && (inline ? <span className={cx('ml-1.5 font-normal text-ink-3', subClass ?? 'text-[0.85em]')}>{p.sub}</span> : <span className={cx('block font-normal text-ink-3', subClass ?? 'text-[0.85em]')}>{p.sub}</span>)}
    </span>
  )
}

export function TierBadge({ t, size = 'md' }: { t: Tier; size?: 'sm' | 'md' | 'lg' }) {
  const s = size === 'lg' ? 'size-16 text-[40px] rounded-2xl' : size === 'md' ? 'size-9 text-[22px] rounded-lg' : 'size-6 text-[14px] rounded-md'
  return <span className={cx('disp inline-grid shrink-0 place-items-center leading-none', s, TIER_STYLE[t])}>{t}</span>
}

function DimBars({ c, dims }: { c: AnyCard; dims: Dim[] }) {
  return (
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
      {dims.map((d) => (
        <div key={d} className="contents">
          <span className="text-[11.5px] text-ink-3">{DIM_LABEL[d]}</span>
          <span className="h-[5px] overflow-hidden rounded-full bg-surface-3">
            <i className="block h-full rounded-full bg-da" style={{ width: `${c.score[d]}%` }} />
          </span>
          <span className="num w-9 text-right text-[12px] font-semibold text-ink">{c.score[d].toFixed(1)}</span>
        </div>
      ))}
    </div>
  )
}

function RankDot({ c, board }: { c: AnyCard; board: AnyBoard }) {
  return (
    <span className="relative">
      <span className="disp grid size-6 place-items-center rounded-full bg-ink text-[13px] leading-none text-white">{c.rank}</span>
      {mayCross(c, board) && (
        <span title="换一批编成重算时可能跨档" className="absolute -top-0.5 -right-1 size-2.5 rounded-full border-2 border-ink-3 bg-surface" />
      )}
    </span>
  )
}

/** S、A 档：大卡，带六维条 */
function BigCard({ c, board, vote, comments }: { c: AnyCard; board: AnyBoard; vote?: TierVoteSummary; comments?: number }) {
  const label = useTierNames(board).idol(c)
  return (
    <Link
      to={`/tiers/${board.id}/${c.id}`}
      className="group flex gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:border-line-strong"
    >
      <div className="relative shrink-0">
        <IdolThumb id={c.id} size={72} title={false} />
        <span className="absolute -top-2 -left-2"><RankDot c={c} board={board} /></span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12px] text-ink-3">{label.character}{mixed(board) && <span className="ml-1.5 rounded-[3px] bg-surface-2 px-1 text-[11px] text-ink-2">{c.style_label}</span>}</p>
        <p className="truncate font-bold text-ink group-hover:text-brand-ink">{label.name}</p>
        {label.nameSub && <p className="-mt-0.5 truncate text-[11.5px] text-ink-3">{label.nameSub}</p>}
        <p className="mt-0.5 flex items-baseline gap-2">
          <span className="disp text-[30px] leading-none text-ink">{c.total.toFixed(1)}</span>
          <span className="text-[11.5px] text-ink-3">{mayCross(c, board) ? '可能跨档' : `区间 ${c.rank_interval[0]}–${c.rank_interval[1]}`}</span>
        </p>
        <VoteChip s={vote} comments={comments} className="mt-1" />
      </div>
      <div className="hidden w-[44%] shrink-0 sm:block"><DimBars c={c} dims={board.dims} /></div>
    </Link>
  )
}

/** B 档以下：小格 */
function SmallCard({ c, board, vote, comments }: { c: AnyCard; board: AnyBoard; vote?: TierVoteSummary; comments?: number }) {
  const label = useTierNames(board).idol(c)
  return (
    <Link
      to={`/tiers/${board.id}/${c.id}`}
      title={label.nameSub ? `${label.name}（${label.nameSub}）` : label.name}
      className="group flex w-[104px] flex-col items-center rounded-xl px-1 py-2 text-center transition-colors duration-150 hover:bg-surface-2"
    >
      <span className="relative">
        <IdolThumb id={c.id} size={64} title={false} />
        <span className="absolute -top-2 -left-2"><RankDot c={c} board={board} /></span>
      </span>
      <span className="disp mt-1.5 text-[20px] leading-none text-ink">{c.total.toFixed(1)}</span>
      <span className="mt-1 w-full truncate text-[11.5px] text-ink-2">{label.character}</span>
      {mixed(board) && <span className="text-[10.5px] text-ink-3">{c.style_label}</span>}
      <span className="w-full truncate text-[11px] text-ink-3 group-hover:text-brand-ink">{label.name}</span>
      <VoteChip s={vote} comments={comments} className="mt-0.5" />
    </Link>
  )
}

function SortTable({ board }: { board: AnyBoard }) {
  const names = useTierNames(board)
  const v2 = isV2(board)
  const [sort, setSort] = useState<{ k: 'total' | Dim | 'real' | 'reach'; desc: boolean }>({ k: 'total', desc: true })
  const val = (c: AnyCard) => (sort.k === 'total' ? c.total : sort.k === 'real' ? c.real.median : sort.k === 'reach' ? ('reach' in c ? c.reach.best.both : 0) : c.score[sort.k])
  const rows = useMemo(() => [...(board.cards as AnyCard[])].sort((a, b) => (sort.desc ? val(b) - val(a) : val(a) - val(b))), [board, sort])
  const head = (k: typeof sort.k, text: string) => (
    <th key={k} className="px-2 py-2 text-right font-semibold">
      <button type="button" onClick={() => setSort((s) => ({ k, desc: s.k === k ? !s.desc : true }))} className="inline-flex cursor-pointer items-center gap-0.5 hover:text-ink">
        {text}
        {sort.k === k && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
      </button>
    </th>
  )
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className={cx('w-full text-[13px]', v2 ? 'min-w-[860px]' : 'min-w-[760px]')}>
        <thead className="bg-surface-2 text-[12px] text-ink-3">
          <tr>
            <th className="px-2 py-2 text-left font-semibold">名次</th>
            <th className="px-2 py-2 text-left font-semibold">偶像卡</th>
            {head('total', '总分')}
            {board.dims.map((d) => head(d, DIM_LABEL[d]))}
            {v2 && head('reach', '最好牌组打满')}
            {head('real', '实录中位')}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const l = names.idol(c)
            return (
              <tr key={c.id} className="border-t border-line hover:bg-brand-tint">
                <td className="px-2 py-1.5"><span className="inline-flex items-center gap-1.5"><span className="num w-5 text-ink-2">{c.rank}</span><TierBadge t={c.tier} size="sm" /></span></td>
                <td className="px-2 py-1.5">
                  <Link to={`/tiers/${board.id}/${c.id}`} className="inline-flex items-center gap-2 hover:text-brand-ink">
                    <IdolThumb id={c.id} size={26} title={false} />
                    <span className="truncate">{l.character} <span className="text-ink-2">{l.name}</span>{l.nameSub && <span className="ml-1.5 text-[11.5px] text-ink-3">{l.nameSub}</span>}</span>
                  </Link>
                </td>
                <td className="num px-2 py-1.5 text-right font-semibold">{c.total.toFixed(1)}</td>
                {board.dims.map((d) => <td key={d} className="num px-2 py-1.5 text-right text-ink-2">{c.score[d].toFixed(1)}</td>)}
                {'reach' in c && <td className="num px-2 py-1.5 text-right text-ink-2">{pct(c.reach.best.both)}</td>}
                <td className="num px-2 py-1.5 text-right text-ink-2">{Math.round(c.real.median / 10000).toLocaleString()} 万</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function DimsExplain({ board }: { board: AnyBoard }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {board.dims.map((d) => {
        const xs = (board.cards as AnyCard[]).map((c) => c.score[d])
        return (
          <div key={d} className="rounded-xl border border-line p-3">
            <p className="flex items-baseline justify-between">
              <span className="font-bold text-ink">{DIM_LABEL[d]}</span>
              <span className="num text-[12px] text-ink-3">权重 {Math.round(board.weights[d] * 100)}%</span>
            </p>
            <p className="mt-1 text-[13px] text-ink">{dimHelp(board, d)[0]}</p>
            <p className="mt-1 text-[12px] text-ink-3">{dimHelp(board, d)[1]}</p>
            <p className="num mt-1.5 text-[12px] text-ink-3">{board.cards.length} 张卡的范围 {Math.min(...xs).toFixed(1)} – {Math.max(...xs).toFixed(1)}</p>
          </div>
        )
      })}
    </div>
  )
}

export function SourceLine({ board }: { board: AnyBoard }) {
  const s = board.source
  return (
    <p className="text-[12.5px] text-ink-3">
      数据和方法：{s.author ?? '—'}
      {s.video && (
        <> · <a href={s.video} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-ink hover:underline">原视频<ExternalLink className="size-3" /></a></>
      )}
      {s.date && <> · {isV2(board) ? '计算于' : '导入于'} {s.date}</>}
    </p>
  )
}

/** 按培育计划合并的榜（两个以上流派）：卡片上标出各自的流派 */
const mixed = (b: AnyBoard) => 'styles' in b && !!b.styles && b.styles.length > 1

/** 榜单切换（按培育计划）：目录里有几张榜就几个 */
function BoardTabs({ current }: { current?: string }) {
  const { boards } = useTierIndex()
  if (boards.length < 2) return null
  return (
    <nav aria-label="培育计划" className="flex flex-wrap gap-1.5">
      {boards.map((b) => (
        <Link key={b.id} to={`/tiers/${b.id}`} aria-current={b.id === current ? 'page' : undefined}
          className={cx('rounded-full border px-3 py-1 text-[13px] transition-colors duration-150', b.id === current ? 'border-ink bg-ink text-white' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink')}>
          {b.class.replace(/\s*·\s*/, ' · ')}{b.partial && <span className="ml-1 opacity-70">{b.partial.done}/{b.partial.total}</span>}
        </Link>
      ))}
    </nav>
  )
}

export function Tiers({ fallback }: { fallback?: string } = {}) {
  const { board: param } = useParams()
  const merged = param ? MERGED_BOARDS[param] : undefined
  const id = merged?.[0] ?? param ?? fallback
  const { data: board, error, reload } = useTierBoard(id)
  if (merged) return <Navigate replace to={`/tiers/${merged[0]}?style=${encodeURIComponent(merged[1])}`} />
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (!board) return <div className="space-y-3"><Skeleton className="h-10 w-80" /><Skeleton className="h-48" /><Skeleton className="h-48" /></div>
  return <TiersBoard board={board} />
}

function TiersBoard({ board }: { board: AnyBoard }) {
  const names = useTierNames(board)
  // 按计划合并的榜（styles 有两个以上）：可以只看一个流派（?style=好调）；名次、档位仍是整张榜里的
  const styles = 'styles' in board && board.styles && board.styles.length > 1 ? board.styles : null
  const [sp, setSp] = useSearchParams()
  const style = styles && styles.includes(sp.get('style') ?? '') ? sp.get('style') : null
  const klass = styles ? board.class : board.cards.length ? `${names.plan(board.cards[0])} · ${names.style(board.cards[0])}` : board.class
  const everyone = board.cards as AnyCard[]
  const all = style ? everyone.filter((c) => c.style_label === style) : everyone
  const shownBoard = style ? ({ ...board, cards: all } as AnyBoard) : board
  const tiers = (['S', 'A', 'B', 'C', 'D'] as Tier[]).map((t) => ({ t, cards: all.filter((c) => c.tier === t) })).filter((x) => x.cards.length)
  const voteData = useTierVotes(board.id).data
  const votes = voteData?.cards
  return (
    <div className="space-y-8">
      <BoardTabs current={board.id} />
      {styles && (
        <div role="group" aria-label="流派" className="-mt-5 flex flex-wrap items-center gap-1.5 text-[13px]">
          <span className="text-ink-3">流派</span>
          {[null, ...styles].map((s) => (
            <button key={s ?? ''} type="button" aria-pressed={style === s} onClick={() => setSp(s ? { style: s } : {}, { replace: true })}
              className={cx('min-h-[32px] cursor-pointer rounded-full border px-3 transition-colors duration-150',
                style === s ? 'border-brand bg-brand-tint text-brand-ink' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink')}>
              {s ?? '全部'}{s && <span className="num ml-1 opacity-70">{everyone.filter((c) => c.style_label === s).length}</span>}
            </button>
          ))}
          {style && <span className="text-[12px] text-ink-3">名次和档位仍按整张{board.class}榜算</span>}
        </div>
      )}
      {board.partial && (
        <p className="rounded-xl border border-[oklch(0.86_0.08_75)] bg-[oklch(0.97_0.03_80)] px-4 py-3 text-[13px] text-ink-2">
          本榜还在计算：已完成 {board.partial.done} / {board.partial.total} 张。平均分和划档线要等全部跑完才定，现在的档位和名次只供参考。
        </p>
      )}
      <PageHeader
        title={board.title}
        sub={<>{klass}{styles && `（${styles.join(' + ')}）`} · {board.cards.length} 张偶像卡 · 六维总分 · 收集的对局 {board.counts.records.toLocaleString()} 份 · 模拟 {Math.round((board.counts.games + board.counts.sim_games) / 10000).toLocaleString()} 万局{isV2(board) && <> · 实战、上限按 H.I.F 评价分计</>}</>}
        right={<SourceLine board={board} />}
      />
      <div className="space-y-3">
        {tiers.map(({ t, cards }) => (
          <section key={t} className="flex gap-3">
            <div className="flex w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-surface-2 py-3">
              <TierBadge t={t} />
              <span className="num text-[11.5px] text-ink-3">{tierLine(board, t)}</span>
              <span className="text-[11.5px] text-ink-3">{cards.length} 张</span>
            </div>
            <div className={cx('min-w-0 flex-1', t === 'S' || t === 'A' ? 'grid gap-2 lg:grid-cols-3' : 'flex flex-wrap gap-1 rounded-xl border border-line p-2')}>
              {cards.map((c) => (t === 'S' || t === 'A' ? <BigCard key={c.id} c={c} board={board} vote={votes?.[c.id]} comments={voteData?.comments?.[c.id]} /> : <SmallCard key={c.id} c={c} board={board} vote={votes?.[c.id]} comments={voteData?.comments?.[c.id]} />))}
            </div>
          </section>
        ))}
        <p className="text-[12px] text-ink-3">{tierRule(board)} · 黑底数字是名次 · 右上角空心圆点：换一批编成重算时可能跨档 · 「玩家 A」是登录玩家投出的评级，旁边气泡是评论数（点进单卡页评级、写评论，满 5 票才给档位）· 只代表 {board.scenario}，其他模式不适用</p>
      </div>

      <section>
        <SectionTitle right={<Help tip={isV2(board)
          ? `六维总分 = 各维得分 × 权重，满分 100。实战、上限按强度榜评价分计：在 H.I.F 的评价公式（gakumas-tools 社区反推，经 11,561 份排行榜记录核对）之外，前战 ${(board.eval?.floor?.[0] ?? 300000) / 10000} 万、后战 ${(board.eval?.floor?.[1] ?? 600000) / 10000} 万以下游戏不给评价的部分，本榜每 1 万分记 ${board.eval?.floor_per_10k?.[0] ?? 50} / ${board.eval?.floor_per_10k?.[1] ?? 40} 点（照顾以通关为目标的玩家）；前战超过 ${(board.eval?.full[0] ?? 1400000) / 10000} 万、后战超过 ${(board.eval?.full[1] ?? 2400000) / 10000} 万后游戏里不再加分，本榜每 1 万分记 ${board.eval?.tail_per_10k ?? 5} 点。`
          : '六维总分 = 各维得分 × 权重，满分 100。本戦总分 = 前战 × 1.2 + 后战；模拟成绩来自同一套打法，各卡之间可比。'} />}>六个维度怎么算</SectionTitle>
        <DimsExplain board={board} />
      </section>

      <section>
        <SectionTitle>全部数据</SectionTitle>
        <SortTable board={shownBoard} />
      </section>
    </div>
  )
}

/** /tiers：显示目录里流派顺序的第一张榜（目录读不到时退回缺省榜） */
export function TiersIndex() {
  const { boards, error } = useTierIndex()
  if (!boards.length && !error) return <div className="space-y-3"><Skeleton className="h-10 w-80" /><Skeleton className="h-48" /></div>
  return <Tiers fallback={boards[0]?.id ?? DEFAULT_BOARD} />
}

export function TierMissing() {
  return (
    <div className="space-y-4">
      <Link to="/tiers" className="inline-flex items-center gap-1 text-[13px] text-brand-ink hover:underline"><ChevronLeft className="size-4" />回角色强度榜</Link>
      <Empty>这张榜里没有这张偶像卡。</Empty>
    </div>
  )
}
