-- 用户角色：admin 管理员 / operator 录入 / viewer 查看
-- 现有账号默认为管理员，保持原有全部权限
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
