/**
 * 角色与权限定义（服务端与测试共用，纯函数、无运行时依赖）。
 *
 * - admin    管理员：全部功能，含修改、删除、恢复备份与用户管理
 * - operator 录入：除删除、修改、恢复备份外的全部功能（可查询、新增、打印、导出、执行备份）
 * - viewer   查看：仅查看、查询、下载、打印
 */
export const ROLES = ['admin', 'operator', 'viewer'] as const
export type Role = (typeof ROLES)[number]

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

export type Permission =
  | 'read'
  | 'create'
  | 'update'
  | 'delete'
  | 'restore'
  | 'backup'
  | 'manage_users'

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: ['read', 'create', 'update', 'delete', 'restore', 'backup', 'manage_users'],
  operator: ['read', 'create', 'backup'],
  viewer: ['read'],
}

export function normalizeRole(raw: unknown): Role {
  return typeof raw === 'string' && (ROLES as readonly string[]).includes(raw)
    ? (raw as Role)
    : 'viewer'
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission)
}

/** 请求所需的权限分类：public 无需登录，self 仅需登录（改密、退出等账号自助操作） */
export type RequestPermission = Permission | 'public' | 'self'

/**
 * 按 HTTP 方法与路径判定所需权限，供全局鉴权中间件统一拦截。
 * 规则：GET 只读；DELETE 删除；PUT/PATCH 修改；POST 新增，恢复/备份/账号自助单独识别。
 */
export function permissionForRequest(method: string, path: string): RequestPermission {
  const m = method.toUpperCase()
  if (path === '/api/health' || path === '/api/auth/login') return 'public'
  if (path === '/api/auth/logout' || path === '/api/auth/password') return 'self'
  if (path === '/api/users' || path.startsWith('/api/users/')) return 'manage_users'
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return 'read'
  if (m === 'POST') {
    if (path === '/api/restore' || /^\/api\/auto-backups\/[^/]+\/restore$/.test(path)) return 'restore'
    if (path === '/api/auto-backups/run') return 'backup'
    return 'create'
  }
  if (m === 'DELETE') return 'delete'
  // PUT / PATCH 以及未知方法一律按「修改」处理，仅管理员可用
  return 'update'
}
