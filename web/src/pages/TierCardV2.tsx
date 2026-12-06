import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { useCatalog } from '../lib/catalog'
import { DIM_LABEL, dimHelp, mayCross, pct, supportThumbUrl, wan, type Reach, type TierBoardV2, type TierCardV2 } from '../lib/tiers'
import { cx, Help, IdolThumb, Tip } from '../components/ui'
import { CardDetail, CardImage, Meta, RarityTag } from '../components/CardDetail'
import { ItemDetail } from '../components/ItemDetail'
import { useDetailPopup } from '../components/DetailPopups'
import { TierCommentList, TierVotePanel } from '../components/TierVote'
import { CardScene } from '../components/CustomStats'
import { Bi, SourceLine, TierBadge, useTierNames } from './Tiers'
import { Bar, CardChip, Hist, Panel, Radar, Stat, Thing } from './TierCard'
import { PlayDemos } from './PlayDemos'

/** v2 单卡页（本站自跑的榜）：没有 V 模型，改看打满率、关键卡保持率、最好 5 套牌组的入选率 */

const sign = (x: number, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`

function ReachRows({ r, label, tone }: { r: Reach; label: string; tone: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[12px] text-ink-3">{label}</p>
      {([['前战', r.mid1], ['后战', r.final], ['两场都打满', r.both]] as const).map(([k, v]) => (
        <div key={k} className="grid grid-cols-[5.5rem_1fr_3rem] items-center gap-2 text-[13px]">
          <span className="text-ink-2">{k}</span>
          <Bar v={v} tone={tone} />
          <span className="num text-right font-semibold">{pct(v)}</span>
        </div>
      ))}
    </div>
  )
}

export function TierCardV2View({ board, c }: { board: TierBoardV2; c: TierCardV2 }) {
  const cat = useCatalog()
  const names = useTierNames(board)
  const [open, setOpen] = useState<string | null>(null)
  const [item, setItem] = useState<string | null>(null)
  const detail = useDetailPopup()
  const l = names.idol(c)
  const idol = cat?.idols[c.id]
  const u = c.usage
  const parts = board.dims.map((d) => ({ d, got: board.weights[d] * c.score[d], full: board.weights[d] * 100 }))
  const nDeck = c.deck.n ?? 5
  const deck = [...c.deck.rows].filter((r) => nDeck <= 5 || r.in_best >= 0.1).sort((a, b) => b.in_best - a.in_best || b.adoption - a.adoption)
  const must = deck.filter((r) => r.in_best === 1).length
  const keys = c.key_cards.top.slice(0, 6)
  const upOf = (id: string) => deck.find((r) => r.id === id)?.upgrade ?? 0
  const d1 = c.battles.mid1.best_drinks ?? [], d2 = c.battles.final.best_drinks ?? []
  const sameDrinks = JSON.stringify(d1) === JSON.stringify(d2)
  const total = c.battles.total
  const idx = board.cards.indexOf(c)
  const prev = board.cards[idx - 1], next = board.cards[idx + 1]
  const [f1, f2] = board.eval?.full ?? [1_400_000, 2_400_000]
  const tail = board.eval?.tail_per_10k ?? 5
  const fl = board.eval?.floor ?? [300000, 600000], flr = board.eval?.floor_per_10k ?? [50, 40]
  const share = c.tier_share[c.tier] ?? 0

  const drinkRow = (ds: string[]) => (
    <div className="flex flex-wrap gap-3">
      {[...new Set(ds)].map((d) => (
        <span key={d} className="inline-flex items-center gap-1.5 text-[13px]"><Thing asset={cat?.drinks[d]?.asset} size={30} /><Bi p={names.drink(d)} subClass="text-[11.5px]" /> ×{ds.filter((x) => x === d).length}</span>
      ))}
    </div>
  )

  return (
    <CardScene mode="hif" idol={c.id}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <Link to={`/tiers/${board.id}`} className="inline-flex items-center gap-1 text-brand-ink hover:underline"><ChevronLeft className="size-4" />{board.title}</Link>
        <span className="flex gap-3 text-ink-3">
          {prev && <Link to={`/tiers/${board.id}/${prev.id}`} className="hover:text-brand-ink">← 第 {prev.rank} 名</Link>}
          {next && <Link to={`/tiers/${board.id}/${next.id}`} className="hover:text-brand-ink">第 {next.rank} 名 →</Link>}
        </span>
      </div>

      {/* 头：卡、档位、总分和构成 */}
      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="flex items-center gap-4">
          <IdolThumb id={c.id} size={88} title={false} />
          <div className="min-w-0">
            <p className="text-[13px] text-ink-3">{l.character}</p>
            <h1 className="text-[24px] leading-tight font-bold text-ink">{l.name}</h1>
            {l.nameSub && <p className="text-[13px] text-ink-3">{l.nameSub}</p>}
            <p className="mt-1.5 flex flex-wrap gap-1"><RarityTag r={c.rarity} /><Meta>{names.plan(c)}</Meta><Meta>{names.style(c)}</Meta>{c.low_confidence && <Meta>数据偏少</Meta>}</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <TierBadge t={c.tier} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] text-ink-3">
              六维总分 · 第 {c.rank} 名 · 名次区间 {c.rank_interval[0]}–{c.rank_interval[1]} · 偏离平均 <b className="num text-ink">{sign(c.z)}σ</b>
              <Help tip={<>对编成和牌序重采样 1,000 次：名次取 90% 区间；每次都按当次的平均分和标准差重新划档，{pct(share)} 的次数落在 {c.tier} 档{mayCross(c, board) ? '，不到七成，算可能跨档' : ''}</>} />
            </p>
            <p className="flex items-baseline gap-2">
              <span className="disp text-[48px] leading-none text-ink">{c.total.toFixed(1)}</span>
              <span className="text-[12.5px] text-ink-3">满分 100 · 本流派平均 {board.tiering.mean.toFixed(1)}</span>
              {mayCross(c, board) && <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[11.5px] text-ink-2">可能跨档 · 留档 {pct(share)}</span>}
            </p>
            <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-surface-3">
              {parts.map((p, i) => <i key={p.d} className={i % 2 ? 'bg-da/70' : 'bg-da'} style={{ width: `${p.got}%` }} title={`${DIM_LABEL[p.d]} ${p.got.toFixed(1)} / ${p.full}`} />)}
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] text-ink-3">
              {parts.map((p) => <span key={p.d}>{DIM_LABEL[p.d]} <b className="num text-ink">{p.got.toFixed(1)}</b>/{p.full}</span>)}
            </p>
          </div>
        </div>
      </section>

      <TierVotePanel board={board.id} card={c.id} dataTier={c.tier} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="六维" sub="本流派最高 = 100">
          <Radar c={c} board={board} />
        </Panel>
        <Panel title="六维明细" sub="原始值 → 分数" className="lg:col-span-2" help={<>实战、上限的原始值是强度榜评价分的期望：H.I.F 评价公式里前战 + 后战那部分，另外前战 {wan(fl[0])}、后战 {wan(fl[1])} 以下每 1 万分记 {flr[0]} / {flr[1]} 点，超过 {wan(f1)} / {wan(f2)} 打满线后每 1 万分记 {tail} 点</>}>
          <table className="w-full text-[13px]">
            <thead className="text-[11.5px] text-ink-3"><tr><th className="pb-1 text-left font-normal">维度</th><th className="pb-1 text-right font-normal">原始值</th><th className="w-[38%] pb-1" /><th className="pb-1 text-right font-normal">分数</th><th className="pb-1 text-right font-normal">失分</th></tr></thead>
            <tbody>
              {board.dims.map((d) => {
                const lost = board.weights[d] * (100 - c.score[d])
                const raw = c.raw[d]
                const h = dimHelp(board, d)
                return (
                  <tr key={d} className="border-t border-line">
                    <td className="py-1.5"><Tip tip={<>{h[0]}<br />{h[1]}</>}><span tabIndex={0} className="font-semibold text-ink">{DIM_LABEL[d]}</span></Tip> <span className="num text-[11px] text-ink-3">×{board.weights[d].toFixed(2)}</span></td>
                    <td className="num py-1.5 text-right text-ink-2">{raw > 100 ? `${Math.round(raw).toLocaleString()} 评价` : pct(raw)}</td>
                    <td className="px-3 py-1.5"><Bar v={c.score[d]} max={100} /></td>
                    <td className="num py-1.5 text-right font-semibold">{c.score[d].toFixed(1)}</td>
                    <td className="num py-1.5 text-right text-ink-3">{lost < 0.05 ? '—' : `−${lost.toFixed(1)}`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="打满率" sub={`前战 ${wan(f1)} · 后战 ${wan(f2)}`} help="模拟局里分数过了打满线的比例。过线后 H.I.F 评价不再增加，所以打满率高的卡，实战和上限都会挤在一起">
          <div className="grid gap-4 sm:grid-cols-2">
            <ReachRows r={c.reach.own} label="玩家自己的牌组" tone="bg-line-strong" />
            <ReachRows r={c.reach.best} label="最好的牌组 + 最优饮料" tone="bg-da" />
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3">
            <Stat label="实战 期望评价" value={Math.round(c.raw.practice).toLocaleString()} />
            <Stat label="上限 期望评价" value={Math.round(c.raw.ceiling).toLocaleString()} />
            <Stat label="本流派最高（上限）" value={Math.round(board.class_best.ceiling).toLocaleString()} />
          </div>
        </Panel>

        <Panel title="关键卡" sub="拿掉后还剩多少分" help="在最好的 5 套牌组里，把这张卡换成基础卡后，本戦总分的保持率。越低越离不开">
          <div className="space-y-1">
            {keys.map((k) => (
              <div key={k.id} className="grid grid-cols-[auto_1fr_34%_auto] items-center gap-2 text-[13px]">
                <CardChip id={k.id} name={names.card(k.id, upOf(k.id))} customized={false} onOpen={setOpen} size={28} />
                <Bi p={names.card(k.id, upOf(k.id))} className="min-w-0 truncate" subClass="text-[11.5px]" />
                <Bar v={k.retention} tone={k.retention < 0.8 ? 'bg-da' : 'bg-line-strong'} />
                <span className="num w-12 text-right font-semibold">{pct(k.retention)}</span>
              </div>
            ))}
          </div>
          {c.key2.ids.length > 0 && (
            <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-2">
              同时拿掉最关键的 2 张（{c.key2.ids.map((id) => names.card(id, upOf(id)).main).join('、')}）：剩 <b className="num text-ink">{pct(c.key2.retention)}</b>，这就是抗卡依赖的原始值
            </p>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="推荐牌组" sub={`最好 ${nDeck} 套牌组里的入选率`} help={`玩家牌组里模拟成绩最好的 ${nDeck} 套：每张卡出现在几套里（只列至少一成的）。卡下面的数字是入选率，悬停看收集记录里的采用率`}>
          <div className="flex flex-wrap gap-1">
            {deck.map((r) => (
              <CardChip key={r.id + r.upgrade} id={r.id} name={{ ...names.card(r.id, r.upgrade), sub: `${names.card(r.id, r.upgrade).sub ?? ''}${names.card(r.id, r.upgrade).sub ? ' · ' : ''}采用率 ${pct(r.adoption)}` }} customized={false} onOpen={setOpen}>
                <span className={cx('num text-[11px]', r.in_best === 1 ? 'font-semibold text-ink' : 'text-ink-3')}>{pct(r.in_best)}</span>
              </CardChip>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-ink-2">{nDeck} 套都带的 <b className="num text-ink">{must}</b> 张 · 牌组多为 {u.deck_size[0]}–{u.deck_size[1]} 张</p>
          {(d1.length > 0 || d2.length > 0) && (
            <div className="mt-3 space-y-2 border-t border-line pt-3">
              {sameDrinks ? (
                <><p className="text-[12px] text-ink-3">推荐饮料（前战、后战相同）</p>{drinkRow(d2)}</>
              ) : (
                <>
                  <p className="text-[12px] text-ink-3">推荐饮料 · 前战</p>{drinkRow(d1)}
                  <p className="text-[12px] text-ink-3">推荐饮料 · 后战</p>{drinkRow(d2)}
                </>
              )}
            </div>
          )}
        </Panel>

        <Panel title="常用搭配" sub={`${u.n} 份收集记录里带的比例`}>
          <p className="mb-1.5 text-[12px] text-ink-3">支援卡</p>
          <div className="space-y-1.5">
            {u.supports.slice(0, 8).map((s) => {
              const sc = board.supports[s.id]
              return (
                <div key={s.id} className="grid grid-cols-[auto_1fr_30%_auto] items-center gap-2 text-[13px]">
                  <img src={supportThumbUrl(s.id)} alt="" width={30} height={30} loading="lazy" className="size-[30px] rounded-md bg-surface-2 object-cover ring-1 ring-line" />
                  <button type="button" onClick={() => detail.open('support', s.id)} className="min-w-0 cursor-pointer truncate text-left hover:text-brand-ink"><RarityTag r={sc?.rarity} /> <Bi p={names.support(s.id)} subClass="text-[11.5px]" /></button>
                  <Bar v={s.share} />
                  <span className="num w-10 text-right font-semibold">{pct(s.share)}</span>
                </div>
              )
            })}
          </div>
          <p className="mt-3 mb-1.5 text-[12px] text-ink-3">P 道具（不含 H.I.F 固定道具）</p>
          <div className="flex flex-wrap gap-3">
            {u.items.slice(0, 8).map((it) => (
              <Tip key={it.id} tip={<><b>{names.item(it.id).main}</b>{names.item(it.id).sub && <span className="opacity-75">　{names.item(it.id).sub}</span>}{cat?.items[it.id]?.text && <><br /><span className="whitespace-pre-line">{cat.items[it.id].text}</span></>}</>} wide>
                <button type="button" onClick={() => setItem(it.id)} className="flex cursor-pointer flex-col items-center gap-0.5 rounded-md hover:bg-surface-2"><Thing asset={cat?.items[it.id]?.asset} size={40} /><span className="num text-[11.5px] font-semibold">{pct(it.share)}</span></button>
              </Tip>
            ))}
          </div>
          <div className="mt-4 space-y-2 border-t border-line pt-3">
            {(['vocal', 'dance', 'visual'] as const).map((k, i) => {
              const p = u.params[k], cap = 1.04 * Math.max(u.params.vocal.max, u.params.dance.max, u.params.visual.max)
              const tone = ['bg-vo', 'bg-da', 'bg-vi'][i]
              return (
                <div key={k} className="grid grid-cols-[2rem_1fr_auto] items-center gap-3">
                  <span className="text-[13px] font-semibold text-ink-2">{['Vo', 'Da', 'Vi'][i]}</span>
                  <span className="relative h-2.5 rounded-full bg-surface-3">
                    <i className={cx('absolute top-0 h-full rounded-full opacity-40', tone)} style={{ left: `${(100 * p.min) / cap}%`, width: `${(100 * (p.max - p.min)) / cap}%` }} />
                    <i className={cx('absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface', tone)} style={{ left: `${(100 * p.mean) / cap}%` }} />
                  </span>
                  <span className="num w-14 text-right text-[14px] font-semibold">{Math.round(p.mean).toLocaleString()}</span>
                </div>
              )
            })}
            <p className="text-[12px] text-ink-3">最终参数 · 色带：最低到最高 · 圆点：平均 · 体力 <b className="num text-ink">{Math.round(u.stamina)}</b></p>
          </div>
          {idol && (
            <div className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
              {idol.card && cat?.cards[idol.card] && (
                <button type="button" onClick={() => setOpen(idol.card!)} className="flex cursor-pointer items-center gap-2 rounded-lg text-left hover:bg-surface-2">
                  <CardImage c={cat.cards[idol.card]} size={36} />
                  <span className="min-w-0"><span className="block text-[11px] text-ink-3">专属技能卡</span><Bi p={names.card(idol.card)} inline={false} className="block truncate text-[13px]" subClass="text-[11.5px] truncate" /></span>
                </button>
              )}
              {idol.item && (
                <button type="button" onClick={() => setItem(idol.item!)} className="flex cursor-pointer items-center gap-2 rounded-lg text-left hover:bg-surface-2">
                  <Thing asset={cat?.items[idol.item]?.asset} size={36} />
                  <span className="min-w-0"><span className="block text-[11px] text-ink-3">专属 P 道具</span><Bi p={names.item(idol.item)} inline={false} className="block truncate text-[13px]" subClass="text-[11.5px] truncate" /></span>
                </button>
              )}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="本戦总分" sub="本戦 = 前战 × 1.2 + 后战">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="最好牌组 均值" value={wan(total.best.mean)} />
            <Stat label="玩家牌组 均值" value={wan(total.own.mean)} />
            <Stat label="最好 P10 / P90" value={wan(total.best.p10)} sub={`/ ${wan(total.best.p90)}`} />
            <Stat label="玩家 P10 / P90" value={wan(total.own.p10)} sub={`/ ${wan(total.own.p90)}`} />
            <Stat label="最好对玩家" value={`+${(100 * (total.best.mean / total.own.mean - 1)).toFixed(1)}%`} />
            <Stat label="模板" value={`${total.templates} 个`} />
          </div>
        </Panel>
        <Panel title="前战分布" sub="各自按占比画"><Hist b={c.battles.mid1} labels={['最好牌组 + 最优饮料', '玩家牌组']} mark={f1} /></Panel>
        <Panel title="后战分布" sub="各自按占比画"><Hist b={c.battles.final} labels={['最好牌组 + 最优饮料', '玩家牌组']} mark={f2} /></Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="实际成绩" sub="收集的对局数据里的真实成绩">
          <div className="grid grid-cols-3 gap-3">
            {c.real.score_first != null && <Stat label="评价值 第 1 名" value={c.real.score_first.toLocaleString()} />}
            {c.real.score_median != null && <Stat label="评价值 中位" value={Math.round(c.real.score_median).toLocaleString()} />}
            <Stat label={<Tip tip="实录里前战 + 后战换算成的评价（打满封顶），和上面「实战」的原始值同一口径（实录不计超线部分）"><span tabIndex={0}>实录 前后战评价</span></Tip>} value={Math.round(c.real.eval_mean).toLocaleString()} sub={`模拟 ${Math.round(c.raw.practice).toLocaleString()}`} />
            <Stat label="本戦总分 中位" value={Math.floor(c.real.median).toLocaleString()} />
            <Stat label="本戦总分 最高" value={c.real.max.toLocaleString()} />
            <Stat label={<Tip tip="玩家实际打出的分数 ÷ 同一局用模拟打法打出的分数"><span tabIndex={0}>人打 ÷ 同局模拟</span></Tip>} value={`${(c.sim.human * 100).toFixed(1)}%`} />
          </div>
        </Panel>
        <Panel title="数据规模" sub="这张卡的评估用了多少数据">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="收集记录" value={`${c.counts.records} 份`} />
            <Stat label="模板" value={`${c.counts.templates} 个`} />
            <Stat label="模拟局数" value={c.counts.games.toLocaleString()} />
            <Stat label="重采样" value="1,000 次" />
          </div>
          <div className="mt-4 border-t border-line pt-3"><SourceLine board={board} /></div>
        </Panel>
      </div>

      <PlayDemos id={c.id} buffLabel={(['好调', '集中', '好印象', '干劲', '全力'] as const).find((k) => board.class.includes(k)) ?? (board.class.includes('强气') ? '指针' : undefined)} />

      <TierCommentList board={board.id} card={c.id} />

      {open && cat?.cards[open] && <CardDetail id={open} c={cat.cards[open]} onClose={() => setOpen(null)} />}
      {item && cat && <ItemDetail id={item} cat={cat} onClose={() => setItem(null)} />}
      {detail.popup}
    </div>
    </CardScene>
  )
}
