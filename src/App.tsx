import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { get } from './lib/api'
import Layout from './components/Layout'
import Login from './pages/Login'
import { Loading } from './components/ui'
import { AuthProvider, normalizeUser, useAuth, type SessionUser } from './lib/auth'

// 路由级懒加载：首屏只加载当前页面所需代码
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Products = lazy(() => import('./pages/Products'))
const Warehouses = lazy(() => import('./pages/BasicPages').then((m) => ({ default: m.Warehouses })))
const Partners = lazy(() => import('./pages/BasicPages').then((m) => ({ default: m.Partners })))
const Receivers = lazy(() => import('./pages/BasicPages').then((m) => ({ default: m.Receivers })))
const StockOut = lazy(() => import('./pages/StockOut'))
const StockIn = lazy(() => import('./pages/StockIn'))
const Transfers = lazy(() => import('./pages/Transfers'))
const Payments = lazy(() => import('./pages/Payments'))
const Inventory = lazy(() => import('./pages/Inventory'))
const Ledger = lazy(() => import('./pages/Ledger'))
const Receivables = lazy(() => import('./pages/Receivables'))
const PayablesManage = lazy(() => import('./pages/PayablesManage'))
const Payables = lazy(() => import('./pages/Payables'))
const SalesReport = lazy(() => import('./pages/SalesReport'))
const PurchaseReport = lazy(() => import('./pages/PurchaseReport'))
const Backup = lazy(() => import('./pages/Backup'))
const Users = lazy(() => import('./pages/Users'))

function PageFallback() {
  return (
    <div className="p-4 sm:p-6">
      <Loading />
    </div>
  )
}

/** 仅管理员可访问的页面：非管理员直接回到仪表盘 */
function AdminOnly({ children }: { children: ReactNode }) {
  const { perms } = useAuth()
  return perms.manageUsers ? <>{children}</> : <Navigate to="/" replace />
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    get<{ user: SessionUser | null }>('/auth/me')
      .then((r) => setUser(normalizeUser(r.user)))
      .catch(() => setUser(null))
      .finally(() => setChecking(false))
    const onAuthRequired = () => setUser(null)
    window.addEventListener('auth-required', onAuthRequired)
    return () => window.removeEventListener('auth-required', onAuthRequired)
  }, [])

  if (checking) {
    return <div className="flex h-full items-center justify-center text-sm text-slate-400">加载中…</div>
  }
  if (!user) return <Login onLogin={(u) => setUser(normalizeUser(u))} />

  return (
    <AuthProvider user={user}>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route element={<Layout user={user} onLogout={() => setUser(null)} />}>
            <Route index element={<Dashboard />} />
            <Route path="products" element={<Products />} />
            <Route path="warehouses" element={<Warehouses />} />
            <Route path="partners" element={<Partners />} />
            <Route path="receivers" element={<Receivers />} />
            <Route path="stock-outs" element={<StockOut />} />
            <Route path="stock-ins" element={<StockIn />} />
            <Route path="transfers" element={<Transfers />} />
            <Route path="payments" element={<Payments />} />
            <Route path="receivables" element={<Receivables />} />
            <Route path="purchase-payments" element={<PayablesManage />} />
            <Route path="payables" element={<Payables />} />
            <Route path="purchase-report" element={<PurchaseReport />} />
            <Route path="sales-report" element={<SalesReport />} />
            <Route path="inventory" element={<Inventory />} />
            <Route path="ledger" element={<Ledger />} />
            <Route path="backup" element={<Backup />} />
            <Route path="users" element={<AdminOnly><Users /></AdminOnly>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </AuthProvider>
  )
}
