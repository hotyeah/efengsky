import { Hono } from 'hono'
import { all, one, currentYm, type Bindings } from '../db'

type App = Hono<{ Bindings: Bindings }>

export function queryRoutes(app: App) {
  app.get('/api/inventory', async (c) => {
    const q = c.req.query()
    const where = ['p.is_active=1', 'w.is_active=1']
    const params: unknown[] = []
    if (q.warehouse_id) { where.push('w.id=?'); params.push(q.warehouse_id) }
    if (q.product_id) { where.push('p.id=?'); params.push(q.product_id) }
    if (q.category) { where.push('p.category=?'); params.push(q.category) }
    const rows = await all(
      c.env.DB,
      `SELECT p.id product_id, p.name product_name, p.category, p.unit,
              w.id warehouse_id, w.name warehouse_name,
              COALESCE(v.quantity,0) quantity, v.updated_at
       FROM products p
       CROSS JOIN warehouses w
       LEFT JOIN inventory v ON v.product_id=p.id AND v.warehouse_id=w.id
       WHERE ${where.join(' AND ')}
       ORDER BY p.category, p.id, w.id`,
      params,
    )
    return c.json(rows)
  })

  app.get('/api/ledger', async (c) => {
    const q = c.req.query()
    // 产品/仓库用于确定累计分区，可以安全地放进窗口计算之前；
    // 类型/日期只是展示筛选，必须放在累计之后，否则会漏掉区间外的期初结存。
    const baseWhere: string[] = []
    const baseParams: unknown[] = []
    if (q.product_id) { baseWhere.push('l.product_id=?'); baseParams.push(q.product_id) }
    if (q.warehouse_id) { baseWhere.push('l.warehouse_id=?'); baseParams.push(q.warehouse_id) }

    const where: string[] = []
    const params: unknown[] = []
    if (q.txn_type) { where.push('l.txn_type=?'); params.push(q.txn_type) }
    if (q.start) { where.push('l.occur_date>=?'); params.push(q.start) }
    if (q.end) { where.push('l.occur_date<=?'); params.push(q.end) }

    const limit = Math.min(Math.max(Number(q.limit ?? 500) || 500, 1), 2000)
    const offset = Math.max(Number(q.offset ?? 0) || 0, 0)
    // 流水页按业务日期倒序展示，但“结存”必须按业务日期 + id 顺序累计，
    // 不能使用保存时写入的 balance_after 快照（补录历史单据后会错位）。
    const withRunning = `WITH running AS (
       SELECT l.id, l.occur_date, l.product_id, l.warehouse_id, l.txn_type, l.quantity,
              SUM(l.quantity) OVER (
                PARTITION BY l.product_id, l.warehouse_id
                ORDER BY l.occur_date, l.id
                ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
              ) AS balance_after,
              l.ref_doc_type, l.ref_doc_id, l.remark, l.created_at
       FROM stock_ledger l
       ${baseWhere.length ? 'WHERE ' + baseWhere.join(' AND ') : ''}
     )`
    const from = `FROM running l
       LEFT JOIN products p ON p.id=l.product_id
       LEFT JOIN warehouses w ON w.id=l.warehouse_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`
    const allParams = [...baseParams, ...params]
    const totalRow = await one<{ total: number }>(
      c.env.DB,
      `${withRunning} SELECT COUNT(*) total ${from}`,
      allParams,
    )
    const total = Number(totalRow?.total ?? 0)
    const rows = await all(
      c.env.DB,
      `${withRunning} SELECT l.*, p.name product_name, p.unit, w.name warehouse_name
       ${from}
       ORDER BY l.occur_date DESC, l.id DESC LIMIT ? OFFSET ?`,
      [...allParams, limit, offset],
    )
    return c.json({
      rows, total, limit, offset,
      truncated: offset + rows.length < total,
    })
  })

  app.get('/api/stats', async (c) => {
    const db = c.env.DB
    const counts = await one<Record<string, number>>(
      db,
      `SELECT (SELECT COUNT(*) FROM products) products,
              (SELECT COUNT(*) FROM warehouses) warehouses,
              (SELECT COUNT(*) FROM partners) partners,
              (SELECT COUNT(*) FROM stock_out) out_docs,
              (SELECT COUNT(*) FROM stock_in) in_docs`,
    )

    const receive = await one<Record<string, number>>(
      db,
      `SELECT COALESCE(SUM(i.amount),0) total,
              COALESCE(SUM(i.received_amount),0) received,
              COALESCE(SUM(i.amount-i.received_amount),0) balance
       FROM stock_out_items i JOIN stock_out o ON o.id=i.stock_out_id
       WHERE o.biz_type='sale'`,
    )

    const monthly = await all(
      db,
      `SELECT substr(o.occur_date,1,7) month,
              COALESCE(SUM(i.quantity),0) qty,
              COALESCE(SUM(i.amount),0) amount,
              COALESCE(SUM(i.received_amount),0) received
       FROM stock_out o JOIN stock_out_items i ON i.stock_out_id=o.id
       WHERE o.biz_type='sale'
       GROUP BY month ORDER BY month`,
    )

    const byProduct = await all(
      db,
      `SELECT p.name name, COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount
       FROM stock_out o
       JOIN stock_out_items i ON i.stock_out_id=o.id
       JOIN products p ON p.id=i.product_id
       WHERE o.biz_type='sale'
       GROUP BY p.id ORDER BY amount DESC`,
    )

    const byWarehouse = await all(
      db,
      `SELECT w.name name, COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount
       FROM stock_out o
       JOIN stock_out_items i ON i.stock_out_id=o.id
       LEFT JOIN warehouses w ON w.id=o.warehouse_id
       WHERE o.biz_type='sale'
       GROUP BY w.id ORDER BY amount DESC`,
    )

    const byPartner = await all(
      db,
      `SELECT p.name name, COALESCE(SUM(i.amount),0) amount, COALESCE(SUM(i.quantity),0) qty,
              COALESCE(SUM(i.amount-i.received_amount),0) balance
       FROM stock_out o
       JOIN stock_out_items i ON i.stock_out_id=o.id
       LEFT JOIN partners p ON p.id=o.partner_id
       WHERE o.biz_type='sale'
       GROUP BY p.id ORDER BY amount DESC LIMIT 12`,
    )

    // 仪表盘「当前库存」：按产品 × 仓库透视，规格取自 products.spec
    const stockRows = await all<{
      sku: string; name: string; spec: string | null; unit: string
      warehouse_name: string; qty: number; value: number
    }>(
      db,
      `SELECT p.sku sku, p.name name, p.spec spec, p.unit unit,
              w.name warehouse_name, COALESCE(v.quantity,0) qty,
              COALESCE(v.quantity * p.reference_price,0) value
       FROM products p
       CROSS JOIN warehouses w
       LEFT JOIN inventory v ON v.product_id=p.id AND v.warehouse_id=w.id
       WHERE p.is_active=1 AND w.is_active=1
       ORDER BY p.sku, w.id`,
    )

    const stock: {
      sku: string; name: string; spec: string; unit: string
      wh: Record<string, number>; total: number; value: number
    }[] = []
    for (const r of stockRows) {
      let row = stock.find((s) => s.sku === r.sku)
      if (!row) {
        row = { sku: r.sku, name: r.name, spec: r.spec ?? '', unit: r.unit, wh: {}, total: 0, value: 0 }
        stock.push(row)
      }
      const qty = Number(r.qty)
      row.total += qty
      row.value += Number(r.value)
      row.wh[r.warehouse_name] = qty
    }

    const currentMonth = await one<Record<string, number>>(
      db,
      `SELECT COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount
       FROM stock_out o JOIN stock_out_items i ON i.stock_out_id=o.id
       WHERE o.biz_type='sale' AND substr(o.occur_date,1,7)=?`,
      [currentYm()],
    )

    const totalStock = await one<Record<string, number>>(
      db,
      `SELECT COALESCE(SUM(v.quantity),0) qty
       FROM inventory v
       JOIN products p ON p.id=v.product_id
       JOIN warehouses w ON w.id=v.warehouse_id
       WHERE p.is_active=1 AND w.is_active=1`,
    )

    const stockByWh = await all<{ code: string; name: string; qty: number }>(
      db,
      `SELECT w.code code, w.name name, COALESCE(SUM(v.quantity),0) qty
       FROM warehouses w
       LEFT JOIN (
         SELECT iv.warehouse_id, iv.quantity
         FROM inventory iv JOIN products p ON p.id=iv.product_id
         WHERE p.is_active=1
       ) v ON v.warehouse_id=w.id
       WHERE w.is_active=1
       GROUP BY w.id ORDER BY w.id`,
    )

    const recent = await all(
      db,
      `SELECT o.id, o.doc_no, o.occur_date, o.biz_type,
              COALESCE(REPLACE(GROUP_CONCAT(DISTINCT iw.name), ',', '、'), w.name) warehouse_name,
              p.name partner_name,
              COALESCE(SUM(i.amount),0) amount
       FROM stock_out o
       LEFT JOIN warehouses w ON w.id=o.warehouse_id
       LEFT JOIN partners p ON p.id=o.partner_id
       LEFT JOIN stock_out_items i ON i.stock_out_id=o.id
       LEFT JOIN warehouses iw ON iw.id=COALESCE(i.warehouse_id, o.warehouse_id)
       GROUP BY o.id ORDER BY o.occur_date DESC, o.id DESC LIMIT 8`,
    )

    return c.json({
      counts,
      receive,
      monthly,
      byProduct,
      byWarehouse,
      byPartner,
      stock,
      stockByWh,
      totalStock,
      currentMonth,
      recent,
    })
  })
}
