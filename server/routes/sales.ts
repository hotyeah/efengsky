import { Hono } from 'hono'
import { all, type Bindings } from '../db'

type App = Hono<{ Bindings: Bindings }>

interface Row {
  product_id: number
  product_name: string
  category: string
  unit: string
  month_qty: number
  month_amount: number
  month_unpaid_qty: number
  month_unpaid_amount: number
  total_qty: number
  total_amount: number
  total_received_qty: number
  total_received_amount: number
  total_unpaid_qty: number
  total_unpaid_amount: number
}

interface Totals {
  month_qty: number
  month_amount: number
  month_unpaid_qty: number
  month_unpaid_amount: number
  total_qty: number
  total_amount: number
  total_received_qty: number
  total_received_amount: number
  total_unpaid_qty: number
  total_unpaid_amount: number
}

function sumRows(rows: Row[]): Totals {
  return rows.reduce<Totals>((t, r) => ({
    month_qty: t.month_qty + Number(r.month_qty),
    month_amount: t.month_amount + Number(r.month_amount),
    month_unpaid_qty: t.month_unpaid_qty + Number(r.month_unpaid_qty),
    month_unpaid_amount: t.month_unpaid_amount + Number(r.month_unpaid_amount),
    total_qty: t.total_qty + Number(r.total_qty),
    total_amount: t.total_amount + Number(r.total_amount),
    total_received_qty: t.total_received_qty + Number(r.total_received_qty),
    total_received_amount: t.total_received_amount + Number(r.total_received_amount),
    total_unpaid_qty: t.total_unpaid_qty + Number(r.total_unpaid_qty),
    total_unpaid_amount: t.total_unpaid_amount + Number(r.total_unpaid_amount),
  }), {
    month_qty: 0, month_amount: 0,
    month_unpaid_qty: 0, month_unpaid_amount: 0,
    total_qty: 0, total_amount: 0,
    total_received_qty: 0, total_received_amount: 0,
    total_unpaid_qty: 0, total_unpaid_amount: 0,
  })
}

export function salesRoutes(app: App) {
  app.get('/api/sales-report', async (c) => {
    const q = c.req.query()
    const raw = String(q.month ?? '').trim()
    const now = new Date()
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const month = /^\d{4}-\d{2}$/.test(raw) ? raw : currentMonth
    const [yy, mm] = month.split('-').map(Number)
    const periodEnd = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10) // 查询月末日期

    const where = ['p.is_active=1', '(COALESCE(m.qty,0)>0 OR COALESCE(c.qty,0)>0)']
    const params: unknown[] = []
    if (q.product_id) { where.push('p.id=?'); params.push(q.product_id) }
    if (q.category) { where.push('p.category=?'); params.push(q.category) }

    const rows = await all<Row>(
      c.env.DB,
      `SELECT p.id product_id, p.name product_name, p.category, p.unit,
              COALESCE(m.qty,0) month_qty, COALESCE(m.amount,0) month_amount,
              COALESCE(m.unpaid_qty,0) month_unpaid_qty,
              COALESCE(m.unpaid_amt,0) month_unpaid_amount,
              COALESCE(c.qty,0) total_qty, COALESCE(c.amount,0) total_amount,
              COALESCE(c.received_qty,0) total_received_qty,
              COALESCE(c.received_amt,0) total_received_amount,
              COALESCE(c.unpaid_qty,0) total_unpaid_qty,
              COALESCE(c.unpaid_amt,0) total_unpaid_amount
       FROM products p
       LEFT JOIN (
         SELECT i.product_id,
                COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount,
                COALESCE(SUM(MAX(0, i.quantity - COALESCE(pr.received_qty,0))),0) unpaid_qty,
                COALESCE(SUM(MAX(0, i.amount - COALESCE(pr.received_amt,0))),0) unpaid_amt
         FROM stock_out o JOIN stock_out_items i ON i.stock_out_id=o.id
         LEFT JOIN (
           SELECT stock_out_item_id, SUM(quantity) received_qty, SUM(amount) received_amt
           FROM payments WHERE pay_date<=? GROUP BY stock_out_item_id
         ) pr ON pr.stock_out_item_id=i.id
         WHERE o.biz_type='sale' AND substr(o.occur_date,1,7)=?
         GROUP BY i.product_id
       ) m ON m.product_id=p.id
       LEFT JOIN (
         SELECT i.product_id,
                COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount,
                COALESCE(SUM(COALESCE(pr.received_qty,0)),0) received_qty,
                COALESCE(SUM(COALESCE(pr.received_amt,0)),0) received_amt,
                COALESCE(SUM(MAX(0, i.quantity - COALESCE(pr.received_qty,0))),0) unpaid_qty,
                COALESCE(SUM(MAX(0, i.amount - COALESCE(pr.received_amt,0))),0) unpaid_amt
         FROM stock_out o JOIN stock_out_items i ON i.stock_out_id=o.id
         LEFT JOIN (
           SELECT stock_out_item_id, SUM(quantity) received_qty, SUM(amount) received_amt
           FROM payments WHERE pay_date<=? GROUP BY stock_out_item_id
         ) pr ON pr.stock_out_item_id=i.id
         WHERE o.biz_type='sale' AND substr(o.occur_date,1,7)<=?
         GROUP BY i.product_id
       ) c ON c.product_id=p.id
       WHERE ${where.join(' AND ')}
       ORDER BY p.category, p.id`,
      [periodEnd, month, periodEnd, month, ...params],
    )

    return c.json({ month, rows, totals: sumRows(rows) })
  })
}
