import { useCallback, useEffect, useState } from 'react'
import { CircleDollarSign, HandCoins, TrendingDown, Download } from 'lucide-react'
import dayjs from 'dayjs'
import { get } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num } from '../lib/format'
import { DataTable, KpiCard, Modal, PageHeader, type Column } from '../components/ui'
import DocHoverCard from '../components/DocHoverCard'
import VoucherPanel, { type OpenDoc, type OpenItem } from '../components/VoucherPanel'
import {
  fetchPurchaseItemDetail as fetchInDetail,
  invalidatePurchaseItemDetail as invalidateInDetail,
} from '../lib/docDetail'
import { useAuth } from '../lib/auth'

type Ref = Record<string, any>
interface Summary { period_amount: number; outstanding: number; open_count: number }

const PAY_STATE: Record<string, string> = {
  pending: '待付款', partial: '部分付款', paid: '已付清', no_amount: '无需付款',
}

function toItems(d: Ref): OpenItem[] {
  return (d.items ?? []).map((it: Ref) => ({
    item_id: Number(it.item_id),
    product_id: Number(it.product_id),
    product_name: String(it.product_name ?? ''),
    quantity: Number(it.quantity),
    amount: Number(it.amount),
    paid_amount: Number(it.paid_amount ?? 0),
    paid_quantity: Number(it.paid_quantity ?? 0),
    unpaid_amount: Number(it.unpaid_amount ?? 0),
    unpaid_quantity: Number(it.unpaid_quantity ?? 0),
  }))
}

/** 采购入库单只读详情弹窗 */
function InDetailModal({ doc, onClose }: { doc: Ref | null; onClose: () => void }) {
  if (!doc) return null
  const items = toItems(doc)
  const payments = (doc.payments ?? []) as Ref[]
  const amount = items.reduce((s, i) => s + i.amount, 0)
  const paid = items.reduce((s, i) => s + Number(i.paid_amount ?? 0), 0)
  return (
    <Modal open title={`入库单详情 ${doc.doc_no ?? ''}`} onClose={onClose} width="max-w-3xl">
      <div className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><span className="text-xs text-slate-500">日期</span><div className="text-slate-800">{doc.occur_date}</div></div>
        <div><span className="text-xs text-slate-500">供应商</span><div className="text-slate-800">{doc.partner_name ?? '—'}</div></div>
        <div><span className="text-xs text-slate-500">仓库</span><div className="text-slate-800">{doc.warehouse_name ?? '—'}</div></div>
        <div><span className="text-xs text-slate-500">状态</span><div className="text-slate-800">{paid >= amount ? '已付清' : paid > 0 ? '部分付款' : '待付款'}</div></div>
      </div>
      <div className="mb-4">
        <div className="mb-1 text-sm font-semibold text-slate-700">入库明细</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-2 py-1.5 text-left">产品</th>
                <th className="px-2 py-1.5 text-right">数量</th>
                <th className="px-2 py-1.5 text-right">单价(元)</th>
                <th className="px-2 py-1.5 text-right">应付</th>
                <th className="px-2 py-1.5 text-right">已付</th>
                <th className="px-2 py-1.5 text-right">未付</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => {
                const raw = (doc.items ?? []).find((x: Ref) => Number(x.item_id) === it.item_id)
                return (
                  <tr key={it.item_id}>
                    <td className="px-2 py-1.5">{it.product_name}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(it.quantity)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{money(Number(raw?.unit_price ?? 0))}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{money(it.amount)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600">{money(Number(it.paid_amount ?? 0))}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-red-600">{money(it.unpaid_amount)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot className="border-t border-slate-300 font-semibold">
              <tr>
                <td className="px-2 py-1.5">合计</td>
                <td className="px-2 py-1.5" />
                <td className="px-2 py-1.5" />
                <td className="px-2 py-1.5 text-right tabular-nums">{money(amount)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600">{money(paid)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-red-600">{money(amount - paid)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {payments.length > 0 && (
        <div className="mb-4">
          <div className="mb-1 text-sm font-semibold text-slate-700">付款核销（{payments.length} 笔）</div>
          <div className="space-y-1">
            {payments.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-1.5 text-sm">
                <span className="text-slate-500">
                  {p.voucher_bank_date ?? p.pay_date} · {p.method || '转账'}
                  {p.voucher_doc_no && <span className="ml-2 font-mono text-[11px] text-slate-400">{p.voucher_doc_no}</span>}
                  {Number(p.quantity) ? ` · ${num(p.quantity)}` : ''}
                  {p.remark ? ` · ${p.remark}` : ''}
                </span>
                <span className="font-medium tabular-nums text-emerald-600">¥{money(Number(p.amount))}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex justify-end"><button className="btn-ghost" onClick={onClose}>关闭</button></div>
    </Modal>
  )
}

export default function PayablesManage() {
  const { perms } = useAuth()
  const [summary, setSummary] = useState<Summary>({ period_amount: 0, outstanding: 0, open_count: 0 })
  const [openDocs, setOpenDocs] = useState<OpenDoc[]>([])
  const [suppliers, setSuppliers] = useState<Ref[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [filters, setFilters] = useState({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })
  const [detailDoc, setDetailDoc] = useState<Ref | null>(null)
  const [presetDoc, setPresetDoc] = useState<OpenDoc | null>(null)
  const [error, setError] = useState('')
  const [loadingOpen, setLoadingOpen] = useState(true)

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await get<Summary>('/vouchers/summary?direction=payment'))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  const loadOpen = useCallback(async () => {
    setLoadingOpen(true)
    try {
      const q = new URLSearchParams()
      // 日期只筛选付款记录，不改变待付款单据
      for (const key of ['partner_id', 'product_id', 'warehouse_id'] as const) {
        if (filters[key]) q.set(key, filters[key])
      }
      const r = await get<{ rows: OpenDoc[] }>(`/purchase-payments/open-ins?${q}`)
      setOpenDocs(r.rows)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingOpen(false)
    }
  }, [filters.partner_id, filters.product_id, filters.warehouse_id])

  useEffect(() => {
    invalidateInDetail()
    void get<Ref[]>('/partners').then((r) => setSuppliers(r.filter((p) => p.type === 'supplier')))
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
    void loadSummary()
  }, [loadSummary])

  useEffect(() => { void loadOpen() }, [loadOpen])

  const reloadAll = () => {
    invalidateInDetail()
    void loadOpen()
    void loadSummary()
  }

  const openDetail = async (id: number) => {
    try {
      setDetailDoc(await fetchInDetail(id))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const doExportOpen = async () => {
    await exportXlsx(
      `待付款采购单_${dayjs().format('YYYYMMDD')}.xlsx`,
      [
        { header: '入库单', key: '入库单', width: 18 },
        { header: '入库日期', key: '入库日期' },
        { header: '供应商', key: '供应商' },
        { header: '仓库', key: '仓库' },
        { header: '应付(元)', key: '应付(元)', width: 14 },
        { header: '已付(元)', key: '已付(元)', width: 14 },
        { header: '待付(元)', key: '待付(元)', width: 14 },
        { header: '状态', key: '状态' },
      ],
      openDocs.map((r) => ({
        '入库单': r.doc_no,
        '入库日期': r.occur_date,
        '供应商': r.partner_name ?? '',
        '仓库': r.warehouse_name ?? '',
        '应付(元)': Number(r.amount) / 100,
        '已付(元)': Number(r.paid_amount) / 100,
        '待付(元)': Number(r.unpaid_amount) / 100,
        '状态': PAY_STATE[r.pay_state] ?? r.pay_state,
      })),
    )
  }

  const openCols: Column<OpenDoc>[] = [
    {
      key: 'doc', title: '入库单',
      render: (r) => (
        <DocHoverCard
          docNo={r.doc_no}
          inlineItems={r.items}
          load={() => fetchInDetail(Number(r.id)).then(toItems)}
          onOpen={() => void openDetail(Number(r.id))}
          kindLabel="入库明细"
          amountLabel="应付"
          unpaidLabel="未付"
          paidLabel="已付"
          paidAmount={r.paid_amount}
        />
      ),
    },
    { key: 'date', title: '入库日期', render: (r) => r.occur_date },
    { key: 'supplier', title: '供应商', render: (r) => r.partner_name ?? '—' },
    { key: 'wh', title: '仓库', render: (r) => r.warehouse_name ?? '—' },
    { key: 'amount', title: '应付(元)', align: 'right', render: (r) => money(r.amount) },
    { key: 'paid', title: '已付(元)', align: 'right', render: (r) => <span className="text-emerald-600">{money(r.paid_amount)}</span> },
    { key: 'balance', title: '待付(元)', align: 'right', render: (r) => <span className="font-semibold text-red-600">{money(r.unpaid_amount)}</span> },
    {
      key: 'state', title: '状态',
      render: (r) => <span className={`badge ${r.pay_state === 'partial' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{PAY_STATE[r.pay_state] ?? r.pay_state}</span>,
    },
    ...(perms.create
      ? [{
          key: 'action', title: '操作', align: 'right' as const,
          render: (r: OpenDoc) => <button className="btn-primary !px-2 !py-1" onClick={() => setPresetDoc(r)}>付款</button>,
        }]
      : []),
  ]

  return (
    <>
      <PageHeader title="应付管理" desc="一张付款单对应一笔银行流水，可一次核销多个入库单明细；分配金额合计需与银行金额一致。" />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="本月已付(元)" value={money(summary.period_amount)} tone="emerald" icon={<HandCoins size={18} />} hint="按银行日期统计" />
        <KpiCard label="应付总额(元)" value={money(summary.outstanding)} tone="slate" icon={<CircleDollarSign size={18} />} hint="全部采购入库未付余额" />
        <KpiCard label="待付单据数" value={num(summary.open_count)} tone="brand" icon={<TrendingDown size={18} />} hint="存在未付明细的单据数" />
      </div>

      {/* 唯一筛选：供应商/产品/仓库同时作用于待付单据和付款记录；日期只作用于付款记录 */}
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">供应商</span>
          <select className="input w-auto min-w-[140px]" value={filters.partner_id} onChange={(e) => setFilters({ ...filters, partner_id: e.target.value })}>
            <option value="">全部供应商</option>
            {suppliers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">产品</span>
          <select className="input w-auto min-w-[130px]" value={filters.product_id} onChange={(e) => setFilters({ ...filters, product_id: e.target.value })}>
            <option value="">全部产品</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">仓库</span>
          <select className="input w-auto min-w-[120px]" value={filters.warehouse_id} onChange={(e) => setFilters({ ...filters, warehouse_id: e.target.value })}>
            <option value="">全部仓库</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">付款起</span>
          <input className="input w-auto" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </label>
        <label>
          <span className="label">付款止</span>
          <input className="input w-auto" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </label>
        <button className="btn-ghost" onClick={() => setFilters({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })}>重置</button>
        <span className="ml-auto text-[11px] text-slate-400">日期范围仅筛选付款记录</span>
      </div>

      {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}

      <div className="mb-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-700">待付款采购单（{openDocs.length}）</h2>
          <div className="flex items-center gap-3">
            {perms.create && <span className="text-xs text-slate-400">点击「付款」自动带入全部核销明细</span>}
            <button className="btn-ghost !py-1" onClick={() => void doExportOpen()}>
              <Download size={14} /> 导出
            </button>
          </div>
        </div>
        <DataTable columns={openCols} rows={openDocs} rowKey={(r) => r.id} loading={loadingOpen} empty="暂无待付款采购单" emptyHint="所有采购入库单均已付清，或调整筛选条件" doubleClickHint="双击查看入库单详情" />
      </div>

      <VoucherPanel
        direction="payment"
        filters={filters}
        openDocs={openDocs}
        onChanged={reloadAll}
        presetDoc={presetDoc}
        onPresetConsumed={() => setPresetDoc(null)}
        loadItems={(id) => fetchInDetail(id).then(toItems)}
      />

      <InDetailModal doc={detailDoc} onClose={() => setDetailDoc(null)} />
    </>
  )
}
