-- 012：入库明细行支持独立入库仓
-- 旧数据按所属入库单的入库仓回填，单据上的 warehouse_id 保留为「主仓」（第一行明细的仓库）

ALTER TABLE stock_in_items ADD COLUMN warehouse_id INTEGER;

UPDATE stock_in_items
   SET warehouse_id = (
         SELECT s.warehouse_id FROM stock_in s WHERE s.id = stock_in_items.stock_in_id
       )
 WHERE warehouse_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_in_items_warehouse ON stock_in_items(warehouse_id);

-- 应付视图：仓库名按明细行仓库去重汇总（多仓以「、」连接），无明细时回退单据仓库
DROP VIEW IF EXISTS v_in_pay;
CREATE VIEW v_in_pay AS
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
DROP VIEW IF EXISTS v_in_item_pay;
CREATE VIEW v_in_item_pay AS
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
