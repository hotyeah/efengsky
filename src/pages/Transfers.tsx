import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Plus, Trash2, Pencil } from 'lucide-react'
import dayjs from 'dayjs'
import { get, post, put, del } from '../lib/api'
import { num } from '../lib/format'
import { DataTable, Field, Modal, PageHeader, type Column } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import { Pager } from '../components/Pager'
import { useAuth } from '../lib/auth'

const PAGE_SIZE = 50
type Ref = Record<string, any>

export default function Transfers() {
  const { perms } = useAuth()
  const [rows, setRows] = useState<Ref[]>([])
  const [products, setProducts] = useState<Ref[]>([])
  const [warehouses, setWarehouses] = useState<Ref[]>([])
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [form, setForm] = useState<Record<string, any>>({})
  const [items, setItems] = useState<{ product_id: number; quantity: number }[]>([{ product_id: 0, quantity: 1 }])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const reqSeq = useRef(0)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()

  const load = useCallback(async () => {
    setLoading(true)
    const seq = ++reqSeq.current
    try {
      const r = await get<Ref[] | { rows: Ref[]; total: number }>(
        `/stock-outs?biz_type=transfer&limit=${PAGE_SIZE}&offset=${offset}`,
      )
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
  }, [offset])
  useEffect(() => {
    void load()
    void get<Ref[]>('/products').then(setProducts)
    void get<Ref[]>('/warehouses').then(setWarehouses)
  }, [load])

  const openNew = () => {
    setForm({ occur_date: dayjs().format('YYYY-MM-DD'), from_warehouse_id: Number(warehouses[0]?.id ?? 0), to_warehouse_id: Number(warehouses[1]?.id ?? warehouses[0]?.id ?? 0), remark: '' })
    setItems([{ product_id: 0, quantity: 1 }])
    setEditing(null)
    setError('')
    setOpen(true)
  }

  const openEdit = async (row: Ref) => {
    if (!perms.update) return
    try {
      const d = await get<Ref>(`/transfers/${row.id}`)
      setForm({
        doc_no: d.doc_no,
        occur_date: d.occur_date,
        from_warehouse_id: Number(d.warehouse_id),
        to_warehouse_id: d.dest_warehouse_id ?? '',
        remark: d.remark ?? '',
      })
      setItems((d.items ?? []).map((it: Ref) => ({
        product_id: Number(it.product_id),
        quantity: Number(it.quantity),
      })))
      setEditing(Number(row.id))
      setError('')
      setOpen(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const save = async () => {
    if (!form.occur_date) { setError('请选择日期'); return }
    if (!Number(form.from_warehouse_id) || !Number(form.to_warehouse_id)) { setError('请选择调出仓与调入仓'); return }
    if (Number(form.from_warehouse_id) === Number(form.to_warehouse_id)) { setError('调出仓与调入仓不能相同'); return }
    if (!items.length || items.some((i) => !i.product_id || Number(i.quantity) <= 0)) {
      setError('请为每条明细选择产品并填写大于 0 的数量')
      return
    }
    setSaving(true)
    try {
      const payload = {
        occur_date: form.occur_date,
        from_warehouse_id: Number(form.from_warehouse_id),
        to_warehouse_id: Number(form.to_warehouse_id),
        remark: form.remark,
        items: items.map((i) => ({ product_id: Number(i.product_id), quantity: Number(i.quantity) })),
      }
      if (editing !== null) await put(`/transfers/${editing}`, payload)
      else await post('/transfers', payload)
      setOpen(false)
      toast.success(editing !== null ? '调拨单已更新，两侧库存已同步' : '调拨单已保存，两侧库存已同步')
      await load()
    } catch (e) { setError((e as Error).message) } finally { setSaving(false) }
  }

  const remove = async (id: number) => {
    const ok = await confirm({
      title: '删除调拨单',
      message: '删除调拨单将同时冲销两侧库存，确定删除吗？',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/transfers/${id}`)
      toast.success('调拨单已删除，两侧库存已冲销')
      await load()
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const cols: Column<Ref>[] = [
    { key: 'doc', title: '单号', render: (r) => <span className="font-mono text-xs">{r.doc_no}</span> },
    { key: 'date', title: '日期', render: (r) => r.occur_date },
    { key: 'from', title: '调出仓', render: (r) => r.warehouse_name },
    { key: 'arrow', title: '', align: 'center', render: () => <ArrowRight size={14} className="inline text-slate-400" /> },
    { key: 'to', title: '调入仓', render: (r) => r.dest_warehouse_name ?? '—' },
    { key: 'qty', title: '数量', align: 'right', render: (r) => num(r.total_quantity) },
    { key: 'remark', title: '备注', render: (r) => r.remark ?? '' },
    ...(perms.update || perms.delete
      ? [{
          key: 'a',
          title: '操作',
          align: 'right' as const,
          render: (r: Ref) => (
            <div className="flex justify-end gap-1">
              {perms.update && (
                <button className="btn-ghost !px-2 !py-1" title="修改" onClick={() => void openEdit(r)}><Pencil size={14} /></button>
              )}
              {perms.delete && (
                <button className="btn-danger !px-2 !py-1" title="删除" onClick={() => void remove(Number(r.id))}><Trash2 size={14} /></button>
              )}
            </div>
          ),
        }]
      : []),
  ]

  return (
    <>
      <PageHeader
        title="仓库调拨"
        desc={`调出仓减少、调入仓增加${perms.update ? '；双击记录行可修改' : ''}，自动同步两侧库存。`}
        actions={perms.create ? <button className="btn-primary" onClick={openNew}><Plus size={15} /> 新增调拨</button> : undefined}
      />
      {error && !open && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        onRowDoubleClick={perms.update ? (r) => void openEdit(r) : undefined}
        doubleClickHint="双击修改调拨单"
      />
      <Pager total={total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />

      <Modal open={open} title={editing !== null ? `修改仓库调拨 ${form.doc_no ?? ''}` : '新增仓库调拨'} onClose={() => setOpen(false)} width="max-w-2xl">
        <div className="grid grid-cols-3 gap-4">
          <Field label="日期 *"><input className="input" type="date" value={String(form.occur_date ?? '')} onChange={(e) => setForm({ ...form, occur_date: e.target.value })} /></Field>
          <Field label="调出仓 *"><select className="input" value={String(form.from_warehouse_id ?? '')} onChange={(e) => setForm({ ...form, from_warehouse_id: e.target.value })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="调入仓 *"><select className="input" value={String(form.to_warehouse_id ?? '')} onChange={(e) => setForm({ ...form, to_warehouse_id: e.target.value })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold text-slate-700">调拨明细</span><button className="btn-ghost !py-1" onClick={() => setItems([...items, { product_id: 0, quantity: 1 }])}><Plus size={14} /> 添加行</button></div>
          {items.map((it, idx) => (
            <div key={idx} className="mb-2 grid grid-cols-12 items-end gap-2 rounded-lg bg-slate-50 p-2">
              <div className="col-span-7"><Field label="产品"><select className="input" value={it.product_id} onChange={(e) => { const a = [...items]; a[idx] = { ...it, product_id: Number(e.target.value) }; setItems(a) }}><option value={0}>—</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></div>
              <div className="col-span-4"><Field label="数量"><input className="input" type="number" step="any" value={it.quantity} onChange={(e) => { const a = [...items]; a[idx] = { ...it, quantity: Number(e.target.value) }; setItems(a) }} /></Field></div>
              <div className="col-span-1"><button className="btn-danger !px-2" onClick={() => setItems(items.filter((_, i) => i !== idx))}><Trash2 size={14} /></button></div>
            </div>
          ))}
        </div>
        <Field label="备注" className="mt-4"><input className="input" value={String(form.remark ?? '')} onChange={(e) => setForm({ ...form, remark: e.target.value })} /></Field>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setOpen(false)} disabled={saving}>取消</button><button className="btn-primary" onClick={() => void save()} disabled={saving}>{saving ? '保存中…' : editing !== null ? '保存修改' : '保存'}</button></div>
      </Modal>
      {dialog}
    </>
  )
}
