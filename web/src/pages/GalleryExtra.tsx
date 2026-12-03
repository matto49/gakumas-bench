import { useState } from 'react'
import { useApi } from '../lib/hooks'
import { pick } from '../lib/supports'
import type { Bi } from '../lib/site'
import {
  bgUrl, itemUrl, meishiUrl, partUrl,
  type BgArea, type GalleryChar, type GalleryExtraData, type ItemKind, type MeishiKind, type PartKind,
} from '../lib/gallery'
import { Button } from '@/components/ui/button'
import { cx, Empty, ErrorState, Skeleton } from '../components/ui'
import { CharPicker, type ViewItem } from '../components/GalleryBits'

/** 美术资源里偶像以外的几类：名片底图、名片部件、剧情背景、道具图标。
 * 数据 api/site/gallery-extra（gkbench/gallery.py --extra-out），切到这几类时才加载；图在 sprites/gallery/{meishi,part,bg,item}/。
 * 上面一排分类胶囊（?k=）和角色（?c=），网格先出 PAGE 张，「再显示」往下加；图都是 loading=lazy */

export type Section = 'idol' | 'meishi' | 'parts' | 'backgrounds' | 'items'
export const SECTIONS: { key: Section; label: string }[] = [
  { key: 'idol', label: '偶像' },
  { key: 'meishi', label: '名片底图' },
  { key: 'parts', label: '名片部件' },
  { key: 'backgrounds', label: '剧情背景' },
  { key: 'items', label: '道具' },
]

const PAGE = 60

const MEISHI_KIND: Record<MeishiKind, string> = { birthday: '生日', common: '背景', other: '活动纪念', frame: '框' }
const PART_KIND: Record<PartKind, string> = { sd: 'Q 版', idol: '偶像', sign: '签名', logo: '标志', picto: '图标', other: '其他', badge: 'P 排名徽章' }
const BG_AREA: Record<BgArea, string> = { dormitory: '宿舍', school: '学园', outschool: '校外', hall: '会场', other: '其他' }
const BG_TIME: Record<string, string> = { noon: '白天', morning: '早上', evening: '傍晚', night: '夜晚', other: '其他时段' }
const ITEM_KIND: Record<ItemKind, string> = { grow: '养成', gasha: '扭蛋券与硬币', event: '活动道具', story: '剧情钥匙' }

type Lang = 'ja' | 'zh'
type Props = {
  sec: Exclude<Section, 'idol'>; chars: GalleryChar[]; lang: Lang; q: URLSearchParams
  update: (patch: Record<string, string>) => void; onView: (list: ViewItem[], i: number) => void
}

/** 网格里的一格：统一的数据形状，四类各自映射过来 */
type Cell = { key: string; char?: string[]; kind: string; title: string; sub?: string; thumb: string; view: ViewItem }

export function GalleryExtra({ sec, chars, lang, q, update, onView }: Props) {
  const g = useApi<GalleryExtraData>('api/site/gallery-extra')
  if (g.error) return <ErrorState error={g.error} onRetry={g.reload} />
  if (!g.data) return <Skeleton className="h-[480px] rounded-2xl" />
  const names = new Map(chars.map((c) => [c.id, c.name]))
  const cname = (c?: string) => (c && names.has(c) ? pick(names.get(c)!, lang) : c)
  const cells = toCells(sec, g.data, lang, cname)
  return <Grid key={sec} sec={sec} cells={cells} chars={chars} lang={lang} q={q} update={update} onView={onView} />
}

function toCells(sec: Props['sec'], d: GalleryExtraData, lang: Lang, cname: (c?: string) => string | undefined): Cell[] {
  const nm = (b: Bi) => pick(b, lang)
  if (sec === 'meishi') return d.meishi.map((x) => {
    const sub = [MEISHI_KIND[x.kind], x.char && cname(x.char)].filter(Boolean).join(' · ')
    return { key: x.id, char: x.char ? [x.char] : undefined, kind: x.kind, title: nm(x.name), sub, thumb: meishiUrl(x.id, true),
      view: { key: x.id, title: nm(x.name), sub: `名片底图 · ${sub}`, src: () => meishiUrl(x.id), wide: true } }
  })
  if (sec === 'parts') return d.parts.map((x) => {
    const sub = [PART_KIND[x.kind], x.char && cname(x.char)].filter(Boolean).join(' · ')
    const dark = x.kind === 'sign' || x.kind === 'logo' // 白字的签名、标志放深色底上
    return { key: x.id, char: x.char ? [x.char] : undefined, kind: x.kind, title: nm(x.name), sub, thumb: partUrl(x.id),
      view: { key: x.id, title: nm(x.name), sub: `名片部件 · ${sub}`, src: () => partUrl(x.id), plain: true, dark } }
  })
  if (sec === 'backgrounds') return d.backgrounds.map((x) => {
    const title = x.place + (x.variant ? `（${x.variant}）` : '')
    const sub = [BG_AREA[x.area], BG_TIME[x.time] ?? x.time].join(' · ')
    return { key: x.id, char: x.chars, kind: x.area, title, sub, thumb: bgUrl(x.id, true),
      view: { key: x.id, title, sub: `剧情背景 · ${sub}`, note: [x.meishi && '也能做名片底图', `资源名 ${x.id}`].filter(Boolean).join(' · '),
        src: () => bgUrl(x.id), wide: true } }
  })
  return d.items.map((x) => {
    const sub = [x.rarity, ITEM_KIND[x.kind]].filter(Boolean).join(' · ')
    const also = x.also?.length ? `；同一图标的还有：${x.also.map(nm).join('、')}` : ''
    return { key: x.id, char: x.char ? [x.char] : undefined, kind: x.kind, title: nm(x.name), sub, thumb: itemUrl(x.id),
      view: { key: x.id, title: nm(x.name), sub: `道具 · ${sub}`, note: nm(x.desc) + also, src: () => itemUrl(x.id), plain: true } }
  })
}

const KINDS: Record<Props['sec'], Record<string, string>> = { meishi: MEISHI_KIND, parts: PART_KIND, backgrounds: BG_AREA, items: ITEM_KIND }
/** 每类网格的格子：横图（名片底图、剧情背景）16:9；部件、道具是方格 */
const WIDE = { meishi: true, backgrounds: true, parts: false, items: false }

function Grid({ sec, cells, chars, lang, q, update, onView }: Omit<Props, 'sec'> & { sec: Props['sec']; cells: Cell[] }) {
  const kinds = KINDS[sec]
  const k = q.get('k') && kinds[q.get('k')!] ? q.get('k')! : ''
  const c = q.get('c') ?? ''
  const [limit, setLimit] = useState(PAGE)
  const present = new Set(cells.flatMap((x) => x.char ?? []))
  const pickable = chars.filter((x) => present.has(x.id))
  const list = cells.filter((x) => (!k || x.kind === k) && (!c || x.char?.includes(c)))
  const shown = list.slice(0, limit)
  const counts = new Map<string, number>()
  for (const x of cells) if (!c || x.char?.includes(c)) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1)
  const views = list.map((x) => x.view)
  const set = (patch: Record<string, string>) => (setLimit(PAGE), update(patch))
  const wide = WIDE[sec]
  const chip = (on: boolean) => cx(
    'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-[13px] font-semibold transition-colors duration-150',
    on ? 'bg-ink text-white' : 'bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink',
  )

  return (
    <div>
      {pickable.length > 0 && <CharPicker chars={pickable} cur={c} lang={lang} onPick={(id) => set({ c: id })} />}
      <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="分类">
        <button type="button" aria-pressed={!k} onClick={() => set({ k: '' })} className={chip(!k)}>
          全部<span className={cx('num', !k ? 'text-white/70' : 'text-ink-3')}>{[...counts.values()].reduce((a, b) => a + b, 0)}</span>
        </button>
        {Object.entries(kinds).filter(([key]) => counts.get(key)).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={k === key} onClick={() => set({ k: k === key ? '' : key })} className={chip(k === key)}>
            {label}<span className={cx('num', k === key ? 'text-white/70' : 'text-ink-3')}>{counts.get(key)}</span>
          </button>
        ))}
      </div>

      {!list.length ? <Empty>这一类还没有。</Empty> : (
        <>
          <div className={cx('grid items-start gap-x-3 gap-y-4', wide ? 'grid-cols-[repeat(auto-fill,minmax(220px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(120px,1fr))]')}>
            {shown.map((x, i) => (
              <button key={x.key} type="button" onClick={() => onView(views, i)} className="group flex min-w-0 cursor-zoom-in flex-col text-left">
                <div className={cx('overflow-hidden rounded-xl ring-1 ring-line',
                  wide ? 'aspect-[16/9] bg-surface-3' : 'aspect-square p-2', !wide && (x.view.dark ? 'bg-ink' : 'bg-surface-2'))}>
                  <img src={x.thumb} alt="" loading="lazy" decoding="async"
                    className={cx('size-full transition-transform duration-300 group-hover:scale-[1.04]', wide ? 'object-cover' : 'object-contain')} />
                </div>
                <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-snug font-semibold text-ink">{x.title}</p>
                {x.sub && <p className="truncate text-[11.5px] text-ink-3">{x.sub}</p>}
              </button>
            ))}
          </div>
          {list.length > limit && (
            <div className="mt-6 flex justify-center">
              <Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
                再显示 {Math.min(PAGE, list.length - limit)} 张<span className="num text-ink-3">（{limit} / {list.length}）</span>
              </Button>
            </div>
          )}
        </>
      )}
      {sec === 'items' && (
        <p className="mt-6 text-[12.5px] text-ink-3">每位偶像卡各自的「碎片」在游戏里是拿卡面现拼的，没有单独的图标，这里只收了通用的 R / SR / SSR 碎片。</p>
      )}
    </div>
  )
}
