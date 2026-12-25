import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import dayjs from 'dayjs'
import { get } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num } from '../lib/format'
import { DataTable, ErrorBox, KpiCard, Loading, PageHeader, type Column } from '../components/ui'
import DocHoverCard, { type HoverItem } from '../components/DocHoverCard'
import {
  fetchPurchaseItemDetail as fetchInDetail,
  invalidatePurchaseItemDetail as invalidateInDetail,
} from '../lib/docDetail'
import { useAuth } from '../lib/auth'

type Ref = Record<string, any>

function toHoverItems(d: Ref): HoverItem[] {
  return (d.items ?? []).map((it: Ref) => ({
    item_id: Number(it.item_id),
    product_name: String(it.product_name ?? ''),
    quantity: Number(it.quantity),
    amount: Number(it.amount ?? 0),
    unpaid_amount: Math.max(0, Number(it.unpaid_amount ?? 0)),
  }))
}
interface Group {
  id: string
  name: string
  quantity: number
  amount: number
  paid: number
  balance: number
  docs: number
}
interface Data {
  totals: { quantity: number; amount: number; paid: number; balance: number; docs: number }
  bySupplier: Group[]
  byProduct: Group[]
  byPair: Group[]
  details: Ref[]
}
type Tab = 'supplier' | 'product' | 'pair' | 'detail'

const TABS: { key: Tab; label: string }[] = [
  { key: 'supplier', label: '按供应商汇总' },
  { key: 'product', label: '按产品汇总' },
  { key: 'pair', label: '供应商 × 产品' },
  { key: 'detail', label: '逐笔明细' },
]

export default function Payables() {
  const { perms } = useAuth()
  const navigate = useNavigate()
  const [partners, setPartners] = useState<Ref[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [filters, setFilters] = useState({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<Tab>('supplier')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void get<Ref[]>('/partners').then((r) => setPartners(r.filter((p) => p.type === 'supplier')))
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    invalidateInDetail()
    const q = new URLSearchParams()
    Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
    try {
      setData(await get<Data>(`/payables?${q}`))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => { void load() }, [load])

  const groupCols: Column<Ref>[] = [
    { key: 'name', title: '名称', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'docs', title: '单据数', align: 'right', render: (r) => r.docs },
    { key: 'qty', title: '数量', align: 'right', render: (r) => num(r.quantity) },
    { key: 'amount', title: '应付(元)', align: 'right', render: (r) => money(r.amount) },
    { key: 'paid', title: '已付(元)', align: 'right', render: (r) => <span className="text-emerald-600">{money(r.paid)}</span> },
    {
      key: 'balance', title: '未付(元)', align: 'right',
      render: (r) => <span className={Number(r.balance) > 0 ? 'font-semibold text-red-600' : ''}>{money(r.balance)}</span>,
    },
  ]

  const detailCols: Column<Ref>[] = [
    { key: 'date', title: '日期', render: (r) => r.occur_date },
    {
      key: 'doc', title: '入库单',
      render: (r) => (
        <DocHoverCard
          docNo={String(r.doc_no)}
          load={() => fetchInDetail(Number(r.in_id)).then(toHoverItems)}
          onOpen={() =>
            navigate(
              perms.update ? `/stock-ins?doc=${encodeURIComponent(r.doc_no)}` : '/stock-ins',
            )
          }
          kindLabel="入库明细"
          amountLabel="应付"
          unpaidLabel="未付"
          paidLabel="已付"
        />
      ),
    },
    { key: 'wh', title: '仓库', render: (r) => r.warehouse_name ?? '—' },
    { key: 'supplier', title: '供应商', render: (r) => r.partner_name ?? '—' },
    { key: 'product', title: '产品', render: (r) => r.product_name },
    { key: 'qty', title: '数量', align: 'right', render: (r) => num(r.quantity) },
    { key: 'amount', title: '应付(元)', align: 'right', render: (r) => money(r.amount) },
    { key: 'paid', title: '已付(元)', align: 'right', render: (r) => <span className="text-emerald-600">{money(r.paid_amount)}</span> },
    {
      key: 'balance', title: '未付(元)', align: 'right',
      render: (r) => <span className={Number(r.balance) > 0 ? 'font-semibold text-red-600' : ''}>{money(r.balance)}</span>,
    },
  ]

  const currentRows = data
    ? tab === 'supplier' ? data.bySupplier
      : tab === 'product' ? data.byProduct
        : tab === 'pair' ? data.byPair
          : data.details
    : []

  const doExport = async () => {
    if (!data) return
    if (tab === 'detail') {
      await exportXlsx(
        `应付明细_${dayjs().format('YYYYMMDD')}.xlsx`,
        [
          { header: '日期', key: '日期' }, { header: '入库单', key: '入库单' },
          { header: '仓库', key: '仓库' }, { header: '供应商', key: '供应商' },
          { header: '产品', key: '产品' }, { header: '数量', key: '数量' },
          { header: '应付(元)', key: '应付(元)', width: 14 },
          { header: '已付(元)', key: '已付(元)', width: 14 },
          { header: '未付(元)', key: '未付(元)', width: 14 },
        ],
        data.details.map((r) => ({
          '日期': r.occur_date, '入库单': r.doc_no, '仓库': r.warehouse_name ?? '',
          '供应商': r.partner_name ?? '', '产品': r.product_name, '数量': Number(r.quantity),
          '应付(元)': Number(r.amount) / 100, '已付(元)': Number(r.paid_amount) / 100,
          '未付(元)': Number(r.balance) / 100,
        })),
      )
    } else {
      const groups = tab === 'supplier' ? data.bySupplier : tab === 'product' ? data.byProduct : data.byPair
      await exportXlsx(
        `应付汇总_${TABS.find((t) => t.key === tab)?.label}_${dayjs().format('YYYYMMDD')}.xlsx`,
        [
          { header: '名称', key: '名称', width: 28 }, { header: '单据数', key: '单据数' },
          { header: '数量', key: '数量' }, { header: '应付(元)', key: '应付(元)', width: 14 },
          { header: '已付(元)', key: '已付(元)', width: 14 }, { header: '未付(元)', key: '未付(元)', width: 14 },
        ],
        groups.map((g) => ({
          '名称': g.name, '单据数': g.docs, '数量': g.quantity,
          '应付(元)': g.amount / 100, '已付(元)': g.paid / 100, '未付(元)': g.balance / 100,
        })),
      )
    }
  }

  return (
    <>
      <PageHeader
        title="应付查询"
        desc="按供应商、产品、仓库与日期区间查询采购应付、已付与未付金额。"
        actions={
          <button className="btn-ghost" onClick={() => void doExport()} disabled={!data}>
            <Download size={15} /> 导出 Excel
          </button>
        }
      />

      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">供应商</span>
          <select className="input w-auto min-w-[140px]" value={filters.partner_id} onChange={(e) => setFilters({ ...filters, partner_id: e.target.value })}>
            <option value="">全部供应商</option>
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
          <span className="label">入库起</span>
          <input className="input w-auto" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </label>
        <label>
          <span className="label">入库止</span>
          <input className="input w-auto" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </label>
        <button className="btn-ghost" onClick={() => setFilters({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })}>重置</button>
      </div>

      {error ? <ErrorBox message={error} /> : !data || loading ? <Loading /> : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="应付合计(元)" value={money(data.totals.amount)} hint={`${data.totals.docs} 张单据`} tone="slate" />
            <KpiCard label="已付合计(元)" value={money(data.totals.paid)} tone="emerald" />
            <KpiCard label="未付合计(元)" value={money(data.totals.balance)} hint="应付 − 已付" tone="red" />
            <KpiCard label="采购数量" value={num(data.totals.quantity)} hint="按入库明细累计" tone="brand" />
          </div>

          <div className="mb-3 flex flex-wrap gap-2">
            {TABS.map((t) => (
              <button
                key={t.key}
                className={`btn ${tab === t.key ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
            <span className="ml-auto self-center text-xs text-slate-400">共 {currentRows.length} 条</span>
          </div>

          <DataTable
            columns={tab === 'detail' ? detailCols : groupCols}
            rows={currentRows}
            rowKey={(r) => String(r.id ?? `${r.doc_no}-${r.product_name}`)}
            empty="当前筛选下暂无数据"
          />
        </>
      )}
    </>
  )
}
