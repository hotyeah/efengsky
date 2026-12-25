import { createAutoBackup, KEEP_AUTO_BACKUPS } from '../server/backup-core'

interface Env {
  DB: D1Database
}

export default {
  // 定时触发：每天北京时间 03:00 检查数据，有变化才生成快照写入 auto_backups
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      try {
        const r = await createAutoBackup(env.DB, 'cron', undefined, { skipIfUnchanged: true })
        if (r.skipped) {
          console.log(`auto backup skipped: data unchanged since #${r.id} (${r.created_at})`)
          try {
            await env.DB.prepare(
              `INSERT INTO operation_logs (action, summary, detail, user_id, username, display_name, created_at)
               VALUES ('backup', '自动备份跳过（数据无变化）', ?, NULL, '', '系统', ?)`,
            ).bind(`与快照 #${r.id} 数据一致，未生成新快照`, new Date().toISOString()).run()
          } catch {
            /* 记录跳过日志失败时忽略 */
          }
          return
        }
        console.log(`auto backup ok: #${r.id} ${r.total_records} records ${(r.size_bytes / 1024).toFixed(1)}KB (keep ${KEEP_AUTO_BACKUPS})`)
      } catch (e) {
        const message = String((e as { message?: unknown })?.message ?? e)
        console.error('auto backup failed:', message)
        try {
          await env.DB.prepare(
            `INSERT INTO operation_logs (action, summary, detail, user_id, username, display_name, created_at)
             VALUES ('backup', '自动备份失败', ?, NULL, '', '系统', ?)`,
          ).bind(message.slice(0, 300), new Date().toISOString()).run()
        } catch {
          /* 记录失败日志失败时忽略，避免掩盖原始错误 */
        }
        throw e
      }
    })())
  },

  // 仅提供健康检查，不暴露任何数据接口
  async fetch(): Promise<Response> {
    return new Response(JSON.stringify({ ok: true, service: 'efengsky-backup' }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  },
}
