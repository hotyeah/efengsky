-- 进销存管理系统 D1 / SQLite 结构
-- 金额字段单位：分（INTEGER）；数量字段：REAL（支持公斤小数）

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'rice',
  unit TEXT NOT NULL DEFAULT '包',
  spec TEXT,
  reference_price INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  location TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'customer',
  contact TEXT,
  phone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS receivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_in (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL DEFAULT 'purchase',
  occur_date TEXT NOT NULL,
  warehouse_id INTEGER NOT NULL,
  partner_id INTEGER,
  total_amount INTEGER NOT NULL DEFAULT 0,
  remark TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  linked_out_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (partner_id) REFERENCES partners(id)
);

CREATE TABLE IF NOT EXISTS stock_in_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stock_in_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  warehouse_id INTEGER,
  quantity REAL NOT NULL,
  unit_price INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  remark TEXT,
  FOREIGN KEY (stock_in_id) REFERENCES stock_in(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS stock_out (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  biz_type TEXT NOT NULL DEFAULT 'sale',
  occur_date TEXT NOT NULL,
  warehouse_id INTEGER NOT NULL,
  dest_warehouse_id INTEGER,
  partner_id INTEGER,
  receiver_id INTEGER,
  remark TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (dest_warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (partner_id) REFERENCES partners(id),
  FOREIGN KEY (receiver_id) REFERENCES receivers(id)
);

CREATE TABLE IF NOT EXISTS stock_out_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stock_out_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  warehouse_id INTEGER,
  quantity REAL NOT NULL,
  unit_price INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  received_quantity REAL NOT NULL DEFAULT 0,
  received_amount INTEGER NOT NULL DEFAULT 0,
  remark TEXT,
  FOREIGN KEY (stock_out_id) REFERENCES stock_out(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  stock_out_id INTEGER,
  stock_out_item_id INTEGER,
  partner_id INTEGER,
  pay_date TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT '现金',
  receiver_id INTEGER,
  voucher_id INTEGER,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (stock_out_id) REFERENCES stock_out(id) ON DELETE SET NULL,
  FOREIGN KEY (stock_out_item_id) REFERENCES stock_out_items(id) ON DELETE SET NULL,
  FOREIGN KEY (partner_id) REFERENCES partners(id),
  FOREIGN KEY (receiver_id) REFERENCES receivers(id)
);

CREATE TABLE IF NOT EXISTS purchase_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  stock_in_id INTEGER,
  stock_in_item_id INTEGER,
  partner_id INTEGER,
  pay_date TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  quantity REAL NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT '转账',
  voucher_id INTEGER,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (stock_in_id) REFERENCES stock_in(id) ON DELETE SET NULL,
  FOREIGN KEY (stock_in_item_id) REFERENCES stock_in_items(id) ON DELETE SET NULL,
  FOREIGN KEY (partner_id) REFERENCES partners(id)
);

CREATE TABLE IF NOT EXISTS money_vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL DEFAULT 'receipt',
  partner_id INTEGER,
  bank_date TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT '转账',
  receiver_id INTEGER,
  bank_ref TEXT,
  bank_account TEXT,
  counterparty TEXT,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory (
  product_id INTEGER NOT NULL,
  warehouse_id INTEGER NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (product_id, warehouse_id),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

CREATE TABLE IF NOT EXISTS stock_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occur_date TEXT NOT NULL,
  product_id INTEGER NOT NULL,
  warehouse_id INTEGER NOT NULL,
  txn_type TEXT NOT NULL,
  quantity REAL NOT NULL,
  balance_after REAL NOT NULL DEFAULT 0,
  ref_doc_type TEXT,
  ref_doc_id INTEGER,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- 系统操作日志（备份/恢复等；不随业务备份恢复而清空）
CREATE TABLE IF NOT EXISTS operation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 迁移版本记录（scripts/migrate.mjs 维护；不属于业务备份）
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- 登录失败计数与临时锁定（防爆破）
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- 自动备份快照（定时 Worker 每天写入完整 JSON 快照，保留最近 30 份）
-- 注意：auto_backups 不在业务备份表清单内，避免快照自我嵌套
CREATE TABLE IF NOT EXISTS auto_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  exported_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'cron',
  total_records INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  -- 业务数据 SHA-256 指纹（排除 settings 备份元数据键）；定时备份据此判断数据是否有变化
  data_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_auto_backups_created ON auto_backups(created_at DESC, id DESC);

-- 显式主键分配序列（业务表写入显式 ID，不能依赖 MAX(id)+1）
CREATE TABLE IF NOT EXISTS id_sequences (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  -- 角色：admin 管理员 / operator 录入 / viewer 查看
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS sessions (
  -- 存会话令牌的 SHA-256 哈希（64 位十六进制），不存原始令牌
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stock_out_date ON stock_out(occur_date);
CREATE INDEX IF NOT EXISTS idx_stock_out_warehouse ON stock_out(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_out_biz ON stock_out(biz_type);
CREATE INDEX IF NOT EXISTS idx_stock_in_date ON stock_in(occur_date);
CREATE INDEX IF NOT EXISTS idx_ledger_product_wh ON stock_ledger(product_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(pay_date);
CREATE INDEX IF NOT EXISTS idx_payments_out ON payments(stock_out_id);
CREATE INDEX IF NOT EXISTS idx_out_items_out ON stock_out_items(stock_out_id);
CREATE INDEX IF NOT EXISTS idx_out_items_product ON stock_out_items(product_id);
CREATE INDEX IF NOT EXISTS idx_out_items_warehouse ON stock_out_items(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_in_items_in ON stock_in_items(stock_in_id);
CREATE INDEX IF NOT EXISTS idx_in_items_product ON stock_in_items(product_id);
CREATE INDEX IF NOT EXISTS idx_in_items_warehouse ON stock_in_items(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_payments_item ON payments(stock_out_item_id);
CREATE INDEX IF NOT EXISTS idx_ledger_date ON stock_ledger(occur_date);
CREATE INDEX IF NOT EXISTS idx_stock_in_linked ON stock_in(linked_out_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_date ON purchase_payments(pay_date);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_in ON purchase_payments(stock_in_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_item ON purchase_payments(stock_in_item_id);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_date ON money_vouchers(bank_date);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_partner ON money_vouchers(partner_id);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_direction ON money_vouchers(direction);
CREATE INDEX IF NOT EXISTS idx_payments_voucher ON payments(voucher_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_voucher ON purchase_payments(voucher_id);
CREATE INDEX IF NOT EXISTS idx_payments_voucher_item ON payments(voucher_id, stock_out_item_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_voucher_item ON purchase_payments(voucher_id, stock_in_item_id);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_dir_date ON money_vouchers(direction, bank_date);
CREATE INDEX IF NOT EXISTS idx_operation_logs_created ON operation_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_out_items_out_product ON stock_out_items(stock_out_id, product_id);
CREATE INDEX IF NOT EXISTS idx_stock_in_items_in_product ON stock_in_items(stock_in_id, product_id);

-- 收款视图：按出库单与明细行计算 已收/未收/状态
CREATE VIEW IF NOT EXISTS v_out_pay AS
SELECT
    o.id, o.doc_no, o.occur_date, o.biz_type, o.warehouse_id,
    COALESCE(REPLACE(GROUP_CONCAT(DISTINCT iw.name), ',', '、'), w.name) AS warehouse_name,
    o.partner_id, pt.name AS partner_name,
    COALESCE(SUM(i.amount), 0) AS amount,
    COALESCE(SUM(i.received_amount), 0) AS paid_amount,
    MAX(0, COALESCE(SUM(i.amount), 0) - COALESCE(SUM(i.received_amount), 0)) AS unpaid_amount,
    CASE
        WHEN COALESCE(SUM(i.amount), 0) <= 0 THEN 'no_amount'
        WHEN COALESCE(SUM(i.received_amount), 0) <= 0 THEN 'pending'
        WHEN COALESCE(SUM(i.received_amount), 0) >= SUM(i.amount) THEN 'paid'
        ELSE 'partial'
    END AS pay_state
FROM stock_out o
LEFT JOIN warehouses w ON w.id = o.warehouse_id
LEFT JOIN partners pt ON pt.id = o.partner_id
LEFT JOIN stock_out_items i ON i.stock_out_id = o.id
LEFT JOIN warehouses iw ON iw.id = COALESCE(i.warehouse_id, o.warehouse_id)
GROUP BY o.id;

-- 收款视图：按出库明细行
CREATE VIEW IF NOT EXISTS v_item_pay AS
SELECT
    i.id AS item_id, i.stock_out_id, o.doc_no, o.occur_date,
    i.product_id, pr.name AS product_name,
    i.quantity, i.amount,
    i.received_quantity, i.received_amount,
    MAX(0, i.quantity - i.received_quantity) AS unpaid_quantity,
    MAX(0, i.amount - i.received_amount) AS unpaid_amount
FROM stock_out_items i
JOIN stock_out o ON o.id = i.stock_out_id
JOIN products pr ON pr.id = i.product_id;

-- 应付视图：按采购入库单汇总应付/已付/未付
CREATE VIEW IF NOT EXISTS v_in_pay AS
SELECT
    s.id, s.doc_no, s.occur_date, s.source_type, s.warehouse_id,
    COALESCE(REPLACE(GROUP_CONCAT(DISTINCT iw.name), ',', '、'), w.name) AS warehouse_name,
    s.partner_id, pt.name AS partner_name,
    COALESCE(SUM(i.quantity), 0) AS quantity,
    COALESCE(SUM(i.amount), 0) AS amount,
    COALESCE(SUM(COALESCE(pd.paid_qty, 0)), 0) AS paid_quantity,
    COALESCE(SUM(COALESCE(pd.paid_amt, 0)), 0) AS paid_amount,
    MAX(0, COALESCE(SUM(i.quantity), 0) - COALESCE(SUM(COALESCE(pd.paid_qty, 0)), 0)) AS unpaid_quantity,
    MAX(0, COALESCE(SUM(i.amount), 0) - COALESCE(SUM(COALESCE(pd.paid_amt, 0)), 0)) AS unpaid_amount,
    CASE
        WHEN COALESCE(SUM(i.amount), 0) <= 0 THEN 'no_amount'
        WHEN COALESCE(SUM(COALESCE(pd.paid_amt, 0)), 0) <= 0 THEN 'pending'
        WHEN COALESCE(SUM(COALESCE(pd.paid_amt, 0)), 0) >= SUM(i.amount) THEN 'paid'
        ELSE 'partial'
    END AS pay_state
FROM stock_in s
LEFT JOIN warehouses w ON w.id = s.warehouse_id
LEFT JOIN partners pt ON pt.id = s.partner_id
LEFT JOIN stock_in_items i ON i.stock_in_id = s.id
LEFT JOIN warehouses iw ON iw.id = COALESCE(i.warehouse_id, s.warehouse_id)
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt, SUM(quantity) AS paid_qty
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id
GROUP BY s.id;

-- 应付视图：按采购入库明细行（含明细行入库仓）
CREATE VIEW IF NOT EXISTS v_in_item_pay AS
SELECT
    i.id AS item_id, i.stock_in_id, s.doc_no, s.occur_date,
    i.product_id, pr.name AS product_name,
    i.quantity, i.amount,
    i.warehouse_id, iw.name AS warehouse_name,
    COALESCE(pd.paid_qty, 0) AS paid_quantity,
    COALESCE(pd.paid_amt, 0) AS paid_amount,
    MAX(0, i.quantity - COALESCE(pd.paid_qty, 0)) AS unpaid_quantity,
    MAX(0, i.amount - COALESCE(pd.paid_amt, 0)) AS unpaid_amount
FROM stock_in_items i
JOIN stock_in s ON s.id = i.stock_in_id
JOIN products pr ON pr.id = i.product_id
LEFT JOIN warehouses iw ON iw.id = COALESCE(i.warehouse_id, s.warehouse_id)
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt, SUM(quantity) AS paid_qty
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id;
