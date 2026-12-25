import { useCallback, useState, type ReactNode } from 'react'
import { ShieldAlert, HelpCircle } from 'lucide-react'
import { Modal } from './ui'

export interface ConfirmOptions {
  title?: string
  message: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

/**
 * 统一的确认弹窗，替代原生 confirm()。
 * 用法：const { confirm, dialog } = useConfirm()
 *       if (!(await confirm({ message: '确定删除？', danger: true }))) return
 *       并在页面里渲染 {dialog}
 */
export function useConfirm() {
  const [pending, setPending] = useState<{ opts: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null)

  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => {
    setPending({ opts, resolve })
  }), [])

  const close = (ok: boolean) => {
    pending?.resolve(ok)
    setPending(null)
  }

  const dialog = pending ? (
    <Modal open title={pending.opts.title ?? '请确认'} onClose={() => close(false)} width="max-w-sm">
      <div className="flex items-start gap-3">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${pending.opts.danger ? 'bg-red-50 text-red-600' : 'bg-brand-50 text-brand-600'}`}>
          {pending.opts.danger ? <ShieldAlert size={18} /> : <HelpCircle size={18} />}
        </div>
        <div className="min-w-0 flex-1 text-sm leading-relaxed text-slate-700">{pending.opts.message}</div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={() => close(false)}>
          {pending.opts.cancelText ?? '取消'}
        </button>
        <button
          className={pending.opts.danger ? 'btn bg-red-600 text-white hover:bg-red-700' : 'btn-primary'}
          onClick={() => close(true)}
        >
          {pending.opts.confirmText ?? '确定'}
        </button>
      </div>
    </Modal>
  ) : null

  return { confirm, dialog }
}
