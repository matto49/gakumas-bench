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
type Demo = { score: number; deck_no: number; deck: [string, number][]; turns: Turn[] }
type Battle = { label: string; games: number; score: { p10: number; p50: number; p90: number }; demos: Demo[] }
export type Playbook = { cards: Record<string, Named>; drinks: Record<string, Named>; battles: Record<'mid1' | 'final', Battle> }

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
      <details className="mt-2 text-[13px]">
        <summary className="cursor-pointer text-brand-ink">第 {i + 1} 局的牌组（{D.deck.reduce((s, x) => s + x[1], 0)} 张）</summary>
        <div className="mt-2 flex flex-wrap gap-1">{D.deck.map(([k, n]) => <Chip key={k} n={P.cards[k]} small extra={n > 1 ? `×${n}` : undefined} />)}</div>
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
