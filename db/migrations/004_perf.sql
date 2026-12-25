-- 性能补索引：为常用外键/日期列补索引，避免视图与报表查询全表扫描
-- 本脚本只创建索引，可重复执行（IF NOT EXISTS），不影响任何业务数据

CREATE INDEX IF NOT EXISTS idx_out_items_out ON stock_out_items(stock_out_id);
CREATE INDEX IF NOT EXISTS idx_out_items_product ON stock_out_items(product_id);
CREATE INDEX IF NOT EXISTS idx_in_items_in ON stock_in_items(stock_in_id);
CREATE INDEX IF NOT EXISTS idx_in_items_product ON stock_in_items(product_id);
CREATE INDEX IF NOT EXISTS idx_payments_item ON payments(stock_out_item_id);
CREATE INDEX IF NOT EXISTS idx_ledger_date ON stock_ledger(occur_date);
CREATE INDEX IF NOT EXISTS idx_stock_in_linked ON stock_in(linked_out_id);
