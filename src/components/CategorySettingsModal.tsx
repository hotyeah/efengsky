import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { get, put } from '../lib/api'
import {
  CATEGORY_TONES,
  newCategoryCode,
  normalizeCategories,
  type CategoryTone,
  type ProductCategory,
} from '../lib/categories'
import { Badge, Field, Modal } from './ui'

interface DraftRow {
  key: string
  code: string
  name: string
  tone: CategoryTone
}

let draftSeq = 0
const nextKey = () => `row-${++draftSeq}`

function toDraft(list: ProductCategory[]): DraftRow[] {
  return list.map((c) => ({ ...c, key: nextKey() }))
}

export function CategorySettingsModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  onSaved: (categories: ProductCategory[]) => void
}) {
  const [rows, setRows] = useState<DraftRow[]>([])
  const [usage, setUsage] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setError('')
    setLoading(true)
    Promise.all([
      get<unknown>('/product-categories'),
      get<Record<string, any>[]>('/products'),
    ])
      .then(([cats, products]) => {
        if (cancelled) return
        setRows(toDraft(normalizeCategories(cats)))
        const counts: Record<string, number> = {}
        for (const p of products) {
          const code = String(p.category ?? '')
          counts[code] = (counts[code] ?? 0) + 1
        }
        setUsage(counts)
      })
      .catch((e) => { if (!cancelled) setError((e as Error).message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open])

  const updateRow = (key: string, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const addRow = () => {
    if (rows.length >= 30) {
      setError('最多允许 30 个品类')
      return
    }
    setError('')
    setRows((prev) => {
      const existing = prev.map((r) => ({ code: r.code, name: r.name, tone: r.tone }))
      const code = newCategoryCode(existing)
      return [...prev, { key: nextKey(), code, name: '', tone: CATEGORY_TONES[prev.length % CATEGORY_TONES.length].value }]
    })
  }

  const removeRow = (row: DraftRow) => {
    if (rows.length <= 1) {
      setError('至少保留一个品类')
      return
    }
    setError('')
    setRows((prev) => prev.filter((r) => r.key !== row.key))
  }

  const save = async () => {
    if (rows.length === 0) {
      setError('至少保留一个品类')
      return
    }
    const names: string[] = []
    for (const row of rows) {
      const name = row.name.trim()
      if (!name) {
        setError('品类名称不能为空')
        return
      }
      if (names.includes(name)) {
        setError(`品类名称「${name}」重复`)
        return
      }
      names.push(name)
    }
    setSaving(true)
    setError('')
    try {
      const payload = rows.map((r) => ({ code: r.code, name: r.name.trim(), tone: r.tone }))
      const saved = normalizeCategories(await put<unknown>('/product-categories', { categories: payload }))
      onSaved(saved)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} title="品类管理" onClose={onClose}>
      {loading ? (
        <div className="py-8 text-center text-sm text-slate-400">加载中…</div>
      ) : (
        <div className="space-y-4">
          <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            品类用于产品分类以及库存、销售、采购查询筛选。修改名称只改变显示名称，不影响历史产品和单据；已被产品使用的品类不能删除。
          </p>
          <div className="space-y-2">
            {rows.map((row) => {
              const count = row.code ? (usage[row.code] ?? 0) : 0
              return (
                <div key={row.key} className="grid grid-cols-[1fr_110px_120px_36px] items-end gap-2">
                  <Field label="品类名称">
                    <input
                      className="input"
                      maxLength={20}
                      value={row.name}
                      placeholder="例如：杂粮"
                      onChange={(e) => updateRow(row.key, { name: e.target.value })}
                    />
                  </Field>
                  <Field label="颜色">
                    <select
                      className="input"
                      value={row.tone}
                      onChange={(e) => updateRow(row.key, { tone: e.target.value as CategoryTone })}
                    >
                      {CATEGORY_TONES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  </Field>
                  <div>
                    <span className="label">预览</span>
                    <div className="flex h-[34px] items-center">
                      {row.name.trim() ? (
                        <Badge tone={row.tone}>{row.name.trim()}</Badge>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </div>
                  </div>
                  <button
                    className="btn-danger h-[34px] !px-2 !py-1"
                    onClick={() => removeRow(row)}
                    disabled={count > 0 || rows.length <= 1}
                    title={
                      count > 0
                        ? `该品类下还有 ${count} 个产品，不能删除`
                        : rows.length <= 1
                          ? '至少保留一个品类'
                          : '删除品类'
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              )
            })}
          </div>
          {rows.some((r) => (usage[r.code] ?? 0) > 0) && (
            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
              {rows
                .filter((r) => (usage[r.code] ?? 0) > 0)
                .map((r) => (
                  <span key={r.key} className="rounded bg-slate-100 px-2 py-1">
                    {r.name.trim() || r.code}：{usage[r.code]} 个产品
                  </span>
                ))}
            </div>
          )}
          <button className="btn-ghost" onClick={addRow} disabled={rows.length >= 30}>
            <Plus size={15} /> 新增品类
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>取消</button>
        <button className="btn-primary" onClick={() => void save()} disabled={loading || saving}>
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
    </Modal>
  )
}
