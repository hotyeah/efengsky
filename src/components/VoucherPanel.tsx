import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, Download, X, Wallet } from 'lucide-react'
import dayjs from 'dayjs'
import { del, get, post, put } from '../lib/api'
import { exportXlsx } from '../lib/excel-export'
import { money, num } from '../lib/format'
import { DataTable, Field, Modal, type Column } from './ui'
import { useToast } from './Toast'
import { useConfirm } from './ConfirmDialog'
import VoucherHoverCard, { invalidateVoucherDetail } from './VoucherHoverCard'
import { useAuth } from '../lib/auth'

type Ref = Record<string, any>
export interface OpenItem {
  item_id: number
  product_id: number
  product_name: string
  quantity: number
  amount: number
  paid_amount?: number
  paid_quantity?: number
  received_amount?: number
  received_quantity?: number
  unpaid_amount: number
  unpaid_quantity?: number
}
export interface OpenDoc {
  id: number
  doc_no: string
  occur_date: string
  partner_id: number | null
  partner_name: string | null
  warehouse_name: string | null
  amount: number
  paid_amount: number
  unpaid_amount: number
  pay_state: string
  items: OpenItem[]
}

interface Allocation {
  doc_id: number
  item_id: number
  amount: string
  quantity: string
}
interface FormState {
  bank_date: string
  amount: string
  method: string
  receiver_id: string
  remark: string
  allocations: Allocation[]
}

const emptyForm = (): FormState => ({
  bank_date: dayjs().format('YYYY-MM-DD'),
  amount: '0',
  method: '转账',
  receiver_id: '',
  remark: '',
  allocations: [],
})

function toOpenDocs(v: Ref, direction: 'receipt' | 'payment'): OpenDoc[] {
  const allocations = (v.allocations ?? []) as Ref[]
  const docs = new Map<number, OpenDoc>()
  for (const a of allocations) {
    const id = Number(a.doc_id)
    if (!docs.has(id)) {
      docs.set(id, {
        id,
        doc_no: String(direction === 'receipt' ? a.out_doc_no ?? '' : a.in_doc_no ?? ''),
        occur_date: String(a.occur_date ?? ''),
        partner_id: a.partner_id === null || a.partner_id === undefined ? null : Number(a.partner_id),
        partner_name: a.partner_name ?? v.partner_name ?? null,
        warehouse_name: null,
        amount: 0,
        paid_amount: 0,
        unpaid_amount: 0,
        pay_state: 'partial',
        items: [],
      })
    }
    const doc = docs.get(id)!
    // 后端返回的 unpaid_* 已排除本凭证；编辑回填时加回来，表示「分配前可用」
    const unpaidAmount = Number(a.unpaid_amount ?? 0) + Number(a.amount ?? 0)
    const unpaidQuantity = Number(a.unpaid_quantity ?? 0) + Number(a.quantity ?? 0)
    doc.items.push({
      item_id: Number(a.item_id),
      product_id: Number(a.product_id ?? 0),
      product_name: String(a.product_name ?? ''),
      quantity: Number(a.line_quantity ?? 0),
      amount: Number(a.line_amount ?? 0),
      received_amount: Number(a.received_amount ?? 0),
      received_quantity: Number(a.received_quantity ?? 0),
      unpaid_amount: unpaidAmount,
      unpaid_quantity: unpaidQuantity,
    })
    doc.amount += Number(a.line_amount ?? 0)
    doc.unpaid_amount += unpaidAmount
  }
  return [...docs.values()]
}

function mergeDocs(openDocs: OpenDoc[], extraDocs: OpenDoc[]): OpenDoc[] {
  const map = new Map<number, OpenDoc>()
  for (const d of openDocs) map.set(d.id, { ...d, items: [...d.items] })
  for (const d of extraDocs) {
    const base = map.get(d.id)
    if (!base) {
      map.set(d.id, { ...d, items: [...d.items] })
      continue
    }
    const items = new Map(base.items.map((it) => [it.item_id, it]))
    for (const it of d.items) items.set(it.item_id, it)
    map.set(d.id, { ...base, ...d, items: [...items.values()] })
  }
  return [...map.values()]
}

const partnerKey = (doc: OpenDoc | undefined): string =>
  doc?.partner_id === null || doc?.partner_id === undefined ? 'none' : String(doc.partner_id)

export default function VoucherPanel({
  direction,
  filters,
  openDocs,
  onChanged,
  presetDoc,
  onPresetConsumed,
  loadItems,
}: {
  direction: 'receipt' | 'payment'
  filters: Record<string, string>
  openDocs: OpenDoc[]
  onChanged: () => void
  presetDoc?: OpenDoc | null
  onPresetConsumed?: () => void
  /** 新建时取整单明细（不受列表筛选影响），失败则退回列表已带明细 */
  loadItems?: (docId: number) => Promise<OpenItem[]>
}) {
  const isReceipt = direction === 'receipt'
  const partyLabel = isReceipt ? '客户' : '供应商'
  const personLabel = isReceipt ? '收款人' : '付款人'
  const title = isReceipt ? '收款记录' : '付款记录'
  const docLabel = isReceipt ? '出库单' : '入库单'

  const [vouchers, setVouchers] = useState<Ref[]>([])
  const [receivers, setReceivers] = useState<Ref[]>([])
  const [extraDocs, setExtraDocs] = useState<OpenDoc[]>([])
  const [form, setForm] = useState<FormState>(emptyForm())
  const [editing, setEditing] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [detail, setDetail] = useState<Ref | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()
  const { perms } = useAuth()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const q = new URLSearchParams()
      q.set('direction', direction)
      Object.entries(filters).forEach(([k, v]) => { if (v) q.set(k, v) })
      const r = await get<{ rows: Ref[] }>(`/vouchers?${q}`)
      setVouchers(r.rows)
      // 列表刷新后收付款单详情可能已变化，清空悬停浮层缓存
      invalidateVoucherDetail()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [direction, filters])

  useEffect(() => { void load() }, [load])

  // 收付款人名单（收款人 / 付款人共用）
  useEffect(() => {
    void get<Ref[]>('/receivers').then(setReceivers).catch(() => {})
  }, [])

  const docOptions = useMemo(() => mergeDocs(openDocs, extraDocs), [openDocs, extraDocs])
  const docOf = useCallback(
    (id: number) => docOptions.find((d) => d.id === id),
    [docOptions],
  )

  const allocatedFen = form.allocations.reduce((s, a) => s + Math.round(Number(a.amount) * 100), 0)
  const bankFen = Math.round(Number(form.amount) * 100)
  const diffFen = bankFen - allocatedFen

  const selectedPartner = useMemo(() => {
    for (const a of form.allocations) {
      const doc = docOf(a.doc_id)
      if (doc) return { id: doc.partner_id, name: doc.partner_name }
    }
    return null
  }, [form.allocations, docOf])

  const activePartnerKey = useMemo(() => {
    for (const a of form.allocations) {
      const doc = docOf(a.doc_id)
      if (doc) return partnerKey(doc)
    }
    return null
  }, [form.allocations, docOf])

  const reset = () => {
    setForm(emptyForm())
    setExtraDocs([])
    setEditing(null)
    setError('')
    setFormOpen(false)
  }

  /**
   * 选中单据后自动带入该单据全部未收/未付明细，每条明细生成一行核销分配；
   * 已在本单中的明细行不重复添加。新建时优先取整单详情，避免受列表筛选影响。
   */
  const chooseDoc = async (
    id: number,
    keepIndex?: number,
    base?: FormState,
    docOverride?: OpenDoc,
    allowFetch = editing === null,
  ) => {
    if (!id) return
    const current = base ?? form
    let doc = docOverride ?? docOf(id)
    if (!doc) return
    const conflict = current.allocations.some((a, i) => {
      if (i === keepIndex || !a.doc_id) return false
      const other = docOf(a.doc_id)
      return other ? partnerKey(other) !== partnerKey(doc) : false
    })
    if (conflict) {
      setError('一张收付款单只能核销同一往来单位的单据')
      return
    }
    if (allowFetch && loadItems && (docOverride || !extraDocs.some((d) => d.id === id))) {
      try {
        const items = await loadItems(id)
        if (items.length) {
          const fullDoc: OpenDoc = { ...doc, items }
          doc = fullDoc
          setExtraDocs((prev) => [...prev.filter((d) => d.id !== id), fullDoc])
        }
      } catch {
        // 详情获取失败时退回列表已带的明细
      }
    }
    const taken = new Set(
      current.allocations
        .filter((a, i) => i !== keepIndex && a.doc_id === id && a.item_id)
        .map((a) => Number(a.item_id)),
    )
    const rows: Allocation[] = doc.items
      .filter((it) => Number(it.unpaid_amount) > 0 && !taken.has(Number(it.item_id)))
      .map((it) => ({
        doc_id: id,
        item_id: Number(it.item_id),
        amount: String(Number(it.unpaid_amount) / 100),
        quantity: String(Number(it.unpaid_quantity ?? 0)),
      }))
    if (!rows.length) {
      setError('该单据的未收/未付明细已全部在核销分配中')
      return
    }
    const prev = current.allocations
    const allocations = keepIndex === undefined
      ? [...prev, ...rows]
      : [...prev.slice(0, keepIndex), ...rows, ...prev.slice(keepIndex + 1)]
    // 银行金额为 0 或原本等于分配合计时，自动跟随新的分配合计；手动改过的银行金额保持不变
    const oldAllocFen = prev.reduce((s, a) => s + Math.round(Number(a.amount) * 100), 0)
    const oldBankFen = Math.round(Number(current.amount) * 100)
    const newAllocFen = allocations.reduce((s, a) => s + Math.round(Number(a.amount) * 100), 0)
    const amount = oldBankFen === 0 || oldBankFen === oldAllocFen
      ? String(newAllocFen / 100)
      : current.amount
    setForm({ ...current, amount, allocations })
    setError('')
  }

  const chooseItem = (idx: number, itemId: number) => {
    const doc = docOf(form.allocations[idx]?.doc_id ?? 0)
    const it = doc?.items.find((x) => x.item_id === itemId)
    setForm((f) => ({
      ...f,
      allocations: f.allocations.map((a, i) => i === idx ? {
        ...a,
        item_id: itemId,
        amount: it ? String(Number(it.unpaid_amount) / 100) : '0',
        quantity: it ? String(Number(it.unpaid_quantity ?? 0)) : '0',
      } : a),
    }))
  }

  const patchAllocation = (idx: number, patch: Partial<Allocation>) => {
    setForm((f) => ({ ...f, allocations: f.allocations.map((a, i) => i === idx ? { ...a, ...patch } : a) }))
  }

  /** 金额变化时按明细行金额比例带出数量，仍允许手动修改 */
  const patchAmount = (idx: number, value: string) => {
    const row = form.allocations[idx]
    const doc = docOf(row?.doc_id ?? 0)
    const it = doc?.items.find((x) => x.item_id === row?.item_id)
    let quantity = row?.quantity ?? '0'
    if (it && Number(it.amount) > 0) {
      const fen = Math.round(Number(value) * 100)
      quantity = String(Number(((Number(it.quantity) * fen) / Number(it.amount)).toFixed(3)))
    }
    patchAllocation(idx, { amount: value, quantity })
  }

  const startEdit = async (id: number) => {
    if (!perms.update) return
    try {
      const v = await get<Ref>(`/vouchers/${id}`)
      const docs = toOpenDocs(v, direction)
      setExtraDocs(docs)
      setForm({
        bank_date: String(v.bank_date ?? ''),
        amount: String(Number(v.amount) / 100),
        method: String(v.method ?? '转账'),
        receiver_id: v.receiver_id === null || v.receiver_id === undefined ? '' : String(v.receiver_id),
        remark: String(v.remark ?? ''),
        allocations: (v.allocations ?? []).map((a: Ref) => ({
          doc_id: Number(a.doc_id),
          item_id: Number(a.item_id),
          amount: String(Number(a.amount) / 100),
          quantity: String(Number(a.quantity ?? 0)),
        })),
      })
      setEditing(id)
      setError('')
      setFormOpen(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const save = async () => {
    if (!(bankFen > 0)) { setError('请填写银行金额'); return }
    if (!form.allocations.length) { setError('请至少添加一条分配明细'); return }
    if (form.allocations.some((a) => !a.doc_id || !a.item_id || !(Number(a.amount) > 0))) {
      setError('请完整填写每条分配明细的单据、明细行和金额'); return
    }
    if (diffFen !== 0) { setError('分配金额合计必须等于银行金额'); return }

    // 同一明细行多行合并后再比较，避免前端看似正常、后端整单被拒
    const byItem = new Map<number, { amount: number; quantity: number }>()
    for (const a of form.allocations) {
      const cur = byItem.get(Number(a.item_id)) ?? { amount: 0, quantity: 0 }
      cur.amount += Math.round(Number(a.amount) * 100)
      cur.quantity += Number(a.quantity ?? 0)
      byItem.set(Number(a.item_id), cur)
    }
    for (const [itemId, wanted] of byItem) {
      for (const doc of docOptions) {
        const it = doc.items.find((x) => x.item_id === itemId)
        if (!it) continue
        if (wanted.amount > Number(it.unpaid_amount) + 0.000001) {
          setError('同一明细行的分配金额合计不能超过剩余未收/未付金额'); return
        }
        if (wanted.quantity > Number(it.unpaid_quantity ?? 0) + 0.000001) {
          setError('同一明细行的分配数量合计不能超过剩余未收/未付数量'); return
        }
      }
    }

    setSaving(true)
    try {
      const body = {
        direction,
        bank_date: form.bank_date,
        amount: bankFen,
        method: form.method,
        receiver_id: form.receiver_id ? Number(form.receiver_id) : null,
        remark: form.remark || null,
        allocations: form.allocations.map((a) => ({
          doc_id: Number(a.doc_id), item_id: Number(a.item_id),
          amount: Math.round(Number(a.amount) * 100), quantity: Number(a.quantity ?? 0),
        })),
      }
      if (editing !== null) await put(`/vouchers/${editing}`, body)
      else await post('/vouchers', body)
      reset()
      toast.success(editing !== null ? `${title}已更新` : `${title}已保存，核销金额已同步`)
      await load()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const removeVoucher = async (id: number) => {
    const ok = await confirm({
      title: `删除${title}`,
      message: `删除这张${isReceipt ? '收款单' : '付款单'}？对应的已收/已付金额会自动恢复。`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/vouchers/${id}`)
      toast.success(`${title}已删除，已收/已付金额已恢复`)
      await load()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const openDetail = async (id: number) => {
    try {
      setDetail(await get<Ref>(`/vouchers/${id}`))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  useEffect(() => {
    if (!presetDoc || !perms.create) return
    const fresh = emptyForm()
    setForm(fresh)
    setExtraDocs([])
    setEditing(null)
    setError('')
    setFormOpen(true)
    onPresetConsumed?.()
    void chooseDoc(presetDoc.id, undefined, fresh, presetDoc, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetDoc])

  const doExport = async () => {
    await exportXlsx(
      `${isReceipt ? '收款记录' : '付款记录'}_${dayjs().format('YYYYMMDD')}.xlsx`,
      [
        { header: '单号', key: '单号', width: 18 },
        { header: '银行日期', key: '银行日期' },
        { header: partyLabel, key: partyLabel },
        { header: personLabel, key: personLabel },
        { header: '银行金额(元)', key: '银行金额(元)', width: 15 },
        { header: '分配笔数', key: '分配笔数' },
        { header: '方式', key: '方式' },
        { header: '备注', key: '备注' },
      ],
      vouchers.map((v) => ({
        '单号': v.doc_no, '银行日期': v.bank_date, [partyLabel]: v.partner_name ?? '',
        [personLabel]: v.receiver_name ?? '',
        '银行金额(元)': Number(v.amount) / 100,
        '分配笔数': Number(v.alloc_count ?? 0), '方式': v.method ?? '', '备注': v.remark ?? '',
      })),
    )
  }

  const cols: Column<Ref>[] = [
    {
      key: 'doc', title: '单号',
      render: (r) => (
        <VoucherHoverCard
          id={Number(r.id)}
          docNo={String(r.doc_no ?? '')}
          direction={direction}
          onOpen={() => void openDetail(Number(r.id))}
        />
      ),
    },
    { key: 'date', title: '银行日期', render: (r) => r.bank_date },
    { key: 'partner', title: partyLabel, render: (r) => r.partner_name ?? '—' },
    { key: 'person', title: personLabel, render: (r) => r.receiver_name ?? '—' },
    { key: 'amount', title: '银行金额(元)', align: 'right', render: (r) => <span className="font-medium">{money(r.amount)}</span> },
    { key: 'count', title: '分配笔数', align: 'right', render: (r) => r.alloc_count ?? 0 },
    { key: 'method', title: '方式', render: (r) => r.method ?? '—' },
    ...(perms.update || perms.delete
      ? [{
          key: 'actions', title: '操作', align: 'right' as const,
          render: (r: Ref) => (
            <div className="flex justify-end gap-1">
              {perms.update && (
                <button className="btn-ghost !px-2 !py-1" title="修改" onClick={() => void startEdit(Number(r.id))}><Pencil size={14} /></button>
              )}
              {perms.delete && (
                <button className="btn-danger !px-2 !py-1" title="删除" onClick={() => void removeVoucher(Number(r.id))}><Trash2 size={14} /></button>
              )}
            </div>
          ),
        }]
      : []),
  ]

  const detailAllocations = (detail?.allocations ?? []) as Ref[]

  return (
    <>
      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-slate-700">{title}（{vouchers.length}）</span>
            <span className="text-xs text-slate-400">一张收付款单对应一笔银行流水，可分配多个{docLabel}明细</span>
          </div>
          <div className="flex gap-2">
            <button className="btn-ghost !py-1" onClick={() => void doExport()}><Download size={14} /> 导出</button>
            {perms.create && (
              <button className="btn-primary !py-1" onClick={() => { reset(); setFormOpen(true) }}><Plus size={14} /> 新增{isReceipt ? '收款单' : '付款单'}</button>
            )}
          </div>
        </div>
        {error && !formOpen && <div className="mx-4 mt-3 rounded bg-red-50 p-2 text-xs text-red-600">{error}</div>}
        <DataTable
          flat
          columns={cols}
          rows={vouchers}
          rowKey={(r) => r.id}
          loading={loading}
          empty={`暂无${title}`}
          emptyHint={perms.create ? '点击上方「新增」创建，或调整筛选条件' : '调整筛选条件后再试'}
          onRowDoubleClick={(r) => void openDetail(Number(r.id))}
        />
      </div>

      {detail && (
        <Modal open title={`${isReceipt ? '收款单' : '付款单'}详情 ${detail.doc_no ?? ''}`} onClose={() => setDetail(null)} width="max-w-3xl">
          <div className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><span className="text-xs text-slate-500">银行日期</span><div>{detail.bank_date}</div></div>
            <div><span className="text-xs text-slate-500">{partyLabel}</span><div>{detail.partner_name ?? '—'}</div></div>
            <div><span className="text-xs text-slate-500">{personLabel}</span><div>{detail.receiver_name ?? '—'}</div></div>
            <div><span className="text-xs text-slate-500">银行金额(元)</span><div className="font-semibold">{money(detail.amount)}</div></div>
            <div><span className="text-xs text-slate-500">方式</span><div>{detail.method ?? '—'}</div></div>
            <div className="col-span-2 sm:col-span-3"><span className="text-xs text-slate-500">备注</span><div>{detail.remark || '—'}</div></div>
            <div>
              <span className="text-xs text-slate-500">分配合计(元)</span>
              <div className={detail.balanced ? 'font-semibold text-emerald-600' : 'font-semibold text-red-600'}>
                {money(detail.allocated_amount ?? 0)}
              </div>
            </div>
          </div>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
            <span className="text-sm font-semibold text-slate-700">核销分配（{detailAllocations.length} 条）</span>
            <span className="text-[11px] text-slate-400">「分配后剩余」不含本凭证已分配金额</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-2 py-1.5 text-left">{docLabel}</th>
                  <th className="px-2 py-1.5 text-left">产品</th>
                  <th className="px-2 py-1.5 text-right">数量</th>
                  <th className="px-2 py-1.5 text-right">分配金额(元)</th>
                  <th className="px-2 py-1.5 text-right">分配后剩余(元)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detailAllocations.map((a) => (
                  <tr key={a.id}>
                    <td className="px-2 py-1.5 font-mono text-xs">{isReceipt ? a.out_doc_no : a.in_doc_no}</td>
                    <td className="px-2 py-1.5">{a.product_name}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(a.quantity)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600">{money(a.amount)}</td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${Number(a.unpaid_amount) > 0 ? 'text-red-600' : 'text-slate-400'}`}>{money(a.unpaid_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-end"><button className="btn-ghost" onClick={() => setDetail(null)}>关闭</button></div>
        </Modal>
      )}

      <Modal open={formOpen} title={editing !== null ? `修改${isReceipt ? '收款单' : '付款单'}` : `新增${isReceipt ? '收款单' : '付款单'}`} onClose={() => setFormOpen(false)} width="max-w-4xl">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="银行日期 *"><input className="input" type="date" value={form.bank_date} onChange={(e) => setForm({ ...form, bank_date: e.target.value })} /></Field>
          <Field label={partyLabel}>
            <div
              className={`input flex items-center gap-1.5 ${selectedPartner ? 'bg-slate-50 text-slate-700' : 'bg-slate-50 text-slate-400'}`}
              title="由核销单据自动确定，一张收付款单只能核销同一往来单位"
            >
              <Wallet size={14} className="shrink-0 text-slate-400" />
              <span className="truncate">{selectedPartner?.name ?? '由核销单据自动确定'}</span>
            </div>
          </Field>
          <Field label="银行金额(元) *"><input className="input" type="number" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="方式">
            <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              <option value="转账">转账</option>
              <option value="现金">现金</option>
              <option value="银行承兑">银行承兑</option>
              <option value="其他">其他</option>
            </select>
          </Field>
          <Field label={personLabel}>
            <select className="input" value={form.receiver_id} onChange={(e) => setForm({ ...form, receiver_id: e.target.value })}>
              <option value="">—</option>
              {receivers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="备注" className="sm:col-span-2 lg:col-span-3"><input className="input" value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} /></Field>
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-semibold text-slate-700">核销分配</span>
              <span className="text-[11px] text-slate-400">选择{docLabel}后自动带入全部{isReceipt ? '未收' : '未付'}明细，可删减行或调整金额</span>
            </div>
            <button className="btn-ghost !py-1" onClick={() => setForm((f) => ({ ...f, allocations: [...f.allocations, { doc_id: 0, item_id: 0, amount: '0', quantity: '0' }] }))}>
              <Plus size={14} /> 添加行
            </button>
          </div>
          <div className="space-y-2">
            {form.allocations.map((a, idx) => {
              const doc = docOf(a.doc_id)
              return (
                <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <Field label={docLabel}>
                      <select className="input" value={String(a.doc_id)} onChange={(e) => chooseDoc(Number(e.target.value), idx)}>
                        <option value={0}>—</option>
                        {docOptions.map((d) => {
                          const disabled = activePartnerKey !== null && partnerKey(d) !== activePartnerKey
                          return (
                            <option key={d.id} value={d.id} disabled={disabled}>
                              {d.doc_no} · {d.partner_name ?? '—'} · 待{money(d.unpaid_amount)}{disabled ? '（其他往来单位）' : ''}
                            </option>
                          )
                        })}
                      </select>
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="明细行">
                      <select className="input" value={String(a.item_id)} onChange={(e) => chooseItem(idx, Number(e.target.value))}>
                        <option value={0}>—</option>
                        {(doc?.items ?? []).filter((it) => Number(it.unpaid_amount) > 0 || it.item_id === a.item_id).map((it) => (
                          <option key={it.item_id} value={it.item_id}>{it.product_name} · 待{money(it.unpaid_amount)}</option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="金额(元)">
                      <input className="input" type="number" step="0.01" value={a.amount} onChange={(e) => patchAmount(idx, e.target.value)} />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="数量">
                      <input className="input" type="number" step="any" value={a.quantity} onChange={(e) => patchAllocation(idx, { quantity: e.target.value })} />
                    </Field>
                  </div>
                  <div className="flex items-end sm:col-span-1">
                    <button
                      className="btn-danger w-full !px-2 sm:w-auto"
                      aria-label="删除分配行"
                      title="删除分配行"
                      onClick={() => setForm((f) => ({ ...f, allocations: f.allocations.filter((_, i) => i !== idx) }))}
                    ><X size={14} /></button>
                  </div>
                </div>
              )
            })}
            {!form.allocations.length && <div className="rounded-lg bg-slate-50 p-4 text-center text-xs text-slate-400">请点击「添加行」选择要核销的{docLabel}，将自动带入全部{isReceipt ? '未收' : '未付'}明细</div>}
          </div>
          <div className="sticky bottom-0 z-10 -mx-5 mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 border-t border-slate-200 bg-white/95 px-5 py-3 text-sm backdrop-blur">
            <span className="text-slate-500">银行金额：<span className="font-semibold tabular-nums">{money(bankFen)}</span></span>
            <span className="text-slate-500">已分配：<span className="font-semibold tabular-nums">{money(allocatedFen)}</span></span>
            <span className={diffFen === 0 ? 'font-semibold text-emerald-600' : 'font-semibold text-red-600'}>差额：{money(diffFen)}</span>
          </div>
        </div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setFormOpen(false)} disabled={saving}>取消</button>
          <button className="btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : editing !== null ? '保存修改' : '保存'}
          </button>
        </div>
      </Modal>
      {dialog}
    </>
  )
}
