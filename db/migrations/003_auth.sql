-- 简单口令登录：用户表 + 会话表 + 默认管理员账号（admin / Admin@2026）
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

INSERT OR IGNORE INTO users (username, password_hash, display_name)
VALUES ('admin', 'pbkdf2$100000$4cbde78bb5ca8dda0888da7c2253a677$d20463cacc34410e900c47c673d43c7d59f94a55f3a2f03e35f9230bad6f1ece', '管理员');
