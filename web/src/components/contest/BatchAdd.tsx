import { useMemo } from 'react'
import type { Catalog } from '../../lib/api'
import { cardName } from '../../lib/catalog'
import type { DeckCard } from '../../lib/assist'
import { isText, useKept } from '../../lib/keep'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

/** 一行名字认出来的结果：card 是认出的卡；没认出时 why 说原因 */
export type NameHit = { text: string; card?: DeckCard; why?: string }

/** 比名字用：全角半角统一（NFKC）、去空白、小写 */
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

/** 把一段名字（中文、日文混着都行；换行、顿号、逗号、分号分开；名字后面带 + 或 ＋ 是强化过的）认成技能卡。
 *  只在 allowed（按顺序：这张偶像卡的专属卡、培育卡、支援卡的卡）里找：先找名字完全一样的（中文名、日文名、强化后的名字都算），
 *  再找名字里含这段字的，只有一张对得上才算 */
export function matchNames(text: string, allowed: string[], cat: Catalog | null, alt: Catalog | null): NameHit[] {
  const names = allowed.map((id) => {
    const ns = [cat, alt].flatMap((c) => {
      const d = c?.cards[id]
      return d ? [{ n: norm(d.name), up: 0 }, ...(d.up['1']?.name ? [{ n: norm(d.up['1'].name), up: 1 }] : [])] : []
    })
    return { id, ns }
  })
  return text.split(/[\n、，,;；]+/).map((raw) => raw.trim()).filter(Boolean).map((raw): NameHit => {
    const plus = /[+＋]+$/.exec(raw)
    const base = norm(raw.replace(/[+＋]+$/, ''))
    const whole = norm(raw)
    if (!base) return { text: raw, why: '没有名字' }
    // 带 + 的整段先按强化后的名字找（有的卡强化后名字本身带 +），再按去掉 + 的名字找
    for (const key of plus ? [whole, base] : [base]) {
      const hit = names.find((x) => x.ns.some((n) => n.n === key))
      if (hit) {
        const up = hit.ns.find((n) => n.n === key)!.up || (plus ? 1 : 0)
        return { text: raw, card: { id: hit.id, up: Math.min(up, 1), cz: [] } }
      }
    }
    const part = names.filter((x) => x.ns.some((n) => n.up === 0 && n.n.includes(base)))
    if (part.length === 1) return { text: raw, card: { id: part[0].id, up: plus ? 1 : 0, cz: [] } }
    if (part.length > 1) {
      const some = part.slice(0, 3).map((x) => cardName(cat, x.id)).join('、')
      return { text: raw, why: `有 ${part.length} 张对得上（${some}${part.length > 3 ? '…' : ''}），写全一点` }
    }
    return { text: raw, why: '这张偶像卡用不了，或者没有这张卡' }
  })
}

/** 按名字一次加好几张技能卡：先填主回忆的空位，再填副回忆 */
export function BatchAddDialog({ open, onClose, allowed, cat, alt, free, onAdd }: {
  open: boolean; onClose: () => void; allowed: string[]; cat: Catalog | null; alt: Catalog | null
  free: { main: number; sub: number }; onAdd: (main: DeckCard[], sub: DeckCard[]) => void
}) {
  const [text, setText] = useKept('contest.batch.text', '', isText)
  const hits = useMemo(() => matchNames(text, allowed, cat, alt), [text, allowed, cat, alt])
  const found = hits.flatMap((h) => (h.card ? [h.card] : []))
  const toMain = found.slice(0, free.main)
  const toSub = found.slice(free.main, free.main + free.sub)
  const over = found.length - toMain.length - toSub.length
  const close = () => { setText(''); onClose() }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 p-4 sm:max-w-lg">
        <div>
          <DialogTitle className="text-[16px] font-bold">按名字加技能卡</DialogTitle>
          <DialogDescription className="mt-0.5">
            一行一张，或者用顿号、逗号隔开；中文名、日文名混着写都行；名字后面加 + 是强化过的。先填主回忆的空位，再填副回忆
          </DialogDescription>
        </div>
        <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={5} aria-label="技能卡名字"
          placeholder={'例：\n干劲十足！+\n始まりの合図、ファンサ'}
          className="w-full resize-y rounded-lg border border-line bg-surface p-2.5 text-[14px] leading-relaxed text-ink outline-none focus:border-brand" />
        {hits.length > 0 && (
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto text-[13px]">
            {hits.map((h, i) => (
              <li key={i} className="flex items-baseline gap-2">
                <span className="max-w-[45%] shrink-0 truncate text-ink-3">{h.text}</span>
                {h.card ? <span className="min-w-0 truncate font-semibold text-ink">→ {cardName(cat, h.card.id, h.card.up)}</span>
                  : <span className="min-w-0 text-red-600">{h.why}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[12.5px] text-ink-3">
          认出 {found.length} 张：主回忆加 {toMain.length}，副回忆加 {toSub.length}
          {over > 0 && <span className="text-red-600">；还有 {over} 张放不下（主副回忆各最多 6 张）</span>}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-[44px]" onClick={close}>取消</Button>
          <Button className="h-[44px]" disabled={toMain.length + toSub.length === 0}
            onClick={() => { onAdd(toMain, toSub); close() }}>
            加 {toMain.length + toSub.length} 张
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
