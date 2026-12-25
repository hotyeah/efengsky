-- 免费额度优化索引：减少 D1 rows_read 消耗
-- 为常用的过滤、排序和连接字段补充索引

-- 1. 出库单时间与类型索引（加速仪表盘和报表）
CREATE INDEX IF NOT EXISTS idx_stock_out_date_type ON stock_out(occur_date, biz_type);

-- 2. 入库单时间索引
CREATE INDEX IF NOT EXISTS idx_stock_in_date ON stock_in(occur_date);

-- 3. 收款日期索引
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(pay_date);

-- 4. 合作伙伴与仓库的激活状态索引（加速基础资料查询）
CREATE INDEX IF NOT EXISTS idx_products_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_warehouses_active ON warehouses(is_active);
CREATE INDEX IF NOT EXISTS idx_partners_active ON partners(is_active);

-- 5. 组合索引优化库存查询
CREATE INDEX IF NOT EXISTS idx_inventory_lookup ON inventory(product_id, warehouse_id);
