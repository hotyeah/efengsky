-- 013：自动备份快照（定时 Worker 每天写入完整 JSON 快照，保留最近 30 份）
-- 注意：auto_backups 不在业务备份表清单内，避免快照自我嵌套
CREATE TABLE IF NOT EXISTS auto_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  exported_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'cron',
  total_records INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auto_backups_created ON auto_backups(created_at DESC, id DESC);
