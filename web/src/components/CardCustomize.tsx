import { useState } from 'react'
import type { CatalogCard } from '../lib/api'
import type { CustomCard } from '../lib/guides'
import { diffLines } from '../lib/textdiff'
import { RECOMMEND, customLabel, recommendOf } from './CustomStats'
import { cx } from './ui'

/** 技能卡详情弹窗里的「定制方向」（特别指导，俗称敲绿豆）。主数据（ProduceCardCustomize）的规矩：
 * 每张卡有几个方向，每个方向 1～3 档；敲一次升一档，第 n 档的效果是「到第 n 次为止在卡面上一共改了多少」（引擎只套 (方向, 次数) 那一行，不和前面几档叠加）；
 * P 点按次付，第 n 次付第 n 档写的 P 点；一张卡所有方向合计最多敲 max 次（R 卡 3 次、SR 2 次、SSR 1 次居多），次数可以分给不同方向，也可以叠在同一方向。
 * 这里每个方向画成一排「第 1 次 → 第 2 次 → 第 3 次」，标出比上一次多出来的字和变了的数；上面一条是试算：点档位搭一个方案，看用了几次、花多少 P 点 */

type Plan = Record<string, number>

const pct = (v: number) => `${Math.round(v * 100)}%`
const NUM = /\d+(?:\.\d+)?%?/g
const body = (t: string) => {
  const i = t.indexOf('：')
  return i >= 0 ? t.slice(i + 1) : t
}

/** 相邻两档只有一个数变了时写「a → b」（档前面的短标签「成長追加：」→「成長+：」不算）；改了别的字或不止一个数时不写，只靠标绿 */
export function stepChange(prev: string, cur: string): string | null {
  const a = body(prev), b = body(cur)
  if (a.replace(NUM, '#') !== b.replace(NUM, '#')) return null
  const x = a.match(NUM) ?? [], y = b.match(NUM) ?? []
  const ch = x.flatMap((v, i) => (v !== y[i] ? [[v, y[i]]] : []))
  return ch.length === 1 ? `${ch[0][0]} → ${ch[0][1]}` : null
}

/** 一个方案花几次、多少 P 点 */
export function planCost(c: CatalogCard, plan: Plan) {
  let used = 0, pp = 0
  for (const d of c.custom?.dirs ?? []) {
    const n = Math.min(plan[d.id] ?? 0, d.levels.length)
    used += n
    for (let k = 0; k < n; k++) pp += d.levels[k].pp
  }
  return { used, pp }
}

const samePlan = (a: Plan, b: Plan) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0))
}

function Pips({ n, of, size = 7, tone = 'bg-brand-deep' }: { n: number; of: number; size?: number; tone?: string }) {
  return (
    <span className="inline-flex items-center gap-[3px]" aria-hidden>
      {Array.from({ length: of }, (_, k) => (
        <i key={k} className={cx('block rounded-full', k < n ? tone : 'bg-surface-3 ring-1 ring-line-strong ring-inset')} style={{ width: size, height: size }} />
      ))}
    </span>
  )
}

export function CustomizeSection({ c, stats, source, have, current }: { c: CatalogCard; stats?: CustomCard; source?: string; have: Map<string, number>; current?: number }) {
  const custom = c.custom!
  const known = new Map([...have].filter(([k]) => custom.dirs.some((d) => d.id === k)))
  const deckPlan: Plan = Object.fromEntries(known)
  const [plan, setPlan] = useState<Plan>(deckPlan)
  const { used, pp } = planCost(c, plan)
  const rec = recommendOf(stats)
  const recTiers = new Set((rec?.c ?? []).map(([k, lv]) => `${k}*${lv}`))
  const multi = custom.dirs.some((d) => d.levels.length > 1)
  const combos = (stats?.combos ?? []).filter((x) => x.share > 0).slice(0, 4)
  const pick = (dir: string, n: number) => setPlan((p) => ({ ...p, [dir]: p[dir] === n ? n - 1 : n }))
  const chosen = custom.dirs.filter((d) => (plan[d.id] ?? 0) > 0)

  return (
    <section>
      <h3 className="mb-1 flex flex-wrap items-baseline gap-x-2 text-[13px] font-bold text-ink">
        定制方向
        <span className="text-[11.5px] font-normal text-ink-3">
          特别指导 · {custom.dirs.length} 个方向，合计最多定制 <b className="num font-semibold text-ink-2">{custom.max}</b> 次
          {custom.max > 1 && (multi ? '，次数可以分给不同方向，也可以在同一方向连续定制' : '，次数分给不同方向')}
          {custom.max === 1 && custom.dirs.length > 1 && `，${custom.dirs.length} 个方向选一个`}
        </span>
      </h3>
      {stats && (
        <p className="mb-2 text-[12px] text-ink-2">
          {source ? `${source}里` : '排行榜上'}带这张卡的 <b className="num text-ink">{stats.n}</b> 份记录，<b className="num text-ink">{pct(stats.share)}</b> 做了定制
          <span className="text-ink-3">
            {!rec && stats.n < RECOMMEND.minN && ` · 记录不到 ${RECOMMEND.minN} 份，不给推荐`}
            {!rec && stats.n >= RECOMMEND.minN && stats.share >= RECOMMEND.minShare && ' · 选法分散，不给推荐'}
          </span>
        </p>
      )}

      {/* 试算：用了几次、花多少 P 点、常见方案一键套用 */}
      <div className="mb-2 rounded-xl bg-surface-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-2 text-[12px] text-ink-2">
            <Pips n={used} of={custom.max} size={9} />
            <span><b className="num text-ink">{used}</b> / {custom.max} 次</span>
            {used > 0 && <span className="num text-ink-3">· {pp} P 点</span>}
          </span>
          <span className="min-w-0 flex-1 text-[12px] text-ink-2">
            {used === 0
              ? <span className="text-ink-3">点下面的档位试着搭配；同一方向点第 2 次的格子 = 在这个方向定制 2 次</span>
              : chosen.map((d) => customLabel(c, d.id, plan[d.id]).short).join(' + ')}
            {known.size > 0 && samePlan(plan, deckPlan) && <span className="ml-1.5 rounded-[3px] bg-brand-deep px-1 text-[10.5px] font-bold text-white">这张</span>}
          </span>
          {(used > 0 || known.size > 0) && (
            <span className="flex gap-2 text-[12px]">
              {known.size > 0 && !samePlan(plan, deckPlan) && <button type="button" onClick={() => setPlan(deckPlan)} className="cursor-pointer text-brand-ink hover:underline">回到这张的定制</button>}
              {used > 0 && <button type="button" onClick={() => setPlan({})} className="cursor-pointer text-brand-ink hover:underline">清空</button>}
            </span>
          )}
        </div>
        {combos.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5 text-[12px]">
            <span className="text-ink-3">常见方案</span>
            {combos.map((x) => {
              const p: Plan = Object.fromEntries(x.c)
              const on = samePlan(plan, p)
              const isRec = rec === x
              return (
                <button key={x.c.map(([k, n]) => `${k}*${n}`).join('+') || 'none'} type="button" onClick={() => setPlan(p)} aria-pressed={on}
                  title={x.c.length ? `点一下套用这个方案（${planCost(c, p).pp} P 点）` : '不定制'}
                  className={cx('inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-left transition-colors duration-150',
                    on ? 'border-brand bg-brand-soft text-ink' : 'border-line bg-surface text-ink-2 hover:border-brand hover:text-ink')}>
                  {isRec && <span className="rounded-[3px] bg-brand-deep px-1 text-[10px] font-bold text-white">推荐</span>}
                  <span>{x.c.length ? x.c.map(([k, n]) => customLabel(c, k, n).short).join(' + ') : '不定制'}</span>
                  <b className="num text-ink">{pct(x.share)}</b>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <ul className="space-y-1.5">
        {custom.dirs.map((d) => {
          const now = plan[d.id] ?? 0
          const deck = known.get(d.id) ?? 0
          const others = used - now
          const dirShare = stats ? d.levels.reduce((s, _, k) => s + (stats.tiers[`${d.id}*${k + 1}`] ?? 0), 0) : null
          return (
            <li key={d.id} className={cx('rounded-xl border p-1.5', now ? 'border-brand/50' : 'border-line')}>
              <ol className={cx('grid gap-1.5', d.levels.length > 1 && 'sm:grid-flow-col sm:auto-cols-fr')}>
                {d.levels.map((l, k) => {
                  const n = k + 1
                  const key = `${d.id}*${n}`
                  const share = stats ? stats.tiers[key] ?? 0 : null
                  const isRec = recTiers.has(key)
                  const on = now >= n
                  const over = others + n > custom.max
                  const prev = k > 0 ? d.levels[k - 1].text : null
                  const lines = prev != null ? diffLines(prev, l.text) : l.text.split('\n').map((t) => [{ t, add: false }])
                  const change = prev != null ? stepChange(prev, l.text) : null
                  const cum = d.levels.slice(0, n).reduce((s, x) => s + x.pp, 0)
                  return (
                    <li key={n} className="flex">
                      <button type="button" onClick={() => pick(d.id, n)} disabled={over && !on} aria-pressed={now === n}
                        title={over && !on ? `这张卡合计最多定制 ${custom.max} 次，别的方向已经用了 ${others} 次` : now === n ? `点一下退回第 ${n - 1} 次` : `试算：这个方向定制 ${n} 次`}
                        className={cx('flex w-full cursor-pointer flex-col rounded-lg px-2 py-1.5 text-left text-[12.5px] leading-relaxed transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45',
                          on ? 'bg-brand-soft text-ink' : 'text-ink-2 hover:bg-brand-tint',
                          now === n && 'ring-[1.5px] ring-brand ring-inset')}>
                        <span className="mb-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-ink-3">
                          {d.levels.length > 1 && <Pips n={n} of={d.levels.length} tone={on ? 'bg-brand-deep' : 'bg-ink-3'} />}
                          <span className="whitespace-nowrap font-semibold text-ink-2">{d.levels.length > 1 ? `第 ${n} 次` : '定制 1 次'}</span>
                          <span className="num whitespace-nowrap">{l.pp} P{n > 1 && ` · 累计 ${cum} P`}</span>
                          {deck === n && <span className="rounded-[3px] bg-brand-deep px-1 text-[10.5px] font-bold text-white">这张</span>}
                          {isRec && <span className="rounded-[3px] bg-brand-deep px-1 text-[10.5px] font-bold whitespace-nowrap text-white">推荐定制</span>}
                          {share != null && (
                            <span className={cx('num ml-auto whitespace-nowrap text-[11.5px]', isRec ? 'font-bold text-brand-ink' : share > 0 ? 'font-semibold text-ink-2' : 'text-ink-3')}
                              title={`带这张卡的记录里，这个方向正好定制 ${n} 次的比例`}>
                              选 {pct(share)}
                            </span>
                          )}
                        </span>
                        <span className="block whitespace-pre-line">
                          {lines.map((segs, i) => (
                            <span key={i} className="block">{segs.map((x, j) => x.add ? <mark key={j} className="rounded-[3px] bg-up-soft px-[1px] font-semibold text-up">{x.t}</mark> : <span key={j}>{x.t}</span>)}</span>
                          ))}
                        </span>
                        {change && <span className="num mt-0.5 text-[11px] text-up">比第 {n - 1} 次：{change}</span>}
                      </button>
                    </li>
                  )
                })}
              </ol>
              {dirShare != null && d.levels.length > 1 && dirShare > 0 && (
                <p className="mt-1 px-2 text-[11px] text-ink-3">这个方向合计 {pct(dirShare)} 的记录定制过（各次数加起来）</p>
              )}
            </li>
          )
        })}
      </ul>
      <p className="mt-1.5 text-[12px] leading-relaxed text-ink-3">
        {multi && '同一方向的第 2、3 次写的是到这一次为止在卡面上一共改了多少，不是这一次单独加的量；绿色是比上一次多出来的。'}
        P 点按次付，第 n 次付那一格写的 P 点。
        {current != null && !known.size && ' 这张卡没有做定制。'}
      </p>
    </section>
  )
}
