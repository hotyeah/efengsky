import { Hono } from 'hono'
import type { Bindings } from '../db'
import { currentUser } from '../auth'
import { logOperation, pruneOperationLogs } from '../audit'
import {
  SPECS,
  KEEP_AUTO_BACKUPS,
  RestoreError,
  buildSnapshot,
  createAutoBackup,
  restoreFromData,
} from '../backup-core'

type App = Hono<{ Bindings: Bindings }>

interface AutoBackupRow {
  id: number
  created_at: string
  exported_at: string
  source: string
  total_records: number
  size_bytes: number
}

function parseId(raw: string | undefined): number | null {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

export function backupRoutes(app: App) {
  // 备份元数据
  app.get('/api/backup/meta', async (c) => {
    const rows = await c.env.DB.prepare(
      "SELECT key, value FROM settings WHERE key IN ('last_backup','last_restore','last_backup_count')",
    ).all() as unknown as { results: { key: string; value: string }[] }
    const meta: Record<string, string> = {}
    for (const r of rows.results ?? []) meta[r.key] = r.value
    return c.json({
      last_backup: meta.last_backup ?? null,
      last_restore: meta.last_restore ?? null,
      last_backup_count: Number(meta.last_backup_count ?? 0),
    })
  })

  // 操作日志列表（最近 5 天，最多显示最近 100 条）
  app.get('/api/backup/logs', async (c) => {
    await pruneOperationLogs(c)
    const rows = await c.env.DB.prepare(
      `SELECT id, action, summary, detail, username, display_name, created_at
         FROM operation_logs
         ORDER BY created_at DESC, id DESC
         LIMIT 100`,
    ).all() as unknown as {
      results: {
        id: number
        action: string
        summary: string
        detail: string
        username: string
        display_name: string
        created_at: string
      }[]
    }
    return c.json({ rows: rows.results ?? [] })
  })

  // 完整备份下载
  app.get('/api/backup', async (c) => {
    const { snapshot, total } = await buildSnapshot(c.env.DB)
    const stamp = snapshot.exported_at
    await c.env.DB.prepare(
      `INSERT INTO settings (key, value) VALUES ('last_backup', ?), ('last_backup_count', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
    ).bind(stamp, String(total)).run()
    const filename = `inventory_backup_${stamp.slice(0, 10)}.json`
    c.header('Content-Type', 'application/json; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="${filename}"`)
    return c.body(JSON.stringify(snapshot, null, 2))
  })

  // 从备份文件恢复（仅业务数据；兼容 008 之前的旧备份）
  app.post('/api/restore', async (c) => {
    const body = await c.req.json().catch(() => ({})) as {
      app?: string
      exported_at?: string
      data?: unknown
    }
    try {
      const result = await restoreFromData(c.env.DB, body?.data, body?.exported_at)
      const sourceTime = body?.exported_at ? String(body.exported_at) : '未知'
      await logOperation(c, 'restore', '从备份恢复数据', `源备份时间 ${sourceTime} · 恢复 ${result.total} 条记录`)
      return c.json({ ok: true, counts: result.counts, restored_at: result.restored_at })
    } catch (e) {
      if (e instanceof RestoreError) return c.json({ error: e.message }, e.status)
      throw e
    }
  })

  // ---------------- 自动备份（定时快照，存于 auto_backups 表） ----------------

  // 自动备份列表（最近 60 条；实际只保留最近 KEEP_AUTO_BACKUPS 份）
  app.get('/api/auto-backups', async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT id, created_at, exported_at, source, total_records, size_bytes
         FROM auto_backups
         ORDER BY created_at DESC, id DESC
         LIMIT 60`,
    ).all() as unknown as { results: AutoBackupRow[] }
    return c.json({ rows: rows.results ?? [], keep: KEEP_AUTO_BACKUPS })
  })

  // 立即手动备份一份
  app.post('/api/auto-backups/run', async (c) => {
    const user = await currentUser(c)
    const backup = await createAutoBackup(
      c.env.DB,
      'manual',
      user ? { id: user.id, username: user.username, display_name: user.display_name } : undefined,
    )
    return c.json({ ok: true, backup })
  })

  // 下载某份自动备份（与完整备份文件格式相同，可直接用于「从备份恢复」）
  app.get('/api/auto-backups/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    if (!id) return c.json({ error: '自动备份不存在' }, 404)
    const row = await c.env.DB.prepare(
      'SELECT id, created_at, payload FROM auto_backups WHERE id=?',
    ).bind(id).first() as unknown as { id: number; created_at: string; payload: string } | null
    if (!row) return c.json({ error: '自动备份不存在' }, 404)
    const stamp = String(row.created_at).slice(0, 16).replace(/[:T]/g, '-')
    c.header('Content-Type', 'application/json; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="inventory_backup_${stamp}.json"`)
    return c.body(row.payload)
  })

  // 从某份自动备份恢复
  app.post('/api/auto-backups/:id/restore', async (c) => {
    const id = parseId(c.req.param('id'))
    if (!id) return c.json({ error: '自动备份不存在' }, 404)
    const row = await c.env.DB.prepare(
      'SELECT id, created_at, exported_at, payload FROM auto_backups WHERE id=?',
    ).bind(id).first() as unknown as {
      id: number
      created_at: string
      exported_at: string
      payload: string
    } | null
    if (!row) return c.json({ error: '自动备份不存在' }, 404)
    let parsed: { data?: unknown; exported_at?: string }
    try {
      parsed = JSON.parse(row.payload) as { data?: unknown; exported_at?: string }
    } catch {
      return c.json({ error: '自动备份内容已损坏' }, 400)
    }
    if (!parsed?.data) return c.json({ error: '自动备份内容不完整' }, 400)
    try {
      const result = await restoreFromData(c.env.DB, parsed.data, parsed.exported_at ?? row.exported_at)
      await logOperation(
        c,
        'restore',
        '从自动备份恢复数据',
        `快照 #${row.id} · 备份时间 ${row.exported_at} · 恢复 ${result.total} 条记录`,
      )
      return c.json({ ok: true, counts: result.counts, restored_at: result.restored_at })
    } catch (e) {
      if (e instanceof RestoreError) return c.json({ error: e.message }, e.status)
      throw e
    }
  })

  // 删除某份自动备份
  app.delete('/api/auto-backups/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    if (!id) return c.json({ error: '自动备份不存在' }, 404)
    const row = await c.env.DB.prepare(
      'SELECT id, created_at FROM auto_backups WHERE id=?',
    ).bind(id).first() as unknown as { id: number; created_at: string } | null
    if (!row) return c.json({ error: '自动备份不存在' }, 404)
    await c.env.DB.prepare('DELETE FROM auto_backups WHERE id=?').bind(id).run()
    await logOperation(c, 'delete', '删除自动备份', `快照 #${row.id} · ${row.created_at}`)
    return c.json({ ok: true })
  })
}

// 供类型检查引用，确保 SPECS 与备份表清单保持同步
export const BACKUP_TABLES = Object.keys(SPECS)
