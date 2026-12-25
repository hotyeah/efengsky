import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  LayoutDashboard, Package, Warehouse, Users, ArrowUpRight,
  ArrowDownRight, ArrowLeftRight, Receipt, Boxes, ScrollText,
  Menu, X, Wallet, LogOut, KeyRound, DatabaseBackup, TrendingUp,
  HandCoins, CircleDollarSign, ShoppingCart, Contact, UserCog, ChevronDown,
  PanelLeft, PanelLeftClose, PanelLeftOpen, PanelTop,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { post } from '../lib/api'
import { Modal, Field } from './ui'
import { useToast } from './Toast'
import { ROLE_BADGE, ROLE_LABEL, permsOf, type SessionUser } from '../lib/auth'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  adminOnly?: boolean
}

interface NavGroup {
  title: string
  items: NavItem[]
}

const groups: NavGroup[] = [
  {
    title: '概览',
    items: [{ to: '/', label: '仪表盘', icon: LayoutDashboard }],
  },
  {
    title: '基础资料',
    items: [
      { to: '/products', label: '产品管理', icon: Package },
      { to: '/warehouses', label: '仓库管理', icon: Warehouse },
      { to: '/partners', label: '往来单位', icon: Users },
      { to: '/receivers', label: '收付款人', icon: Contact },
    ],
  },
  {
    title: '业务单据',
    items: [
      { to: '/stock-outs', label: '出库单', icon: ArrowUpRight },
      { to: '/stock-ins', label: '入库单', icon: ArrowDownRight },
      { to: '/transfers', label: '仓库调拨', icon: ArrowLeftRight },
      { to: '/payments', label: '收款管理', icon: Receipt },
      { to: '/receivables', label: '应收查询', icon: Wallet },
      { to: '/purchase-payments', label: '应付管理', icon: HandCoins },
      { to: '/payables', label: '应付查询', icon: CircleDollarSign },
      { to: '/purchase-report', label: '采购查询', icon: ShoppingCart },
      { to: '/sales-report', label: '销售查询', icon: TrendingUp },
    ],
  },
  {
    title: '库存与数据',
    items: [
      { to: '/inventory', label: '库存查询', icon: Boxes },
      { to: '/ledger', label: '库存流水', icon: ScrollText },
      { to: '/backup', label: '数据备份', icon: DatabaseBackup },
    ],
  },
  {
    title: '系统管理',
    items: [{ to: '/users', label: '用户管理', icon: UserCog, adminOnly: true }],
  },
]

type NavMode = 'top' | 'side'
const NAV_MODE_KEY = 'inventory_nav_mode'
const SIDEBAR_COLLAPSED_KEY = 'inventory_sidebar_collapsed'

/** 左侧导航内容（桌面侧栏与移动端抽屉共用） */
function SidebarNav({
  groups: navGroups,
  collapsed = false,
  onNavigate,
  onCollapse,
  onClose,
}: {
  groups: NavGroup[]
  collapsed?: boolean
  onNavigate?: () => void
  onCollapse?: () => void
  onClose?: () => void
}) {
  return (
    <>
      <div className={`flex h-16 items-center justify-between px-5 ${collapsed ? 'lg:flex-col lg:justify-center lg:gap-1 lg:px-2' : ''}`}>
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
            进
          </div>
          <div className={collapsed ? 'lg:hidden' : ''}>
            <div className="text-sm font-semibold text-white">进销存管理</div>
            <div className="text-[10px] text-slate-500">Inventory System</div>
          </div>
        </div>
        {onClose && (
          <button className="text-slate-400 hover:text-white lg:hidden" onClick={onClose} aria-label="关闭菜单">
            <X size={18} />
          </button>
        )}
        {onCollapse && (
          <button
            className="hidden text-slate-400 hover:text-white lg:block"
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
            onClick={onCollapse}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        )}
      </div>
      <nav className={`flex-1 overflow-y-auto px-3 pb-4 ${collapsed ? 'lg:px-2' : ''}`} aria-label="主导航">
        {navGroups.map((g) => (
          <div key={g.title} className="mb-4">
            <div className={`mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500 ${collapsed ? 'lg:hidden' : ''}`}>
              {g.title}
            </div>
            {g.items.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  title={item.label}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `mb-0.5 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? 'bg-brand-600/20 font-medium text-brand-300'
                        : 'hover:bg-slate-800 hover:text-white'
                    } ${collapsed ? 'lg:justify-center lg:px-2' : ''}`
                  }
                >
                  <Icon size={16} />
                  <span className={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>
      <div className={`border-t border-slate-800 px-5 py-3 text-[10px] text-slate-500 ${collapsed ? 'lg:hidden' : ''}`}>
        Cloudflare D1 · v0.1.0
      </div>
    </>
  )
}

export default function Layout({
  user,
  onLogout,
}: {
  user: SessionUser
  onLogout: () => void
}) {
  const perms = permsOf(user.role)
  const visibleGroups = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.adminOnly || perms.manageUsers) }))
    .filter((g) => g.items.length > 0)
  const [navMode, setNavMode] = useState<NavMode>(() =>
    localStorage.getItem(NAV_MODE_KEY) === 'side' ? 'side' : 'top',
  )
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true',
  )
  const [open, setOpen] = useState(false)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const location = useLocation()
  const navRef = useRef<HTMLElement | null>(null)
  const toast = useToast()

  useEffect(() => {
    localStorage.setItem(NAV_MODE_KEY, navMode)
  }, [navMode])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed))
  }, [collapsed])

  // 路由切换后收起所有菜单
  useEffect(() => {
    setOpen(false)
    setOpenGroup(null)
  }, [location.pathname])

  // 点击空白处 / 按 Esc 收起顶部下拉菜单
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenGroup(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenGroup(null)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const current = groups.flatMap((g) => g.items).find((i) => i.to === location.pathname)
  useEffect(() => {
    document.title = current ? `${current.label} · 进销存` : '进销存管理系统'
  }, [current])

  const logout = async () => {
    await post('/auth/logout', {})
    onLogout()
  }

  const changePwd = async () => {
    setErr('')
    setMsg('')
    try {
      await post('/auth/password', { old: oldPwd, new: newPwd })
      setOldPwd('')
      setNewPwd('')
      setMsg('密码修改成功，请重新登录')
      toast.success('密码修改成功，请重新登录')
      // 改密会吊销全部会话，稍后回到登录页
      setTimeout(onLogout, 1200)
    } catch (e) {
      setErr((e as Error).message)
      toast.error((e as Error).message)
    }
  }

  const toggleNavMode = () => {
    setOpenGroup(null)
    setOpen(false)
    setNavMode((m) => (m === 'top' ? 'side' : 'top'))
  }

  const groupActive = (g: NavGroup) => g.items.some((i) => i.to === location.pathname)

  // 右侧操作区：深色（顶部导航栏）与浅色（侧栏模式页头）两种配色
  const renderActions = (dark: boolean, withMenuButton = true) => {
    const btnCls = dark
      ? 'rounded-lg p-2 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white'
      : 'btn-ghost !px-2 !py-1'
    const toggleLabel = navMode === 'top' ? '导航置左' : '导航置顶'
    return (
      <div className="flex items-center gap-1 sm:gap-2">
        <span className="hidden text-xs text-slate-400 xl:inline">按产品 · 按仓库</span>
        <span
          className={`hidden rounded-full px-2.5 py-1 text-xs sm:inline ${
            dark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {user.display_name}
        </span>
        <span
          className={`rounded-full px-2 py-1 text-[11px] font-medium ${ROLE_BADGE[user.role]}`}
          title="当前账号角色"
        >
          {ROLE_LABEL[user.role]}
        </span>
        <button
          className={`${btnCls} inline-flex items-center gap-1.5`}
          title={toggleLabel}
          aria-label={toggleLabel}
          data-testid="nav-mode-toggle"
          onClick={toggleNavMode}
        >
          {navMode === 'top' ? <PanelLeft size={dark ? 16 : 15} /> : <PanelTop size={dark ? 16 : 15} />}
          <span className="hidden text-xs xl:inline">{toggleLabel}</span>
        </button>
        <button className={btnCls} title="修改密码" aria-label="修改密码" onClick={() => setPwdOpen(true)}>
          <KeyRound size={dark ? 16 : 15} />
        </button>
        <button className={btnCls} title="退出登录" aria-label="退出登录" onClick={() => void logout()}>
          <LogOut size={dark ? 16 : 15} />
        </button>
        {withMenuButton && (
          <button
            className={`${btnCls} lg:hidden`}
            onClick={() => setOpen(true)}
            aria-label="打开菜单"
          >
            <Menu size={dark ? 20 : 18} />
          </button>
        )}
      </div>
    )
  }

  const mobileDrawer: ReactNode = open && (
    <div className="fixed inset-0 z-40 lg:hidden">
      <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
      <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-slate-900 text-slate-300 shadow-2xl">
        <SidebarNav groups={visibleGroups} onNavigate={() => setOpen(false)} onClose={() => setOpen(false)} />
      </aside>
    </div>
  )

  const pwdModal = (
    <Modal open={pwdOpen} title="修改密码" onClose={() => setPwdOpen(false)} width="max-w-sm">
      <div className="space-y-4">
        <Field label="原密码"><input className="input" type="password" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} /></Field>
        <Field label="新密码（至少 6 位）"><input className="input" type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} /></Field>
        {err && <p className="text-sm text-red-600">{err}</p>}
        {msg && <p className="text-sm text-emerald-600">{msg}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setPwdOpen(false)}>关闭</button>
          <button className="btn-primary" onClick={() => void changePwd()}>保存</button>
        </div>
      </div>
    </Modal>
  )

  // ---------------- 顶部导航模式 ----------------
  if (navMode === 'top') {
    return (
      <div className="flex h-full flex-col">
        <header className="z-30 shrink-0 border-b border-slate-800 bg-slate-900 text-slate-200 shadow-sm">
          <div className="flex h-16 items-center gap-2 px-4 sm:gap-3 sm:px-5">
            <NavLink to="/" className="flex shrink-0 items-center gap-2" title="返回仪表盘">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
                进
              </div>
              <div className="leading-tight">
                <div className="text-sm font-semibold text-white">进销存管理</div>
                <div className="hidden text-[10px] text-slate-500 sm:block">Inventory System</div>
              </div>
            </NavLink>

            {/* 桌面端顶部导航：分组下拉 */}
            <nav ref={navRef} className="ml-3 hidden h-full items-center gap-0.5 lg:flex" aria-label="主导航">
              {visibleGroups.map((g) => {
                if (g.items.length === 1) {
                  const item = g.items[0]
                  const Icon = item.icon
                  return (
                    <NavLink
                      key={g.title}
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        `flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                          isActive
                            ? 'bg-brand-600/20 font-medium text-brand-300'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`
                      }
                    >
                      <Icon size={16} />
                      <span>{item.label}</span>
                    </NavLink>
                  )
                }
                const active = groupActive(g)
                const isOpen = openGroup === g.title
                return (
                  <div
                    key={g.title}
                    className="relative h-full"
                    onMouseEnter={() => setOpenGroup(g.title)}
                    onMouseLeave={() => setOpenGroup((cur) => (cur === g.title ? null : cur))}
                  >
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={isOpen}
                      onClick={() => setOpenGroup(isOpen ? null : g.title)}
                      className={`flex h-full items-center gap-1 px-3 text-sm transition-colors ${
                        active || isOpen
                          ? 'bg-brand-600/20 font-medium text-brand-300'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <span>{g.title}</span>
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {isOpen && (
                      <div className="absolute left-0 top-full pt-2">
                        <div
                          role="menu"
                          className="w-56 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-700 shadow-xl"
                        >
                          <div className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            {g.title}
                          </div>
                          {g.items.map((item) => {
                            const Icon = item.icon
                            return (
                              <NavLink
                                key={item.to}
                                to={item.to}
                                role="menuitem"
                                className={({ isActive }) =>
                                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                                    isActive
                                      ? 'bg-brand-50 font-medium text-brand-700'
                                      : 'text-slate-700 hover:bg-slate-100'
                                  }`
                                }
                              >
                                <Icon size={15} />
                                <span>{item.label}</span>
                              </NavLink>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </nav>

            <div className="ml-auto">{renderActions(true)}</div>
          </div>
        </header>

        <main className="flex-1 overflow-auto p-4 sm:p-6">
          <Outlet />
        </main>

        {mobileDrawer}
        {pwdModal}
      </div>
    )
  }

  // ---------------- 左侧导航模式 ----------------
  return (
    <div className="flex h-full">
      {open && (
        <div className="fixed inset-0 z-20 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-60 flex-col bg-slate-900 text-slate-300 shadow-2xl transition-transform lg:static lg:translate-x-0 lg:shadow-none lg:transition-[width] ${
          open ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-16' : ''}`}
      >
        <SidebarNav
          groups={visibleGroups}
          collapsed={collapsed}
          onNavigate={() => setOpen(false)}
          onCollapse={() => setCollapsed((v) => !v)}
          onClose={() => setOpen(false)}
        />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-5">
          <button className="text-slate-500 lg:hidden" onClick={() => setOpen(true)} aria-label="打开菜单">
            <Menu size={20} />
          </button>
          <div className="text-base font-semibold text-slate-800">{current?.label ?? '进销存管理'}</div>
          <div className="ml-auto">{renderActions(false, false)}</div>
        </header>
        <main className="flex-1 overflow-auto p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      {pwdModal}
    </div>
  )
}
