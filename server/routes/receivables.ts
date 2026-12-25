import { Hono } from 'hono'
import { all, type Bindings } from '../db'

type App = Hono<{ Bindings: Bindings }>

interface SaleRow {
  out_id: number
  doc_no: string
  occur_date: string
  warehouse_name: string | null
  partner_id: number | null
  partner_name: string | null
  product_id: number
  product_name: string
  quantity: number
  amount: number
  received_amount: number
  balance: number
}

interface Group {
  id: string
  name: string
  quantity: number
  amount: number
  received: number
  balance: number
  docs: number
}

function sum(rows: SaleRow[]) {
  return {
    quantity: rows.reduce((s, r) => s + Number(r.quantity), 0),
    amount: rows.reduce((s, r) => s + Number(r.amount), 0),
    received: rows.reduce((s, r) => s + Number(r.received_amount), 0),
    balance: rows.reduce((s, r) => s + Number(r.balance), 0),
    docs: new Set(rows.map((r) => r.out_id)).size,
  }
}

function groupBy(rows: SaleRow[], keyFn: (r: SaleRow) => { id: string; name: string }): Group[] {
  const map = new Map<string, SaleRow[]>()
  for (const r of rows) {
    const key = keyFn(r)
    const arr = map.get(key.id) ?? []
    arr.push(r)
    map.set(key.id, arr)
  }
  return [...map.entries()]
    .map(([id, group]) => ({ id, name: group[0] ? keyName(group[0], keyFn) : id, ...sum(group) }))
    .sort((a, b) => b.amount - a.amount)
}

function keyName(r: SaleRow, keyFn: (r: SaleRow) => { id: string; name: string }): string {
  return keyFn(r).name
}

export function receivablesRoutes(app: App) {
  app.get('/api/receivables', async (c) => {
    const q = c.req.query()
    const where = ["o.biz_type='sale'"]
    const params: unknown[] = []
    if (q.partner_id) { where.push('o.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) { where.push('i.product_id=?'); params.push(q.product_id) }
    if (q.warehouse_id) { where.push('COALESCE(i.warehouse_id, o.warehouse_id)=?'); params.push(Number(q.warehouse_id)) }
    if (q.start) { where.push('o.occur_date>=?'); params.push(q.start) }
    if (q.end) { where.push('o.occur_date<=?'); params.push(q.end) }

    const rows = await all<SaleRow>(
      c.env.DB,
      `SELECT o.id out_id, o.doc_no, o.occur_date, w.name warehouse_name,
              o.partner_id, p.name partner_name, i.product_id, pr.name product_name,
              i.quantity, i.amount, i.received_amount, (i.amount-i.received_amount) balance
       FROM stock_out o
       JOIN stock_out_items i ON i.stock_out_id=o.id
       LEFT JOIN warehouses w ON w.id=COALESCE(i.warehouse_id, o.warehouse_id)
       LEFT JOIN partners p ON p.id=o.partner_id
       LEFT JOIN products pr ON pr.id=i.product_id
       WHERE ${where.join(' AND ')}
       ORDER BY o.occur_date DESC, o.id DESC`,
      params,
    )

    return c.json({
      totals: sum(rows),
      byCustomer: groupBy(rows, (r) => ({ id: String(r.partner_id ?? 0), name: r.partner_name ?? '未指定客户' })),
      byProduct: groupBy(rows, (r) => ({ id: String(r.product_id), name: r.product_name })),
      byPair: groupBy(rows, (r) => ({
        id: `${r.partner_id ?? 0}::${r.product_id}`,
        name: `${r.partner_name ?? '未指定客户'} · ${r.product_name}`,
      })),
      details: rows,
    })
  })
}
