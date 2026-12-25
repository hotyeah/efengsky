import { num } from '../lib/format'

export interface StockMatrixRow {
  key: string
  sku: string
  name: string
  spec: string
  wh: Record<string, number>
  total: number
}

/**
 * 产品 × 仓库 库存矩阵表：仪表盘与库存查询页共用。
 * 左侧固定编号/产品型号/规格，中间按仓库展开数量，右侧合计并带库存状态圆点。
 */
export default function StockMatrix({
  rows,
  warehouses,
  units,
  title = '当前库存',
  maxHeight = 'max-h-[65vh]',
  emptyText = '暂无库存数据',
}: {
  rows: StockMatrixRow[]
  warehouses: string[]
  units: string[]
  title?: string
  maxHeight?: string
  emptyText?: string
}) {
  const whTotal = (name: string) => rows.reduce((sum, s) => sum + (s.wh[name] ?? 0), 0)
  const grandTotal = rows.reduce((sum, s) => sum + s.total, 0)

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">
        <span>{title}</span>
        {units.length > 0 && <span className="text-xs font-normal text-slate-400">单位：{units.join(' / ')}</span>}
      </div>
      <div className={`overflow-auto ${maxHeight}`}>
        <table className="w-full min-w-[860px]">
          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[inset_0_-1px_0_#e2e8f0]">
            <tr>
              <th className="th">编号</th>
              <th className="th">产品型号</th>
              <th className="th">规格</th>
              {warehouses.map((name) => <th key={name} className="th whitespace-nowrap text-right">{name}</th>)}
              <th className="th whitespace-nowrap text-right">合计</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td className="td py-10 text-center text-sm text-slate-400" colSpan={4 + warehouses.length}>
                  {emptyText}
                </td>
              </tr>
            ) : rows.map((s) => (
              <tr key={s.key} className="transition-colors hover:bg-brand-50/30">
                <td className="td font-mono text-xs text-slate-600">{s.sku}</td>
                <td className="td whitespace-nowrap font-medium text-slate-800">{s.name}</td>
                <td className="td min-w-[240px] max-w-[380px] text-xs text-slate-500">{s.spec || '—'}</td>
                {warehouses.map((name) => (
                  <td
                    key={name}
                    className={`td text-right tabular-nums ${
                      Number(s.wh[name] ?? 0) < 0
                        ? 'font-medium text-red-600'
                        : s.wh[name]
                          ? 'text-slate-700'
                          : 'text-slate-300'
                    }`}
                  >
                    {num(s.wh[name] ?? 0)}
                  </td>
                ))}
                <td className="td text-right font-semibold tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${s.total <= 0 ? 'bg-red-500' : s.total < 10 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                    {num(s.total)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t border-slate-200 bg-slate-50/90 font-semibold text-slate-800">
              <tr>
                <td className="td" colSpan={3}>合计</td>
                {warehouses.map((name) => (
                  <td key={name} className="td text-right tabular-nums">{num(whTotal(name))}</td>
                ))}
                <td className="td text-right tabular-nums text-brand-700">{num(grandTotal)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}
