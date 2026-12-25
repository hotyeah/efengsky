import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { get } from '../lib/api'
import { money, num } from '../lib/format'

type Ref = Record<string, any>

const detailCache = new Map<number, Ref>()

/** 收付款单新增/修改/删除后失效，避免悬停浮层显示旧的核销分配 */
export function invalidateVoucherDetail(): void {
  detailCache.clear()
}

async function fetchVoucherDetail(id: number): Promise<Ref> {
  const cached = detailCache.get(id)
  if (cached) return cached
  const d = await get<Ref>(`/vouchers/${id}`)
  detailCache.set(id, d)
  return d
}

/**
 * 收付款记录单号悬停浮层：展示单据概要 + 核销分配明细。
 * 与 DocHoverCard 保持一致的定位/翻转/延迟隐藏交互。
 */
export default function VoucherHoverCard({
  id,
  docNo,
  direction,
  onOpen,
  width = 460,
}: {
  id: number
  docNo: string
  direction: 'receipt' | 'payment'
  onOpen: () => void
  width?: number
}) {
  const isReceipt = direction === 'receipt'
  const partyLabel = isReceipt ? '客户' : '供应商'
  const personLabel = isReceipt ? '收款人' : '付款人'
  const docLabel = isReceipt ? '出库单' : '入库单'
  const title = isReceipt ? '收款单详情' : '付款单详情'

  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const [detail, setDetail] = useState<Ref | null>(null)
  const [failed, setFailed] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seq = useRef(0)

  const show = async (e: React.MouseEvent<HTMLSpanElement>) => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
    const rect = e.currentTarget.getBoundingClientRect()
    const panelWidth = Math.min(width, window.innerWidth - 16)
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - panelWidth - 8)
    const below = window.innerHeight - rect.bottom
    if (below < 360 && rect.top > below) {
      setPos({ left, bottom: window.innerHeight - rect.top + 4 })
    } else {
      setPos({ left, top: rect.bottom + 4 })
    }
    const mySeq = ++seq.current
    setFailed(false)
    setDetail(detailCache.get(id) ?? null)
    if (detailCache.has(id)) return
    try {
      const d = await fetchVoucherDetail(id)
      if (seq.current === mySeq) setDetail(d)
    } catch {
      if (seq.current === mySeq) setFailed(true)
    }
  }

  const hide = () => {
    hideTimer.current = setTimeout(() => setPos(null), 120)
  }

  const allocations = (detail?.allocations ?? []) as Ref[]

  return (
    <>
      <span
        className="cursor-help font-mono text-xs underline decoration-dotted decoration-slate-300 underline-offset-2 hover:text-brand-600"
        onMouseEnter={(e) => void show(e)}
        onMouseLeave={hide}
        onDoubleClick={(e) => { e.stopPropagation(); setPos(null); onOpen() }}
        title="悬停看详情，双击看完整分配明细"
      >{docNo}</span>
      {pos && createPortal(
        <div
          role="tooltip"
          className="fixed z-[100] rounded-lg border border-slate-200 bg-white p-3 shadow-xl"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: Math.min(width, window.innerWidth - 16), maxHeight: '60vh', overflowY: 'auto' }}
          onMouseEnter={() => { if (hideTimer.current) clearTimeout(hideTimer.current) }}
          onMouseLeave={hide}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-slate-700">{docNo}</span>
            <span className="text-[10px] text-slate-400">{title}</span>
          </div>

          {failed ? (
            <div className="py-3 text-center text-xs text-slate-400">加载失败</div>
          ) : detail === null ? (
            <div className="py-3 text-center text-xs text-slate-400">加载中…</div>
          ) : (
            <>
              <div className="mb-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">银行日期</span>
                  <span className="text-slate-700">{detail.bank_date ?? '—'}</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">{partyLabel}</span>
                  <span className="truncate text-slate-700">{detail.partner_name ?? '—'}</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">{personLabel}</span>
                  <span className="truncate text-slate-700">{detail.receiver_name ?? '—'}</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">方式</span>
                  <span className="text-slate-700">{detail.method ?? '—'}</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">银行金额</span>
                  <span className="font-semibold tabular-nums text-slate-900">¥{money(detail.amount)}</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="shrink-0 text-slate-400">分配合计</span>
                  <span className={`font-semibold tabular-nums ${detail.balanced ? 'text-emerald-600' : 'text-red-600'}`}>¥{money(detail.allocated_amount ?? 0)}</span>
                </div>
                {detail.remark && (
                  <div className="col-span-2 flex gap-1.5">
                    <span className="shrink-0 text-slate-400">备注</span>
                    <span className="break-words text-slate-700">{detail.remark}</span>
                  </div>
                )}
              </div>

              <div className="mb-1 flex items-baseline justify-between text-[10px] text-slate-400">
                <span>核销分配（{allocations.length} 条）</span>
                <span>「分配后剩余」不含本凭证已分配金额</span>
              </div>
              {allocations.length === 0 ? (
                <div className="py-3 text-center text-xs text-slate-400">暂无分配明细</div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1 pr-2 text-left font-medium">{docLabel}</th>
                      <th className="py-1 pr-2 text-left font-medium">产品</th>
                      <th className="py-1 text-right font-medium">数量</th>
                      <th className="py-1 pl-2 text-right font-medium">分配金额(元)</th>
                      <th className="py-1 pl-2 text-right font-medium">分配后剩余(元)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations.map((a, i) => (
                      <tr key={a.id ?? i} className="border-b border-slate-100 last:border-0">
                        <td className="py-1 pr-2 align-top whitespace-nowrap font-mono text-[11px] text-slate-600">
                          {isReceipt ? a.out_doc_no : a.in_doc_no}
                        </td>
                        <td className="py-1 pr-2 align-top text-slate-700">{a.product_name}</td>
                        <td className="py-1 text-right align-top tabular-nums text-slate-600">{num(a.quantity)}</td>
                        <td className="py-1 pl-2 text-right align-top tabular-nums text-emerald-600">{money(a.amount)}</td>
                        <td className={`py-1 pl-2 text-right align-top tabular-nums ${Number(a.unpaid_amount) > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                          {money(a.unpaid_amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}
