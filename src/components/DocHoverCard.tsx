import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { money, num } from '../lib/format'

export interface HoverItem {
  item_id: number
  product_name: string
  quantity: number
  amount: number
  unpaid_amount?: number
  unit?: string
  unit_price?: number
  remark?: string
}

/**
 * 单据号悬停浮层：左右边界钳制，下方空间不足时自动向上翻转。
 * 明细加载与空状态由调用方通过 load 提供，避免每个页面重复实现。
 * - finance 模式（默认）：收款/应付管理展示金额、未收/未付、已收/已付
 * - document 模式：入库/出库单展示产品、数量、单价、金额及行备注
 */
export default function DocHoverCard({
  docNo,
  inlineItems,
  load,
  onOpen,
  kindLabel = '单据明细',
  amountLabel = '金额',
  unpaidLabel = '未付',
  paidLabel = '已付',
  paidAmount,
  className = 'cursor-help font-mono text-xs underline decoration-dotted decoration-slate-300 underline-offset-2 hover:text-brand-600',
  variant = 'finance',
  hint = '悬停看明细，双击看详情',
  width = 360,
}: {
  docNo: string
  inlineItems?: HoverItem[]
  load?: () => Promise<HoverItem[]>
  onOpen: () => void
  kindLabel?: string
  amountLabel?: string
  unpaidLabel?: string
  paidLabel?: string
  paidAmount?: number
  className?: string
  variant?: 'finance' | 'document'
  hint?: string
  width?: number
}) {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const [items, setItems] = useState<HoverItem[] | null>(inlineItems ?? null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = async (e: React.MouseEvent<HTMLSpanElement>) => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
    const rect = e.currentTarget.getBoundingClientRect()
    const panelWidth = Math.min(width, window.innerWidth - 16)
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - panelWidth - 8)
    const below = window.innerHeight - rect.bottom
    if (below < 340 && rect.top > below) {
      setPos({ left, bottom: window.innerHeight - rect.top + 4 })
    } else {
      setPos({ left, top: rect.bottom + 4 })
    }
    if (inlineItems) { setItems(inlineItems); return }
    if (!load) { setItems([]); return }
    setItems(null)
    try {
      setItems(await load())
    } catch {
      setItems([])
    }
  }

  const hide = () => {
    hideTimer.current = setTimeout(() => setPos(null), 120)
  }

  const amount = (items ?? []).reduce((s, i) => s + i.amount, 0)
  const unpaid = (items ?? []).reduce((s, i) => s + Number(i.unpaid_amount ?? 0), 0)
  const totalQuantity = (items ?? []).reduce((s, i) => s + Number(i.quantity ?? 0), 0)
  // 未显式传入已收/已付合计时，按各行「金额 − 未收/未付」汇总推导
  const paid = paidAmount ?? (items ?? []).reduce((s, i) => s + Number(i.amount) - Number(i.unpaid_amount ?? 0), 0)

  return (
    <>
      <span
        className={className}
        onMouseEnter={(e) => void show(e)}
        onMouseLeave={hide}
        onDoubleClick={(e) => { e.stopPropagation(); setPos(null); onOpen() }}
        title={hint}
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
            <span className="text-[10px] text-slate-400">{kindLabel}</span>
          </div>
          {items === null ? (
            <div className="py-3 text-center text-xs text-slate-400">加载中…</div>
          ) : items.length === 0 ? (
            <div className="py-3 text-center text-xs text-slate-400">暂无明细</div>
          ) : variant === 'document' ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1 text-left">产品</th>
                  <th className="py-1 text-right">数量</th>
                  <th className="py-1 text-right">单价(元)</th>
                  <th className="py-1 text-right">金额(元)</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.item_id} className="border-b border-slate-100 last:border-0">
                    <td className="py-1 pr-2 text-left align-top text-slate-700">
                      <div>{it.product_name}</div>
                      {it.remark && (
                        <div className="mt-0.5 whitespace-pre-wrap break-words text-[10px] text-slate-400">备注：{it.remark}</div>
                      )}
                    </td>
                    <td className="py-1 text-right align-top whitespace-nowrap tabular-nums text-slate-600">
                      {num(it.quantity)}{it.unit ? ` ${it.unit}` : ''}
                    </td>
                    <td className="py-1 text-right align-top whitespace-nowrap tabular-nums text-slate-600">
                      {money(Number(it.unit_price ?? 0))}
                    </td>
                    <td className="py-1 text-right align-top whitespace-nowrap tabular-nums text-slate-600">
                      {money(it.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-300 font-semibold text-slate-700">
                  <td className="py-1">合计</td>
                  <td className="py-1 text-right whitespace-nowrap tabular-nums">{num(totalQuantity)}</td>
                  <td className="py-1" />
                  <td className="py-1 text-right whitespace-nowrap tabular-nums">{money(amount)}</td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1 text-left">产品</th>
                    <th className="py-1 text-right">数量</th>
                    <th className="py-1 text-right">{amountLabel}</th>
                    <th className="py-1 text-right">{unpaidLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => {
                    const unpaidAmount = Number(it.unpaid_amount ?? 0)
                    return (
                      <tr key={it.item_id} className="border-b border-slate-100 last:border-0">
                        <td className="py-1 text-left text-slate-700">{it.product_name}</td>
                        <td className="py-1 text-right tabular-nums text-slate-600">{num(it.quantity)}</td>
                        <td className="py-1 text-right tabular-nums text-slate-600">{money(it.amount)}</td>
                        <td className={`py-1 text-right tabular-nums ${unpaidAmount > 0 ? 'text-red-600' : 'text-slate-400'}`}>{money(unpaidAmount)}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-300 font-semibold text-slate-700">
                    <td className="py-1">合计</td>
                    <td className="py-1 text-right">—</td>
                    <td className="py-1 text-right tabular-nums">{money(amount)}</td>
                    <td className="py-1 text-right tabular-nums text-red-600">{money(unpaid)}</td>
                  </tr>
                </tfoot>
              </table>
              {(paidAmount !== undefined || paidLabel) && (
                <div className="mt-2 text-[10px] text-slate-400">
                  {paidLabel} ¥{money(paid)}
                </div>
              )}
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}
