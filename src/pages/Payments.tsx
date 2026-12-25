import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExternalLink, Receipt, TrendingUp, Wallet, Download } from 'lucide-react'
import dayjs from 'dayjs'
import { get } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num } from '../lib/format'
import { DataTable, KpiCard, Modal, PageHeader, type Column } from '../components/ui'
import DocHoverCard from '../components/DocHoverCard'
import VoucherPanel, { type OpenDoc } from '../components/VoucherPanel'
import { fetchOutDetail, invalidateOutDetail } from '../lib/docDetail'
import { useAuth } from '../lib/auth'

type Ref = Record<string, any>
interface Summary { period_amount: number; outstanding: number; open_count: number }

const PAY_STATE: Record<string, string> = {
  pending: '待收款', partial: '部分收款', paid: '已收清', no_amount: '无需收款',
}

type OutItem = OpenDoc['items'][number]

function toItems(d: Ref, products: Ref[] = []): OutItem[] {
  return (d.items ?? []).map((it: Ref) => ({
    item_id: Number(it.id),
    product_id: Number(it.product_id),
    product_name: String(
      it.product_name ?? products.find((p) => Number(p.id) === Number(it.product_id))?.name ?? '',
    ),
    quantity: Number(it.quantity),
    amount: Number(it.amount),
    received_amount: Number(it.received_amount ?? 0),
    received_quantity: Number(it.received_quantity ?? 0),
    unpaid_amount: Math.max(0, Number(it.amount) - Number(it.received_amount ?? 0)),
    unpaid_quantity: Math.max(0, Number(it.quantity) - Number(it.received_quantity ?? 0)),
  }))
}

/** 出库单只读详情弹窗 */
function OutDetailModal({
  doc, products, partners, warehouses, canEdit, onClose,
}: {
  doc: Ref | null
  products: Ref[]
  partners: Ref[]
  warehouses: Ref[]
  canEdit: boolean
  onClose: () => void
}) {
  const navigate = useNavigate()
  if (!doc) return null
  const items: OutItem[] = toItems(doc, products)
  const partnerName = doc.partner_name ?? partners.find((p) => Number(p.id) === Number(doc.partner_id))?.name ?? '—'
  const itemWhNames = [...new Set((doc.items ?? []).map((it: Ref) => it.warehouse_name).filter(Boolean))]
  const warehouseName = itemWhNames.length
    ? itemWhNames.join('、')
    : (doc.warehouse_name ?? warehouses.find((w) => Number(w.id) === Number(doc.warehouse_id))?.name ?? '—')
  const payments = (doc.payments ?? []) as Ref[]
  const amount = items.reduce((s, i) => s + i.amount, 0)
  const received = items.reduce((s, i) => s + Number(i.received_amount ?? 0), 0)
  return (
    <Modal open title={`出库单详情 ${doc.doc_no ?? ''}`} onClose={onClose} width="max-w-3xl">
      <div className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><span className="text-xs text-slate-500">日期</span><div className="text-slate-800">{doc.occur_date}</div></div>
        <div><span className="text-xs text-slate-500">客户</span><div className="text-slate-800">{partnerName}</div></div>
        <div><span className="text-xs text-slate-500">仓库</span><div className="text-slate-800">{warehouseName}</div></div>
        <div><span className="text-xs text-slate-500">状态</span><div className="text-slate-800">{received >= amount ? '已收清' : received > 0 ? '部分收款' : '待收款'}</div></div>
      </div>
      <div className="mb-4">
        <div className="mb-1 text-sm font-semibold text-slate-700">出库明细</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-2 py-1.5 text-left">产品</th>
                <th className="px-2 py-1.5 text-right">数量</th>
                <th className="px-2 py-1.5 text-right">单价(元)</th>
                <th className="px-2 py-1.5 text-right">应收</th>
                <th className="px-2 py-1.5 text-right">已收</th>
                <th className="px-2 py-1.5 text-right">未收</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => {
                const raw = (doc.items ?? []).find((x: Ref) => Number(x.id) === it.item_id)
                return (
                  <tr key={it.item_id}>
                    <td className="px-2 py-1.5">{it.product_name}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(it.quantity)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{money(Number(raw?.unit_price ?? 0))}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{money(it.amount)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600">{money(it.received_amount)}</td>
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
                <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600">{money(received)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-red-600">{money(amount - received)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {payments.length > 0 && (
        <div className="mb-4">
          <div className="mb-1 text-sm font-semibold text-slate-700">收款核销（{payments.length} 笔）</div>
          <div className="space-y-1">
            {payments.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-1.5 text-sm">
                <span className="text-slate-500">
                  {p.voucher_bank_date ?? p.pay_date} · {p.method || '转账'}
                  {p.voucher_doc_no && <span className="ml-2 font-mono text-[11px] text-slate-400">{p.voucher_doc_no}</span>}
                  {p.remark ? ` · ${p.remark}` : ''}
                </span>
                <span className="font-medium tabular-nums text-emerald-600">¥{money(Number(p.amount))}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>关闭</button>
        {canEdit && (
          <button className="btn-primary" onClick={() => navigate(`/stock-outs?doc=${encodeURIComponent(doc.doc_no)}`)}>
            <ExternalLink size={15} /> 编辑此单
          </button>
        )}
      </div>
    </Modal>
  )
}

export default function Payments() {
  const { perms } = useAuth()
  const [summary, setSummary] = useState<Summary>({ period_amount: 0, outstanding: 0, open_count: 0 })
  const [openDocs, setOpenDocs] = useState<OpenDoc[]>([])
  const [partners, setPartners] = useState<Ref[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [filters, setFilters] = useState({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })
  const [detailDoc, setDetailDoc] = useState<Ref | null>(null)
  const [presetDoc, setPresetDoc] = useState<OpenDoc | null>(null)
  const [error, setError] = useState('')
  const [loadingOpen, setLoadingOpen] = useState(true)

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await get<Summary>('/vouchers/summary?direction=receipt'))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  const loadOpen = useCallback(async () => {
    setLoadingOpen(true)
    try {
      const q = new URLSearchParams()
      // 日期只筛选收款记录，不改变待收款单据；这里只传往来单位/产品/仓库
      for (const key of ['partner_id', 'product_id', 'warehouse_id'] as const) {
        if (filters[key]) q.set(key, filters[key])
      }
      const r = await get<{ rows: OpenDoc[] }>(`/payments/open-outs?${q}`)
      setOpenDocs(r.rows)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingOpen(false)
    }
  }, [filters.partner_id, filters.product_id, filters.warehouse_id])

  useEffect(() => {
    invalidateOutDetail()
    void get<Ref[]>('/partners').then(setPartners)
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
    void loadSummary()
  }, [loadSummary])

  useEffect(() => { void loadOpen() }, [loadOpen])

  const reloadAll = () => {
    invalidateOutDetail()
    void loadOpen()
    void loadSummary()
  }

  const openDetail = async (id: number | null | undefined) => {
    if (!id) return
    try {
      setDetailDoc(await fetchOutDetail(Number(id)))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const doExportOpen = async () => {
    await exportXlsx(
      `待收款出库单_${dayjs().format('YYYYMMDD')}.xlsx`,
      [
        { header: '出库日期', key: '出库日期' },
        { header: '出库单', key: '出库单', width: 18 },
        { header: '客户', key: '客户' },
        { header: '仓库', key: '仓库' },
        { header: '应收(元)', key: '应收(元)', width: 14 },
        { header: '已收(元)', key: '已收(元)', width: 14 },
        { header: '待收(元)', key: '待收(元)', width: 14 },
        { header: '状态', key: '状态' },
      ],
      openDocs.map((r) => ({
        '出库日期': r.occur_date,
        '出库单': r.doc_no,
        '客户': r.partner_name ?? '',
        '仓库': r.warehouse_name ?? '',
        '应收(元)': Number(r.amount) / 100,
        '已收(元)': Number(r.paid_amount) / 100,
        '待收(元)': Number(r.unpaid_amount) / 100,
        '状态': PAY_STATE[r.pay_state] ?? r.pay_state,
      })),
    )
  }

  const openCols: Column<OpenDoc>[] = [
    { key: 'date', title: '出库日期', render: (r) => r.occur_date },
    {
      key: 'doc', title: '出库单',
      render: (r) => (
        <DocHoverCard
          docNo={r.doc_no}
          inlineItems={r.items}
          load={() => fetchOutDetail(Number(r.id)).then((d) => toItems(d, products))}
          onOpen={() => void openDetail(Number(r.id))}
          kindLabel="出库明细"
          amountLabel="应收"
          unpaidLabel="未收"
          paidLabel="已收"
          paidAmount={r.paid_amount}
        />
      ),
    },
    { key: 'partner', title: '客户', render: (r) => r.partner_name ?? '—' },
    { key: 'wh', title: '仓库', render: (r) => r.warehouse_name ?? '—' },
    { key: 'amount', title: '应收(元)', align: 'right', render: (r) => money(r.amount) },
    { key: 'paid', title: '已收(元)', align: 'right', render: (r) => <span className="text-emerald-600">{money(r.paid_amount)}</span> },
    { key: 'unpaid', title: '待收(元)', align: 'right', render: (r) => <span className="font-semibold text-red-600">{money(r.unpaid_amount)}</span> },
    {
      key: 'state', title: '状态',
      render: (r) => <span className={`badge ${r.pay_state === 'partial' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{PAY_STATE[r.pay_state] ?? r.pay_state}</span>,
    },
    ...(perms.create
      ? [{
          key: 'action', title: '', align: 'right' as const,
          render: (r: OpenDoc) => <button className="btn-primary !px-2 !py-1" onClick={() => setPresetDoc(r)}>收款</button>,
        }]
      : []),
  ]

  return (
    <>
      <PageHeader title="收款管理" desc="一张收款单对应一笔银行流水，可一次核销多个出库单明细；分配金额合计需与银行金额一致。" />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="本月收款(元)" value={money(summary.period_amount)} tone="emerald" icon={<Receipt size={18} />} hint="按银行日期统计" />
        <KpiCard label="待收总额(元)" value={money(summary.outstanding)} tone="slate" icon={<Wallet size={18} />} hint="全部销售出库未收余额" />
        <KpiCard label="未收清笔数" value={num(summary.open_count)} tone="amber" icon={<TrendingUp size={18} />} hint="存在未收明细的单据数" />
      </div>

      {/* 唯一筛选：往来单位/产品/仓库同时作用于待收单据和收款记录；日期只作用于收款记录 */}
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">客户</span>
          <select className="input w-auto min-w-[140px]" value={filters.partner_id} onChange={(e) => setFilters({ ...filters, partner_id: e.target.value })}>
            <option value="">全部客户</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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
          <span className="label">收款起</span>
          <input className="input w-auto" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </label>
        <label>
          <span className="label">收款止</span>
          <input className="input w-auto" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </label>
        <button className="btn-ghost" onClick={() => setFilters({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })}>重置</button>
        <span className="ml-auto text-[11px] text-slate-400">日期范围仅筛选收款记录</span>
      </div>

      {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}

      <div className="mb-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-700">待收款出库单（{openDocs.length}）</h2>
          <div className="flex items-center gap-3">
            {perms.create && <span className="text-xs text-slate-400">点击「收款」自动带入全部核销明细</span>}
            <button className="btn-ghost !py-1" onClick={() => void doExportOpen()}>
              <Download size={14} /> 导出
            </button>
          </div>
        </div>
        <DataTable columns={openCols} rows={openDocs} rowKey={(r) => r.id} loading={loadingOpen} empty="暂无待收款出库单" emptyHint="所有销售出库单均已收清，或调整筛选条件" doubleClickHint="双击查看出库单详情" />
      </div>

      <VoucherPanel
        direction="receipt"
        filters={filters}
        openDocs={openDocs}
        onChanged={reloadAll}
        presetDoc={presetDoc}
        onPresetConsumed={() => setPresetDoc(null)}
        loadItems={(id) => fetchOutDetail(id).then((d) => toItems(d, products))}
      />

      <OutDetailModal doc={detailDoc} products={products} partners={partners} warehouses={warehouses} canEdit={perms.update} onClose={() => setDetailDoc(null)} />
    </>
  )
}
