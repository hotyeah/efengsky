import { ChevronLeft, ChevronRight } from 'lucide-react'

/** 简单分页控件：上一页 / 下一页 + 总数与页码 */
export function Pager({
  total,
  limit,
  offset,
  onChange,
}: {
  total: number
  limit: number
  offset: number
  onChange: (offset: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / limit))
  const page = Math.min(pages, Math.floor(offset / limit) + 1)
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
      <span>
        共 <strong className="text-slate-700">{total}</strong> 条 · 第 {page}/{pages} 页
      </span>
      <div className="flex items-center gap-1">
        <button
          className="btn-ghost !px-2 !py-1"
          disabled={offset <= 0}
          onClick={() => onChange(Math.max(0, offset - limit))}
        >
          <ChevronLeft size={14} /> 上一页
        </button>
        <button
          className="btn-ghost !px-2 !py-1"
          disabled={offset + limit >= total}
          onClick={() => onChange(offset + limit)}
        >
          下一页 <ChevronRight size={14} />
        </button>
      </div>
    </div>
  )
}
