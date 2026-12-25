import { useCallback, useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import dayjs from 'dayjs'
import { get } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num } from '../lib/format'
import {
  DEFAULT_CATEGORIES,
  categoryName,
  fetchCategories,
  type ProductCategory,
} from '../lib/categories'
import { DataTable, ErrorBox, KpiCard, Loading, PageHeader, type Column } from '../components/ui'

type Ref = Record<string, any>
interface Row {
  product_id: number
  product_name: string
  category: string
  unit: string
  month_qty: number
  month_amount: number
  month_unpaid_qty: number
  month_unpaid_amount: number
  total_qty: number
  total_amount: number
  total_received_qty: number
  total_received_amount: number
  total_unpaid_qty: number
  total_unpaid_amount: number
}
interface Totals {
  month_qty: number
  month_amount: number
  month_unpaid_qty: number
  month_unpaid_amount: number
  total_qty: number
  total_amount: number
  total_received_qty: number
  total_received_amount: number
  total_unpaid_qty: number
  total_unpaid_amount: number
}
interface Data {
  month: string
  rows: Row[]
  totals: Totals
}
const round3 = (v: number) => Math.round(Number(v) * 1000) / 1000

export default function SalesReport() {
  const [products, setProducts] = useState<Ref[]>([])
  const [categories, setCategories] = useState<ProductCategory[]>(() =>
    DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  )
  const [filters, setFilters] = useState({ month: dayjs().format('YYYY-MM'), product_id: '', category: '' })
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void get<Ref[]>('/products').then(setProducts)
    void fetchCategories().then(setCategories).catch(() => {})
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const q = new URLSearchParams()
    Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
    try {
      setData(await get<Data>(`/sales-report?${q}`))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => { void load() }, [load])

  const cols: Column<Row>[] = [
    { key: 'cat', title: '品类', render: (r) => categoryName(categories, r.category) },
    { key: 'product', title: '产品', render: (r) => <span className="font-medium">{r.product_name}</span> },
    { key: 'unit', title: '单位', render: (r) => r.unit },
    { key: 'month_qty', title: '本月销售数量', align: 'right', render: (r) => num(r.month_qty) },
    { key: 'month_amount', title: '本月销售金额(元)', align: 'right', render: (r) => money(r.month_amount) },
    {
      key: 'month_unpaid_qty',
      title: '本月未收数量',
      align: 'right',
      render: (r) => <span className={Number(r.month_unpaid_qty) > 0 ? 'font-semibold text-red-600' : ''}>{num(r.month_unpaid_qty)}</span>,
    },
    {
      key: 'month_unpaid_amount',
      title: '本月未收金额(元)',
      align: 'right',
      render: (r) => <span className={Number(r.month_unpaid_amount) > 0 ? 'font-semibold text-red-600' : ''}>{money(r.month_unpaid_amount)}</span>,
    },
    { key: 'total_qty', title: '累计销售数量', align: 'right', render: (r) => num(r.total_qty) },
    { key: 'total_amount', title: '累计销售金额(元)', align: 'right', render: (r) => money(r.total_amount) },
    { key: 'total_received_qty', title: '累计收款数量', align: 'right', render: (r) => num(r.total_received_qty) },
    { key: 'total_received_amount', title: '累计收款金额(元)', align: 'right', render: (r) => money(r.total_received_amount) },
    {
      key: 'total_unpaid_qty',
      title: '期末未收数量',
      align: 'right',
      render: (r) => <span className={Number(r.total_unpaid_qty) > 0 ? 'font-semibold text-red-600' : ''}>{num(r.total_unpaid_qty)}</span>,
    },
    {
      key: 'total_unpaid_amount',
      title: '期末未收金额(元)',
      align: 'right',
      render: (r) => <span className={Number(r.total_unpaid_amount) > 0 ? 'font-semibold text-red-600' : ''}>{money(r.total_unpaid_amount)}</span>,
    },
  ]

  const doExport = async () => {
    if (!data) return
    const columns = [
      { header: '品类', key: '品类', width: 12 },
      { header: '产品', key: '产品', width: 20 },
      { header: '单位', key: '单位', width: 10 },
      { header: '本月销售数量', key: '本月销售数量', width: 16 },
      { header: '本月销售金额(元)', key: '本月销售金额(元)', width: 18 },
      { header: '本月未收数量', key: '本月未收数量', width: 16 },
      { header: '本月未收金额(元)', key: '本月未收金额(元)', width: 18 },
      { header: '累计销售数量', key: '累计销售数量', width: 16 },
      { header: '累计销售金额(元)', key: '累计销售金额(元)', width: 18 },
      { header: '累计收款数量', key: '累计收款数量', width: 16 },
      { header: '累计收款金额(元)', key: '累计收款金额(元)', width: 18 },
      { header: '期末未收数量', key: '期末未收数量', width: 16 },
      { header: '期末未收金额(元)', key: '期末未收金额(元)', width: 18 },
    ]
    const rows = data.rows.map((r) => ({
      '品类': categoryName(categories, r.category),
      '产品': r.product_name,
      '单位': r.unit,
      '本月销售数量': round3(r.month_qty),
      '本月销售金额(元)': Number(r.month_amount) / 100,
      '本月未收数量': round3(r.month_unpaid_qty),
      '本月未收金额(元)': Number(r.month_unpaid_amount) / 100,
      '累计销售数量': round3(r.total_qty),
      '累计销售金额(元)': Number(r.total_amount) / 100,
      '累计收款数量': round3(r.total_received_qty),
      '累计收款金额(元)': Number(r.total_received_amount) / 100,
      '期末未收数量': round3(r.total_unpaid_qty),
      '期末未收金额(元)': Number(r.total_unpaid_amount) / 100,
    }))
    rows.push({
      '品类': '', '产品': '合计', '单位': '',
      '本月销售数量': round3(data.totals.month_qty),
      '本月销售金额(元)': Number(data.totals.month_amount) / 100,
      '本月未收数量': round3(data.totals.month_unpaid_qty),
      '本月未收金额(元)': Number(data.totals.month_unpaid_amount) / 100,
      '累计销售数量': round3(data.totals.total_qty),
      '累计销售金额(元)': Number(data.totals.total_amount) / 100,
      '累计收款数量': round3(data.totals.total_received_qty),
      '累计收款金额(元)': Number(data.totals.total_received_amount) / 100,
      '期末未收数量': round3(data.totals.total_unpaid_qty),
      '期末未收金额(元)': Number(data.totals.total_unpaid_amount) / 100,
    })
    await exportXlsx(`销售查询_${data.month.replace('-', '')}_${dayjs().format('YYYYMMDD')}.xlsx`, columns, rows)
  }

  return (
    <>
      <PageHeader
        title="销售查询"
        desc="按产品、月份查询销售数量与金额；本月未收为当月销售单的当前未收，累计销售/收款与期末未收均按截至所选月末计算。"
        actions={
          <button className="btn-ghost" onClick={() => void doExport()} disabled={!data}>
            <Download size={15} /> 导出 Excel
          </button>
        }
      />

      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">月份</span>
          <input className="input w-auto" type="month" value={filters.month} onChange={(e) => setFilters({ ...filters, month: e.target.value || dayjs().format('YYYY-MM') })} />
        </label>
        <label>
          <span className="label">产品</span>
          <select className="input w-auto min-w-[140px]" value={filters.product_id} onChange={(e) => setFilters({ ...filters, product_id: e.target.value })}>
            <option value="">全部产品</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">品类</span>
          <select className="input w-auto min-w-[120px]" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
            <option value="">全部品类</option>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </label>
        <button className="btn-ghost" onClick={() => setFilters({ month: dayjs().format('YYYY-MM'), product_id: '', category: '' })}>重置</button>
        <span className="ml-auto self-center text-xs text-slate-400">共 {data?.rows.length ?? 0} 条</span>
      </div>

      {error ? <ErrorBox message={error} /> : !data || loading ? <Loading /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
            <KpiCard label="本月销售数量" value={num(data.totals.month_qty)} tone="brand" />
            <KpiCard label="本月销售金额(元)" value={money(data.totals.month_amount)} tone="slate" />
            <KpiCard label="本月未收数量" value={num(data.totals.month_unpaid_qty)} hint="当前未收" tone="red" />
            <KpiCard label="本月未收金额(元)" value={money(data.totals.month_unpaid_amount)} hint="当前未收" tone="red" />
            <KpiCard label="累计销售数量" value={num(data.totals.total_qty)} hint="截至月末" tone="muted" />
            <KpiCard label="累计销售金额(元)" value={money(data.totals.total_amount)} hint="截至月末" tone="muted" />
            <KpiCard label="累计收款数量" value={num(data.totals.total_received_qty)} hint="截至月末" tone="emerald" />
            <KpiCard label="累计收款金额(元)" value={money(data.totals.total_received_amount)} hint="截至月末" tone="emerald" />
            <KpiCard label="期末未收数量" value={num(data.totals.total_unpaid_qty)} hint="收款截至月末" tone="red" />
            <KpiCard label="期末未收金额(元)" value={money(data.totals.total_unpaid_amount)} hint="收款截至月末" tone="red" />
          </div>
          <DataTable columns={cols} rows={data.rows} rowKey={(r) => String(r.product_id)} empty="当前筛选下暂无销售数据" />
        </>
      )}
    </>
  )
}
