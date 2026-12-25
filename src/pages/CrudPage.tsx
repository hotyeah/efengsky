import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Pencil, Trash2, Plus } from 'lucide-react'
import { get, post, put, del } from '../lib/api'
import { Badge, DataTable, Field, Modal, PageHeader, type Column } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import { useAuth } from '../lib/auth'

export interface CrudField {
  key: string
  label: string
  type?: 'text' | 'number' | 'select'
  options?: { value: string; label: string }[]
  required?: boolean
  defaultValue?: string | number
  placeholder?: string
}

type Row = Record<string, any>

export default function CrudPage({
  endpoint,
  title,
  desc,
  columns,
  fields,
  mapToForm,
  mapFromForm,
  extraActions,
}: {
  endpoint: string
  title: string
  desc?: string
  columns: Column<Row>[]
  fields: CrudField[]
  mapToForm?: (row: Row) => Row
  mapFromForm?: (form: Row) => Row
  extraActions?: ReactNode
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()
  const { perms } = useAuth()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await get<Row[]>(`/${endpoint}`))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [endpoint])

  useEffect(() => {
    void load()
  }, [load])

  const openNew = () => {
    const initial: Row = {}
    fields.forEach((f) => (initial[f.key] = f.defaultValue ?? ''))
    setForm(initial)
    setEditing(null)
    setError('')
    setOpen(true)
  }

  const openEdit = (row: Row) => {
    setForm(mapToForm ? mapToForm(row) : { ...row })
    setEditing(Number(row.id))
    setError('')
    setOpen(true)
  }

  const validate = (): string => {
    for (const f of fields) {
      if (!f.required) continue
      const raw = form[f.key]
      if (f.type === 'number') {
        if (raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
          return `请填写${f.label}`
        }
      } else if (!String(raw ?? '').trim()) {
        return `请填写${f.label}`
      }
    }
    return ''
  }

  const save = async () => {
    const invalid = validate()
    if (invalid) {
      setError(invalid)
      return
    }
    setSaving(true)
    try {
      const payload = mapFromForm ? mapFromForm(form) : form
      if (editing) await put(`/${endpoint}/${editing}`, payload)
      else await post(`/${endpoint}`, payload)
      setOpen(false)
      toast.success(editing ? `${title}已更新` : `${title}已新增`)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: number) => {
    const ok = await confirm({
      title: `删除${title}`,
      message: `确定删除这条${title}记录吗？删除后不可恢复。`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/${endpoint}/${id}`)
      toast.success(`${title}已删除`)
      await load()
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const cols: Column<Row>[] = [
    ...columns,
    ...(perms.update || perms.delete
      ? [{
          key: '_actions',
          title: '操作',
          align: 'right' as const,
          render: (row: Row) => (
            <div className="flex justify-end gap-1">
              {perms.update && (
                <button className="btn-ghost !px-2 !py-1" onClick={() => openEdit(row)} title="编辑">
                  <Pencil size={14} />
                </button>
              )}
              {perms.delete && (
                <button className="btn-danger !px-2 !py-1" onClick={() => void remove(Number(row.id))} title="删除">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ),
        }]
      : []),
  ]

  return (
    <>
      <PageHeader
        title={title}
        desc={desc}
        actions={
          <>
            {extraActions}
            {perms.create && (
              <button className="btn-primary" onClick={openNew}>
                <Plus size={15} /> 新增
              </button>
            )}
          </>
        }
      />
      {error && !open && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => Number(r.id)}
        loading={loading}
        emptyHint={perms.create ? '点击右上角「新增」创建第一条记录' : '调整筛选条件后再试'}
      />

      <Modal open={open} title={editing ? `编辑${title}` : `新增${title}`} onClose={() => setOpen(false)} width="max-w-lg">
        <div className="grid grid-cols-2 gap-4">
          {fields.map((f) => (
            <Field key={f.key} label={f.label + (f.required ? ' *' : '')}>
              {f.type === 'select' ? (
                <select
                  className="input"
                  value={String(form[f.key] ?? '')}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                >
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input"
                  type={f.type === 'number' ? 'number' : 'text'}
                  placeholder={f.placeholder}
                  value={String(form[f.key] ?? '')}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value,
                    })
                  }
                />
              )}
            </Field>
          ))}
        </div>
        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setOpen(false)} disabled={saving}>
            取消
          </button>
          <button className="btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>
      {dialog}
    </>
  )
}

export const boolBadge = (v: unknown) => (
  <Badge tone={Number(v) === 1 ? 'green' : 'slate'}>{Number(v) === 1 ? '启用' : '停用'}</Badge>
)
