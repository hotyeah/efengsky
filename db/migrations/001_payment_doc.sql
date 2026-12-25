-- 收款管理升级：关联出库单 + 收款方式
-- 说明：本脚本对已存在的本地库执行；全新安装请直接执行 db/schema.sql

ALTER TABLE payments ADD COLUMN stock_out_id INTEGER;
ALTER TABLE payments ADD COLUMN method TEXT NOT NULL DEFAULT '现金';

-- 回填出库单 ID
UPDATE payments
SET stock_out_id = (
    SELECT i.stock_out_id FROM stock_out_items i WHERE i.id = payments.stock_out_item_id
)
WHERE stock_out_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_out ON payments(stock_out_id);

DROP VIEW IF EXISTS v_out_pay;
CREATE VIEW v_out_pay AS
SELECT
    o.id, o.doc_no, o.occur_date, o.biz_type, o.warehouse_id,
    w.name AS warehouse_name, o.partner_id, pt.name AS partner_name,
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
GROUP BY o.id;

DROP VIEW IF EXISTS v_item_pay;
CREATE VIEW v_item_pay AS
SELECT
    i.id AS item_id, i.stock_out_id, o.doc_no, o.occur_date,
    i.product_id, pr.name AS product_name,
    i.quantity, i.amount, i.received_amount,
    MAX(0, i.amount - i.received_amount) AS unpaid_amount
FROM stock_out_items i
JOIN stock_out o ON o.id = i.stock_out_id
JOIN products pr ON pr.id = i.product_id;
