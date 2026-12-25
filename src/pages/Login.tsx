import { useEffect, useState } from 'react'
import { AlertCircle, Boxes, Eye, EyeOff, Loader2, Lock, User } from 'lucide-react'
import { post } from '../lib/api'
import type { SessionUser } from '../lib/auth'

export default function Login({ onLogin }: { onLogin: (u: SessionUser) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = '登录 · 进销存管理系统'
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const r = await post<{ user: SessionUser }>('/auth/login', { username, password })
      onLogin(r.user)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden bg-gradient-to-br from-slate-100 via-brand-50 to-slate-200 px-4 py-10">
      {/* 背景装饰光斑 */}
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-brand-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 -right-20 h-80 w-80 rounded-full bg-brand-300/30 blur-3xl" />

      <div className="relative w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-600/30">
            <Boxes size={26} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">进销存管理系统</h1>
          <p className="mt-1.5 text-sm text-slate-500">登录以管理库存、单据与往来账务</p>
        </div>

        <form className="card space-y-4 rounded-2xl border-slate-200/80 p-6 shadow-xl shadow-slate-300/30" onSubmit={submit}>
          <label className="block">
            <span className="label">用户名</span>
            <div className="relative">
              <User size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="input pl-9"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                autoComplete="username"
                placeholder="请输入用户名"
              />
            </div>
          </label>

          <label className="block">
            <span className="label">密码</span>
            <div className="relative">
              <Lock size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="input pl-9 pr-10"
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="请输入密码"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => { e.preventDefault(); setShowPwd((v) => !v) }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 transition hover:text-slate-600"
                aria-label={showPwd ? '隐藏密码' : '显示密码'}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600" role="alert">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button className="btn-primary w-full justify-center !py-2.5 text-base" type="submit" disabled={busy}>
            {busy ? (<><Loader2 size={18} className="animate-spin" /> 登录中…</>) : '登 录'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-400">库存 · 采购 · 销售 · 往来账务一体化管理</p>
      </div>
    </div>
  )
}