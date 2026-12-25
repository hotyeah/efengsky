import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react'

type ToastType = 'success' | 'error' | 'info'

interface ToastItem {
  id: number
  type: ToastType
  message: string
}

interface ToastApi {
  success: (message: string) => void
  error: (message: string) => void
  info: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast 必须在 ToastProvider 内使用')
  return ctx
}

const TONE: Record<ToastType, { cls: string; icon: ReactNode }> = {
  success: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-800', icon: <CheckCircle2 size={16} className="shrink-0 text-emerald-600" /> },
  error: { cls: 'border-red-200 bg-red-50 text-red-700', icon: <AlertCircle size={16} className="shrink-0 text-red-600" /> },
  info: { cls: 'border-brand-200 bg-brand-50 text-brand-800', icon: <Info size={16} className="shrink-0 text-brand-600" /> },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const idRef = useRef(0)

  const push = useCallback((type: ToastType, message: string) => {
    const id = ++idRef.current
    setItems((list) => [...list.slice(-3), { id, type, message }])
    window.setTimeout(
      () => setItems((list) => list.filter((t) => t.id !== id)),
      type === 'error' ? 5000 : 3000,
    )
  }, [])

  const api = useMemo<ToastApi>(() => ({
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
  }), [push])

  const dismiss = (id: number) => setItems((list) => list.filter((t) => t.id !== id))

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`modal-panel pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm shadow-lg ${TONE[t.type].cls}`}>
            {TONE[t.type].icon}
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            <button className="shrink-0 rounded p-0.5 opacity-60 transition hover:opacity-100" onClick={() => dismiss(t.id)} aria-label="关闭提示">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
