import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useCatalog } from '../lib/catalog'
import { aboutSeconds, applyGktools, cancelSim, copyLater, defaultLoadout, importGktools, isDefaultParams, isGktoolsLink, issues, jobOf, openCode, packCode, parseGC1, parseGS1, pushHistory, samePackage, sanitizeLoadout, seasonLabel, submitSim, useContestSeasons, useSim, type ContestLoadout, type ContestSeasons, type SharedResult, type SimState } from '../lib/contest'
import { int } from '../lib/format'
import { forSim } from '../lib/contestCards'
import { findCode } from '../lib/contestCode'
import { useKept, useKeptScroll } from '../lib/keep'
import { activeDraft, draftKey, hasContent, putDraft, readDrafts, switchStage, writeDrafts, type Drafts } from '../lib/contestDrafts'
import { Button } from '@/components/ui/button'
import { ContestTabs, PlanText, StageBar, StageItems } from '../components/contest/Common'
import { clampRuns, Editor } from '../components/contest/Editor'
import { HelperTabs } from '../components/HelperTabs'
import { Result } from '../components/contest/Result'
import { Compare } from '../components/contest/Compare'
import { toast } from 'sonner'
import { Empty, ErrorState, PageHeader, Skeleton } from '../components/ui'

/** 竞技场：模拟器（/contest）、舞台一览（/contest/stages）、比较（/contest/compare）。
 * 模拟用 GKMS 的竞技场模拟包（游戏官方 AI 的还原），在服务器上跑，见 server/contest.go */

const SUB = '用游戏里竞技场自动出牌的官方 AI（GKMS 还原版）模拟你的编成，看分数分布、每回合得分和出牌记录。'

/** 赛季没取到时的统一处理：包没装是 503，页面说一句 */
function SeasonsGate({ seasons, children }: { seasons: ReturnType<typeof useContestSeasons>; children: (d: ContestSeasons) => React.ReactNode }) {
  if (seasons.error) {
    return (seasons.error as { status?: number }).status === 503
      ? <Empty>竞技场模拟暂不可用，过一会再来看看。</Empty>
      : <ErrorState error={seasons.error} onRetry={seasons.reload} />
  }
  if (!seasons.data) return <Skeleton className="h-64 rounded-2xl" />
  return <>{children(seasons.data)}</>
}

const DRAFT = 'gkb-contest-draft'
const RUN = 'gkb-contest-run'
const RUNS = 'gkb-contest-runs'

function readRuns(max: number) {
  try {
    const v = Number(localStorage.getItem(RUNS))
    return v ? clampRuns(v, max) : 1000
  } catch {
    return 1000
  }
}

/** 两份编成跑出来是不是同一个任务（编成名、主副两行的写法不算） */
const sameJob = (a: ContestLoadout, b: ContestLoadout) => JSON.stringify(jobOf(a, 0)) === JSON.stringify(jobOf(b, 0))

/** 每个舞台最近一次模拟（任务 id、当时的编成和局数、跑完记进历史没有）：跑的时候刷新页面能接上，关了标签页再打开结果也还在
 *  （结果在服务器上留 7 天）。这个标签页自己的（sessionStorage）优先，没有再用本机最近存的（localStorage） */
type SimRun = { id: string; ran: { lo: ContestLoadout; runs: number }; recorded: boolean }
function readSimRuns(): Record<string, SimRun> {
  const one = (v: { id?: unknown; ran?: { lo?: unknown; runs?: unknown }; recorded?: unknown } | null | undefined): SimRun | null => {
    const lo = sanitizeLoadout(v?.ran?.lo)
    if (typeof v?.id !== 'string' || !/^[0-9a-f]{16,64}$/.test(v.id) || !lo) return null
    return { id: v.id, ran: { lo, runs: typeof v.ran?.runs === 'number' ? v.ran.runs : 0 }, recorded: v.recorded === true }
  }
  try {
    const v = JSON.parse(sessionStorage.getItem(RUN) ?? localStorage.getItem(RUN) ?? 'null')
    if (!v || typeof v !== 'object') return {}
    // 旧格式只有一次模拟：放到它那个舞台
    if ('id' in v) { const r = one(v); return r ? { [draftKey(r.ran.lo.season, r.ran.lo.stage)]: r } : {} }
    const out: Record<string, SimRun> = {}
    for (const x of Object.values(v as Record<string, unknown>)) {
      const r = one(x as Parameters<typeof one>[0])
      if (r) out[draftKey(r.ran.lo.season, r.ran.lo.stage)] = r
    }
    return out
  } catch {
    return {}
  }
}

const isShared = (v: unknown): v is { key: string; x: SharedResult } => {
  const x = (v as { x?: SharedResult } | null)?.x
  return !!x && typeof (v as { key?: unknown }).key === 'string' && !!x.l && typeof x.runs === 'number' && typeof x.stats?.mean === 'number'
}

export function ContestPage() {
  const seasons = useContestSeasons()
  return (
    <div>
      <HelperTabs />
      <PageHeader title="竞技场" sub={SUB} />
      <ContestTabs />
      <SeasonsGate seasons={seasons}>{(d) => <Simulator seasons={d} />}</SeasonsGate>
    </div>
  )
}

/** 模拟器：编成（本机草稿）+ 运行 + 结果 */
function Simulator({ seasons }: { seasons: ContestSeasons }) {
  const cat = useCatalog()
  const [params, setParams] = useSearchParams()
  // 每个舞台一份编成（12-07 用户：三个舞台各自独立，切舞台不带走编成）；没配过的舞台用这个舞台的示例数值
  const stageOf = (season: string, stage: number) => seasons.seasons.find((s) => s.id === season)?.stages[stage]
  const blank = (season: string, stage: number) => defaultLoadout(season, stage, stageOf(season, stage))
  const [drafts, setDrafts] = useState<Drafts>(() => {
    let raw: string | null = null
    try { raw = localStorage.getItem(DRAFT) } catch { /* 读不了当没存过 */ }
    // 旧页面打开过就会存一份全 0 的空草稿：当作没有，用舞台的示例值
    const clean = (x: unknown) => {
      const d = sanitizeLoadout(x)
      return d && !hasContent(d) && !d.stamina && d.params.every((v) => !v) ? null : d
    }
    return readDrafts(raw, clean, seasons.seasons[0]?.id ?? '')
  })
  const lo = activeDraft(drafts, blank)
  const key = draftKey(lo.season, lo.stage)
  const setLo = (l: ContestLoadout) => setDrafts((d) => putDraft(d, l))
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const maxRuns = seasons.max_runs ?? 2000
  const [runs, setRunsState] = useState(() => readRuns(maxRuns))
  // 别人分享的结果（?r=…）：编成带入，分享者的数字先摆着，按同样局数重跑就是同一组种子
  const [sharedAt, setShared] = useKept<{ key: string; x: SharedResult } | null>('contest.shared', null, isShared)
  const shared = sharedAt?.key === key ? sharedAt.x : null
  // 从 gktools 链接导入时没带上 / 要看一下的地方（显示在编成上面）
  const [linkNotes, setLinkNotes] = useKept<string[] | null>('contest.notes', null, (x): x is string[] => Array.isArray(x) && x.every((n) => typeof n === 'string'))
  useKeptScroll('contest.y')
  const loRef = useRef(lo)
  loRef.current = lo
  const setRuns = (n: number) => {
    setRunsState(n)
    try { localStorage.setItem(RUNS, String(n)) } catch { /* 存不了就只在这一页 */ }
  }

  // 赛季不在列表里（换了数据包）时退回最新赛季
  useEffect(() => {
    if (!seasons.seasons.some((s) => s.id === lo.season)) setDrafts((d) => switchStage(d, seasons.seasons[0]?.id ?? '', 0))
  }, [seasons, lo.season])
  // 统合码的分享链接：?c=<编成>、?r=<编成和结果>
  useEffect(() => {
    const code = findCode(params.get('c') ?? params.get('r') ?? '')
    if (!code) return
    setParams({}, { replace: true })
    openCode(code).then(
      ({ l, shared: x, notes }) => {
        setLo(l)
        setLinkNotes(notes.length ? notes : null)
        if (x) { setRunsState(clampRuns(x.runs, maxRuns)); setShared({ key: draftKey(l.season, l.stage), x }) }
        else toast.success('编成已带入')
      },
      (e: Error) => toast.error('链接里的编成读不出来', { description: e.message }),
    )
  }, [params, setParams, maxRuns])
  // 比较页「载入」和以前的分享链接：?c=<GC1>
  useEffect(() => {
    const code = params.get('c')
    if (!code || findCode(code)) return
    setParams({}, { replace: true })
    parseGC1(code).then(
      (l) => { setLo(l); toast.success('编成已带入', { description: l.name || undefined }) },
      (e: Error) => toast.error('链接里的编成读不出来', { description: e.message }),
    )
  }, [params, setParams])
  // 以前的结果分享链接：?r=<GS1>
  useEffect(() => {
    const code = params.get('r')
    if (!code || findCode(code)) return
    setParams({}, { replace: true })
    parseGS1(code).then(
      (x) => { setLo(x.l); setRunsState(clampRuns(x.runs, maxRuns)); setShared({ key: draftKey(x.l.season, x.l.stage), x }) },
      (e: Error) => toast.error('链接里的结果读不出来', { description: e.message }),
    )
  }, [params, setParams, maxRuns])
  // gktools 模拟器的链接换成本站地址打开（/contest?stage=…&cards=…，查询串原样照搬）：导入后去掉查询串
  useEffect(() => {
    const qs = params.toString()
    if (!qs || params.has('c') || params.has('r') || params.has('season') || !isGktoolsLink(qs)) return
    setParams({}, { replace: true })
    importGktools(qs).then(
      (x) => {
        const before = draftsRef.current
        setLo(applyGktools(loRef.current, x))
        setLinkNotes(x.notes.length ? x.notes : null)
        toast.success('编成已从 gktools 链接填好', {
          description: x.notes.length ? `有 ${x.notes.length} 处没带上或要看一下，写在编成上面` : undefined,
          action: { label: '撤销', onClick: () => { setDrafts(before); setLinkNotes(null) } },
        })
      },
      (e: Error) => toast.error('gktools 的链接导入不了', { description: e.message }),
    )
  }, [params, setParams])
  // 舞台一览点过来：?season=&stage=
  useEffect(() => {
    const sid = params.get('season')
    if (!sid || !seasons.seasons.some((s) => s.id === sid)) return
    const st = Math.max(0, Math.min(2, Number(params.get('stage')) || 0))
    setDrafts((d) => switchStage(d, sid, st))
    setParams({}, { replace: true })
  }, [params, seasons, setParams])
  useEffect(() => {
    // 没动过的空编成（没选东西、数值还是示例值）不存
    const keep = (l: ContestLoadout) => hasContent(l) || !isDefaultParams(l, stageOf(l.season, l.stage)) || l.support !== 0 || l.name !== ''
    try { localStorage.setItem(DRAFT, writeDrafts(drafts, keep)) } catch { /* 存不了就算了 */ }
  }, [drafts]) // eslint-disable-line react-hooks/exhaustive-deps

  const season = seasons.seasons.find((s) => s.id === lo.season)
  const stage = season?.stages[lo.stage]
  const problems = issues(lo, stage, cat?.idols[lo.idol]?.plan)
  // 每个舞台各自最近一次模拟：右边显示当前舞台的
  const [simRuns, setSimRuns] = useState<Record<string, SimRun>>(readSimRuns)
  useEffect(() => {
    const v = JSON.stringify(simRuns)
    try { sessionStorage.setItem(RUN, v); localStorage.setItem(RUN, v) } catch { /* 存不了就算了 */ }
  }, [simRuns])
  const cur = simRuns[key]
  const simId = cur?.id ?? null
  const ranWith = cur?.ran ?? null
  const [submitErrAt, setSubmitErr] = useState<{ key: string; msg: string } | null>(null)
  const submitErr = submitErrAt?.key === key ? submitErrAt.msg : null
  const sim = useSim(simId)
  const st = sim.data
  // 记着的那次模拟服务器上已经清掉了（只留 7 天）：不当成出错，说一句，重跑就有
  const [goneAt, setGone] = useState<string | null>(null)
  const gone = (sim.error as { status?: number } | null)?.status === 404
  useEffect(() => {
    if (!gone) return
    setGone(key)
    setSimRuns((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key)))
  }, [gone, key])
  const busy = !!simId && (!st || st.state === 'queued' || st.state === 'running')
  const resultRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (st?.state === 'done' && cur && cur.id === st.id && !cur.recorded) {
      void pushHistory(cur.ran.lo, cur.ran.runs, st.result.stats)
      setSimRuns((m) => ({ ...m, [key]: { ...cur, recorded: true } }))
      // 窄屏上结果在编成下面：跑完滚过去
      if (window.innerWidth < 1024) resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [st, cur, key])
  const stale = st?.state === 'done' && !!ranWith && !sameJob(ranWith.lo, lo)

  const run = async (n: number = runs) => {
    setSubmitErr(null)
    setShared(null)
    setGone(null)
    try {
      // 不可重复的卡撞了：按游戏规则（强化 → 定制 → 主回忆在前）挑好再交给模拟包（它只留第一张）
      const r = await submitSim(forSim(cat, lo), n)
      setSimRuns((m) => ({ ...m, [key]: { id: r.id, ran: { lo, runs: n }, recorded: false } }))
      if (r.cached) toast.message('这份编成跑过了，直接给上次的结果', { description: '同样的编成、局数和数据版本，重跑也是一样的分数' })
    } catch (e) {
      setSubmitErr({ key, msg: (e as Error).message })
    }
  }

  // 宽屏左边编成、右边结果；窄屏上下排
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
      <Editor seasons={seasons} value={lo} onChange={setLo}
        book={{ drafts, blank, stage: (s, i) => setDrafts((d) => switchStage(d, s, i)), restore: setDrafts, ran: (s, i) => !!simRuns[draftKey(s, i)] }}
        runs={runs} setRuns={setRuns} onRun={run} problems={problems} busy={busy} stale={stale}
        linkNotes={linkNotes} onLinkNotes={setLinkNotes} />
      <div ref={resultRef} className="min-w-0 scroll-mt-20">
        {submitErr && <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] text-red-700">{submitErr}</p>}
        {goneAt === key && !st && <p className="mb-3 rounded-xl border border-line bg-surface-2 px-4 py-3 text-[13.5px] text-ink-2">上次的结果只留 7 天，已经清掉了；编成还在，点「模拟」重跑。</p>}
        {sim.error && !gone && <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] text-red-700">取不到模拟进度：{(sim.error as Error).message}</p>}
        {shared && <SharedBanner x={shared} pkg={seasons.package} canRun={problems.length === 0 && !busy} onRun={() => void run(clampRuns(shared.runs, maxRuns))} />}
        {st && <RunStatus st={st} onCancel={() => simId && void cancelSim(simId).then(() => sim.refetch())} />}
        {st?.state === 'done' && <Result r={st.result} runs={ranWith?.runs ?? st.result.stats.n} stale={stale} deck={ranWith?.lo}
          onShare={ranWith && !stale ? async () => {
            const code = packCode(ranWith.lo, { runs: ranWith.runs, pkg: seasons.package, stats: st.result.stats })
            try {
              await copyLater(code.then((c) => `${location.origin}/contest?r=${c}`))
              toast.success('结果分享链接已复制', { description: '对方打开能看到这份编成和你的分数，点一下按同样的种子重跑' })
            } catch (e) {
              toast.error('分享链接没生成出来', { description: (e as Error).message })
            }
          } : undefined} />}
        {!st && !submitErr && !shared && (
          <div className="rounded-2xl border border-dashed border-line-strong p-6 text-[13.5px] leading-relaxed text-ink-2 max-lg:hidden">
            <p className="font-semibold text-ink">结果会出现在这里</p>
            <p className="mt-1">左边选好舞台和偶像卡就能点「模拟」：三维和体力先用舞台的示例值，换成你回忆的数值结果才准。同样的局数用同一组种子，两份编成可以在「比较」里对着看。</p>
          </div>
        )}
      </div>
    </div>
  )
}

/** 别人分享的结果：分享时的分数和数据版本；按同样局数重跑（种子起点固定，同一数据版本结果完全一样） */
function SharedBanner({ x, pkg, canRun, onRun }: { x: SharedResult; pkg: string; canRun: boolean; onRun: () => void }) {
  const s = x.stats
  return (
    <div className="mb-4 rounded-2xl border border-brand/40 bg-brand-tint p-4 text-[13.5px] text-ink-2">
      <p className="font-semibold text-ink">分享的结果（{s.n} 局）</p>
      <p className="num mt-1">平均 <b className="text-ink">{Math.round(s.mean).toLocaleString()}</b> · 中位 <b className="text-ink">{Math.round(s.median).toLocaleString()}</b> · P10 {Math.round(s.p10).toLocaleString()} · P90 {Math.round(s.p90).toLocaleString()} · 最低 {Math.round(s.min).toLocaleString()} · 最高 {Math.round(s.max).toLocaleString()}</p>
      <p className="mt-1 text-[12.5px] text-ink-3">
        编成已经带入。{samePackage(x.pkg, pkg) ? '数据版本相同，按同样局数重跑会得到同样的分数。' : '分享以后网站的模拟数据更新过，重跑的结果可能不一样。'}
      </p>
      <Button className="mt-3 h-[44px]" disabled={!canRun} onClick={onRun}>按同样的种子重跑 {x.runs} 局</Button>
    </div>
  )
}

/** 排队 / 运行中 / 失败的提示条；运行时显示进度和已跑完的几局的统计 */
function RunStatus({ st, onCancel }: { st: SimState; onCancel: () => void }) {
  if (st.state === 'done') return null
  if (st.state === 'failed' || st.state === 'canceled') {
    return <p className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-[13.5px] text-ink-2">{st.state === 'canceled' ? '已取消' : st.error}</p>
  }
  const p = st.state === 'running' ? st.progress : undefined
  const eta = st.state === 'queued' || st.state === 'running' ? st.eta : undefined
  const frac = p?.total ? Math.min(1, (p.done ?? 0) / p.total) : 0
  const sp = st.state === 'running' ? st.speed : undefined
  return (
    <div className="rounded-2xl border border-line bg-surface p-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] font-semibold text-ink">
          {st.state === 'queued' ? (st.position > 0 ? `排队中，前面还有 ${st.position - 1} 个` : '马上开始') : p?.total ? `模拟中 ${p.done ?? 0} / ${p.total}` : '准备中（读数据、编牌组）'}
          {eta != null && eta > 0 && <span className="ml-2 text-[12.5px] font-normal text-ink-3">{st.state === 'queued' ? '预计' : '还要'}{aboutSeconds(eta)}</span>}
        </p>
        <Button variant="outline" className="h-[40px]" onClick={onCancel}>取消</Button>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${frac * 100}%` }} /></div>
      {sp && <p className="num mt-2 text-[12.5px] text-ink-2">每秒 {int(sp.rate)} 局 · 已经跑了 {spentText(sp.seconds)}</p>}
      {p?.partial?.n ? <p className="num mt-1 text-[12.5px] text-ink-3">已跑完 {p.partial.n} 局：平均 {int(p.partial.mean)} · 中位 {int(p.partial.median)}</p> : null}
    </div>
  )
}

/** 已经用了的时间：一分钟内按秒，再长按分秒 */
function spentText(s: number) {
  const n = Math.max(0, Math.round(s))
  return n < 60 ? `${n} 秒` : `${Math.floor(n / 60)} 分 ${n % 60} 秒`
}

/** 舞台一览：赛季从新到旧，每季三个舞台；点一行到模拟器并选好这个舞台 */
export function ContestStagesPage() {
  const seasons = useContestSeasons()
  return (
    <div>
      <HelperTabs />
      <PageHeader title="竞技场" sub="每个赛季每个舞台的计划、回合数、审查基准和舞台自带的 P 道具。点一行，在模拟器里用这个舞台。" />
      <ContestTabs />
      <SeasonsGate seasons={seasons}>
        {(d) => (
          <div className="space-y-4">
            {d.seasons.map((s, si) => (
              <section key={s.id} className="overflow-hidden rounded-2xl border border-line bg-surface">
                <h2 className="flex items-baseline gap-2 border-b border-line bg-surface-2 px-4 py-2.5 text-[15px] font-bold text-ink">
                  {seasonLabel(s)}
                  {si > 0 && <span className="text-[12px] font-normal text-ink-3">卡牌效果按现在的版本</span>}
                </h2>
                <ul className="divide-y divide-line">
                  {s.stages.map((st, i) => (
                    <li key={i}>
                      <Link to={`/contest?season=${s.id}&stage=${i}`} className="group grid grid-cols-[3.5em_1fr_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-surface-2 sm:grid-cols-[4em_6em_4em_1fr_auto_auto]">
                        <span className="font-semibold text-ink">舞台 {i + 1}</span>
                        <span className="text-ink-2"><PlanText stage={st} /></span>
                        <span className="num text-ink-2 max-sm:col-start-3 max-sm:row-start-1 max-sm:text-right">{st.turn} 回合</span>
                        <StageBar stage={st} className="max-sm:col-span-2 max-sm:col-start-1" />
                        <StageItems ids={st.produceItemIds} />
                        <ChevronRight size={15} className="text-ink-3 group-hover:text-brand-ink max-sm:hidden" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <p className="text-[12.5px] text-ink-3">数据版本：{d.package || '未知'}。{masterNote(d.master)}</p>
          </div>
        )}
      </SeasonsGate>
    </div>
  )
}

/** 新赛季什么时候出现：服务器自动跟公开主数据镜像时这么说，包不支持或关着时照旧要等换包 */
function masterNote(m?: ContestSeasons['master']) {
  const auto = m && !['unsupported', 'off'].includes(m.state ?? '')
  if (!auto) return '新赛季要等模拟数据更新后才会出现。'
  const when = m.date ? `（${m.date.slice(0, 10)}）` : ''
  return m.from === 'live'
    ? `新赛季会自动从公开的主数据镜像更新，现在用的是镜像 ${m.mirror}${when}的数据。`
    : '新赛季会自动从公开的主数据镜像更新（每 6 小时看一次）。'
}

export function ContestComparePage() {
  const seasons = useContestSeasons()
  return (
    <div>
      <HelperTabs />
      <PageHeader title="竞技场" sub="这台设备上跑过的模拟和保存的编成。同一舞台的记录放在一起比，点「载入」回到模拟器。" />
      <ContestTabs />
      <SeasonsGate seasons={seasons}>{(d) => <Compare seasons={d} />}</SeasonsGate>
    </div>
  )
}
