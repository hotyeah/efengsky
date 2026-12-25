import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import dayjs from 'dayjs'
import { get } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { num } from '../lib/format'
import {
  DEFAULT_CATEGORIES,
  categoryName,
  fetchCategories,
  type ProductCategory,
} from '../lib/categories'
import { DataTable, ErrorBox, Loading, PageHeader, type Column } from '../components/ui'
import StockMatrix, { type StockMatrixRow } from '../components/StockMatrix'

type Ref = Record<string, any>
interface Row {
  product_id: number
  product_name: string
  category: string
  unit: string
  warehouse_id: number
  warehouse_name: string
  quantity: number
  updated_at: string | null
}

export default function Inventory() {
  const [rows, setRows] = useState<Row[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [categories, setCategories] = useState<ProductCategory[]>(() =>
    DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  )
  const [filters, setFilters] = useState({ warehouse_id: '', product_id: '', category: '' })
  const [view, setView] = useState<'summary' | 'detail'>('summary')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
    void fetchCategories().then(setCategories).catch(() => {})
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    const q = new URLSearchParams()
    Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
    try {
      setRows(await get<Row[]>(`/inventory?${q}`))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => { void load() }, [load])

  // 产品资料用于补充矩阵表的编号（SKU）与规格
  const productMap = useMemo(() => {
    const map = new Map<number, Ref>()
    for (const p of products) map.set(Number(p.id), p)
    return map
  }, [products])

  // 与仪表盘「当前库存」一致的产品 × 仓库透视，跟随当前筛选条件
  const matrixRows = useMemo<StockMatrixRow[]>(() => {
    const map = new Map<number, StockMatrixRow>()
    for (const r of rows) {
      const pid = Number(r.product_id)
      let row = map.get(pid)
      if (!row) {
        const p = productMap.get(pid)
        row = {
          key: String(pid),
          sku: String(p?.sku ?? `#${pid}`),
          name: r.product_name,
          spec: String(p?.spec ?? ''),
          wh: {},
          total: 0,
        }
        map.set(pid, row)
      }
      const qty = Number(r.quantity)
      row.wh[r.warehouse_name] = qty
      row.total += qty
    }
    return [...map.values()]
  }, [rows, productMap])

  const matrixWarehouses = useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    for (const r of rows) {
      const name = String(r.warehouse_name ?? '')
      if (name && !seen.has(name)) {
        seen.add(name)
        list.push(name)
      }
    }
    return list
  }, [rows])

  const units = useMemo(
    () => [...new Set(rows.map((r) => String(r.unit ?? '')).filter(Boolean))],
    [rows],
  )

  if (error) return <ErrorBox message={error} />

  const cols: Column<Row>[] = [
    { key: 'cat', title: '品类', render: (r) => categoryName(categories, r.category) },
    { key: 'product', title: '产品', render: (r) => <span className="font-medium">{r.product_name}</span> },
    { key: 'wh', title: '仓库', render: (r) => r.warehouse_name },
    {
      key: 'qty',
      title: '库存数量',
      align: 'right',
      render: (r) => (
        <span className={Number(r.quantity) < 0 ? 'font-semibold text-red-600' : Number(r.quantity) === 0 ? 'text-slate-400' : ''}>
          {num(r.quantity)} {r.unit}
        </span>
      ),
    },
    { key: 'updated', title: '更新时间', render: (r) => r.updated_at ?? '—' },
  ]
  const totalByProduct = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.product_name] = (acc[r.product_name] ?? 0) + Number(r.quantity)
    return acc
  }, {})

  // 导出与当前视图保持一致：汇总表导出产品 × 仓库矩阵（含合计行），明细表导出逐仓明细
  const doExport = async () => {
    const stamp = dayjs().format('YYYYMMDD')
    if (view === 'summary') {
      const unitLabel = units.join(' / ')
      const columns = [
        { header: '编号', key: '编号', width: 12 },
        { header: '产品型号', key: '产品型号', width: 18 },
        { header: '规格', key: '规格', width: 36 },
        ...matrixWarehouses.map((name) => ({ header: name, key: name, width: 12 })),
        { header: '合计', key: '合计', width: 12 },
        ...(unitLabel ? [{ header: '单位', key: '单位', width: 10 }] : []),
      ]
      const exportRows: Record<string, unknown>[] = matrixRows.map((r) => ({
        '编号': r.sku,
        '产品型号': r.name,
        '规格': r.spec,
        ...Object.fromEntries(matrixWarehouses.map((name) => [name, Number(r.wh[name] ?? 0)])),
        '合计': Number(r.total),
        ...(unitLabel ? { '单位': unitLabel } : {}),
      }))
      if (matrixRows.length) {
        exportRows.push({
          '编号': '合计',
          '产品型号': '',
          '规格': '',
          ...Object.fromEntries(
            matrixWarehouses.map((name) => [
              name,
              matrixRows.reduce((sum, r) => sum + (r.wh[name] ?? 0), 0),
            ]),
          ),
          '合计': matrixRows.reduce((sum, r) => sum + r.total, 0),
          ...(unitLabel ? { '单位': unitLabel } : {}),
        })
      }
      await exportXlsx(`库存汇总_${stamp}.xlsx`, columns, exportRows)
      return
    }
    await exportXlsx(
      `库存明细_${stamp}.xlsx`,
      [
        { header: '品类', key: '品类' },
        { header: '产品', key: '产品' },
        { header: '仓库', key: '仓库' },
        { header: '库存数量', key: '库存数量' },
        { header: '单位', key: '单位' },
      ],
      rows.map((r) => ({
        '品类': categoryName(categories, r.category),
        '产品': r.product_name,
        '仓库': r.warehouse_name,
        '库存数量': Number(r.quantity),
        '单位': r.unit,
      })),
    )
  }

  return (
    <>
      <PageHeader
        title="库存查询"
        desc="按产品 × 仓库查看实时库存，由库存流水自动汇总。"
        actions={
          <button className="btn-ghost" onClick={() => void doExport()}>
            <Download size={15} /> 导出 Excel
          </button>
        }
      />

      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">仓库</span>
          <select className="input w-auto min-w-[140px]" value={filters.warehouse_id} onChange={(e) => setFilters({ ...filters, warehouse_id: e.target.value })}>
            <option value="">全部仓库</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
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
        <button className="btn-ghost" onClick={() => setFilters({ warehouse_id: '', product_id: '', category: '' })}>重置</button>
        <span className="ml-auto text-xs text-slate-400">共 {rows.length} 条</span>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          className={`btn ${view === 'summary' ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
          onClick={() => setView('summary')}
        >
          汇总表
        </button>
        <button
          className={`btn ${view === 'detail' ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
          onClick={() => setView('detail')}
        >
          明细表
        </button>
        <span className="ml-auto self-center text-xs text-slate-400">
          {view === 'summary'
            ? `共 ${matrixRows.length} 个产品 · ${matrixWarehouses.length} 个仓库`
            : `共 ${rows.length} 条明细`}
        </span>
      </div>

      {loading ? (
        <Loading />
      ) : view === 'summary' ? (
        <StockMatrix
          rows={matrixRows}
          warehouses={matrixWarehouses}
          units={units}
          emptyText="当前筛选下暂无库存数据"
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-3">
            {Object.entries(totalByProduct).map(([name, qty]) => (
              <div key={name} className="card px-4 py-2 text-sm">
                <span className="text-slate-500">{name} 合计：</span>
                <span className="font-semibold tabular-nums text-slate-900">{num(qty)}</span>
              </div>
            ))}
          </div>
          <DataTable columns={cols} rows={rows} rowKey={(r) => `${r.product_id}-${r.warehouse_id}`} />
        </>
      )}
    </>
  )
}
