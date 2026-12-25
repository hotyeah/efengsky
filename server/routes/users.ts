import { Hono } from 'hono'
import { z } from 'zod'
import { all, one, run, type Bindings } from '../db'
import { currentUser, hashPassword } from '../auth'
import { logOperation } from '../audit'
import { ROLE_LABEL, normalizeRole, type Role } from '../permissions'

type App = Hono<{ Bindings: Bindings }>

interface UserRow {
  id: number
  username: string
  display_name: string
  role: string
  active: number
  created_at: string
  password_hash?: string
}

const reqText = (label: string, max: number) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v)),
    z.string().trim().min(1, `${label}不能为空`).max(max, `${label}过长`),
  )

const usernameSchema = z.preprocess(
  (v) => (v === null || v === undefined ? '' : String(v).trim()),
  z
    .string()
    .regex(/^[A-Za-z0-9_.-]{2,30}$/, '用户名需为 2-30 位字母、数字、下划线、点或短横线'),
)

const passwordSchema = z.preprocess(
  (v) => (v === null || v === undefined ? '' : String(v)),
  z.string().min(6, '密码至少 6 位').max(64, '密码过长'),
)

const roleSchema = z.preprocess(
  (v) => (v === null || v === undefined || v === '' ? 'viewer' : String(v)),
  z.enum(['admin', 'operator', 'viewer'], { errorMap: () => ({ message: '角色不合法' }) }),
)

const activeFlag = z.preprocess(
  (v) => (v === null || v === undefined || v === '' ? undefined : v),
  z.coerce.number().int().min(0, '状态不合法').max(1, '状态不合法').optional(),
)

const createSchema = z.object({
  username: usernameSchema,
  display_name: reqText('姓名', 30),
  password: passwordSchema,
  role: roleSchema,
  active: activeFlag,
})

const updateSchema = z.object({
  display_name: reqText('姓名', 30).optional(),
  password: z.preprocess(
    (v) => (v === null || v === undefined || v === '' ? undefined : v),
    passwordSchema.optional(),
  ),
  role: roleSchema.optional(),
  active: activeFlag,
})

function parseId(raw: string | undefined): number | null {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? '参数不合法'
}

async function activeAdminCount(db: Bindings['DB']): Promise<number> {
  const row = await one<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1",
  )
  return Number(row?.n ?? 0)
}

export function userRoutes(app: App) {
  // 用户列表（仅管理员可访问，由全局权限中间件拦截）
  app.get('/api/users', async (c) => {
    const rows = await all<UserRow>(
      c.env.DB,
      'SELECT id, username, display_name, role, active, created_at FROM users ORDER BY id',
    )
    return c.json(
      rows.map((r) => ({
        id: Number(r.id),
        username: r.username,
        display_name: r.display_name,
        role: normalizeRole(r.role),
        active: Number(r.active),
        created_at: r.created_at,
      })),
    )
  })

  app.post('/api/users', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400)
    const d = parsed.data
    const role: Role = normalizeRole(d.role)
    const id = await run(
      c.env.DB,
      'INSERT INTO users (username, password_hash, display_name, role, active) VALUES (?,?,?,?,?)',
      [d.username, await hashPassword(d.password), d.display_name, role, d.active ?? 1],
    )
    await logOperation(
      c,
      'create',
      `新增用户「${d.display_name}」`,
      `用户名 ${d.username} · 角色 ${ROLE_LABEL[role]}`,
    )
    return c.json({ id }, 201)
  })

  app.put('/api/users/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    if (!id) return c.json({ error: '用户不存在' }, 404)
    const target = await one<UserRow>(
      c.env.DB,
      'SELECT id, username, display_name, role, active, created_at FROM users WHERE id=?',
      [id],
    )
    if (!target) return c.json({ error: '用户不存在' }, 404)

    const body = await c.req.json().catch(() => ({}))
    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400)
    const d = parsed.data

    const currentRole = normalizeRole(target.role)
    const currentActive = Number(target.active)
    const nextRole: Role = d.role !== undefined ? normalizeRole(d.role) : currentRole
    const nextActive = d.active !== undefined ? Number(d.active) : currentActive

    // 防止管理员把自己锁在系统外
    const me = await currentUser(c)
    if (me && me.id === id) {
      if (nextRole !== 'admin') return c.json({ error: '不能修改自己的角色' }, 400)
      if (nextActive === 0) return c.json({ error: '不能停用当前登录账号' }, 400)
      if (d.password) return c.json({ error: '请使用右上角「修改密码」修改自己的密码' }, 400)
    }

    // 至少保留一个启用的管理员
    const wasActiveAdmin = currentRole === 'admin' && currentActive === 1
    const willBeActiveAdmin = nextRole === 'admin' && nextActive === 1
    if (wasActiveAdmin && !willBeActiveAdmin && (await activeAdminCount(c.env.DB)) <= 1) {
      return c.json({ error: '至少保留一个启用的管理员账号' }, 400)
    }

    const sets: string[] = []
    const params: unknown[] = []
    const changes: string[] = []
    if (d.display_name !== undefined) {
      sets.push('display_name=?')
      params.push(d.display_name)
      if (d.display_name !== target.display_name) {
        changes.push(`姓名 ${target.display_name}→${d.display_name}`)
      }
    }
    if (d.role !== undefined) {
      sets.push('role=?')
      params.push(nextRole)
      if (nextRole !== currentRole) {
        changes.push(`角色 ${ROLE_LABEL[currentRole]}→${ROLE_LABEL[nextRole]}`)
      }
    }
    if (d.active !== undefined) {
      sets.push('active=?')
      params.push(nextActive)
      if (nextActive !== currentActive) {
        changes.push(nextActive === 1 ? '启用账号' : '停用账号')
      }
    }
    let passwordChanged = false
    if (d.password) {
      sets.push('password_hash=?')
      params.push(await hashPassword(d.password))
      passwordChanged = true
      changes.push('重置密码')
    }
    if (!sets.length) return c.json({ ok: true })

    params.push(id)
    await run(c.env.DB, `UPDATE users SET ${sets.join(',')} WHERE id=?`, params)
    // 重置密码或停用账号后吊销该用户全部会话
    if (passwordChanged || nextActive === 0) {
      await run(c.env.DB, 'DELETE FROM sessions WHERE user_id=?', [id])
    }
    await logOperation(
      c,
      'update',
      `修改用户「${d.display_name ?? target.display_name}」`,
      changes.join(' · '),
    )
    return c.json({ ok: true })
  })

  app.delete('/api/users/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    if (!id) return c.json({ error: '用户不存在' }, 404)
    const target = await one<UserRow>(
      c.env.DB,
      'SELECT id, username, display_name, role, active, created_at FROM users WHERE id=?',
      [id],
    )
    if (!target) return c.json({ error: '用户不存在' }, 404)

    const me = await currentUser(c)
    if (me && me.id === id) return c.json({ error: '不能删除当前登录账号' }, 400)

    const targetRole = normalizeRole(target.role)
    if (targetRole === 'admin' && Number(target.active) === 1 && (await activeAdminCount(c.env.DB)) <= 1) {
      return c.json({ error: '至少保留一个启用的管理员账号' }, 400)
    }

    await run(c.env.DB, 'DELETE FROM sessions WHERE user_id=?', [id])
    await run(c.env.DB, 'DELETE FROM users WHERE id=?', [id])
    await logOperation(
      c,
      'delete',
      `删除用户「${target.display_name}」`,
      `用户名 ${target.username} · 角色 ${ROLE_LABEL[targetRole]}`,
    )
    return c.json({ ok: true })
  })
}
