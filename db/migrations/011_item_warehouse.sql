-- 011：出库明细行支持独立发货仓
-- 旧数据按所属出库单的发货仓回填，单据上的 warehouse_id 保留为「主仓」（第一行明细的仓库）

ALTER TABLE stock_out_items ADD COLUMN warehouse_id INTEGER;

UPDATE stock_out_items
   SET warehouse_id = (
         SELECT o.warehouse_id FROM stock_out o WHERE o.id = stock_out_items.stock_out_id
       )
 WHERE warehouse_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_out_items_warehouse ON stock_out_items(warehouse_id);

-- 收款视图：仓库名按明细行仓库去重汇总（多仓以「、」连接），无明细时回退单据仓库
DROP VIEW IF EXISTS v_out_pay;
CREATE VIEW v_out_pay AS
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
