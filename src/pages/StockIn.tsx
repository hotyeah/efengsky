import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Pencil, Lock, Download, Printer, Settings } from 'lucide-react'
import dayjs from 'dayjs'
import { get, post, put, del } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num, SOURCE_LABEL } from '../lib/format'
import {
  buildStockInPrintDoc,
  DEFAULT_PRINT_CONFIG,
  normalizePrintConfig,
  type PrintConfig,
} from '../lib/print'
import { useDocPrint } from '../components/DocPrint'
import DocHoverCard, { type HoverItem } from '../components/DocHoverCard'
import { PrintSettingsModal } from '../components/PrintSettingsModal'
import { Badge, DataTable, Field, Modal, PageHeader, type Column } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import { Pager } from '../components/Pager'
import { fetchInDetail, invalidateInDetail } from '../lib/docDetail'
import { useAuth } from '../lib/auth'

const PAGE_SIZE = 50

type Row = Record<string, any>
interface Item {
  id?: number
  product_id: number
  warehouse_id?: number
  quantity: number
  unit_price_yuan: number
  remark?: string
  paid_amount?: number
  paid_quantity?: number
}

function toHoverItems(d: Row, products: Row[]): HoverItem[] {
  const productMap = new Map<number, Row>()
  for (const p of products) productMap.set(Number(p.id), p)
  return (d.items ?? []).map((it: Row) => {
    const p = productMap.get(Number(it.product_id))
    return {
      item_id: Number(it.id),
      product_name: String(p?.name ?? `产品#${Number(it.product_id)}`),
      quantity: Number(it.quantity),
      unit: p?.unit ? String(p.unit) : undefined,
      unit_price: Number(it.unit_price ?? 0),
      amount: Number(it.amount ?? 0),
      remark: it.remark ? String(it.remark) : undefined,
    }
  })
}

export default function StockIn() {
  const { perms } = useAuth()
  const [searchParams] = useSearchParams()
  const [rows, setRows] = useState<Row[]>([])
  const [products, setProducts] = useState<Row[]>([])
  const [warehouses, setWarehouses] = useState<Row[]>([])
  const [partners, setPartners] = useState<Row[]>([])
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [filters, setFilters] = useState({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })
  const [form, setForm] = useState<Record<string, any>>({})
  const [items, setItems] = useState<Item[]>([{ product_id: 0, quantity: 1, unit_price_yuan: 0 }])
  const [linked, setLinked] = useState(false)
  const [hasPayments, setHasPayments] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const reqSeq = useRef(0)
  const autoOpenedRef = useRef<string | null>(null)
  const [printConfig, setPrintConfig] = useState<PrintConfig>(DEFAULT_PRINT_CONFIG)
  const [printSettingsOpen, setPrintSettingsOpen] = useState(false)
  const { print: printDoc, printNode } = useDocPrint(printConfig)

  const load = useCallback(async () => {
    invalidateInDetail()
    setLoading(true)
    const seq = ++reqSeq.current
    try {
      const q = new URLSearchParams()
      Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
      const focusDoc = searchParams.get('doc')
      if (!focusDoc) {
        q.set('limit', String(PAGE_SIZE))
        q.set('offset', String(offset))
      }
      const r = await get<Row[] | { rows: Row[]; total: number }>(`/stock-ins?${q}`)
      if (seq !== reqSeq.current) return
      if (Array.isArray(r)) {
        setRows(r)
        setTotal(r.length)
      } else {
        setRows(r.rows)
        setTotal(r.total)
      }
    } catch (e) {
      if (seq === reqSeq.current) setError((e as Error).message)
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }, [filters, offset, searchParams])

  useEffect(() => { setOffset(0) }, [filters])
  useEffect(() => {
    void load()
    void get<Row[]>('/products').then(setProducts)
    void get<Row[]>('/warehouses').then(setWarehouses)
    void get<Row[]>('/partners').then(setPartners)
  }, [load])

  useEffect(() => {
    void get<Partial<PrintConfig>>('/print-settings')
      .then((cfg) => setPrintConfig(normalizePrintConfig(cfg)))
      .catch(() => {})
  }, [])

  const openNew = () => {
    setForm({ occur_date: dayjs().format('YYYY-MM-DD'), source_type: 'purchase', warehouse_id: 0, partner_id: '', remark: '' })
    setItems([{ product_id: 0, quantity: 1, unit_price_yuan: 0, warehouse_id: 0 }])
    setEditing(null)
    setLinked(false)
    setHasPayments(false)
    setError('')
    setOpen(true)
  }

  const openEdit = async (row: Row) => {
    if (!perms.update) return
    try {
      const d = await fetchInDetail(Number(row.id))
      const payments = (d.payments ?? []) as Row[]
      const paid = new Map<number, { amount: number; quantity: number }>()
      for (const p of payments) {
        const id = Number(p.stock_in_item_id)
        if (!id) continue
        const cur = paid.get(id) ?? { amount: 0, quantity: 0 }
        cur.amount += Number(p.amount ?? 0)
        cur.quantity += Number(p.quantity ?? 0)
        paid.set(id, cur)
      }
      setForm({
        doc_no: d.doc_no,
        occur_date: d.occur_date,
        source_type: d.source_type,
        warehouse_id: d.warehouse_id,
        partner_id: d.partner_id ?? '',
        remark: d.remark ?? '',
      })
      setItems((d.items ?? []).map((it: Row) => {
        const p = paid.get(Number(it.id))
        return {
          id: Number(it.id),
          product_id: Number(it.product_id),
          warehouse_id: Number(it.warehouse_id ?? d.warehouse_id ?? 0),
          quantity: Number(it.quantity),
          unit_price_yuan: Number(it.unit_price) / 100,
          remark: it.remark ?? '',
          paid_amount: p?.amount ?? 0,
          paid_quantity: p?.quantity ?? 0,
        }
      }))
      setLinked(!!d.linked_out_id)
      setHasPayments(payments.length > 0)
      setEditing(Number(row.id))
      setError('')
      setOpen(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // 从应付查询等页面跳转过来时，自动打开指定入库单的编辑弹窗（每个 doc 只触发一次）
  useEffect(() => {
    const doc = searchParams.get('doc')
    if (!doc || !perms.update) { autoOpenedRef.current = null; return }
    if (autoOpenedRef.current === doc || rows.length === 0) return
    const row = rows.find((r) => r.doc_no === doc)
    if (row) {
      autoOpenedRef.current = doc
      void openEdit(row)
    }
  }, [searchParams, rows])

  const save = async () => {
    if (items.some((it) => !it.product_id || Number(it.quantity) <= 0)) {
      setError('请为每条明细选择产品并填写数量')
      return
    }
    if (items.some((it) => !Number(it.warehouse_id))) {
      setError('请为每条明细选择入库仓库')
      return
    }
    for (const it of items) {
      if (!it.id || !it.paid_amount) continue
      const amount = Math.round(Number(it.quantity) * Number(it.unit_price_yuan) * 100)
      if (amount < Number(it.paid_amount)) { setError('已付款明细的金额不能小于已付金额'); return }
      if (Number(it.quantity) < Number(it.paid_quantity ?? 0)) { setError('已付款明细的数量不能小于已付数量'); return }
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        warehouse_id: Number(items[0]?.warehouse_id ?? 0),
        partner_id: form.partner_id ? Number(form.partner_id) : null,
        items: items.map((it) => ({
          ...(it.id ? { id: it.id } : {}),
          product_id: Number(it.product_id),
          warehouse_id: Number(it.warehouse_id),
          quantity: Number(it.quantity),
          unit_price: Math.round(Number(it.unit_price_yuan) * 100),
          remark: it.remark,
        })),
      }
      if (editing !== null) await put(`/stock-ins/${editing}`, payload)
      else await post('/stock-ins', payload)
      setOpen(false)
      toast.success(editing !== null ? '入库单已更新，库存已同步' : '入库单已保存，库存已增加')
      await load()
    } catch (e) { setError((e as Error).message) } finally { setSaving(false) }
  }

  const remove = async (row: Row) => {
    const ok = await confirm({
      title: '删除入库单',
      message: '删除入库单将同时冲销对应库存，确定删除吗？',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/stock-ins/${row.id}`)
      toast.success('入库单已删除，库存已冲销')
      await load()
      setError('')
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const doExport = async () => {
    await exportXlsx(
      `入库单_${dayjs().format('YYYYMMDD')}.xlsx`,
      [
        { header: '单号', key: '单号', width: 16 },
        { header: '日期', key: '日期' },
        { header: '来源', key: '来源' },
        { header: '入库仓', key: '入库仓' },
        { header: '供应商', key: '供应商' },
        { header: '数量', key: '数量' },
        { header: '金额(元)', key: '金额(元)', width: 14 },
        { header: '备注', key: '备注' },
      ],
      rows.map((r) => ({
        '单号': r.doc_no,
        '日期': r.occur_date,
        '来源': SOURCE_LABEL[r.source_type] ?? r.source_type,
        '入库仓': r.warehouse_name ?? '',
        '供应商': r.partner_name ?? '',
        '数量': Number(r.total_quantity),
        '金额(元)': Number(r.total_amount) / 100,
        '备注': r.remark ?? '',
      })),
    )
  }

  const isPaidLine = (it: Item) => Number(it.paid_amount ?? 0) > 0 || Number(it.paid_quantity ?? 0) > 0
  const productLines = items.filter((it) => Number(it.product_id) > 0)
  const lineWarehouseIds = [...new Set(productLines.map((it) => Number(it.warehouse_id ?? 0)))]
  const allSameWarehouse = productLines.length > 0 && lineWarehouseIds.length === 1 && lineWarehouseIds[0] > 0
  const mixedWarehouseNames = !allSameWarehouse && productLines.length > 0
    ? lineWarehouseIds
        .map((id) => warehouses.find((w) => Number(w.id) === id)?.name ?? (id ? `仓库#${id}` : '未选'))
        .join('、')
    : ''
  const allLinesPaid = productLines.length > 0 && productLines.every(isPaidLine)
  // 调拨入库单的入库仓由「仓库调拨」页面统一维护，这里不允许逐行改仓
  const lineWarehouseLocked = (it: Item) => isPaidLine(it) || linked
  // 底部按钮：把全部（未付款）明细的入库仓设为同一仓库
  const applyAllWarehouse = (wid: number) => {
    if (linked) return
    setItems(items.map((it) => (isPaidLine(it) ? it : { ...it, warehouse_id: wid })))
    setError('')
  }

  // 选中产品后显示仓库标签，点击即可设置该行入库仓
  const renderWarehouseHint = (it: Item, idx: number) => {
    if (!it.product_id) return null
    const locked = lineWarehouseLocked(it)
    const selectedId = Number(it.warehouse_id ?? 0)
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2 text-xs">
        <span className="text-slate-500">入库仓：</span>
        {warehouses.map((w) => {
          const active = Number(w.id) === selectedId
          return (
            <button
              key={w.id}
              type="button"
              disabled={locked}
              onClick={() => {
                if (locked) return
                const a = [...items]
                a[idx] = { ...a[idx], warehouse_id: Number(w.id) }
                setItems(a)
              }}
              className={
                active
                  ? 'rounded-full border border-emerald-600 bg-emerald-600 px-2 py-0.5 font-medium text-white'
                  : 'rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50'
              }
              title={
                linked ? '调拨入库单请在「仓库调拨」页面修改入库仓'
                  : isPaidLine(it) ? '已付款明细不能修改入库仓库'
                    : active ? '当前该行入库仓' : `点击设置入库到${w.name}`
              }
            >
              {w.name}
            </button>
          )
        })}
        {!selectedId && <span className="text-slate-500">请选择该行入库仓（点上方仓库标签或下方按钮）</span>}
      </div>
    )
  }

  const handlePrint = () => {
    const doc = buildStockInPrintDoc({
      form, items, products, warehouses, partners, isNew: editing === null,
    })
    if (doc.items.length === 0) {
      setError('请先为至少一条明细选择产品并填写数量')
      return
    }
    setError('')
    printDoc(doc)
  }

  const cols: Column<Row>[] = [
    {
      key: 'doc',
      title: '单号',
      render: (r) => (
        <DocHoverCard
          docNo={String(r.doc_no)}
          load={() => fetchInDetail(Number(r.id)).then((d) => toHoverItems(d, products))}
          onOpen={() => { if (perms.update) void openEdit(r) }}
          kindLabel="入库明细"
          variant="document"
          hint={perms.update ? '悬停看明细，双击修改' : '悬停看明细'}
          width={380}
        />
      ),
    },
    { key: 'date', title: '日期', render: (r) => r.occur_date },
    { key: 'type', title: '来源', render: (r) => <Badge tone="green">{SOURCE_LABEL[r.source_type] ?? r.source_type}</Badge> },
    { key: 'wh', title: '入库仓', render: (r) => r.warehouse_name },
    { key: 'partner', title: '供应商', render: (r) => r.partner_name ?? '—' },
    { key: 'qty', title: '数量', align: 'right', render: (r) => num(r.total_quantity) },
    { key: 'amount', title: '金额(元)', align: 'right', render: (r) => money(r.total_amount) },
    { key: 'remark', title: '备注', render: (r) => r.remark ?? '' },
    ...(perms.update || perms.delete
      ? [{
          key: 'a',
          title: '操作',
          align: 'right' as const,
          render: (r: Row) => (
            <div className="flex justify-end gap-1">
              {perms.update && (
                <button className="btn-ghost !px-2 !py-1" title="修改" onClick={() => void openEdit(r)}><Pencil size={14} /></button>
              )}
              {perms.delete && (
                <button
                  className="btn-danger !px-2 !py-1 disabled:cursor-not-allowed disabled:opacity-40"
                  title={r.source_type === 'transfer_in' ? '调拨入库单请到「仓库调拨」页面删除' : '删除'}
                  disabled={r.source_type === 'transfer_in'}
                  onClick={() => void remove(r)}
                ><Trash2 size={14} /></button>
              )}
            </div>
          ),
        }]
      : []),
  ]

  const totalQty = items.reduce((s, it) => s + Number(it.quantity ?? 0), 0)
  const totalAmount = items.reduce((s, it) => s + Number(it.quantity ?? 0) * Number(it.unit_price_yuan ?? 0), 0)
  const lockedHeader = hasPayments

  return (
    <>
      <PageHeader
        title="入库单"
        desc={`采购入库、期初入库、调拨入库与退货入库${perms.update ? '；双击记录行可修改' : ''}。`}
        actions={
          <>
            <button className="btn-ghost" onClick={() => void doExport()}>
              <Download size={15} /> 导出 Excel
            </button>
            {perms.update && (
              <button className="btn-ghost" onClick={() => setPrintSettingsOpen(true)}>
                <Settings size={15} /> 打印设置
              </button>
            )}
            {perms.create && (
              <button className="btn-primary" onClick={openNew}><Plus size={15} /> 新增入库单</button>
            )}
          </>
        }
      />
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">入库起</span>
          <input className="input w-auto" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </label>
        <label>
          <span className="label">入库止</span>
          <input className="input w-auto" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </label>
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
          <select className="input w-auto min-w-[130px]" value={filters.warehouse_id} onChange={(e) => setFilters({ ...filters, warehouse_id: e.target.value })}>
            <option value="">全部仓库</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <button className="btn-ghost" onClick={() => setFilters({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })}>重置</button>
        <span className="ml-auto text-xs text-slate-400">共 {rows.length} 条</span>
      </div>

      {error && !open && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        onRowDoubleClick={perms.update ? (r) => void openEdit(r) : undefined}
        doubleClickHint="双击修改入库单"
      />
      {!searchParams.get('doc') && <Pager total={total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}

      <Modal open={open} title={editing !== null ? `修改入库单 ${form.doc_no ?? ''}` : '新增入库单'} onClose={() => setOpen(false)}>
        {linked && (
          <div className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-700">该单据为仓库调拨的入库联，保存时会同步更新对应的调拨出库单与两侧库存；入库仓请在「仓库调拨」页面修改。</div>
        )}
        {hasPayments && (
          <div className="mb-4 flex items-start gap-2 rounded-lg bg-brand-50 p-3 text-xs text-brand-700">
            <Lock size={14} className="mt-0.5 shrink-0" />
            <span>该入库单已有付款：不能修改入库类型、供应商；已付款明细不能改产品、入库仓、不能删除；金额和数量只能调大，未付款明细仍可调整。</span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="日期 *"><input className="input" type="date" value={String(form.occur_date ?? '')} onChange={(e) => setForm({ ...form, occur_date: e.target.value })} /></Field>
          <Field label="入库类型">
            <select className="input" value={String(form.source_type ?? 'purchase')} disabled={linked || lockedHeader} onChange={(e) => setForm({ ...form, source_type: e.target.value })}>
              <option value="purchase">采购入库</option>
              <option value="opening">期初入库</option>
              <option value="return">退货入库</option>
              <option value="adjust">库存调整</option>
            </select>
          </Field>
          <Field label="供应商"><select className="input" value={String(form.partner_id ?? '')} disabled={lockedHeader} onChange={(e) => setForm({ ...form, partner_id: e.target.value })}><option value="">—</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700">明细行</span>
            <button className="btn-ghost !py-1" onClick={() => setItems([...items, { product_id: 0, quantity: 1, unit_price_yuan: 0, warehouse_id: 0 }])}><Plus size={14} /> 添加行</button>
          </div>
          <div className="space-y-2">
            {items.map((it, idx) => {
              const paid = Number(it.paid_amount ?? 0) > 0 || Number(it.paid_quantity ?? 0) > 0
              return (
                <div key={it.id ?? `new-${idx}`} className="rounded-lg bg-slate-50 p-2">
                  <div className="grid grid-cols-12 items-end gap-2">
                    <div className="col-span-12 sm:col-span-4">
                      <Field label="产品">
                        <select
                          className="input disabled:bg-slate-100 disabled:text-slate-500"
                          value={it.product_id}
                          disabled={paid}
                          onChange={(e) => { const a = [...items]; a[idx] = { ...it, product_id: Number(e.target.value), warehouse_id: 0 }; setItems(a) }}
                        >
                          <option value={0}>—</option>
                          {products.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.unit}）</option>)}
                        </select>
                      </Field>
                    </div>
                    <div className="col-span-4 sm:col-span-2"><Field label="数量"><input className="input" type="number" step="any" value={it.quantity} onChange={(e) => { const a = [...items]; a[idx] = { ...it, quantity: Number(e.target.value) }; setItems(a) }} /></Field></div>
                    <div className="col-span-4 sm:col-span-2"><Field label="单价(元)"><input className="input" type="number" step="any" value={it.unit_price_yuan} onChange={(e) => { const a = [...items]; a[idx] = { ...it, unit_price_yuan: Number(e.target.value) }; setItems(a) }} /></Field></div>
                    <div className="col-span-4 sm:col-span-2"><Field label="备注"><input className="input" value={it.remark ?? ''} onChange={(e) => { const a = [...items]; a[idx] = { ...it, remark: e.target.value }; setItems(a) }} /></Field></div>
                    <div className="col-span-12 sm:col-span-2">
                      <button
                        className="btn-danger !px-2 disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={paid}
                        title={paid ? '已付款明细不能删除' : '删除明细'}
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                      ><Trash2 size={14} /> 删除</button>
                    </div>
                  </div>
                  {paid && (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-[11px] text-brand-700">
                      <span>已付金额 ¥{money(Number(it.paid_amount ?? 0))}</span>
                      <span>已付数量 {num(it.paid_quantity ?? 0)}</span>
                      <span className="text-slate-400">金额、数量只能调大；产品、入库仓不可修改</span>
                    </div>
                  )}
                  {renderWarehouseHint(it, idx)}
                </div>
              )
            })}
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-x-6 gap-y-1 border-t border-slate-200 pt-2 text-sm">
            <span className="text-slate-500">数量合计：<span className="font-semibold tabular-nums text-slate-900">{num(totalQty)}</span></span>
            <span className="text-slate-500">金额合计(元)：<span className="font-semibold tabular-nums text-brand-600">¥{money(Math.round(totalAmount * 100))}</span></span>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-700">全部选同样的仓库</span>
            <span className="text-xs text-slate-500">点仓库可把全部明细设为同一入库仓；也可在每行单独选择</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {warehouses.map((w) => {
              const active = allSameWarehouse && Number(lineWarehouseIds[0]) === Number(w.id)
              const locked = productLines.length === 0 || allLinesPaid || linked
              return (
                <button
                  key={w.id}
                  type="button"
                  disabled={locked}
                  onClick={() => { if (locked) return; applyAllWarehouse(Number(w.id)) }}
                  className={
                    active
                      ? 'flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-sm text-white ring-2 ring-emerald-100 transition disabled:cursor-not-allowed disabled:opacity-60'
                      : 'flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:border-emerald-400 disabled:cursor-not-allowed disabled:opacity-60'
                  }
                  title={
                    linked ? '调拨入库单请在「仓库调拨」页面修改入库仓'
                      : productLines.length === 0 ? '请先选择商品'
                        : allLinesPaid ? '已付款明细不能修改入库仓库'
                          : `把全部明细的入库仓设为${w.name}`
                  }
                >
                  <span className="font-medium">{w.name}</span>
                </button>
              )
            })}
          </div>
          {productLines.length > 0 && !allSameWarehouse && (
            <p className="mt-2 text-xs text-amber-600">
              当前明细入库仓不同：{mixedWarehouseNames}；保存后库存将分别入库到对应仓库。
            </p>
          )}
          {productLines.length === 0 && <p className="mt-2 text-xs text-slate-400">尚未选择商品，请先选择商品再设置入库仓。</p>}
        </div>

        <Field label="备注" className="mt-4"><input className="input" value={String(form.remark ?? '')} onChange={(e) => setForm({ ...form, remark: e.target.value })} /></Field>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={handlePrint}><Printer size={14} /> 打印</button>
          <button className="btn-ghost" onClick={() => setOpen(false)} disabled={saving}>取消</button>
          <button className="btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : editing !== null ? '保存修改' : '保存'}
          </button>
        </div>
      </Modal>
      {perms.update && (
        <PrintSettingsModal
          open={printSettingsOpen}
          onClose={() => setPrintSettingsOpen(false)}
          onSaved={setPrintConfig}
        />
      )}
      {printNode}
      {dialog}
    </>
  )
}
