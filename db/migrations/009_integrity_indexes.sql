-- 009: ID 序列、收款明细视图补数量、复合索引
-- 全部可重复执行；不删除任何业务数据。

-- 1) 显式主键分配序列
--    必须同时参考 MAX(id) 和 sqlite_sequence.seq：
--    业务表使用显式 ID 写入，删除记录后 MAX(id) 会回退，导致旧 doc_no 被复用。
CREATE TABLE IF NOT EXISTS id_sequences (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'stock_out', MAX(
  COALESCE((SELECT MAX(id) FROM stock_out), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='stock_out'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'stock_in', MAX(
  COALESCE((SELECT MAX(id) FROM stock_in), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='stock_in'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'stock_out_items', MAX(
  COALESCE((SELECT MAX(id) FROM stock_out_items), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='stock_out_items'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'stock_in_items', MAX(
  COALESCE((SELECT MAX(id) FROM stock_in_items), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='stock_in_items'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'payments', MAX(
  COALESCE((SELECT MAX(id) FROM payments), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='payments'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'purchase_payments', MAX(
  COALESCE((SELECT MAX(id) FROM purchase_payments), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='purchase_payments'), 0)
);
INSERT OR IGNORE INTO id_sequences(name, value)
SELECT 'money_vouchers', MAX(
  COALESCE((SELECT MAX(id) FROM money_vouchers), 0),
  COALESCE((SELECT seq FROM sqlite_sequence WHERE name='money_vouchers'), 0)
);

-- 2) 收款明细视图：补已收/未收数量，供待收单据选择使用
DROP VIEW IF EXISTS v_item_pay;
CREATE VIEW v_item_pay AS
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

-- 3) 复合索引（避免与单列索引重复）
CREATE INDEX IF NOT EXISTS idx_payments_voucher_item
  ON payments(voucher_id, stock_out_item_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_voucher_item
  ON purchase_payments(voucher_id, stock_in_item_id);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_dir_date
  ON money_vouchers(direction, bank_date);
CREATE INDEX IF NOT EXISTS idx_stock_out_items_out_product
  ON stock_out_items(stock_out_id, product_id);
CREATE INDEX IF NOT EXISTS idx_stock_in_items_in_product
  ON stock_in_items(stock_in_id, product_id);
