-- 清空业务数据（保留账号 users、会话 sessions、自动备份 auto_backups 与迁移记录 schema_migrations）
-- 用于重置为空白账套后重新生成演示数据：
--   npx wrangler d1 execute efengsky-db --remote --file=db/demo-reset.sql
--   node scripts/seed-demo.mjs
PRAGMA defer_foreign_keys=TRUE;
DELETE FROM payments;
DELETE FROM purchase_payments;
DELETE FROM money_vouchers;
DELETE FROM stock_out_items;
DELETE FROM stock_in_items;
DELETE FROM stock_ledger;
DELETE FROM inventory;
DELETE FROM stock_out;
DELETE FROM stock_in;
DELETE FROM products;
DELETE FROM warehouses;
DELETE FROM partners;
DELETE FROM receivers;
DELETE FROM id_sequences;
DELETE FROM sqlite_sequence WHERE name IN (
  'products','warehouses','partners','receivers',
  'stock_in','stock_in_items','stock_out','stock_out_items',
  'payments','purchase_payments','money_vouchers','stock_ledger'
);
DELETE FROM operation_logs;
DELETE FROM settings WHERE key IN ('product_categories','print_config');
