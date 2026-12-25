import type { Context } from 'hono'
import type { Bindings } from './db'
import { currentUser } from './auth'

type AppContext = Context<{ Bindings: Bindings }>

const RETENTION_MS = 5 * 24 * 60 * 60 * 1000

function cutoffIso(): string {
  return new Date(Date.now() - RETENTION_MS).toISOString()
}

export async function pruneOperationLogs(c: AppContext): Promise<void> {
  await c.env.DB.prepare('DELETE FROM operation_logs WHERE created_at < ?').bind(cutoffIso()).run()
}

/**
 * 记录对数据有影响的写操作。
 * 仅保留最近 5 天；写日志失败不能影响业务主流程。
 */
export async function logOperation(
  c: AppContext,
  action: 'create' | 'update' | 'delete' | 'restore',
  summary: string,
  detail = '',
): Promise<void> {
  try {
    const user = await currentUser(c)
    const db = c.env.DB
    const now = new Date().toISOString()
    await db.batch([
      db.prepare(
        `INSERT INTO operation_logs (action, summary, detail, user_id, username, display_name, created_at)
         VALUES (?,?,?,?,?,?,?)`,
      ).bind(
        action,
        summary.trim().slice(0, 120),
        detail.trim().slice(0, 300),
        user?.id ?? null,
        user?.username ?? '',
        user?.display_name ?? '',
        now,
      ),
      db.prepare('DELETE FROM operation_logs WHERE created_at < ?').bind(cutoffIso()),
    ])
  } catch (e) {
    console.error('operation log failed', e)
  }
}
