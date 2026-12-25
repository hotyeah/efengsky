import { useEffect, useState } from 'react'
import { get, put } from '../lib/api'
import {
  DEFAULT_PRINT_CONFIG,
  normalizePrintConfig,
  type PrintConfig,
} from '../lib/print'
import { Field, Modal } from './ui'

interface FormState {
  company_name: string
  company_contact: string
  footer_note: string
  stock_in_signers: string
  stock_out_signers: string
  show_signers: boolean
}

const EMPTY_FORM: FormState = {
  company_name: '',
  company_contact: '',
  footer_note: '',
  stock_in_signers: DEFAULT_PRINT_CONFIG.stock_in_signers.join('、'),
  stock_out_signers: DEFAULT_PRINT_CONFIG.stock_out_signers.join('、'),
  show_signers: true,
}

const splitSigners = (value: string) =>
  value
    .split(/[,，、;；\s]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 6)

export function PrintSettingsModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  onSaved: (config: PrintConfig) => void
}) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setError('')
    setLoading(true)
    get<Partial<PrintConfig>>('/print-settings')
      .then((cfg) => {
        if (cancelled) return
        const c = normalizePrintConfig(cfg)
        setForm({
          company_name: c.company_name,
          company_contact: c.company_contact,
          footer_note: c.footer_note,
          stock_in_signers: c.stock_in_signers.join('、'),
          stock_out_signers: c.stock_out_signers.join('、'),
          show_signers: c.show_signers,
        })
      })
      .catch((e) => { if (!cancelled) setError((e as Error).message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open])

  const save = async () => {
    const stockIn = splitSigners(form.stock_in_signers)
    const stockOut = splitSigners(form.stock_out_signers)
    if (!stockIn.length || !stockOut.length) {
      setError('入库单和出库单的签字栏都至少填写一个标签')
      return
    }
    setSaving(true)
    setError('')
    try {
      const saved = await put<PrintConfig>('/print-settings', {
        company_name: form.company_name.trim(),
        company_contact: form.company_contact.trim(),
        footer_note: form.footer_note.trim(),
        stock_in_signers: stockIn,
        stock_out_signers: stockOut,
        show_signers: form.show_signers,
      })
      onSaved(normalizePrintConfig(saved))
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} title="打印模板设置" onClose={onClose}>
      {loading ? (
        <div className="py-8 text-center text-sm text-slate-400">加载中…</div>
      ) : (
        <div className="space-y-4">
          <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            以下设置用于入库单、出库单的 A4 打印模板；留空的项目不会显示在打印单据上。
          </p>
          <Field label="公司名称（抬头）">
            <input
              className="input"
              maxLength={60}
              value={form.company_name}
              placeholder="例如：XX 商贸有限公司"
              onChange={(e) => setForm({ ...form, company_name: e.target.value })}
            />
          </Field>
          <Field label="地址 / 电话">
            <input
              className="input"
              maxLength={120}
              value={form.company_contact}
              placeholder="例如：XX 市 XX 路 8 号　电话：0000-0000000"
              onChange={(e) => setForm({ ...form, company_contact: e.target.value })}
            />
          </Field>
          <Field label="底部说明">
            <textarea
              className="input min-h-[64px]"
              maxLength={300}
              value={form.footer_note}
              placeholder="例如：请核对货物，签字确认后生效。"
              onChange={(e) => setForm({ ...form, footer_note: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
              checked={form.show_signers}
              onChange={(e) => setForm({ ...form, show_signers: e.target.checked })}
            />
            在单据底部显示签字栏
          </label>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="入库单签字栏">
              <input
                className="input"
                value={form.stock_in_signers}
                disabled={!form.show_signers}
                placeholder="制单、仓管、送货、验收"
                onChange={(e) => setForm({ ...form, stock_in_signers: e.target.value })}
              />
            </Field>
            <Field label="出库单签字栏">
              <input
                className="input"
                value={form.stock_out_signers}
                disabled={!form.show_signers}
                placeholder="制单、仓管、送货、收货"
                onChange={(e) => setForm({ ...form, stock_out_signers: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-xs text-slate-400">多个签字标签用逗号或顿号分隔，最多 6 个。</p>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>取消</button>
        <button className="btn-primary" onClick={() => void save()} disabled={loading || saving}>
          {saving ? '保存中…' : '保存设置'}
        </button>
      </div>
    </Modal>
  )
}
