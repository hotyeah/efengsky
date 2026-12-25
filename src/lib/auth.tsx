import { createContext, useContext, type ReactNode } from 'react'

export const ROLES = ['admin', 'operator', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export interface SessionUser {
  id: number
  username: string
  display_name: string
  role: Role
}

export const ROLE_LABEL: Record<Role, string> = {
  admin: '管理员',
  operator: '录入',
  viewer: '查看',
}

export const ROLE_DESC: Record<Role, string> = {
  admin: '全部功能：查询、新增、修改、删除、恢复备份、用户管理',
  operator: '除删除、修改、恢复备份外的全部功能：可查询、新增单据、下载、打印、执行备份',
  viewer: '仅可查看、查询、下载与打印，不能新增、修改、删除或恢复备份',
}

export const ROLE_BADGE: Record<Role, string> = {
  admin: 'bg-brand-50 text-brand-700',
  operator: 'bg-emerald-50 text-emerald-700',
  viewer: 'bg-slate-100 text-slate-600',
}

export interface Perms {
  read: boolean
  create: boolean
  update: boolean
  delete: boolean
  restore: boolean
  backup: boolean
  manageUsers: boolean
}

const ROLE_PERMS: Record<Role, Perms> = {
  admin: { read: true, create: true, update: true, delete: true, restore: true, backup: true, manageUsers: true },
  operator: { read: true, create: true, update: false, delete: false, restore: false, backup: true, manageUsers: false },
  viewer: { read: true, create: false, update: false, delete: false, restore: false, backup: false, manageUsers: false },
}

export function normalizeRole(raw: unknown): Role {
  return typeof raw === 'string' && (ROLES as readonly string[]).includes(raw) ? (raw as Role) : 'viewer'
}

export function normalizeUser(raw: Partial<SessionUser> | null | undefined): SessionUser | null {
  if (!raw || !raw.username) return null
  return {
    id: Number(raw.id ?? 0),
    username: String(raw.username),
    display_name: String(raw.display_name ?? raw.username),
    role: normalizeRole(raw.role),
  }
}

export function permsOf(role: Role): Perms {
  return ROLE_PERMS[role] ?? ROLE_PERMS.viewer
}

const AuthContext = createContext<SessionUser | null>(null)

export function AuthProvider({ user, children }: { user: SessionUser; children: ReactNode }) {
  return <AuthContext.Provider value={user}>{children}</AuthContext.Provider>
}

export function useAuth(): { user: SessionUser; perms: Perms } {
  const user = useContext(AuthContext)
  if (!user) throw new Error('useAuth must be used within AuthProvider')
  return { user, perms: permsOf(user.role) }
}
