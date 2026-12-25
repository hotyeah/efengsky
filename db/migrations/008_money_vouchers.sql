-- 收付款单（按一笔银行流水一张单）：表头 + 多条核销分配明细
-- 一次性脚本：D1 不支持 ALTER TABLE ... ADD COLUMN IF NOT EXISTS，请勿重复执行；全新安装直接执行 db/schema.sql。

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

CREATE INDEX IF NOT EXISTS idx_money_vouchers_date ON money_vouchers(bank_date);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_partner ON money_vouchers(partner_id);
CREATE INDEX IF NOT EXISTS idx_money_vouchers_direction ON money_vouchers(direction);

ALTER TABLE payments ADD COLUMN voucher_id INTEGER;
ALTER TABLE purchase_payments ADD COLUMN voucher_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_payments_voucher ON payments(voucher_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_voucher ON purchase_payments(voucher_id);

-- 历史数据 1:1 迁移：每条旧收款/付款记录生成一张收付款单，金额与日期保持不变
INSERT INTO money_vouchers
  (doc_no, direction, partner_id, bank_date, amount, method, receiver_id, remark, created_at)
SELECT doc_no, 'receipt', partner_id, pay_date, amount, method, receiver_id, remark, created_at
FROM payments
WHERE NOT EXISTS (SELECT 1 FROM money_vouchers v WHERE v.doc_no = payments.doc_no);

UPDATE payments
SET voucher_id = (SELECT id FROM money_vouchers v WHERE v.doc_no = payments.doc_no)
WHERE voucher_id IS NULL;

INSERT INTO money_vouchers
  (doc_no, direction, partner_id, bank_date, amount, method, receiver_id, remark, created_at)
SELECT doc_no, 'payment', partner_id, pay_date, amount, method, NULL, remark, created_at
FROM purchase_payments
WHERE NOT EXISTS (SELECT 1 FROM money_vouchers v WHERE v.doc_no = purchase_payments.doc_no);

UPDATE purchase_payments
SET voucher_id = (SELECT id FROM money_vouchers v WHERE v.doc_no = purchase_payments.doc_no)
WHERE voucher_id IS NULL;
