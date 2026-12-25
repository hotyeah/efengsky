import type { D1Database } from '@cloudflare/workers-types'
import { normalizeRole, type Role } from './permissions'

export const SESSION_COOKIE = 'inv_session'
export const SESSION_DAYS = 7

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 100000, hash: 'SHA-256' },
    key,
    256,
  )
  return `pbkdf2$100000$${toHex(salt)}$${toHex(bits)}`
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    const [scheme, iter, saltHex, hashHex] = stored.split('$')
    if (scheme !== 'pbkdf2') return false
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: fromHex(saltHex) as unknown as BufferSource, iterations: Number(iter), hash: 'SHA-256' },
      key,
      256,
    )
    return toHex(bits) === hashHex
  } catch {
    return false
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

export interface AuthUser {
  id: number
  username: string
  display_name: string
  role: Role
}

export async function currentUser(c: { env: { DB: D1Database }; req: { header: (n: string) => string | undefined } }): Promise<AuthUser | null> {
  const token = parseCookies(c.req.header('cookie') ?? null)[SESSION_COOKIE]
  if (!token) return null
  // 数据库只存令牌的 SHA-256 哈希，cookie 里的原始令牌先哈希再比对
  const tokenHash = await hashToken(token)
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.active, s.expires_at
       FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token=?`,
  ).bind(tokenHash).first() as unknown as (Omit<AuthUser, 'role'> & { role: string; active: number; expires_at: number }) | null
  if (!row || !row.active) return null
  if (Number(row.expires_at) < Date.now()) {
    // 顺手清理过期会话，避免 sessions 表无限增长
    await c.env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(tokenHash).run()
    return null
  }
  return {
    id: Number(row.id),
    username: row.username,
    display_name: row.display_name,
    role: normalizeRole(row.role),
  }
}

export function sessionCookie(token: string, reqUrl: string): string {
  const secure = new URL(reqUrl).protocol === 'https:' ? '; Secure' : ''
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`
}

export function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
}

/** 会话令牌只以 SHA-256 哈希落库：即便数据库泄露，也无法反推出 cookie 中的原始令牌 */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return toHex(digest)
}
