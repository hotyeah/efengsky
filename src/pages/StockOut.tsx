import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Download, Pencil, Lock, Printer, Settings } from 'lucide-react'
import dayjs from 'dayjs'
import { get, post, put, del } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { BIZ_LABEL, money, num } from '../lib/format'
import {
  buildStockOutPrintDoc,
  DEFAULT_PRINT_CONFIG,
  normalizePrintConfig,
  type PrintConfig,
} from '../lib/print'
import { useDocPrint } from '../components/DocPrint'
import DocHoverCard from '../components/DocHoverCard'
import { PrintSettingsModal } from '../components/PrintSettingsModal'
import { Badge, DataTable, Field, Modal, PageHeader, type Column } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import { Pager } from '../components/Pager'
import { fetchOutDetail, invalidateOutDetail, toOutHoverItems } from '../lib/docDetail'
import { useAuth } from '../lib/auth'

const PAGE_SIZE = 50

type Ref = Record<string, any>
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

export default function StockOut() {
  const { perms } = useAuth()
  const [searchParams] = useSearchParams()
  const [rows, setRows] = useState<Ref[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [partners, setPartners] = useState<Ref[]>([])
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [filters, setFilters] = useState({ partner_id: '', product_id: '', warehouse_id: '', start: '', end: '' })
  const [form, setForm] = useState<Record<string, any>>({})
  const [items, setItems] = useState<Item[]>([{ product_id: 0, quantity: 1, unit_price_yuan: 0 }])
  const [stockRows, setStockRows] = useState<Ref[]>([])
  const [hasPayments, setHasPayments] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const reqSeq = useRef(0)
  const autoOpenedRef = useRef<string | null>(null)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()
  const [printConfig, setPrintConfig] = useState<PrintConfig>(DEFAULT_PRINT_CONFIG)
  const [printSettingsOpen, setPrintSettingsOpen] = useState(false)
  const { print: printDoc, printNode } = useDocPrint(printConfig)

  // 打开弹窗时刷新各仓库存，用于「选择产品后提示哪个仓有货」
  useEffect(() => {
    if (!open) return
    void get<Ref[]>('/inventory').then(setStockRows).catch(() => {})
  }, [open])

  const stockByProduct = useMemo(() => {
    const map = new Map<number, Ref[]>()
    for (const r of stockRows) {
      const key = Number(r.product_id)
      const arr = map.get(key) ?? []
      arr.push(r)
      map.set(key, arr)
    }
    return map
  }, [stockRows])

  // 已选商品及本单总需求（同一商品多行时合并计算）
  const selectedIds = useMemo(
    () => [...new Set(items.filter((it) => Number(it.product_id) > 0).map((it) => Number(it.product_id)))],
    [items],
  )
  const needByProduct = useMemo(() => {
    const map = new Map<number, number>()
    for (const it of items) {
      const id = Number(it.product_id)
      if (id > 0) map.set(id, (map.get(id) ?? 0) + Number(it.quantity || 0))
    }
    return map
  }, [items])

  const qtyAt = (productId: number, warehouseId: number) => {
    const row = (stockByProduct.get(productId) ?? []).find((r) => Number(r.warehouse_id) === Number(warehouseId))
    return Number(row?.quantity ?? 0)
  }

  const load = useCallback(async () => {
    invalidateOutDetail()
    setLoading(true)
    const seq = ++reqSeq.current
    try {
      const q = new URLSearchParams()
      Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
      // 从其它页面带 ?doc= 跳转时取全量，确保目标单据能被定位并自动打开
      const focusDoc = searchParams.get('doc')
      if (!focusDoc) {
        q.set('limit', String(PAGE_SIZE))
        q.set('offset', String(offset))
      }
      const r = await get<Ref[] | { rows: Ref[]; total: number }>(`/stock-outs?${q}`)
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

  // 筛选变化时回到第一页
  useEffect(() => { setOffset(0) }, [filters])

  useEffect(() => {
    void load()
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
    void get<Ref[]>('/partners').then(setPartners)
  }, [load])

  useEffect(() => {
    void get<Partial<PrintConfig>>('/print-settings')
      .then((cfg) => setPrintConfig(normalizePrintConfig(cfg)))
      .catch(() => {})
  }, [])

  const openNew = () => {
    setForm({
      occur_date: dayjs().format('YYYY-MM-DD'),
      biz_type: 'sale',
      warehouse_id: 0, // 兼容字段：保存时取第一条明细的发货仓
      partner_id: '',
      remark: '',
    })
    setItems([{ product_id: 0, quantity: 1, unit_price_yuan: 0, warehouse_id: 0 }])
    setEditing(null)
    setHasPayments(false)
    setError('')
    setOpen(true)
  }

  const openEdit = async (row: Ref) => {
    if (!perms.update) return
    if (row.biz_type === 'transfer') {
      setError('调拨单据请到「仓库调拨」页面修改，否则另一侧库存不会同步')
      return
    }
    try {
      const d = await fetchOutDetail(Number(row.id))
      const payments = (d.payments ?? []) as Ref[]
      const paid = new Map<number, { amount: number; quantity: number }>()
      for (const p of payments) {
        const id = Number(p.stock_out_item_id)
        if (!id) continue
        const cur = paid.get(id) ?? { amount: 0, quantity: 0 }
        cur.amount += Number(p.amount ?? 0)
        cur.quantity += Number(p.quantity ?? 0)
        paid.set(id, cur)
      }
      setForm({
        doc_no: d.doc_no,
        occur_date: d.occur_date,
        biz_type: d.biz_type,
        warehouse_id: d.warehouse_id,
        dest_warehouse_id: d.dest_warehouse_id ?? '',
        partner_id: d.partner_id ?? '',
        receiver_id: d.receiver_id ?? '',
        remark: d.remark ?? '',
      })
      setItems((d.items ?? []).map((it: Ref) => {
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
      setHasPayments(payments.length > 0)
      setEditing(Number(row.id))
      setError('')
      setOpen(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // 从收款管理跳转过来时，自动打开指定出库单的编辑弹窗（每个 doc 只触发一次）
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
      setError('请为每条明细选择产品并填写数量');
      return
    }
    if (items.some((it) => !Number(it.warehouse_id))) {
      setError('请为每条明细选择发货仓库');
      return
    }
    for (const it of items) {
      if (!it.id || !it.paid_amount) continue
      const amount = Math.round(Number(it.quantity) * Number(it.unit_price_yuan) * 100)
      if (amount < Number(it.paid_amount)) { setError('已收款明细的金额不能小于已收金额'); return }
      if (Number(it.quantity) < Number(it.paid_quantity ?? 0)) { setError('已收款明细的数量不能小于已收数量'); return }
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        warehouse_id: Number(items[0]?.warehouse_id ?? 0),
        dest_warehouse_id: form.dest_warehouse_id ? Number(form.dest_warehouse_id) : null,
        partner_id: form.partner_id ? Number(form.partner_id) : null,
        receiver_id: form.receiver_id ? Number(form.receiver_id) : null,
        items: items.map((it) => ({
          ...(it.id ? { id: it.id } : {}),
          product_id: Number(it.product_id),
          warehouse_id: Number(it.warehouse_id),
          quantity: Number(it.quantity),
          unit_price: Math.round(Number(it.unit_price_yuan) * 100),
          remark: it.remark,
        })),
      }
      if (editing !== null) await put(`/stock-outs/${editing}`, payload)
      else await post('/stock-outs', payload)
      setOpen(false)
      toast.success(editing !== null ? '出库单已更新，库存已同步' : '出库单已保存，库存已扣减')
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: number) => {
    const ok = await confirm({
      title: '删除出库单',
      message: '删除单据将冲销对应库存，确定删除吗？',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/stock-outs/${id}`)
      toast.success('出库单已删除，库存已冲销')
      await load()
      setError('')
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const doExport = async () => {
    await exportXlsx(
      `出库单_${dayjs().format('YYYYMMDD')}.xlsx`,
      [
        { header: '单号', key: '单号', width: 16 },
        { header: '日期', key: '日期' },
        { header: '类型', key: '类型' },
        { header: '发货仓', key: '发货仓' },
        { header: '调入仓', key: '调入仓' },
        { header: '客户', key: '客户' },
        { header: '数量', key: '数量' },
        { header: '金额(元)', key: '金额(元)', width: 14 },
        { header: '已收(元)', key: '已收(元)', width: 14 },
        { header: '未收(元)', key: '未收(元)', width: 14 },
      ],
      rows.map((r) => ({
        '单号': r.doc_no,
        '日期': r.occur_date,
        '类型': BIZ_LABEL[r.biz_type] ?? r.biz_type,
        '发货仓': r.warehouse_name ?? '',
        '调入仓': r.dest_warehouse_name ?? '',
        '客户': r.partner_name ?? '',
        '数量': Number(r.total_quantity),
        '金额(元)': Number(r.total_amount) / 100,
        '已收(元)': Number(r.received_amount) / 100,
        '未收(元)': (Number(r.total_amount) - Number(r.received_amount)) / 100,
      })),
    )
  }

  const cols: Column<Ref>[] = [
    {
      key: 'doc',
      title: '单号',
      render: (r) => (
        <DocHoverCard
          docNo={String(r.doc_no)}
          load={() => fetchOutDetail(Number(r.id)).then((d) => toOutHoverItems(d, products))}
          onOpen={() => { if (perms.update) void openEdit(r) }}
          kindLabel="出库明细"
          variant="document"
          hint={perms.update ? '悬停看明细，双击修改' : '悬停看明细'}
          width={380}
        />
      ),
    },
    { key: 'date', title: '日期', render: (r) => r.occur_date },
    {
      key: 'type',
      title: '类型',
      render: (r) => (
        <Badge tone={r.biz_type === 'sale' ? 'blue' : r.biz_type === 'transfer' ? 'amber' : 'slate'}>
          {BIZ_LABEL[r.biz_type] ?? r.biz_type}
        </Badge>
      ),
    },
    { key: 'wh', title: '发货仓', render: (r) => r.warehouse_name },
    { key: 'dest', title: '调入仓', render: (r) => r.dest_warehouse_name ?? '—' },
    { key: 'partner', title: '客户', render: (r) => r.partner_name ?? '—' },
    { key: 'qty', title: '数量', align: 'right', render: (r) => num(r.total_quantity) },
    { key: 'amount', title: '金额(元)', align: 'right', render: (r) => money(r.total_amount) },
    { key: 'recv', title: '已收(元)', align: 'right', render: (r) => money(r.received_amount) },
    {
      key: 'balance',
      title: '未收(元)',
      align: 'right',
      render: (r) => <span className={Number(r.total_amount) - Number(r.received_amount) > 0 ? 'text-red-600' : ''}>{money(Number(r.total_amount) - Number(r.received_amount))}</span>,
    },
    ...(perms.update || perms.delete
      ? [{
          key: 'actions',
          title: '操作',
          align: 'right' as const,
          render: (r: Ref) => (
            <div className="flex justify-end gap-1">
              {perms.update && (
                <button
                  className="btn-ghost !px-2 !py-1 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() => void openEdit(r)}
                  disabled={r.biz_type === 'transfer'}
                  title={r.biz_type === 'transfer' ? '调拨单请在「仓库调拨」页面修改' : '修改'}
                ><Pencil size={14} /></button>
              )}
              {perms.delete && (
                <button
                  className="btn-danger !px-2 !py-1 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() => void remove(Number(r.id))}
                  disabled={r.biz_type === 'transfer' || Number(r.received_amount) > 0}
                  title={
                    r.biz_type === 'transfer' ? '调拨单请在「仓库调拨」页面删除'
                      : Number(r.received_amount) > 0 ? '已有收款的出库单不能删除，请先删除对应收款单'
                        : '删除'
                  }
                ><Trash2 size={14} /></button>
              )}
            </div>
          ),
        }]
      : []),
  ]

  // 选中产品后提示各仓库可用库存，点击仓库标签即可设置该行发货仓
  const renderStockHint = (it: Item, idx: number) => {
    if (!it.product_id) return null
    const product = products.find((p) => Number(p.id) === Number(it.product_id))
    const rows = stockByProduct.get(Number(it.product_id)) ?? []
    const inStock = rows
      .filter((r) => Number(r.quantity) > 0)
      .sort((a, b) => Number(b.quantity) - Number(a.quantity))
    const selectedId = Number(it.warehouse_id ?? 0)
    const current = rows.find((r) => Number(r.warehouse_id) === selectedId)
    const currentQty = Number(current?.quantity ?? 0)
    // 同一产品在同一仓库可能拆成多行，按「产品 + 仓库」合计需求量
    const need = items
      .filter((x) => Number(x.product_id) === Number(it.product_id)
        && (selectedId > 0 ? Number(x.warehouse_id) === selectedId : true))
      .reduce((sum, x) => sum + Number(x.quantity || 0), 0)
    const selectedWarehouse = warehouses.find((w) => Number(w.id) === selectedId)
    const short = selectedId > 0 && currentQty + 0.000000001 < need
    const paid = Number(it.paid_amount ?? 0) > 0 || Number(it.paid_quantity ?? 0) > 0
    return (
      <div className="col-span-12 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2 text-xs">
        <span className="text-slate-500">发货仓：</span>
        {inStock.length === 0 ? (
          <span className="font-medium text-red-600">所有仓库均无库存，无法出库</span>
        ) : (
          inStock.map((r) => {
            const active = Number(r.warehouse_id) === selectedId
            return (
              <button
                key={r.warehouse_id}
                type="button"
                disabled={paid}
                onClick={() => {
                  if (paid) return
                  const a = [...items]
                  a[idx] = { ...a[idx], warehouse_id: Number(r.warehouse_id) }
                  setItems(a)
                }}
                className={
                  active
                    ? 'rounded-full border border-emerald-600 bg-emerald-600 px-2 py-0.5 font-medium text-white'
                    : 'rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50'
                }
                title={paid ? '已收款明细不能修改发货仓库' : active ? '当前该行发货仓' : `点击设置为从${r.warehouse_name}发货`}
              >
                {r.warehouse_name} {num(r.quantity)} {product?.unit ?? ''}
              </button>
            )
          })
        )}
        {!selectedId ? (
          <span className="text-slate-500">请选择该行发货仓（点上方仓库标签或下方按钮）</span>
        ) : short ? (
          <span className="font-medium text-amber-600">
            {selectedWarehouse?.name ?? '所选仓库'}可用 {num(currentQty)}，该仓本单需 {num(need)}
          </span>
        ) : (
          <span className="text-slate-400">已选 {selectedWarehouse?.name ?? ''}，可用 {num(currentQty)}</span>
        )}
      </div>
    )
  }

  // 仓库对「当前所选全部商品」的满足情况，供发货仓选择提示
  const warehouseStatus = (warehouseId: number) => {
    if (selectedIds.length === 0) return { label: '待选商品', cls: 'border-slate-200 bg-white text-slate-400' }
    const enough = selectedIds.every(
      (id) => qtyAt(id, warehouseId) + 0.000000001 >= (needByProduct.get(id) ?? 0),
    )
    if (enough) return { label: '全部有货', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' }
    const allPositive = selectedIds.every((id) => qtyAt(id, warehouseId) > 0)
    const hasAny = selectedIds.some((id) => qtyAt(id, warehouseId) > 0)
    return allPositive || hasAny
      ? { label: allPositive ? '有货但不足' : '部分有货', cls: 'border-amber-200 bg-amber-50 text-amber-700' }
      : { label: '无货', cls: 'border-slate-200 bg-white text-slate-400' }
  }

  const totalQty = items.reduce((s, it) => s + Number(it.quantity ?? 0), 0)
  const totalAmount = items.reduce((s, it) => s + Number(it.quantity ?? 0) * Number(it.unit_price_yuan ?? 0), 0)

  // 明细行仓库：全部同仓 / 混合仓库，供底部一键同仓与提示使用
  const productLines = items.filter((it) => Number(it.product_id) > 0)
  const lineWarehouseIds = [...new Set(productLines.map((it) => Number(it.warehouse_id ?? 0)))]
  const allSameWarehouse = productLines.length > 0 && lineWarehouseIds.length === 1 && lineWarehouseIds[0] > 0
  const mixedWarehouseNames = !allSameWarehouse && productLines.length > 0
    ? lineWarehouseIds
        .map((id) => warehouses.find((w) => Number(w.id) === id)?.name ?? (id ? `仓库#${id}` : '未选'))
        .join('、')
    : ''
  const isPaidLine = (it: Item) => Number(it.paid_amount ?? 0) > 0 || Number(it.paid_quantity ?? 0) > 0
  const allLinesPaid = productLines.length > 0 && productLines.every(isPaidLine)
  // 底部按钮：把全部（未收款）明细的发货仓设为同一仓库
  const applyAllWarehouse = (wid: number) => {
    setItems(items.map((it) => (isPaidLine(it) ? it : { ...it, warehouse_id: wid })))
    setError('')
  }

  const handlePrint = () => {
    const doc = buildStockOutPrintDoc({
      form, items, products, warehouses, partners, isNew: editing === null,
    })
    if (doc.items.length === 0) {
      setError('请先为至少一条明细选择产品并填写数量')
      return
    }
    setError('')
    printDoc(doc)
  }

  return (
    <>
      <PageHeader
        title="出库单"
        desc={`销售出库与赠送${perms.update ? '；双击记录行可修改' : ''}。调拨单据请到「仓库调拨」页面维护，以保证两侧库存同步。`}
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
              <button className="btn-primary" onClick={openNew}>
                <Plus size={15} /> 新增出库单
              </button>
            )}
          </>
        }
      />
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <label>
          <span className="label">出库起</span>
          <input className="input w-auto" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </label>
        <label>
          <span className="label">出库止</span>
          <input className="input w-auto" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </label>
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
          <span className="label">发货仓库</span>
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
        doubleClickHint="双击修改出库单"
      />
      {!searchParams.get('doc') && <Pager total={total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}

      <Modal open={open} title={editing !== null ? `修改出库单 ${form.doc_no ?? ''}` : '新增出库单'} onClose={() => setOpen(false)}>
        {hasPayments && (
          <div className="mb-4 flex items-start gap-2 rounded-lg bg-brand-50 p-3 text-xs text-brand-700">
            <Lock size={14} className="mt-0.5 shrink-0" />
            <span>该出库单已有收款：不能修改业务类型、客户；已收款明细不能改产品、发货仓、不能删除；金额和数量只能调大，未收款明细仍可调整。</span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="日期 *">
            <input className="input" type="date" value={String(form.occur_date ?? '')} onChange={(e) => setForm({ ...form, occur_date: e.target.value })} />
          </Field>
          <Field label="业务类型">
            <select className="input" value={String(form.biz_type ?? 'sale')} disabled={editing !== null || hasPayments} onChange={(e) => setForm({ ...form, biz_type: e.target.value })}>
              <option value="sale">销售出库</option>
              <option value="gift">赠送/不收款</option>
            </select>
          </Field>
          <Field label="客户">
            <select className="input" value={String(form.partner_id ?? '')} disabled={hasPayments} onChange={(e) => setForm({ ...form, partner_id: e.target.value })}>
              <option value="">—</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700">明细行</span>
            <button className="btn-ghost !py-1" onClick={() => setItems([...items, { product_id: 0, quantity: 1, unit_price_yuan: 0, warehouse_id: 0 }])}>
              <Plus size={14} /> 添加行
            </button>
          </div>
          <div className="space-y-2">
            {items.map((it, idx) => {
              const paid = Number(it.paid_amount ?? 0) > 0 || Number(it.paid_quantity ?? 0) > 0
              return (
              <div key={it.id ?? `new-${idx}`} className="grid grid-cols-12 items-end gap-2 rounded-lg bg-slate-50 p-2">
                <div className="col-span-4">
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
                <div className="col-span-2">
                  <Field label="数量">
                    <input className="input" type="number" step="any" value={it.quantity} onChange={(e) => { const a = [...items]; a[idx] = { ...it, quantity: Number(e.target.value) }; setItems(a) }} />
                  </Field>
                </div>
                <div className="col-span-2">
                  <Field label="单价(元)">
                    <input className="input" type="number" step="any" value={it.unit_price_yuan} onChange={(e) => { const a = [...items]; a[idx] = { ...it, unit_price_yuan: Number(e.target.value) }; setItems(a) }} />
                  </Field>
                </div>
                <div className="col-span-3">
                  <Field label="备注">
                    <input className="input" value={it.remark ?? ''} onChange={(e) => { const a = [...items]; a[idx] = { ...it, remark: e.target.value }; setItems(a) }} />
                  </Field>
                </div>
                <div className="col-span-1">
                  <button
                    className="btn-danger !px-2 disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={paid}
                    title={paid ? '已收款明细不能删除' : '删除明细'}
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
                  ><Trash2 size={14} /></button>
                </div>
                {paid && (
                  <div className="col-span-12 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-[11px] text-brand-700">
                    <span>已收金额 ¥{money(Number(it.paid_amount ?? 0))}</span>
                    <span>已收数量 {num(it.paid_quantity ?? 0)}</span>
                    <span className="text-slate-400">金额、数量只能调大；产品不可修改</span>
                  </div>
                )}
                {renderStockHint(it, idx)}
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
            <span className="text-xs text-slate-500">点仓库可把全部明细设为同一发货仓；也可在每行单独选择</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {warehouses.map((w) => {
              const active = allSameWarehouse && Number(lineWarehouseIds[0]) === Number(w.id)
              const st = warehouseStatus(Number(w.id))
              const locked = productLines.length === 0 || allLinesPaid
              return (
                <button
                  key={w.id}
                  type="button"
                  disabled={locked}
                  onClick={() => { if (locked) return; applyAllWarehouse(Number(w.id)) }}
                  className={
                    active
                      ? 'flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-sm text-white ring-2 ring-emerald-100 transition disabled:cursor-not-allowed disabled:opacity-60'
                      : `flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition hover:border-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 ${st.cls}`
                  }
                  title={
                    locked
                      ? (productLines.length === 0 ? '请先选择商品' : '已收款明细不能修改发货仓库')
                      : `把全部明细的发货仓设为${w.name}`
                  }
                >
                  <span className="font-medium">{w.name}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${active ? 'bg-white/20 text-white' : st.cls}`}>{st.label}</span>
                </button>
              )
            })}
          </div>
          {productLines.length > 0 && !allSameWarehouse && (
            <p className="mt-2 text-xs text-amber-600">
              当前明细发货仓不同：{mixedWarehouseNames}；保存后库存将分别从对应仓库扣减。
            </p>
          )}
          {selectedIds.length === 0 && <p className="mt-2 text-xs text-slate-400">尚未选择商品，暂时无法判断哪个仓库有货。</p>}
        </div>

        <Field label="备注" className="mt-4">
          <input className="input" value={String(form.remark ?? '')} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
        </Field>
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
