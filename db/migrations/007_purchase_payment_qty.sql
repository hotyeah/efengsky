-- 供应商付款增加「付款数量」字段，使采购查询的累计付款数量/期末未付数量可精确统计
-- 一次性脚本：D1 不支持 ALTER TABLE ... ADD COLUMN IF NOT EXISTS，请勿重复执行；全新安装直接执行 db/schema.sql。

ALTER TABLE purchase_payments ADD COLUMN quantity REAL NOT NULL DEFAULT 0;

-- 回填历史付款数量：按明细金额比例分摊（金额单位：分）
UPDATE purchase_payments
SET quantity = ROUND(
  CASE WHEN COALESCE((
    SELECT i.quantity * purchase_payments.amount / NULLIF(i.amount, 0)
    FROM stock_in_items i WHERE i.id = purchase_payments.stock_in_item_id
  ), 0) > 0 THEN (
    SELECT i.quantity * purchase_payments.amount / NULLIF(i.amount, 0)
    FROM stock_in_items i WHERE i.id = purchase_payments.stock_in_item_id
  ) ELSE 0 END,
  3
)
WHERE stock_in_item_id IS NOT NULL;

DROP VIEW IF EXISTS v_in_pay;
CREATE VIEW v_in_pay AS
SELECT
    s.id, s.doc_no, s.occur_date, s.source_type, s.warehouse_id,
    w.name AS warehouse_name, s.partner_id, pt.name AS partner_name,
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
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt, SUM(quantity) AS paid_qty
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id
GROUP BY s.id;

DROP VIEW IF EXISTS v_in_item_pay;
CREATE VIEW v_in_item_pay AS
SELECT
    i.id AS item_id, i.stock_in_id, s.doc_no, s.occur_date,
    i.product_id, pr.name AS product_name,
    i.quantity, i.amount,
    COALESCE(pd.paid_qty, 0) AS paid_quantity,
    COALESCE(pd.paid_amt, 0) AS paid_amount,
    MAX(0, i.quantity - COALESCE(pd.paid_qty, 0)) AS unpaid_quantity,
    MAX(0, i.amount - COALESCE(pd.paid_amt, 0)) AS unpaid_amount
FROM stock_in_items i
JOIN stock_in s ON s.id = i.stock_in_id
JOIN products pr ON pr.id = i.product_id
LEFT JOIN (
    SELECT stock_in_item_id, SUM(amount) AS paid_amt, SUM(quantity) AS paid_qty
    FROM purchase_payments GROUP BY stock_in_item_id
) pd ON pd.stock_in_item_id = i.id;
