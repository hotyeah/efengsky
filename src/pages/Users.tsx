import { useCallback, useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, ShieldCheck } from 'lucide-react'
import { get, post, put, del } from '../lib/api'
import { Badge, DataTable, Field, Modal, PageHeader, type Column } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import {
  ROLES,
  ROLE_BADGE,
  ROLE_DESC,
  ROLE_LABEL,
  useAuth,
  type Role,
} from '../lib/auth'

interface UserRow {
  id: number
  username: string
  display_name: string
  role: Role
  active: number
  created_at: string
}

interface FormState {
  username: string
  display_name: string
  role: Role
  password: string
  active: string
}

const EMPTY_FORM: FormState = {
  username: '',
  display_name: '',
  role: 'viewer',
  password: '',
  active: '1',
}

const ROLE_TONE: Record<Role, string> = { admin: 'blue', operator: 'green', viewer: 'slate' }
const USERNAME_RE = /^[A-Za-z0-9_.-]{2,30}$/

export default function Users() {
  const { user: me } = useAuth()
  const [rows, setRows] = useState<UserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await get<UserRow[]>('/users'))
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  const openNew = () => {
    setForm(EMPTY_FORM)
    setEditing(null)
    setError('')
    setOpen(true)
  }

  const openEdit = (row: UserRow) => {
    setForm({
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      password: '',
      active: String(row.active),
    })
    setEditing(row)
    setError('')
    setOpen(true)
  }

  const editingSelf = !!editing && editing.id === me.id

  const save = async () => {
    const username = form.username.trim()
    const displayName = form.display_name.trim()
    if (!editing && !USERNAME_RE.test(username)) {
      setError('用户名需为 2-30 位字母、数字、下划线、点或短横线')
      return
    }
    if (!displayName) {
      setError('请填写姓名')
      return
    }
    if ((!editing || form.password) && form.password.length < 6) {
      setError('密码至少 6 位')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await put(`/users/${editing.id}`, {
          display_name: displayName,
          role: editingSelf ? 'admin' : form.role,
          active: editingSelf ? 1 : Number(form.active),
          ...(form.password ? { password: form.password } : {}),
        })
        toast.success('用户已更新')
      } else {
        await post('/users', {
          username,
          display_name: displayName,
          role: form.role,
          password: form.password,
          active: Number(form.active),
        })
        toast.success('用户已创建')
      }
      setOpen(false)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (row: UserRow) => {
    const ok = await confirm({
      title: '删除用户',
      message: `确定删除用户「${row.display_name}（${row.username}）」吗？删除后该账号将无法登录，且不可恢复。`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await del(`/users/${row.id}`)
      toast.success('用户已删除')
      await load()
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const cols: Column<UserRow>[] = [
    { key: 'username', title: '用户名', render: (r) => <span className="font-mono text-xs">{r.username}</span> },
    {
      key: 'display_name',
      title: '姓名',
      render: (r) => (
        <span className="font-medium">
          {r.display_name}
          {r.id === me.id && <span className="ml-1.5 text-[11px] font-normal text-slate-400">（当前账号）</span>}
        </span>
      ),
    },
    {
      key: 'role',
      title: '角色',
      render: (r) => <Badge tone={ROLE_TONE[r.role] ?? 'slate'}>{ROLE_LABEL[r.role] ?? r.role}</Badge>,
    },
    {
      key: 'active',
      title: '状态',
      render: (r) => <Badge tone={Number(r.active) === 1 ? 'green' : 'slate'}>{Number(r.active) === 1 ? '启用' : '停用'}</Badge>,
    },
    { key: 'created_at', title: '创建时间', render: (r) => <span className="text-xs text-slate-500">{r.created_at}</span> },
    {
      key: 'actions',
      title: '操作',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost !px-2 !py-1" title="编辑" onClick={() => openEdit(r)}>
            <Pencil size={14} />
          </button>
          <button
            className="btn-danger !px-2 !py-1 disabled:cursor-not-allowed disabled:opacity-40"
            title={r.id === me.id ? '不能删除当前登录账号' : '删除'}
            disabled={r.id === me.id}
            onClick={() => void remove(r)}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="用户管理"
        desc="维护登录账号与角色权限。角色分为管理员、录入、查看三类，权限在服务端统一校验。"
        actions={
          <button className="btn-primary" onClick={openNew}>
            <Plus size={15} /> 新增用户
          </button>
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {ROLES.map((role) => (
          <div key={role} className="card p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck size={15} className="text-slate-400" />
              <span className={`badge ${ROLE_BADGE[role]}`}>{ROLE_LABEL[role]}</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">{ROLE_DESC[role]}</p>
          </div>
        ))}
      </div>

      {error && !open && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        empty="暂无用户"
        emptyHint="点击右上角「新增用户」创建账号"
      />

      <Modal open={open} title={editing ? `编辑用户 ${editing.username}` : '新增用户'} onClose={() => setOpen(false)} width="max-w-lg">
        <div className="space-y-4">
          <Field label="用户名 *">
            <input
              className="input disabled:bg-slate-100 disabled:text-slate-500"
              value={form.username}
              disabled={!!editing}
              autoComplete="off"
              placeholder="2-30 位字母、数字、下划线、点或短横线"
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="姓名 *">
              <input
                className="input"
                value={form.display_name}
                placeholder="显示在系统右上角"
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
              />
            </Field>
            <Field label="角色 *">
              <select
                className="input disabled:bg-slate-100 disabled:text-slate-500"
                value={form.role}
                disabled={editingSelf}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>{ROLE_LABEL[role]}</option>
                ))}
              </select>
            </Field>
          </div>
          <p className="rounded-lg bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-500">
            {ROLE_DESC[form.role]}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={editing ? '重置密码' : '密码 *'}>
              <input
                className="input disabled:bg-slate-100 disabled:text-slate-500"
                type="password"
                value={form.password}
                disabled={editingSelf}
                autoComplete="new-password"
                placeholder={editing ? (editingSelf ? '请用右上角修改密码' : '留空则不修改') : '至少 6 位'}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </Field>
            <Field label="状态">
              <select
                className="input disabled:bg-slate-100 disabled:text-slate-500"
                value={form.active}
                disabled={editingSelf}
                onChange={(e) => setForm({ ...form, active: e.target.value })}
              >
                <option value="1">启用</option>
                <option value="0">停用</option>
              </select>
            </Field>
          </div>
          {editingSelf && (
            <p className="text-xs text-amber-600">不能修改当前登录账号的角色、状态或密码；如需修改密码请使用右上角「修改密码」。</p>
          )}
          {editing && !editingSelf && form.password && (
            <p className="text-xs text-amber-600">重置密码后该用户会被强制退出登录，需使用新密码重新登录。</p>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setOpen(false)} disabled={saving}>取消</button>
          <button className="btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>
      {dialog}
    </>
  )
}
