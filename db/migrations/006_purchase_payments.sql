-- 应付管理：供应商付款记录与应付视图（只新增表和视图，不改动业务数据）
-- 本脚本可重复执行；全新安装直接执行 db/schema.sql 即可。

CREATE TABLE IF NOT EXISTS purchase_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT NOT NULL UNIQUE,
  stock_in_id INTEGER,
  stock_in_item_id INTEGER,
  partner_id INTEGER,
  pay_date TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT '转账',
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (stock_in_id) REFERENCES stock_in(id) ON DELETE SET NULL,
  FOREIGN KEY (stock_in_item_id) REFERENCES stock_in_items(id) ON DELETE SET NULL,
  FOREIGN KEY (partner_id) REFERENCES partners(id)
);

CREATE INDEX IF NOT EXISTS idx_purchase_payments_date ON purchase_payments(pay_date);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_in ON purchase_payments(stock_in_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_item ON purchase_payments(stock_in_item_id);

-- 按采购入库单汇总应付/已付/未付（金额单位：分）
CREATE VIEW IF NOT EXISTS v_in_pay AS
SELECT
    s.id, s.doc_no, s.occur_date, s.source_type, s.warehouse_id,
    w.name AS warehouse_name, s.partner_id, pt.name AS partner_name,
    COALESCE(SUM(i.amount), 0) AS amount,
    COALESCE(SUM(COALESCE(pd.paid_amt, 0)), 0) AS paid_amount,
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
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id
GROUP BY s.id;

-- 按采购入库明细汇总应付/已付/未付
CREATE VIEW IF NOT EXISTS v_in_item_pay AS
SELECT
    i.id AS item_id, i.stock_in_id, s.doc_no, s.occur_date,
    i.product_id, pr.name AS product_name,
    i.quantity, i.amount,
    COALESCE(pd.paid_amt, 0) AS paid_amount,
    MAX(0, i.amount - COALESCE(pd.paid_amt, 0)) AS unpaid_amount
FROM stock_in_items i
JOIN stock_in s ON s.id = i.stock_in_id
JOIN products pr ON pr.id = i.product_id
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id;
