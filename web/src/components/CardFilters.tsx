import type { ReactNode } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react'
import { Select, type SelectOption } from './Select'
import { cx } from './ui'

/** 卡牌图鉴的筛选：宽屏（lg 起）把常用筛选摊开成一排排胶囊，一眼看到全部选项、点一下就换；窄屏收成下拉框，不挤。
 * 每一项都是 URL 参数，空串 = 全部（胶囊上写「全部」，下拉框写选项自己的「全部计划」等，窄屏上才分得清是哪一项） */

export type Filter = {
  key: string
  label: string
  value: string
  options: SelectOption[]
  onChange: (v: string) => void
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cx(
        'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] whitespace-nowrap transition-colors duration-150',
        on ? 'bg-brand-soft font-semibold text-brand-ink shadow-[inset_0_0_0_1px_var(--color-brand)]' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** 宽屏：一张浅底面板，每行「名字 + 胶囊」；窄屏：同样这些筛选变成下拉框，和搜索框排在一起 */
export function FilterPanel({ filters }: { filters: Filter[] }) {
  if (filters.length === 0) return null
  return (
    <>
      <div className="mb-4 hidden gap-y-1.5 rounded-xl border border-line bg-surface-2/60 px-3 py-2.5 lg:grid lg:grid-cols-[4.5em_1fr]">
        {filters.map((f) => (
          // 行用 subgrid：各行的名字列对齐，又不用 display: contents（那样读屏会丢掉 group）
          <div key={f.key} role="group" aria-label={f.label} className="col-span-2 grid grid-cols-subgrid">
            <span aria-hidden className="pt-1 text-[12.5px] text-ink-3">{f.label}</span>
            <div className="flex flex-wrap gap-1">
              {f.options.map((o) => (
                <Chip key={o.value} on={f.value === o.value} onClick={() => f.onChange(o.value)}>
                  {o.icon}
                  {o.value === '' ? '全部' : (o.short ?? o.label)}
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2 lg:hidden">
        {filters.map((f) => <Select key={f.key} label={f.label} value={f.value} onChange={f.onChange} options={f.options} />)}
      </div>
    </>
  )
}

export type SortKey = { value: string; label: string }

/** 排序：按什么排（分段）+ 降序 / 升序（一个键来回切） */
export function SortControl({ keys, value, desc, onChange }: { keys: SortKey[]; value: string; desc: boolean; onChange: (key: string, desc: boolean) => void }) {
  const Icon = desc ? ArrowDownWideNarrow : ArrowUpNarrowWide
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[12.5px] text-ink-3">排序</span>
      <div role="group" aria-label="排序方式" className="flex items-center gap-0.5 rounded-full bg-surface-2 p-0.5">
        {keys.map((k) => (
          <button
            key={k.value}
            type="button"
            aria-pressed={value === k.value}
            onClick={() => onChange(k.value, desc)}
            className={cx(
              'h-7 rounded-full px-2.5 text-[12.5px] whitespace-nowrap transition-colors duration-150',
              value === k.value ? 'bg-surface font-semibold text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink',
            )}
          >
            {k.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onChange(value, !desc)}
        aria-label={desc ? '现在是降序，点了改升序' : '现在是升序，点了改降序'}
        title={desc ? '降序（大的、新的在前）' : '升序（小的、旧的在前）'}
        className="inline-flex h-8 items-center gap-1 rounded-full border border-input bg-background px-2.5 text-[12.5px] text-ink-2 transition-colors duration-150 hover:border-brand hover:text-ink"
      >
        <Icon size={14} aria-hidden />
        {desc ? '降序' : '升序'}
      </button>
    </div>
  )
}
