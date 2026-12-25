import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Upload, Database, ShieldAlert, CheckCircle2, History, RefreshCw, Clock, Play, Trash2 } from 'lucide-react'
import { get, post, del, download } from '../lib/api'
import { PageHeader } from '../components/ui'
import { useToast } from '../components/Toast'
import { useConfirm } from '../components/ConfirmDialog'
import { useAuth } from '../lib/auth'

interface Meta {
  last_backup: string | null
  last_restore: string | null
  last_backup_count: number
}
interface OperationLog {
  id: number
  action: string
  summary: string
  detail: string
  username: string
  display_name: string
  created_at: string
}
interface BackupPayload {
  app?: string
  exported_at?: string
  data?: Record<string, unknown[]>
}
interface AutoBackup {
  id: number
  created_at: string
  exported_at: string
  source: string
  total_records: number
  size_bytes: number
}

const TABLES = [
  'products', 'warehouses', 'partners', 'receivers',
  'stock_out', 'stock_out_items', 'stock_in', 'stock_in_items',
  'payments', 'purchase_payments', 'money_vouchers', 'stock_ledger', 'inventory', 'settings',
]
const LABELS: Record<string, string> = {
  products: '产品', warehouses: '仓库', partners: '往来单位', receivers: '收款人',
  stock_out: '出库单', stock_out_items: '出库明细', stock_in: '入库单', stock_in_items: '入库明细',
  payments: '收款记录', purchase_payments: '供应商付款', money_vouchers: '收付款单', stock_ledger: '库存流水', inventory: '库存', settings: '系统设置',
}

const ACTION_META: Record<string, { label: string; cls: string }> = {
  create: { label: '新增', cls: 'bg-emerald-50 text-emerald-700' },
  update: { label: '修改', cls: 'bg-brand-50 text-brand-700' },
  delete: { label: '删除', cls: 'bg-red-50 text-red-700' },
  restore: { label: '恢复', cls: 'bg-amber-50 text-amber-700' },
  backup: { label: '备份', cls: 'bg-brand-50 text-brand-700' },
}

const fmt = (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '从未')
const fmtSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`)
const SOURCE_LABEL: Record<string, string> = { cron: '定时', manual: '手动' }

export default function Backup() {
  const { perms } = useAuth()
  const [meta, setMeta] = useState<Meta | null>(null)
  const [logs, setLogs] = useState<OperationLog[]>([])
  const [logError, setLogError] = useState('')
  const [payload, setPayload] = useState<BackupPayload | null>(null)
  const [fileName, setFileName] = useState('')
  const [downloaded, setDownloaded] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  // 自动备份
  const [autos, setAutos] = useState<AutoBackup[]>([])
  const [autoKeep, setAutoKeep] = useState(30)
  const [autoBusy, setAutoBusy] = useState<'' | 'run' | 'restore' | `del-${number}` | `down-${number}`>('')
  const [autoMsg, setAutoMsg] = useState('')
  const [autoError, setAutoError] = useState('')
  const [restoreTarget, setRestoreTarget] = useState<AutoBackup | null>(null)
  const [restoreConfirmed, setRestoreConfirmed] = useState(false)
  const toast = useToast()
  const { confirm, dialog } = useConfirm()

  const loadMeta = useCallback(async () => {
    try {
      setMeta(await get<Meta>('/backup/meta'))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  const loadLogs = useCallback(async () => {
    try {
      const r = await get<{ rows: OperationLog[] }>('/backup/logs')
      setLogs(r.rows)
      setLogError('')
    } catch (e) {
      setLogError((e as Error).message)
    }
  }, [])

  const loadAutos = useCallback(async () => {
    try {
      const r = await get<{ rows: AutoBackup[]; keep: number }>('/auto-backups')
      setAutos(r.rows)
      setAutoKeep(r.keep)
      setAutoError('')
    } catch (e) {
      setAutoError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void loadMeta()
    void loadLogs()
    void loadAutos()
  }, [loadMeta, loadLogs, loadAutos])

  const downloadBackup = async () => {
    setBusy(true)
    setError('')
    try {
      const name = await download('/backup', `inventory_backup_${new Date().toISOString().slice(0, 10)}.json`)
      setDownloaded(true)
      setMsg(`已下载当前备份：${name}`)
      toast.success(`已下载当前备份：${name}`)
      await Promise.all([loadMeta(), loadLogs()])
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (file: File) => {
    setError('')
    setMsg('')
    setPayload(null)
    setConfirmed(false)
    setFileName(file.name)
    try {
      const obj = JSON.parse(await file.text()) as BackupPayload
      if (!obj.data || typeof obj.data !== 'object' || !Array.isArray(obj.data.products)) {
        throw new Error('备份文件格式不正确或没有产品数据')
      }
      for (const t of TABLES) {
        if (!Array.isArray(obj.data[t])) throw new Error(`备份缺少表 ${t}`)
      }
      setPayload(obj)
    } catch (e) {
      setError(`读取备份失败：${(e as Error).message}`)
    }
  }

  const doRestore = async () => {
    if (!payload) return
    setBusy(true)
    setError('')
    try {
      await post('/restore', payload)
      setMsg('恢复成功，页面即将刷新…')
      toast.success('恢复成功，页面即将刷新')
      setTimeout(() => window.location.reload(), 800)
    } catch (e) {
      setError((e as Error).message)
      toast.error((e as Error).message)
      setBusy(false)
    }
  }

  const counts = payload?.data ?? {}

  const runAutoBackup = async () => {
    setAutoBusy('run')
    setAutoError('')
    setAutoMsg('')
    try {
      const r = await post<{ ok: boolean; backup: AutoBackup }>('/auto-backups/run', {})
      setAutoMsg(`已生成自动备份 #${r.backup.id}：${r.backup.total_records} 条记录，${fmtSize(r.backup.size_bytes)}`)
      toast.success(`已生成自动备份 #${r.backup.id}（${r.backup.total_records} 条记录）`)
      await Promise.all([loadAutos(), loadMeta(), loadLogs()])
    } catch (e) {
      setAutoError((e as Error).message)
      toast.error((e as Error).message)
    } finally {
      setAutoBusy('')
    }
  }

  const downloadAuto = async (row: AutoBackup) => {
    setAutoBusy(`down-${row.id}`)
    setAutoError('')
    try {
      const name = await download(`/auto-backups/${row.id}`, `inventory_backup_${row.created_at.slice(0, 10)}.json`)
      setAutoMsg(`已下载自动备份 #${row.id}：${name}`)
      toast.success(`已下载自动备份 #${row.id}`)
    } catch (e) {
      setAutoError((e as Error).message)
      toast.error((e as Error).message)
    } finally {
      setAutoBusy('')
    }
  }

  const doRestoreAuto = async () => {
    if (!restoreTarget) return
    setAutoBusy('restore')
    setAutoError('')
    setAutoMsg('')
    try {
      await post(`/auto-backups/${restoreTarget.id}/restore`, {})
      setAutoMsg(`已从自动备份 #${restoreTarget.id} 恢复，页面即将刷新…`)
      toast.success(`已从自动备份 #${restoreTarget.id} 恢复，页面即将刷新`)
      setTimeout(() => window.location.reload(), 800)
    } catch (e) {
      setAutoError((e as Error).message)
      toast.error((e as Error).message)
      setAutoBusy('')
    }
  }

  const deleteAuto = async (row: AutoBackup) => {
    const ok = await confirm({
      title: '删除自动备份',
      message: `确定删除 ${fmt(row.created_at)} 的自动备份 #${row.id} 吗？删除后不可恢复。`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    setAutoBusy(`del-${row.id}`)
    setAutoError('')
    setAutoMsg('')
    try {
      await del(`/auto-backups/${row.id}`)
      setAutoMsg(`已删除自动备份 #${row.id}`)
      toast.success(`已删除自动备份 #${row.id}`)
      if (restoreTarget?.id === row.id) {
        setRestoreTarget(null)
        setRestoreConfirmed(false)
      }
      await Promise.all([loadAutos(), loadLogs()])
    } catch (e) {
      setAutoError((e as Error).message)
      toast.error((e as Error).message)
    } finally {
      setAutoBusy('')
    }
  }

  return (
    <>
      <PageHeader
        title="数据备份"
        desc={`下载完整 JSON 快照${perms.restore ? '，或从备份恢复业务数据' : ''}。账号与密码不受恢复影响。`}
      />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card p-4">
          <div className="text-xs text-slate-500">上次备份</div>
          <div className="mt-1 text-sm font-medium text-slate-800">{fmt(meta?.last_backup ?? null)}</div>
          <div className="mt-1 text-[11px] text-slate-400">{meta?.last_backup_count ?? 0} 条记录</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-slate-500">上次恢复</div>
          <div className="mt-1 text-sm font-medium text-slate-800">{fmt(meta?.last_restore ?? null)}</div>
        </div>
        <div className="card flex items-center gap-3 bg-brand-50 p-4">
          <Database size={24} className="text-brand-600" />
          <div className="text-xs text-brand-700">备份为 JSON 快照，包含全部业务表；恢复会完全替换当前业务数据。</div>
        </div>
      </div>

      <div className="card mb-4 p-5">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Download size={16} /> 完整备份
        </h2>
        <p className="mb-4 text-xs text-slate-500">下载包含产品、仓库、往来单位、单据、收款、库存与流水的 JSON 文件。建议定期备份并妥善保存。</p>
        <button className="btn-primary" onClick={() => void downloadBackup()} disabled={busy}>
          <Download size={15} /> {busy ? '处理中…' : '下载完整备份'}
        </button>
        {downloaded && <span className="ml-3 text-xs text-emerald-600">✓ 本次会话已下载当前备份</span>}
      </div>

      <div className="card mb-4 p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <Clock size={16} /> 自动备份
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              系统每天北京时间 03:00 自动备份：仅当数据较上次备份有变化时才生成新快照，无变化则自动跳过以节省空间；最多保留最近 {autoKeep} 份，可随时下载{perms.restore ? '或一键恢复' : ''}。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button className="btn-ghost !py-1" onClick={() => void loadAutos()} disabled={!!autoBusy}>
              <RefreshCw size={14} /> 刷新
            </button>
            {perms.backup && (
              <button className="btn-primary !py-1" onClick={() => void runAutoBackup()} disabled={!!autoBusy}>
                <Play size={14} /> {autoBusy === 'run' ? '备份中…' : '立即备份一份'}
              </button>
            )}
          </div>
        </div>

        {autoError && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{autoError}</div>}
        {autoMsg && <div className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{autoMsg}</div>}

        <div className="max-h-[380px] overflow-y-auto overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr>
                <th className="th whitespace-nowrap">备份时间</th>
                <th className="th whitespace-nowrap">来源</th>
                <th className="th whitespace-nowrap">记录数</th>
                <th className="th whitespace-nowrap">大小</th>
                <th className="th whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {autos.length === 0 ? (
                <tr>
                  <td className="td py-8 text-center text-sm text-slate-400" colSpan={5}>
                    {perms.backup ? '暂无自动备份，可点击「立即备份一份」生成' : '暂无自动备份'}
                  </td>
                </tr>
              ) : autos.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/80">
                  <td className="td whitespace-nowrap text-slate-600">
                    {fmt(row.created_at)}
                    <span className="ml-2 text-xs text-slate-400">#{row.id}</span>
                  </td>
                  <td className="td whitespace-nowrap">
                    <span className={`badge ${row.source === 'cron' ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-600'}`}>
                      {SOURCE_LABEL[row.source] ?? row.source}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap">{row.total_records} 条</td>
                  <td className="td whitespace-nowrap">{fmtSize(row.size_bytes)}</td>
                  <td className="td whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        className="btn-ghost !px-2 !py-1 text-xs"
                        disabled={!!autoBusy}
                        onClick={() => void downloadAuto(row)}
                      >
                        <Download size={13} /> {autoBusy === `down-${row.id}` ? '下载中…' : '下载'}
                      </button>
                      {perms.restore && (
                        <button
                          className="btn-ghost !px-2 !py-1 text-xs"
                          disabled={!!autoBusy}
                          onClick={() => {
                            setRestoreTarget(row)
                            setRestoreConfirmed(false)
                            setAutoMsg('')
                            setAutoError('')
                          }}
                        >
                          <Upload size={13} /> 恢复
                        </button>
                      )}
                      {perms.delete && (
                        <button
                          className="btn-ghost !px-2 !py-1 text-xs !text-red-600"
                          disabled={!!autoBusy}
                          onClick={() => void deleteAuto(row)}
                        >
                          <Trash2 size={13} /> {autoBusy === `del-${row.id}` ? '删除中…' : '删除'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {perms.restore && restoreTarget && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-800">
              <ShieldAlert size={16} /> 即将用 {fmt(restoreTarget.created_at)} 的自动备份 #${restoreTarget.id} 覆盖当前数据
            </div>
            <p className="mb-3 text-xs text-amber-800">
              恢复将完全替换当前所有业务数据（产品、仓库、单据、收款、库存、流水），用户账号与登录状态不受影响。建议先下载当前备份。
            </p>
            <label className="mb-3 flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={restoreConfirmed}
                onChange={(e) => setRestoreConfirmed(e.target.checked)}
              />
              我已知晓并确认覆盖当前数据
            </label>
            <div className="flex items-center gap-2">
              <button
                className="btn bg-red-600 text-white hover:bg-red-700 !py-1"
                disabled={!restoreConfirmed || !!autoBusy}
                onClick={() => void doRestoreAuto()}
              >
                <CheckCircle2 size={14} /> {autoBusy === 'restore' ? '恢复中…' : '确认恢复'}
              </button>
              <button
                className="btn-ghost !py-1"
                disabled={!!autoBusy}
                onClick={() => { setRestoreTarget(null); setRestoreConfirmed(false) }}
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>

      {perms.restore && (
        <div className="card p-5">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Upload size={16} /> 从备份恢复
          </h2>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickFile(f) }}
            />
            <button className="btn-ghost" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> 选择备份文件
            </button>
            {fileName && <span className="text-xs text-slate-500">{fileName}</span>}
          </div>

          {payload && (
            <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="mb-3 text-xs text-slate-500">
                备份时间：{payload.exported_at ? new Date(payload.exported_at).toLocaleString('zh-CN') : '未知'}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {TABLES.map((t) => (
                  <div key={t} className="rounded bg-white px-3 py-2 text-xs shadow-sm">
                    <div className="text-slate-500">{LABELS[t]}</div>
                    <div className="font-semibold text-slate-800">{(counts[t] ?? []).length} 条</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
            <div className="mb-2 flex items-center gap-2 font-semibold">
              <ShieldAlert size={16} /> 恢复前请仔细阅读
            </div>
            <ul className="list-inside list-disc space-y-1">
              <li>恢复将<strong>完全替换</strong>当前所有业务数据（产品、仓库、单据、收款、库存、流水）。</li>
              <li>用户账号、密码与当前登录状态<strong>不会改变</strong>。</li>
              <li>必须先下载当前备份，才能在下方开始恢复。</li>
            </ul>
          </div>

          <label className="mb-4 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={downloaded} readOnly disabled />
            我已下载当前备份
          </label>
          <label className="mb-4 flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            我已知晓并确认覆盖当前数据
          </label>

          <button
            className="btn bg-red-600 text-white hover:bg-red-700"
            disabled={!payload || !downloaded || !confirmed || busy}
            onClick={() => void doRestore()}
          >
            <CheckCircle2 size={15} /> {busy ? '恢复中…' : '开始恢复'}
          </button>

          {msg && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{msg}</p>}
          {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}
        </div>
      )}

      <div className="card mt-4 p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <History size={16} /> 操作日志
            </h2>
            <p className="mt-1 text-xs text-slate-500">记录新增、修改、删除业务数据及恢复备份等操作，仅保留最近 5 天，最多显示最近 100 条；恢复业务数据不会清除日志。</p>
          </div>
          <button className="btn-ghost !py-1" onClick={() => void loadLogs()}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
        {logError && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{logError}</div>}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="th whitespace-nowrap">时间</th>
                <th className="th whitespace-nowrap">操作</th>
                <th className="th whitespace-nowrap">操作人</th>
                <th className="th">说明</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td className="td py-8 text-center text-sm text-slate-400" colSpan={4}>暂无操作日志</td>
                </tr>
              ) : logs.map((log) => {
                const failed = log.action === 'backup' && log.summary.includes('失败')
                const meta = failed
                  ? { label: '备份失败', cls: 'bg-red-50 text-red-700' }
                  : ACTION_META[log.action] ?? { label: log.action, cls: 'bg-slate-100 text-slate-600' }
                return (
                  <tr key={log.id} className="hover:bg-slate-50/80">
                    <td className="td whitespace-nowrap text-slate-500">{fmt(log.created_at)}</td>
                    <td className="td whitespace-nowrap">
                      <span className={`badge ${meta.cls}`}>{meta.label}</span>
                    </td>
                    <td className="td whitespace-nowrap">{log.display_name || log.username || '系统'}</td>
                    <td className="td">
                      <div className="font-medium text-slate-700">{log.summary}</div>
                      {log.detail && <div className="mt-0.5 text-xs text-slate-500">{log.detail}</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      {dialog}
    </>
  )
}
