import { useState } from 'react'
import { spriteUrl } from '../lib/catalog'
import { useApi } from '../lib/hooks'
import { wan } from '../lib/tiers'
import { cx } from '../components/ui'
import { Panel } from './TierCard'

/** 打牌策略：模拟示范局（打法校验页 playbook 的数据，GET api/playbook/<偶像卡>）。前战 / 后战各 5 局，逐回合列出手牌和打法 */

type Named = { ja?: string; zh?: string | null; asset?: string; text?: string }
type Act = { c?: string; dr?: string; skip?: boolean; d: number }
type Turn = { t: number; hand: string[]; stamina?: number; buff?: number; acts: Act[]; end: number }
/** 一条定制：说明（这个方向第 n 档的文字） */
type Cz = { ja: string; zh?: string | null; n: number }
/** 这局的配置（12-06 起）：三维、得分倍率（千分比）、体力、开局饮料、考试里有效果的 P 道具、H.I.F 回忆词条、定制 P 道具的效果 */
type Setup = { params: (number | null)[]; bonus: (number | null)[]; stamina?: number; drinks: string[]; items: string[]; memory: string[]; item_enchants: string[] }
type Enchant = { ja?: string; zh?: string | null; text?: string; text_zh?: string | null }
type Demo = { score: number; deck_no: number; deck: ([string, number] | [string, number, Cz[]])[]; turns: Turn[]; setup?: Setup }
type Battle = { label: string; games: number; score: { p10: number; p50: number; p90: number }; demos: Demo[] }
export type Playbook = { cards: Record<string, Named>; drinks: Record<string, Named>; items?: Record<string, Named>; enchants?: Record<string, Enchant>; battles: Record<'mid1' | 'final', Battle> }

const czText = (z: Cz) => z.zh || z.ja

/** 这局的配置：H.I.F 回忆词条、影响打分的 P 道具、开局饮料都写出来（12-06 群友：不然没法照着复现） */
function SetupBlock({ s, P }: { s: Setup; P: Playbook }) {
  const row = (label: string, body: React.ReactNode) => (
    <div className="grid grid-cols-1 gap-1 sm:grid-cols-[84px_1fr] sm:gap-3">
      <span className="pt-0.5 text-[12px] text-ink-3">{label}</span>
      <div className="min-w-0">{body}</div>
    </div>
  )
  const pct = (x: number | null) => (x == null ? '—' : `${(x / 10).toLocaleString()}%`)
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-surface-2/60 p-3 text-[13px]">
      {row('三维 · 体力', <span className="num text-ink">Vo {s.params[0] ?? '—'} · Da {s.params[1] ?? '—'} · Vi {s.params[2] ?? '—'} · 体力 {s.stamina ?? '—'}
        <span className="ml-2 text-[12px] text-ink-3">得分倍率 {pct(s.bonus[0])} / {pct(s.bonus[1])} / {pct(s.bonus[2])}</span></span>)}
      {row('开局饮料', <div className="flex flex-wrap gap-1">{s.drinks.length ? s.drinks.map((k, j) => <Chip key={j} n={P.drinks[k]} small drink />) : <span className="text-ink-3">没带</span>}</div>)}
      {row('P 道具', <div className="flex flex-wrap gap-1">{s.items.length ? s.items.map((k, j) => <Chip key={j} n={P.items?.[k]} small />) : <span className="text-ink-3">没有考试里生效的</span>}</div>)}
      {s.item_enchants.length > 0 && row('定制 P 道具', <ul className="space-y-0.5">{s.item_enchants.map((k, j) => <li key={j}>{P.enchants?.[k]?.text_zh || P.enchants?.[k]?.text}</li>)}</ul>)}
      {row('H.I.F 回忆词条', s.memory.length ? (
        <ul className="space-y-0.5">
          {s.memory.map((k, j) => { const e = P.enchants?.[k]; return <li key={j}><b className="font-semibold text-ink">{e?.zh || e?.ja}</b><span className="ml-1.5 text-ink-2">{e?.text_zh || e?.text}</span></li> })}
        </ul>
      ) : <span className="text-ink-3">没有</span>)}
      <p className="text-[11.5px] text-ink-3">P 道具只列考试里有效果的；饮料用这张卡玩家最常带的组合（模拟统一用它），三维、道具、词条、牌组是这套玩家编成自己的。</p>
    </div>
  )
}

function Chip({ n, extra, small, drink }: { n?: Named; extra?: string; small?: boolean; drink?: boolean }) {
  if (!n) return null
  const main = n.zh || n.ja || ''
  const sub = n.zh && n.ja && n.ja !== n.zh ? n.ja : ''
  const s = small ? 22 : 28
  return (
    <span title={[sub, n.text].filter(Boolean).join('\n')}
      className={cx('inline-flex items-center gap-1.5 rounded-lg pr-2 leading-tight', small ? 'text-[12px]' : 'text-[13px]', drink ? 'bg-[oklch(0.96_0.04_75)]' : 'bg-surface-2')}>
      {n.asset ? <img src={spriteUrl(n.asset)} alt="" width={s} height={s} loading="lazy" className="rounded-md object-cover" style={{ width: s, height: s }} />
        : <span className="rounded-md bg-surface-3" style={{ width: s, height: s }} />}
      <span>{main}{extra && <span className="ml-1 text-[11.5px] text-brand-ink tabular-nums">{extra}</span>}</span>
    </span>
  )
}

export function PlayDemos({ id, buffLabel }: { id: string; buffLabel?: string }) {
  const { data: P, error } = useApi<Playbook>(`api/playbook/${id}`)
  const [battle, setBattle] = useState<'mid1' | 'final'>('mid1')
  const [game, setGame] = useState(0)
  if (error) return <Panel title="打牌策略"><p className="text-[13px] text-ink-3">这张卡的示范局还没跑完。</p></Panel>
  if (!P) return <Panel title="打牌策略"><p className="text-[13px] text-ink-3">载入中…</p></Panel>
  const B = P.battles[battle] ?? P.battles.mid1
  const i = Math.min(game, B.demos.length - 1)
  const D = B.demos[i]
  const plus = (d: number) => (d ? `+${d.toLocaleString()}` : undefined)
  return (
    <Panel title="打牌策略" sub="模拟示范局 · 每局搜索 192 万步"
      help="强度榜里成绩最好的 5 套玩家牌组，每套一局（取这套牌组 8 局里分数居中的一局），按分数从高到低排。饮料用这张卡玩家最常带的组合。模拟会提前知道牌序，有些打法真人做不到。">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex overflow-hidden rounded-full border border-line-strong">
          {(['mid1', 'final'] as const).filter((b) => P.battles[b]).map((b) => (
            <button key={b} type="button" onClick={() => { setBattle(b); setGame(0) }}
              className={cx('cursor-pointer px-3.5 py-1 text-[13px]', b === battle ? 'bg-ink text-white' : 'bg-surface')}>{P.battles[b].label}</button>
          ))}
        </span>
        {B.demos.map((d, k) => (
          <button key={k} type="button" onClick={() => setGame(k)}
            className={cx('cursor-pointer rounded-lg border px-3 py-1 text-center text-[12.5px] leading-tight', k === i ? 'border-ink bg-ink text-white' : 'border-line bg-surface')}>
            第 {k + 1} 局<span className={cx('block text-[11px]', k === i ? 'text-white/75' : 'text-ink-3')}>{wan(d.score)}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-ink-3">这一场 {B.games} 局：较差一成 {wan(B.score.p10)}，中位 {wan(B.score.p50)}，较好一成 {wan(B.score.p90)}。手牌是回合开始时的。</p>
      {D.setup && <SetupBlock s={D.setup} P={P} />}
      <details open className="mt-2 text-[13px]">
        <summary className="cursor-pointer text-brand-ink">第 {i + 1} 局的牌组（{D.deck.reduce((s, x) => s + x[1], 0)} 张，名字带 + 的是强化过的）</summary>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {D.deck.map(([k, n, cz], j) => (
            <span key={j} className="inline-flex flex-col gap-0.5">
              <Chip n={P.cards[k]} small extra={n > 1 ? `×${n}` : undefined} />
              {cz?.length ? <span className="max-w-[16em] pl-1 text-[11px] leading-snug text-brand-ink">定制：{cz.map((z) => czText(z) + (z.n > 1 ? `（${z.n} 次）` : '')).join('；')}</span> : null}
            </span>
          ))}
        </div>
      </details>
      <div className="mt-2">
        {D.turns.map((x) => (
          <div key={x.t} className="grid grid-cols-1 gap-1.5 border-t border-line py-2.5 sm:grid-cols-[84px_1fr] sm:gap-3">
            <div className="text-[14px] font-bold text-ink">第 {x.t} 回合
              <span className="block text-[11.5px] font-normal text-ink-3">体力 {x.stamina ?? '—'}{buffLabel && x.buff != null ? ` · ${buffLabel} ${x.buff}` : ''}</span>
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1"><span className="mr-1 text-[11.5px] text-ink-3">手牌</span>{x.hand.map((k, j) => <Chip key={j} n={P.cards[k]} small />)}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11.5px] text-ink-3">打法</span>
                {x.acts.length ? x.acts.map((a, j) => (
                  <span key={j} className="inline-flex items-center gap-1.5">
                    {j > 0 && <span className="text-ink-3">→</span>}
                    {a.c ? <Chip n={P.cards[a.c]} extra={plus(a.d)} /> : a.dr ? <Chip n={P.drinks[a.dr]} extra={plus(a.d)} drink /> : <span className="rounded-lg bg-surface-2 px-2 text-[13px]">跳过</span>}
                  </span>
                )) : <span className="text-[13px] text-ink-3">不出牌</span>}
                {x.end > 0 && <span className="text-[11.5px] text-brand-ink tabular-nums">回合结束 +{x.end.toLocaleString()}</span>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  )
}
