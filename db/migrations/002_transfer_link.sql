-- 调拨单成对关联：给 stock_in 增加 linked_out_id 并回填
ALTER TABLE stock_in ADD COLUMN linked_out_id INTEGER;

-- 手动调拨：out=DB+日期+序号，in=DBI+日期+序号
UPDATE stock_in
SET linked_out_id = (
    SELECT o.id FROM stock_out o
    WHERE o.biz_type='transfer'
      AND 'DBI' || substr(o.doc_no, 3) = stock_in.doc_no
)
WHERE source_type='transfer_in' AND doc_no LIKE 'DBI%' AND linked_out_id IS NULL;

-- 导入调拨：out=IMPxxxxx-O，in=IMPxxxxx-I
UPDATE stock_in
SET linked_out_id = (
    SELECT o.id FROM stock_out o
    WHERE o.biz_type='transfer'
      AND substr(o.doc_no, 1, length(o.doc_no)-2) || '-I' = stock_in.doc_no
)
WHERE source_type='transfer_in' AND doc_no LIKE '%IMP%-I' AND linked_out_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_stock_in_linked_out ON stock_in(linked_out_id);
