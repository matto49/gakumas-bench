import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeftRight, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { cardName, spriteUrl, useCatalog } from '../../lib/catalog'
import type { DeckCard } from '../../lib/assist'
import { leftOut, setUp, swapCards, type Slot } from '../../lib/contestCards'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cx } from '../ui'

type Deck = { main: DeckCard[]; sub: DeckCard[] }
const DRAG = 'application/x-gkb-contest-card'
const label = (g: Slot['g']) => (g === 'main' ? '主回忆' : '副回忆')

/** 主 / 副回忆技能卡：两行，每行 6 格，和游戏里看编成一样（12-06 群友反馈）。
 *  电脑上拖一张到另一格就互换（拖到空格 = 放到那份回忆末尾）；点一张弹出操作：强化、定制、换位置（手机上用它换）、移到另一份回忆、删掉。 */
export function CardBoard({ deck, onChange, onAdd, onCustom, altName, hints, problem }: {
  deck: Deck
  onChange: (d: Deck) => void
  /** 点空格：给这份回忆加卡 */
  onAdd: (g: Slot['g']) => void
  /** 这张卡能定制时才给 */
  onCustom: (s: Slot) => void
  altName: (id: string) => string | undefined
  /** 每行标题后面的小字（容量） */
  hints: Partial<Record<Slot['g'], string>>
  problem?: string
}) {
  const cat = useCatalog()
  const [menu, setMenu] = useState<Slot | null>(null)
  const [swapFrom, setSwapFrom] = useState<Slot | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const key = (s: Slot) => `${s.g}-${s.i}`
  // 不可重复的卡撞了：不进卡组的那几格变灰、标出来（和模拟包一样先主后副、从左到右只收第一张）
  const dropped = useMemo(() => leftOut(cat, deck), [cat, deck])

  const move = (from: Slot, to: Slot) => {
    const next = swapCards(deck, from, to)
    if (next === deck && !(from.g === to.g && from.i === to.i)) toast.error(`${label(to.g)}已经 6 张了`)
    else onChange(next)
  }
  const tap = (s: Slot) => {
    if (swapFrom) { move(swapFrom, s); setSwapFrom(null); return }
    if (deck[s.g][s.i]) setMenu(s)
    else onAdd(s.g)
  }
  const current = menu && deck[menu.g][menu.i]

  return (
    <div className="space-y-3">
      {swapFrom && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-brand-tint px-3 py-2 text-[12.5px] text-brand-ink" role="status">
          <span>点另一格和「{cardName(cat, deck[swapFrom.g][swapFrom.i]?.id ?? '', deck[swapFrom.g][swapFrom.i]?.up)}」互换（点空格放到那份回忆末尾）</span>
          <button type="button" className="min-h-[32px] cursor-pointer rounded-md px-2 font-semibold hover:bg-surface" onClick={() => setSwapFrom(null)}>取消</button>
        </div>
      )}
      {(['main', 'sub'] as const).map((g) => (
        <div key={g}>
          <h3 className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[14px] font-bold text-ink">
            {label(g)}技能卡 <span className="num">{deck[g].length} / 6</span>
            {hints[g] && <span className="text-[12px] font-normal text-ink-3">{hints[g]}</span>}
            {g === 'main' && problem && <span className="text-[12px] font-normal text-red-600">{problem}</span>}
          </h3>
          <div className="grid grid-cols-6 gap-1.5 sm:gap-2" role="list" aria-label={`${label(g)}技能卡`}>
            {Array.from({ length: 6 }, (_, i) => {
              const s = { g, i }, c = deck[g][i], k = key(s)
              const meta = c ? cat?.cards[c.id] : undefined
              const cz = c ? c.cz.reduce((n, [, x]) => n + x, 0) : 0
              const target = swapFrom && !(swapFrom.g === g && swapFrom.i === i)
              const out = dropped.get(`${g}:${i}`)
              return (
                <button key={k} type="button" role="listitem"
                  draggable={!!c}
                  onDragStart={(e) => { e.dataTransfer.setData(DRAG, JSON.stringify(s)); e.dataTransfer.effectAllowed = 'move' }}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.stopPropagation(); setOver(k) } }}
                  onDragLeave={() => setOver((o) => (o === k ? null : o))}
                  onDrop={(e) => {
                    const raw = e.dataTransfer.getData(DRAG)
                    if (!raw) return
                    e.preventDefault(); e.stopPropagation(); setOver(null)
                    move(JSON.parse(raw) as Slot, s)
                  }}
                  onDragEnd={() => setOver(null)}
                  onClick={() => tap(s)}
                  title={c ? [cardName(cat, c.id, c.up), altName(c.id), out && `不进卡组：${out}`, '点一下：强化、定制、换位置、删掉；电脑上也可以直接拖到别的格子'].filter(Boolean).join('\n') : `给${label(g)}加技能卡`}
                  aria-label={c ? `${cardName(cat, c.id, c.up)}${cz ? `，定制 ${cz} 次` : ''}${out ? `，不进卡组：${out}` : ''}` : `${label(g)}第 ${i + 1} 格，空，点一下加卡`}
                  className={cx('group flex min-w-0 cursor-pointer flex-col items-stretch gap-1 rounded-xl p-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand',
                    over === k && 'ring-2 ring-brand', target && 'ring-1 ring-brand/60 ring-dashed')}>
                  {c ? (
                    <>
                      <span className="relative block aspect-square overflow-hidden rounded-lg bg-surface-3 shadow-[inset_0_0_0_1px_var(--color-line)] transition-transform duration-150 group-hover:-translate-y-0.5">
                        {meta?.asset && <img src={spriteUrl(meta.asset)} alt="" loading="lazy" draggable={false} className={cx('size-full object-cover', out && 'opacity-35 grayscale')} />}
                        {out && <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-red-600/90 py-0.5 text-center text-[10.5px] leading-tight font-bold text-white">不进卡组</span>}
                        {c.up > 0 && <span className="absolute top-0.5 right-0.5 rounded-[4px] bg-brand-deep px-1 text-[11px] leading-[16px] font-bold text-white">+</span>}
                        {cz > 0 && <span className="absolute bottom-0.5 left-0.5 rounded-[4px] bg-surface/90 px-1 text-[10.5px] leading-[15px] font-semibold text-brand-ink">定制 {cz}</span>}
                      </span>
                      <span className="line-clamp-2 px-0.5 text-center text-[11px] leading-tight text-ink sm:text-[11.5px]">{cardName(cat, c.id, c.up)}</span>
                    </>
                  ) : (
                    <span className="grid aspect-square place-items-center rounded-lg border border-dashed border-line-strong text-ink-3 transition-colors group-hover:border-brand group-hover:text-brand-ink">
                      <Plus size={18} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      ))}

      <Dialog open={!!current} onOpenChange={(o) => !o && setMenu(null)}>
        {current && menu && (
          <CardActions card={current} slot={menu}
            onUp={(up) => {
              const r = setUp(current, up)
              onChange({ ...deck, [menu.g]: deck[menu.g].map((x, j) => (j === menu.i ? r.card : x)) })
              if (r.cleared) toast.message('定制也一起清掉了', { description: '游戏里只有强化过的卡才能定制' })
            }}
            onCustom={cat?.cards[current.id]?.custom ? () => { setMenu(null); onCustom(menu) } : undefined}
            onSwap={() => { setSwapFrom(menu); setMenu(null) }}
            onMove={() => {
              const to = menu.g === 'main' ? 'sub' : 'main'
              move(menu, { g: to, i: deck[to].length })
              setMenu(null)
            }}
            onRemove={() => { onChange({ ...deck, [menu.g]: deck[menu.g].filter((_, j) => j !== menu.i) }); setMenu(null) }} />
        )}
      </Dialog>
    </div>
  )
}

/** 点一张卡弹出的操作 */
function CardActions({ card, slot, onUp, onCustom, onSwap, onMove, onRemove }: {
  card: DeckCard; slot: Slot; onUp: (up: number) => void; onCustom?: () => void; onSwap: () => void; onMove: () => void; onRemove: () => void
}) {
  const cat = useCatalog()
  const c = cat?.cards[card.id]
  const canUp = !!c?.up['1']
  const cz = card.cz.reduce((n, [, x]) => n + x, 0)
  return (
    <DialogContent className="flex flex-col gap-3 p-4 sm:max-w-sm">
      <div className="flex items-center gap-3">
        {c?.asset ? <img src={spriteUrl(c.asset)} alt="" width={72} height={72} className="size-[72px] shrink-0 rounded-xl bg-surface-3" /> : <span className="size-[72px] shrink-0 rounded-xl bg-surface-3" />}
        <div className="min-w-0">
          <DialogTitle className="text-[16px] font-bold">{cardName(cat, card.id, card.up)}</DialogTitle>
          <DialogDescription className="mt-0.5">{label(slot.g)}第 {slot.i + 1} 格{cz > 0 ? ` · 定制 ${cz} 次` : ''}</DialogDescription>
        </div>
      </div>
      {c?.up[String(card.up)]?.text && <p className="rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2">{c.up[String(card.up)].text}</p>}
      <div className="grid grid-cols-2 gap-2">
        {canUp && (
          <Button variant="outline" className={cx('h-[44px]', card.up > 0 && 'border-brand bg-brand-tint text-brand-ink')} aria-pressed={card.up > 0} onClick={() => onUp(card.up > 0 ? 0 : 1)}>
            {card.up > 0 ? '已强化（点了退回）' : '强化'}
          </Button>
        )}
        {onCustom && <Button variant="outline" className="h-[44px]" onClick={onCustom}><Sparkles size={15} />定制{card.up > 0 ? '' : '（会一起强化）'}</Button>}
        <Button variant="outline" className="h-[44px]" onClick={onSwap}><ArrowLeftRight size={15} />换位置</Button>
        <Button variant="outline" className="h-[44px]" onClick={onMove}>移到{slot.g === 'main' ? '副' : '主'}回忆</Button>
        <Button variant="outline" className="h-[44px] text-red-600 hover:text-red-700" onClick={onRemove}><Trash2 size={15} />删掉</Button>
      </div>
    </DialogContent>
  )
}

/** P 道具：4 格大图标，名字在下面；右上角删掉，空格点了加 */
export function ItemTiles({ ids, onRemove, onAdd, altName }: { ids: string[]; onRemove: (i: number) => void; onAdd: () => void; altName: (id: string) => string | undefined }) {
  const cat = useCatalog()
  return (
    <div className="grid max-w-[30rem] grid-cols-4 gap-2" role="list" aria-label="P 道具">
      {Array.from({ length: 4 }, (_, i) => {
        const id = ids[i]
        if (!id) {
          return (
            <button key={i} type="button" role="listitem" onClick={onAdd} aria-label="加 P 道具"
              className="group flex cursor-pointer flex-col gap-1 rounded-xl p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-brand">
              <span className="grid aspect-square place-items-center rounded-lg border border-dashed border-line-strong text-ink-3 transition-colors group-hover:border-brand group-hover:text-brand-ink"><Plus size={18} /></span>
            </button>
          )
        }
        const it = cat?.items[id]
        return (
          <div key={i} role="listitem" className="group relative flex min-w-0 flex-col gap-1 p-0.5" title={[it?.name, altName(id), it?.text].filter(Boolean).join('\n')}>
            <span className="block aspect-square overflow-hidden rounded-lg bg-surface-3 shadow-[inset_0_0_0_1px_var(--color-line)]">
              {it?.asset && <img src={spriteUrl(it.asset)} alt="" loading="lazy" className="size-full object-contain p-1" />}
            </span>
            <span className="line-clamp-2 px-0.5 text-center text-[11.5px] leading-tight text-ink">{it?.name ?? id}</span>
            <button type="button" aria-label={`删掉 ${it?.name ?? id}`} onClick={() => onRemove(i)}
              className="absolute -top-1 -right-1 grid size-[28px] cursor-pointer place-items-center rounded-full border border-line bg-surface text-ink-3 shadow-sm hover:text-ink">
              <X size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
