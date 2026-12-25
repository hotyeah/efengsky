import { Hono } from 'hono'
import { AppError, type Bindings } from './db'
import { currentUser, hashPassword, verifyPassword, randomToken, sessionCookie, hashToken } from './auth'
import { basicRoutes } from './routes/basic'
import { documentRoutes } from './routes/documents'
import { queryRoutes } from './routes/query'
import { receivablesRoutes } from './routes/receivables'
import { salesRoutes } from './routes/sales'
import { payablesRoutes } from './routes/payables'
import { voucherRoutes } from './routes/vouchers'
import { backupRoutes } from './routes/backup'
import { printRoutes } from './routes/print'
import { categoriesRoutes } from './routes/categories'
import { userRoutes } from './routes/users'
import { logOperation } from './audit'
import { can, normalizeRole, permissionForRequest } from './permissions'

const app = new Hono<{ Bindings: Bindings }>()

app.get('/api/health', (c) => c.json({ ok: true, service: 'efengsky', time: new Date().toISOString() }))

// 鉴权中间件先注册，后续新增任何 /api/* 路由都默认受保护
app.use('/api/*', async (c, next) => {
  const path = c.req.path
  const required = permissionForRequest(c.req.method, path)
  if (required === 'public') return next()
  const user = await currentUser(c)
  if (!user) return c.json({ error: '请先登录' }, 401)
  // self 仅需登录（退出、修改自己的密码），其余按角色权限统一拦截
  if (required !== 'self' && !can(user.role, required)) {
    return c.json({ error: '当前账号无此操作权限' }, 403)
  }
  await next()
})

// ---------------- 认证 ----------------
app.get('/api/auth/me', async (c) => {
  const user = await currentUser(c)
  return c.json({ user })
})

app.post('/api/auth/login', async (c) => {
  const b = await c.req.json().catch(() => ({})) as { username?: string; password?: string }
  const username = String(b.username ?? '').trim()
  const password = String(b.password ?? '')

  // 登录限流：按 用户名 + IP 计数，失败 5 次锁定 15 分钟
  const db = c.env.DB
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'unknown'
  const attemptKey = `${username.toLowerCase()}|${ip}`
  const now = Date.now()
  await db.prepare('DELETE FROM login_attempts WHERE updated_at < ?').bind(now - 86400000).run()
  const attempt = await db.prepare('SELECT fails, locked_until FROM login_attempts WHERE key=?')
    .bind(attemptKey).first() as unknown as { fails: number; locked_until: number } | null
  if (attempt && Number(attempt.locked_until) > now) {
    const mins = Math.max(1, Math.ceil((Number(attempt.locked_until) - now) / 60000))
    return c.json({ error: `尝试过于频繁，请 ${mins} 分钟后再试` }, 429)
  }

  const row = await db.prepare('SELECT * FROM users WHERE username=? AND active=1')
    .bind(username).first() as unknown as { id: number; password_hash: string; display_name: string; role: string } | null
  if (!row || !(await verifyPassword(row.password_hash, password))) {
    const fails = Number(attempt?.fails ?? 0) + 1
    const lockedUntil = fails >= 5 ? now + 15 * 60000 : 0
    await db.prepare(
      `INSERT INTO login_attempts (key, fails, locked_until, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until, updated_at=excluded.updated_at`,
    ).bind(attemptKey, fails, lockedUntil, now).run()
    return c.json({ error: '用户名或密码错误' }, 401)
  }
  // 登录成功清除失败计数
  await db.prepare('DELETE FROM login_attempts WHERE key=?').bind(attemptKey).run()
  const token = randomToken()
  // 数据库只存哈希，cookie 下发原始令牌；即便库泄露也无法反推令牌
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)')
    .bind(await hashToken(token), row.id, now + 7 * 86400000).run()
  c.header('Set-Cookie', sessionCookie(token, c.req.url))
  const role = normalizeRole(row.role)
  return c.json({ user: { id: row.id, username, display_name: row.display_name, role } }, 200)
})

app.post('/api/auth/logout', async (c) => {
  const cookie = c.req.header('cookie') ?? ''
  const match = cookie.match(/inv_session=([^;]+)/)
  if (match) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(await hashToken(decodeURIComponent(match[1]))).run()
  }
  c.header('Set-Cookie', `inv_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
  return c.json({ ok: true })
})

app.post('/api/auth/password', async (c) => {
  const user = await currentUser(c)
  if (!user) return c.json({ error: '请先登录' }, 401)
  const b = await c.req.json().catch(() => ({})) as { old?: string; new?: string }
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id=?')
    .bind(user.id).first() as unknown as { password_hash: string } | null
  if (!row || !(await verifyPassword(row.password_hash, String(b.old ?? '')))) {
    return c.json({ error: '原密码不正确' }, 400)
  }
  const next = String(b.new ?? '')
  if (next.length < 6) return c.json({ error: '新密码至少 6 位' }, 400)
  await c.env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?')
    .bind(await hashPassword(next), user.id).run()
  await logOperation(c, 'update', '修改登录密码', `账号 ${user.username}`)
  // 改密后吊销全部会话，避免旧口令签发的 token 继续有效
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run()
  return c.json({ ok: true })
})

basicRoutes(app)
documentRoutes(app)
queryRoutes(app)
receivablesRoutes(app)
payablesRoutes(app)
voucherRoutes(app)
salesRoutes(app)
backupRoutes(app)
printRoutes(app)
categoriesRoutes(app)
userRoutes(app)

app.notFound((c) => c.json({ error: 'not found', path: c.req.path }, 404))
const UNIQUE_LABEL: Record<string, string> = {
  'products.sku': '产品编码已存在',
  'warehouses.code': '仓库编码已存在',
  'partners.code': '往来单位编码已存在',
  'stock_out.doc_no': '出库单号已存在，请重试',
  'stock_in.doc_no': '入库单号已存在，请重试',
  'payments.doc_no': '收款单号已存在，请重试',
  'purchase_payments.doc_no': '付款单号已存在，请重试',
  'money_vouchers.doc_no': '收付款单号已存在，请重试',
  'users.username': '用户名已存在',
}

app.onError((err, c) => {
  // 业务校验错误属预期行为，不必打完整堆栈
  if (err instanceof AppError) return c.json({ error: err.message }, err.status)
  const message = String((err as { message?: unknown })?.message ?? err)
  const unique = message.match(/UNIQUE constraint failed:\s*([^\s,]+)/i)
  if (unique) {
    const field = unique[1]
    return c.json({ error: UNIQUE_LABEL[field] ?? '数据重复，请检查唯一字段' }, 409)
  }
  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return c.json({ error: '关联数据不存在或仍被引用' }, 400)
  }
  if (/NOT NULL constraint failed/i.test(message)) {
    return c.json({ error: '缺少必填字段' }, 400)
  }
  if (/CHECK constraint failed/i.test(message)) {
    return c.json({ error: '数据不符合约束' }, 400)
  }
  console.error(err)
  // 避免把 SQL / 表结构等内部细节返回给客户端
  return c.json({ error: '服务器内部错误' }, 500)
})

export default app
