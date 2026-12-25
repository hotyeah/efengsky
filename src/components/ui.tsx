import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Inbox, X } from 'lucide-react'

export function PageHeader({
  title,
  desc,
  actions,
}: {
  title: string
  desc?: string
  actions?: ReactNode
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {desc && <p className="mt-1 text-sm text-slate-500">{desc}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  )
}

export function Modal({
  open,
  title,
  onClose,
  children,
  width = 'max-w-2xl',
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  width?: string
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const lastActive = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    lastActive.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
      if (e.key === 'Tab') {
        // 焦点圈定：Tab / Shift+Tab 只在弹窗内循环
        const root = panelRef.current
        if (!root) return
        const focusables = Array.from(
          root.querySelectorAll<HTMLElement>(
            'input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[href],[tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null)
        if (!focusables.length) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    const timer = window.setTimeout(() => {
      const root = panelRef.current
      if (!root) return
      const first = root.querySelector<HTMLElement>(
        'input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[href],[tabindex]:not([tabindex="-1"])',
      )
      first?.focus()
    }, 30)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
      window.clearTimeout(timer)
      lastActive.current?.focus?.()
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <div
      className="modal-backdrop fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-6"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal-panel my-auto flex max-h-[calc(100vh-2rem)] w-full ${width} flex-col overflow-hidden rounded-xl bg-white shadow-xl`}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="font-semibold text-slate-800">{title}</h2>
          <button className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

export interface Column<T> {
  key: string
  title: string
  width?: string
  align?: 'left' | 'right' | 'center'
  render: (row: T) => unknown
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty = '暂无数据',
  emptyHint = '调整筛选条件后再试',
  loading = false,
  onRowDoubleClick,
  flat = false,
  doubleClickHint = '双击查看详情',
  maxHeight = 'max-h-[65vh]',
}: {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string | number
  empty?: string
  emptyHint?: string
  loading?: boolean
  onRowDoubleClick?: (row: T) => void
  flat?: boolean
  doubleClickHint?: string
  /** 滚动容器最大高度（Tailwind max-h 类）；传 null 取消限高（表头不再吸顶） */
  maxHeight?: string | null
}) {
  return (
    <div className={`${flat ? '' : 'card'} overflow-hidden`}>
      <div className={`overflow-auto ${maxHeight ?? ''}`}>
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[inset_0_-1px_0_#e2e8f0]">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`th whitespace-nowrap ${col.width ?? ''} ${
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                  }`}
                >
                  {col.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={`skeleton-${i}`}>
                  {columns.map((col) => (
                    <td key={col.key} className="td">
                      <Skeleton className="h-4 w-full max-w-[120px]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td className="td py-10 text-center" colSpan={columns.length}>
                  <div className="flex flex-col items-center gap-1.5 text-slate-400">
                    <Inbox size={24} strokeWidth={1.5} />
                    <span className="text-sm">{empty}</span>
                    {emptyHint && <span className="text-[11px] text-slate-300">{emptyHint}</span>}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className={`transition-colors hover:bg-slate-50/80 ${onRowDoubleClick ? 'cursor-pointer' : ''}`}
                  onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(row) : undefined}
                  title={onRowDoubleClick ? doubleClickHint : undefined}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`td whitespace-nowrap ${
                        col.align === 'right' ? 'text-right tabular-nums' : col.align === 'center' ? 'text-center' : ''
                      }`}
                    >
                      {col.render(row) as ReactNode}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const KPI_TONES: Record<string, { value: string; icon: string }> = {
  emerald: { value: 'text-emerald-600', icon: 'bg-emerald-50 text-emerald-600' },
  slate: { value: 'text-slate-900', icon: 'bg-slate-100 text-slate-600' },
  amber: { value: 'text-amber-600', icon: 'bg-amber-50 text-amber-600' },
  brand: { value: 'text-brand-600', icon: 'bg-brand-50 text-brand-600' },
  red: { value: 'text-red-600', icon: 'bg-red-50 text-red-600' },
  muted: { value: 'text-slate-700', icon: 'bg-slate-100 text-slate-500' },
}

export function KpiCard({
  label,
  value,
  icon,
  tone = 'slate',
  hint,
}: {
  label: string
  value: ReactNode
  icon?: ReactNode
  tone?: keyof typeof KPI_TONES | string
  hint?: string
}) {
  const t = KPI_TONES[tone] ?? KPI_TONES.slate
  return (
    <div className="card flex items-start justify-between gap-3 p-4">
      <div className="min-w-0">
        <div className="text-xs text-slate-500">{label}</div>
        <div className={`mt-1 truncate text-xl font-semibold tabular-nums ${t.value}`}>{value}</div>
        {hint && <div className="mt-1 text-[11px] text-slate-400">{hint}</div>}
      </div>
      {icon && <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${t.icon}`}>{icon}</div>}
    </div>
  )
}

export function Field({
  label,
  children,
  className = '',
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={className}>
      <span className="label">{label}</span>
      {children}
    </label>
  )
}

export function Loading() {
  return <div className="card p-10 text-center text-sm text-slate-400">加载中…</div>
}

export function ErrorBox({ message }: { message: string }) {
  return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-600">{message}</div>
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: string }) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-600',
    blue: 'bg-brand-50 text-brand-700',
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
  }
  return <span className={`badge ${tones[tone] ?? tones.slate}`}>{children}</span>
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-slate-200 ${className}`} />
}

export function SkeletonGroup({ children }: { children: ReactNode }) {
  return <div className="space-y-3">{children}</div>
}
