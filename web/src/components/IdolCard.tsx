import { useState } from 'react'
import type { Catalog, CatalogIdol, CatalogThing, IdolStage } from '../lib/api'
import { spriteUrl, useTerms } from '../lib/catalog'
import { SCENARIO } from '../lib/game'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AttrChip, CopyId, cx, IdolThumb } from './ui'
import { CardImage, Meta, RarityTag } from './CardDetail'

/** 偶像卡的格子和详情：卡牌图鉴用。数据是 catalog.json 的 idols（流派、初始参数、成长率、固有技能卡和 P 道具） */

/** 成长率千分比 → 「20%」「4.5%」 */
const rate = (permil: number) => `${permil % 10 === 0 ? permil / 10 : (permil / 10).toFixed(1)}%`

export function IdolTags({ d }: { d: CatalogIdol }) {
  const terms = useTerms()
  return (
    <span className="flex flex-wrap items-center gap-1">
      <RarityTag r={d.rarity} />
      {d.plan && <Meta>{terms.plan[d.plan] ?? d.plan}</Meta>}
      {d.style && <Meta>{terms.style[d.style] ?? d.style}</Meta>}
    </span>
  )
}

type Triple = [number, number, number]
/** 特训 lv、才能开花 pot 时偶像卡自己带的三维、成长率、体力和能力：主数据原值（= 特训 0、才能开花 0）加上前 lv 阶特训、前 pot 阶才能开花各阶段的加成
 * （做法同 GKMS produce/hif_start.py 的 base；同一能力在后面阶段出现是升级，取代前面的）。不含支援卡、回忆和培育中的加成 */
export function idolAt(d: CatalogIdol, lv: number, pot: number) {
  const params: Triple = [...(d.params ?? [0, 0, 0])]
  const growth: Triple = [...(d.growth ?? [0, 0, 0])]
  let stamina = d.stamina ?? 0
  let card = false, item = false
  const skills = new Map<string, { text: string; from: string }>()
  const add = (s: IdolStage, from: string) => {
    s.p?.forEach((v, i) => (params[i] += v))
    s.g?.forEach((v, i) => (growth[i] += v))
    stamina += s.st ?? 0
    card ||= !!s.card
    item ||= !!s.item
    for (const x of s.skills ?? []) {
      skills.delete(x.k) // 升级后的排到后面
      skills.set(x.k, { text: x.text, from })
    }
  }
  d.limit?.slice(0, lv).forEach((s, i) => add(s, `特训 ${i + 1}`))
  d.potential?.slice(0, pot).forEach((s, i) => add(s, `才能开花 ${i + 1}`))
  return { params, growth, stamina, card, item, skills: [...skills.values()] }
}

/** 初始 Vo / Da / Vi 和成长率，再加初始体力。成长率最高的那项加粗。
 * at：某个特训 / 才能开花状态下的值（idolAt），比原值多出来的用绿色小字标在旁边；不给就是原值 */
export function IdolParams({ d, size = 'sm', at }: { d: CatalogIdol; size?: 'sm' | 'lg'; at?: { params: Triple; growth: Triple; stamina: number } }) {
  if (!d.params) return null
  const params = at?.params ?? d.params
  const growth = at?.growth ?? d.growth
  const stamina = at?.stamina ?? d.stamina
  const top = Math.max(...(growth ?? [0]))
  const lg = size === 'lg'
  const plus = (v: number, fmt: (v: number) => string = String) => v > 0 && <span className={cx('num font-semibold text-up', lg ? 'text-[11.5px]' : 'text-[10.5px]')}>+{fmt(v)}</span>
  return (
    <span className={cx('flex flex-wrap items-center', lg ? 'gap-x-5 gap-y-2' : 'gap-x-3 gap-y-1')} title={at ? undefined : '特训 0、才能开花 0 的原值'}>
      {params.map((v, i) => {
        const g = growth?.[i] ?? 0
        return (
          <span key={i} className="inline-flex items-center gap-1.5">
            <AttrChip t={i + 1} size={lg ? 'sm' : 'xs'} />
            <span className={cx('num text-ink', lg ? 'text-[15px] font-semibold' : 'text-[12.5px] font-semibold')}>{v}</span>
            {at && plus(v - d.params![i])}
            {g > 0 && <span className={cx('num', lg ? 'text-[12.5px]' : 'text-[11.5px]', g === top ? 'font-semibold text-ink' : 'text-ink-3')}>+{rate(g)}</span>}
            {at && plus(g - (d.growth?.[i] ?? 0), rate)}
          </span>
        )
      })}
      {stamina ? (
        <span className={cx('num text-ink-2', lg ? 'text-[13px]' : 'text-[12px]')}>
          体力 <span className="font-semibold text-ink">{stamina}</span>
          {at && <> {plus(stamina - (d.stamina ?? 0))}</>}
        </span>
      ) : null}
    </span>
  )
}

/** 一个阶段加了什么，一条一句 */
function stageLines(s: IdolStage, cat: Catalog, d: CatalogIdol): string[] {
  const out: string[] = []
  if (s.p) out.push(s.p[0] === s.p[1] && s.p[1] === s.p[2] ? `Vo / Da / Vi 各 +${s.p[0]}` : `Vo +${s.p[0]} · Da +${s.p[1]} · Vi +${s.p[2]}`)
  if (s.g) out.push('成长率 ' + (['Vo', 'Da', 'Vi'] as const).flatMap((a, i) => (s.g![i] ? [`${a} +${rate(s.g![i])}`] : [])).join(' · '))
  if (s.st) out.push(`体力 +${s.st}`)
  if (s.card) out.push('固有技能卡强化')
  if (s.card2) out.push('第二张固有技能卡强化')
  if (s.item) out.push(`固有 P 道具换成「${(d.item_up && cat.items[d.item_up]?.name) || d.item_up || '?'}」`)
  if (s.illust) out.push('卡面换成特训后')
  for (const x of s.skills ?? []) out.push(x.text)
  for (const x of s.other ?? []) out.push(`（目录还不认识的效果：${x}）`)
  return out
}

const STAGE_KEY = 'gkb-idol-stage'
function savedStage(): [number, number] {
  try {
    const [a, b] = (localStorage.getItem(STAGE_KEY) ?? '').split(',').map(Number)
    return [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0]
  } catch {
    return [0, 0]
  }
}

function StagePicker({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  return (
    <span className="flex items-center gap-2">
      <span className="w-[4.5em] shrink-0 text-[12px] text-ink-3">{label}</span>
      <span role="group" aria-label={label} className="flex rounded-full bg-surface-2 p-0.5 text-[12.5px] font-semibold">
        {Array.from({ length: max + 1 }, (_, n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => onChange(n)}
            className={cx('num min-w-[26px] cursor-pointer rounded-full px-1.5 py-0.5 transition-colors duration-150', value === n ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-3 hover:text-ink')}>
            {n}
          </button>
        ))}
      </span>
    </span>
  )
}

/** 详情里的「初始参数和成长率」：特训、才能开花各一排切换（记在 localStorage，换一张卡还是同一个状态，超过这张卡上限的按上限），
 * 下面写这个状态的数值（比原值多的标绿）、已经有的开局能力，再下面两栏列出每一阶段加了什么，点一行跳到那一阶段 */
function IdolStageParams({ d, cat, lv, pot, set }: { d: CatalogIdol; cat: Catalog; lv: number; pot: number; set: (lv: number, pot: number) => void }) {
  const maxLv = d.limit?.length ?? 0
  const maxPot = d.potential?.length ?? 0
  const at = idolAt(d, lv, pot)
  const base = lv === 0 && pot === 0
  const full = lv === maxLv && pot === maxPot
  const cols: { name: string; stages: IdolStage[]; now: number; set: (n: number) => void }[] = [
    { name: '特训', stages: d.limit ?? [], now: lv, set: (n) => set(n, pot) },
    { name: '才能开花', stages: d.potential ?? [], now: pot, set: (n) => set(lv, n) },
  ]
  return (
    <section>
      <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[13px] font-bold text-ink">
        初始参数和成长率
        <span className="text-[11.5px] font-normal text-ink-3">
          现在显示：<b className="font-semibold text-brand-ink">特训 {lv} · 才能开花 {pot}</b>
          {base ? '（未特训、未开花的原值，列表里显示的也是这个）' : full ? '（满特训、满开花）' : ''}
        </span>
      </h3>
      <div className="rounded-xl border border-line">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-3 py-2">
          <StagePicker label="特训" value={lv} max={maxLv} onChange={(n) => set(n, pot)} />
          <StagePicker label="才能开花" value={pot} max={maxPot} onChange={(n) => set(lv, n)} />
          <span className="flex gap-3 text-[12px] sm:ml-auto">
            {!base && <button type="button" onClick={() => set(0, 0)} className="cursor-pointer text-brand-ink hover:underline">看原值</button>}
            {!full && <button type="button" onClick={() => set(maxLv, maxPot)} className="cursor-pointer text-brand-ink hover:underline">满特训满开花</button>}
          </span>
        </div>
        <div className="px-3 py-2.5">
          <IdolParams d={d} size="lg" at={at} />
          {at.skills.length > 0 && (
            <ul className="mt-2 space-y-0.5 border-t border-dashed border-line pt-2 text-[12.5px] leading-relaxed text-ink-2">
              {at.skills.map((x) => (
                <li key={x.text} className="flex gap-2">
                  <span className="w-[5.5em] shrink-0 text-[11.5px] text-ink-3">{x.from}</span>
                  <span>{x.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {maxLv + maxPot > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {cols.map((col) => (
            <ol key={col.name} className="rounded-xl border border-line p-1">
              {col.stages.map((s, i) => {
                const reached = i < col.now
                return (
                  <li key={i}>
                    <button type="button" onClick={() => col.set(col.now === i + 1 ? i : i + 1)} aria-pressed={col.now === i + 1}
                      className={cx('flex w-full cursor-pointer gap-2 rounded-lg px-2 py-1 text-left text-[12px] leading-relaxed transition-colors duration-150',
                        reached ? 'bg-brand-tint text-ink' : 'text-ink-3 hover:bg-surface-2 hover:text-ink-2')}>
                      <span className={cx('w-[5.2em] shrink-0 font-semibold', reached ? 'text-brand-ink' : '')}>{col.name} {i + 1}</span>
                      <span className="min-w-0">{stageLines(s, cat, d).join('；') || '—'}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          ))}
        </div>
      )}
      <p className="mt-1.5 text-[12px] text-ink-3">
        {maxLv + maxPot > 0
          ? '只算这张偶像卡自己的特训和才能开花，按主数据逐阶段相加；不含支援卡、回忆和培育中的加成。绿色小字是比原值多出来的。'
          : '这份目录没有特训、才能开花的数据，显示的是主数据原值（特训 0、才能开花 0）。'}
      </p>
    </section>
  )
}

function ThingIcon({ t, size }: { t?: CatalogThing; size: number }) {
  return (
    <span className="shrink-0 overflow-hidden rounded-md bg-surface-2 ring-1 ring-line" style={{ width: size, height: size }}>
      {t?.asset && <img src={spriteUrl(t.asset)} alt="" width={size} height={size} loading="lazy" className="size-full object-contain" />}
    </span>
  )
}

/** 卡牌图鉴里的一格。整格点开详情；编号的复制按钮单独可点 */
/** sub：另一种语言的卡名（中文界面下是日文原文），小字放在名字下面 */
export function IdolTile({ id, d, cat, onOpen, sub }: { id: string; d: CatalogIdol; cat: Catalog; onOpen: () => void; sub?: string }) {
  const card = d.card ? cat.cards[d.card] : undefined
  const item = d.item ? cat.items[d.item] : undefined
  return (
    <article className="group relative flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:border-line-strong">
      <div className="flex items-center gap-3">
        <IdolThumb id={id} size={52} title={false} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold text-ink" title={d.name}>
            <button type="button" onClick={onOpen} className="cursor-pointer rounded-sm text-left after:absolute after:inset-0 after:rounded-xl group-hover:text-brand-ink">
              {d.name}
            </button>
          </h3>
          {sub && sub !== d.name && <p lang="ja" className="truncate text-[11.5px] text-ink-3" title={sub}>{sub}</p>}
          <div className="mt-1"><IdolTags d={d} /></div>
        </div>
      </div>
      <IdolParams d={d} />
      <div className="grid grid-cols-2 gap-2 border-t border-line pt-2.5">
        <span className="flex min-w-0 items-center gap-2" title={card?.name}>
          {card ? <CardImage c={card} size={30} /> : <span className="size-[30px] shrink-0" />}
          <span className="min-w-0 leading-tight">
            <span className="block text-[11px] text-ink-3">固有技能卡</span>
            <span className="block truncate text-[12.5px] text-ink">{card?.name ?? '—'}</span>
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-2" title={item?.name}>
          <ThingIcon t={item} size={30} />
          <span className="min-w-0 leading-tight">
            <span className="block text-[11px] text-ink-3">固有 P 道具</span>
            <span className="block truncate text-[12.5px] text-ink">{item?.name ?? '—'}</span>
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <CopyId id={id} className="relative z-10" />
        {d.date && <span className="num shrink-0 text-[11.5px] text-ink-3" title="实装日期（日本时间）">{d.date} 实装</span>}
      </div>
    </article>
  )
}

function ItemBox({ label, id, t, highlight }: { label: string; id?: string; t?: CatalogThing; highlight?: boolean }) {
  return (
    <div className={cx('rounded-xl border p-3', highlight ? 'border-brand/50' : 'border-line')}>
      <p className="mb-2 text-[11.5px] text-ink-3">{label}</p>
      <div className="flex gap-3">
        <ThingIcon t={t} size={44} />
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink">{t?.name ?? id ?? '—'}</p>
          {t?.text && <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2">{t.text}</p>}
          {id && <CopyId id={id} className="mt-1" />}
        </div>
      </div>
    </div>
  )
}

export function IdolDetail({ id, d, cat, onClose, onOpenCard }: { id: string; d: CatalogIdol; cat: Catalog; onClose: () => void; onOpenCard: (card: string) => void }) {
  const [saved, setSaved] = useState(savedStage)
  const maxLv = d.limit?.length ?? 0
  const maxPot = d.potential?.length ?? 0
  const lv = Math.min(saved[0], maxLv)
  const pot = Math.min(saved[1], maxPot)
  const save = (next: [number, number]) => {
    setSaved(next)
    try { localStorage.setItem(STAGE_KEY, next.join(',')) } catch { /* 无痕模式写不了就算了 */ }
  }
  const card = d.card ? cat.cards[d.card] : undefined
  const item = d.item ? cat.items[d.item] : undefined
  const itemUp = d.item_up ? cat.items[d.item_up] : undefined
  const sameItem = !itemUp || d.item === d.item_up || (item?.name === itemUp.name && item?.text === itemUp.text)
  // 换 P 道具、固有技能卡强化各在第几阶段（旧目录没有阶段数据时是 0）
  const itemAt = (d.potential?.findIndex((s) => s.item) ?? -1) + 1
  const cardAt = (d.limit?.findIndex((s) => s.card) ?? -1) + 1
  const itemChanged = itemAt > 0 && pot >= itemAt
  const cardUp = cardAt > 0 && lv >= cardAt
  const cardText = (cardUp && card?.up['1']?.text) || card?.up['0']?.text
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl sm:max-w-3xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <IdolThumb id={id} size={72} title={false} />
            <div className="min-w-0">
              <DialogTitle className="text-[18px] font-bold">{d.name}</DialogTitle>
              <div className="mt-1.5"><IdolTags d={d} /></div>
              <DialogDescription className="mt-1"><CopyId id={id} /></DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <IdolStageParams d={d} cat={cat} lv={lv} pot={pot} set={(a, b) => save([a, b])} />

        <section>
          <h3 className="mb-2 text-[13px] font-bold text-ink">固有 P 道具</h3>
          {sameItem ? (
            <ItemBox label={itemAt ? '才能开花前后相同' : '前后相同'} id={d.item} t={item} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <ItemBox label={itemAt ? `才能开花 0～${itemAt - 1}${itemAt > 0 && !itemChanged ? ' · 现在' : ''}` : '才能开花前'} id={d.item} t={item} highlight={itemAt > 0 && !itemChanged} />
              <ItemBox label={itemAt ? `才能开花 ${itemAt} 起${itemChanged ? ' · 现在' : ''}` : '才能开花后'} id={d.item_up} t={itemUp} highlight={itemAt > 0 ? itemChanged : true} />
            </div>
          )}
        </section>

        {card && d.card && (
          <section>
            <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[13px] font-bold text-ink">
              固有技能卡
              {cardAt > 0 && <span className="text-[11.5px] font-normal text-ink-3">特训 {cardAt} 起强化{cardUp ? '，下面是强化后的效果' : ''}</span>}
            </h3>
            <div className={cx('flex gap-3 rounded-xl border p-3', cardUp ? 'border-brand/50' : 'border-line')}>
              <CardImage c={card} size={56} />
              <div className="min-w-0 flex-1">
                <p className="font-bold text-ink">{(cardUp && card.up['1']?.name) || card.name}</p>
                {cardText && <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2">{cardText}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-3">
                  <CopyId id={d.card} />
                  <button type="button" onClick={() => onOpenCard(d.card!)} className="cursor-pointer text-[12.5px] font-semibold text-brand-ink hover:underline">
                    看强化前后
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** 回忆能力的一格：游戏里的图标（彩色方底 + 图案）、效果文字、稀有度和计划 */
export function MemoryTile({ id, d }: { id: string; d: CatalogThing }) {
  const terms = useTerms()
  return (
    <div className="flex gap-3 rounded-xl border border-line bg-surface p-3">
      {d.asset ? (
        <img src={spriteUrl(d.asset)} alt="" width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded-lg" />
      ) : (
        <span className="size-10 shrink-0 rounded-lg bg-surface-2" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-relaxed whitespace-pre-line text-ink">{d.text || d.name || '（无说明）'}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <RarityTag r={d.rarity} />
          <Meta>{d.plan ? (terms.plan[d.plan] ?? d.plan) : '通用'}</Meta>
          {d.scen?.map((s) => <Meta key={s}>{SCENARIO[s] ?? s}</Meta>)}
          <CopyId id={id} className="min-w-0" />
        </div>
      </div>
    </div>
  )
}
