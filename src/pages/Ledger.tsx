import { useCallback, useEffect, useState } from 'react'
import { get } from '../lib/api'
import { LEDGER_LABEL, num } from '../lib/format'
import { DataTable, ErrorBox, Loading, PageHeader } from '../components/ui'

type Row = Record<string, any>
interface LedgerResponse {
  rows: Row[]
  total: number
  limit: number
  offset: number
  truncated: boolean
}

const PAGE_SIZES = [200, 500, 1000, 2000]

export default function Ledger() {
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [products, setProducts] = useState<Row[]>([])
  const [warehouses, setWarehouses] = useState<Row[]>([])
  const [filters, setFilters] = useState({ product_id: '', warehouse_id: '', start: '', end: '' })
  const [offset, setOffset] = useState(0)
  const [limit, setLimit] = useState(500)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const q = new URLSearchParams()
      Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
      q.set('limit', String(limit))
      q.set('offset', String(offset))
      const r = await get<LedgerResponse>(`/ledger?${q}`)
      setRows(r.rows)
      setTotal(r.total)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [filters, limit, offset])

  useEffect(() => {
    void get<Row[]>('/products').then(setProducts)
    void get<Row[]>('/warehouses').then(setWarehouses)
  }, [])
  useEffect(() => { void load() }, [load])

  const patch = (p: Partial<typeof filters>) => {
    setFilters({ ...filters, ...p })
    setOffset(0)
  }

  if (error) return <ErrorBox message={error} />

  const page = Math.floor(offset / limit) + 1
  const pages = Math.max(1, Math.ceil(total / limit))
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + rows.length, total)

  return (
    <>
      <PageHeader
        title="库存流水"
        desc="所有入库、出库、调拨的流水台账（只读）；数量按单据发生顺序累计。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400">每页</span>
            <select
              className="input w-auto"
              value={limit}
              onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0) }}
            >
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} 条</option>)}
            </select>
          </div>
        }
      />

      <div className="card mb-4 flex flex-wrap gap-3 p-3">
        <select className="input w-auto" value={filters.product_id} onChange={(e) => patch({ product_id: e.target.value })}>
          <option value="">全部产品</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input w-auto" value={filters.warehouse_id} onChange={(e) => patch({ warehouse_id: e.target.value })}>
          <option value="">全部仓库</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <input className="input w-auto" type="date" value={filters.start} onChange={(e) => patch({ start: e.target.value })} />
        <input className="input w-auto" type="date" value={filters.end} onChange={(e) => patch({ end: e.target.value })} />
        <button className="btn-ghost" onClick={() => { setFilters({ product_id: '', warehouse_id: '', start: '', end: '' }); setOffset(0) }}>重置</button>
        <span className="ml-auto self-center text-xs text-slate-400">共 {num(total)} 条流水</span>
      </div>

      {loading ? <Loading /> : (
        <>
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            empty="当前筛选条件下没有库存流水"
            columns={[
              { key: 'date', title: '日期', render: (r) => r.occur_date },
              { key: 'product', title: '产品', render: (r) => r.product_name ?? '—' },
              { key: 'wh', title: '仓库', render: (r) => r.warehouse_name ?? '—' },
              { key: 'type', title: '类型', render: (r) => LEDGER_LABEL[r.txn_type] ?? r.txn_type },
              { key: 'qty', title: '变动数量', align: 'right', render: (r) => <span className={Number(r.quantity) < 0 ? 'text-red-600' : 'text-emerald-600'}>{Number(r.quantity) > 0 ? '+' : ''}{num(r.quantity)} {r.unit ?? ''}</span> },
              { key: 'balance', title: '结存', align: 'right', render: (r) => num(r.balance_after) },
              { key: 'ref', title: '来源单据', render: (r) => `${r.ref_doc_type}#${r.ref_doc_id}` },
              { key: 'remark', title: '备注', render: (r) => r.remark ?? '' },
            ]}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>第 {from}–{to} 条，共 {num(total)} 条 · 第 {page}/{pages} 页</span>
            <div className="flex items-center gap-2">
              <button className="btn-ghost !py-1" disabled={offset <= 0} onClick={() => setOffset(Math.max(0, offset - limit))}>上一页</button>
              <button className="btn-ghost !py-1" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>下一页</button>
            </div>
          </div>
        </>
      )}
    </>
  )
}
