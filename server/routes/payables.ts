import { Hono } from 'hono'
import { all, AppError, chunkArray, one, type Bindings } from '../db'

type App = Hono<{ Bindings: Bindings }>

interface PayRow {
  in_id: number
  doc_no: string
  occur_date: string
  warehouse_name: string | null
  partner_id: number | null
  partner_name: string | null
  product_id: number
  product_name: string
  quantity: number
  amount: number
  paid_amount: number
  balance: number
}

interface Group {
  id: string
  name: string
  quantity: number
  amount: number
  paid: number
  balance: number
  docs: number
}

interface PurchaseRow {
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
  total_paid_qty: number
  total_paid_amount: number
  total_unpaid_qty: number
  total_unpaid_amount: number
}

type PurchaseTotals = Omit<PurchaseRow, 'product_id' | 'product_name' | 'category' | 'unit'>

function sumPurchase(rows: PurchaseRow[]): PurchaseTotals {
  const keys: (keyof PurchaseTotals)[] = [
    'month_qty', 'month_amount', 'month_unpaid_qty', 'month_unpaid_amount',
    'total_qty', 'total_amount', 'total_paid_qty', 'total_paid_amount',
    'total_unpaid_qty', 'total_unpaid_amount',
  ]
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as PurchaseTotals
  for (const r of rows) for (const k of keys) out[k] += Number(r[k])
  return out
}

function totals(rows: PayRow[]) {
  return {
    quantity: rows.reduce((s, r) => s + Number(r.quantity), 0),
    amount: rows.reduce((s, r) => s + Number(r.amount), 0),
    paid: rows.reduce((s, r) => s + Number(r.paid_amount), 0),
    balance: rows.reduce((s, r) => s + Number(r.balance), 0),
    docs: new Set(rows.map((r) => r.in_id)).size,
  }
}

function groupBy(rows: PayRow[], keyFn: (r: PayRow) => { id: string; name: string }): Group[] {
  const map = new Map<string, PayRow[]>()
  for (const r of rows) {
    const key = keyFn(r)
    const arr = map.get(key.id) ?? []
    arr.push(r)
    map.set(key.id, arr)
  }
  return [...map.entries()]
    .map(([id, group]) => ({ id, name: keyFn(group[0]).name, ...totals(group) }))
    .sort((a, b) => b.amount - a.amount)
}

export function payablesRoutes(app: App) {
  // 付款流水 + 汇总
  app.get('/api/purchase-payments', async (c) => {
    const q = c.req.query()
    const where: string[] = []
    const params: unknown[] = []
    if (q.partner_id) { where.push('py.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) { where.push('i.product_id=?'); params.push(q.product_id) }
    if (q.warehouse_id) {
      where.push('EXISTS (SELECT 1 FROM stock_in_items x WHERE x.stock_in_id=s.id AND COALESCE(x.warehouse_id, s.warehouse_id)=?)')
      params.push(Number(q.warehouse_id))
    }
    if (q.start) { where.push('py.pay_date>=?'); params.push(q.start) }
    if (q.end) { where.push('py.pay_date<=?'); params.push(q.end) }

    const rows = await all(
      c.env.DB,
      `SELECT py.*, p.name partner_name, i.quantity line_quantity, i.amount line_amount,
              s.doc_no in_doc_no, s.occur_date in_date, pr.name product_name,
              s.id in_id, i.id item_id
       FROM purchase_payments py
       LEFT JOIN partners p ON p.id=py.partner_id
       LEFT JOIN stock_in_items i ON i.id=py.stock_in_item_id
       LEFT JOIN stock_in s ON s.id=i.stock_in_id
       LEFT JOIN products pr ON pr.id=i.product_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY py.pay_date DESC, py.id DESC`,
      params,
    )
    const summary = await one<Record<string, number>>(
      c.env.DB,
      `SELECT
         (SELECT COALESCE(SUM(amount),0) FROM purchase_payments WHERE substr(pay_date,1,7)=strftime('%Y-%m','now')) AS month_paid,
         (SELECT COALESCE(SUM(unpaid_amount),0) FROM v_in_pay WHERE source_type='purchase') AS payable,
         (SELECT COUNT(*) FROM v_in_pay WHERE source_type='purchase' AND unpaid_amount>0) AS open_count`,
    )
    return c.json({ rows, summary })
  })

  // 待付款采购入库单（含各明细行的剩余未付）；日期筛选只作用于付款记录，不影响待付单据
  app.get('/api/purchase-payments/open-ins', async (c) => {
    const q = c.req.query()
    const where = ["v.source_type='purchase'", 'v.unpaid_amount>0']
    const params: unknown[] = []
    if (q.partner_id) { where.push('v.partner_id=?'); params.push(q.partner_id) }
    if (q.warehouse_id) {
      where.push('EXISTS (SELECT 1 FROM stock_in_items x WHERE x.stock_in_id=v.id AND COALESCE(x.warehouse_id, v.warehouse_id)=?)')
      params.push(Number(q.warehouse_id))
    }
    if (q.product_id) {
      where.push('EXISTS (SELECT 1 FROM v_in_item_pay ip WHERE ip.stock_in_id=v.id AND ip.product_id=? AND ip.unpaid_amount>0)')
      params.push(q.product_id)
    }

    const docs = await all<Record<string, unknown>>(
      c.env.DB,
      `SELECT v.id, v.doc_no, v.occur_date, v.partner_id, v.partner_name, v.warehouse_name,
              v.amount, v.paid_amount, v.unpaid_amount, v.pay_state
       FROM v_in_pay v
       WHERE ${where.join(' AND ')}
       ORDER BY v.occur_date DESC, v.id DESC`,
      params,
    )
    if (!docs.length) return c.json({ rows: [] })

    const itemParams: unknown[] = docs.map((d) => Number(d.id))
    const items: Record<string, unknown>[] = []
    for (const chunk of chunkArray(itemParams, 80)) {
      const marks = chunk.map(() => '?').join(',')
      const part = await all<Record<string, unknown>>(
        c.env.DB,
        `SELECT item_id, stock_in_id, product_id, product_name, quantity, amount,
                paid_quantity, paid_amount, unpaid_quantity, unpaid_amount,
                warehouse_id, warehouse_name
         FROM v_in_item_pay
         WHERE stock_in_id IN (${marks})
         ${q.product_id ? 'AND product_id=?' : ''}
         ORDER BY stock_in_id, item_id`,
        q.product_id ? [...chunk, q.product_id] : chunk,
      )
      items.push(...part)
    }
    const byDoc = new Map<number, Record<string, unknown>[]>()
    for (const it of items) {
      const id = Number(it.stock_in_id)
      const arr = byDoc.get(id) ?? []
      arr.push(it)
      byDoc.set(id, arr)
    }
    const rows = docs.map((d) => {
      const lines = byDoc.get(Number(d.id)) ?? []
      const amount = lines.reduce((s, it) => s + Number(it.amount), 0)
      const paid = lines.reduce((s, it) => s + Number(it.paid_amount), 0)
      const unpaid = Math.max(0, amount - paid)
      const payState = amount <= 0 ? 'no_amount' : paid <= 0 ? 'pending' : paid >= amount ? 'paid' : 'partial'
      return { ...d, amount, paid_amount: paid, unpaid_amount: unpaid, pay_state: payState, items: lines }
    })
    return c.json({ rows })
  })

  // 指定采购入库单的明细与剩余未付（用于付款表单与编辑回填）
  app.get('/api/purchase-payments/items/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const doc = await one<{
      id: number; doc_no: string; occur_date: string; partner_id: number | null
      partner_name: string | null; warehouse_name: string | null; source_type: string
    }>(
      c.env.DB,
      `SELECT s.id, s.doc_no, s.occur_date, s.partner_id, s.source_type,
              p.name partner_name, w.name warehouse_name
         FROM stock_in s
         LEFT JOIN partners p ON p.id=s.partner_id
         LEFT JOIN warehouses w ON w.id=s.warehouse_id
        WHERE s.id=? AND s.source_type='purchase'`,
      [id],
    )
    if (!doc) throw new AppError('采购入库单不存在', 404)
    const items = await all<Record<string, unknown>>(
      c.env.DB,
      `SELECT v.item_id, v.product_id, v.product_name, v.quantity, v.amount,
              v.paid_quantity, v.paid_amount, v.unpaid_quantity, v.unpaid_amount,
              i.unit_price, i.warehouse_id, iw.name warehouse_name
       FROM v_in_item_pay v
       JOIN stock_in_items i ON i.id=v.item_id
       JOIN stock_in s ON s.id=i.stock_in_id
       LEFT JOIN warehouses iw ON iw.id=COALESCE(i.warehouse_id, s.warehouse_id)
       WHERE v.stock_in_id=? ORDER BY v.item_id`,
      [id],
    )
    // 明细可能分别入库到不同仓库，单据上的仓库名汇总显示全部入库仓
    const itemWhNames = [...new Set(items.map((it) => String(it.warehouse_name ?? '')).filter(Boolean))]
    const warehouseName = itemWhNames.length ? itemWhNames.join('、') : doc.warehouse_name
    const payments = await all<Record<string, unknown>>(
      c.env.DB,
      `SELECT py.id, py.doc_no, py.pay_date, py.quantity, py.amount, py.method, py.remark,
              v.doc_no voucher_doc_no, v.bank_date voucher_bank_date
         FROM purchase_payments py
         LEFT JOIN money_vouchers v ON v.id=py.voucher_id
        WHERE py.stock_in_id=? ORDER BY py.pay_date, py.id`,
      [id],
    )
    return c.json({ ...doc, warehouse_name: warehouseName, items, payments })
  })

  // 应付查询：按供应商 / 产品 / 供应商×产品 / 逐笔明细
  app.get('/api/payables', async (c) => {
    const q = c.req.query()
    const where = ["s.source_type='purchase'"]
    const params: unknown[] = []
    if (q.partner_id) { where.push('s.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) { where.push('i.product_id=?'); params.push(q.product_id) }
    if (q.warehouse_id) {
      where.push('COALESCE(i.warehouse_id, s.warehouse_id)=?')
      params.push(Number(q.warehouse_id))
    }
    if (q.start) { where.push('s.occur_date>=?'); params.push(q.start) }
    if (q.end) { where.push('s.occur_date<=?'); params.push(q.end) }

    const rows = await all<PayRow>(
      c.env.DB,
      `SELECT s.id in_id, s.doc_no, s.occur_date, COALESCE(iw.name, w.name) warehouse_name,
              s.partner_id, p.name partner_name, i.product_id, pr.name product_name,
              i.quantity, i.amount, COALESCE(pd.paid_amt,0) paid_amount,
              MAX(0, i.amount - COALESCE(pd.paid_amt,0)) balance
       FROM stock_in s
       JOIN stock_in_items i ON i.stock_in_id=s.id
       LEFT JOIN warehouses w ON w.id=s.warehouse_id
       LEFT JOIN warehouses iw ON iw.id=COALESCE(i.warehouse_id, s.warehouse_id)
       LEFT JOIN partners p ON p.id=s.partner_id
       LEFT JOIN products pr ON pr.id=i.product_id
       LEFT JOIN (
         SELECT stock_in_item_id, SUM(amount) paid_amt
         FROM purchase_payments GROUP BY stock_in_item_id
       ) pd ON pd.stock_in_item_id=i.id
       WHERE ${where.join(' AND ')}
       ORDER BY s.occur_date DESC, s.id DESC`,
      params,
    )

    return c.json({
      totals: totals(rows),
      bySupplier: groupBy(rows, (r) => ({ id: String(r.partner_id ?? 0), name: r.partner_name ?? '未指定供应商' })),
      byProduct: groupBy(rows, (r) => ({ id: String(r.product_id), name: r.product_name })),
      byPair: groupBy(rows, (r) => ({
        id: `${r.partner_id ?? 0}::${r.product_id}`,
        name: `${r.partner_name ?? '未指定供应商'} · ${r.product_name}`,
      })),
      details: rows,
    })
  })

  // 采购查询：与销售查询对称，按月份 + 产品 + 品类统计采购数量/金额与付款余额
  app.get('/api/purchase-report', async (c) => {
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

    const rows = await all<PurchaseRow>(
      c.env.DB,
      `SELECT p.id product_id, p.name product_name, p.category, p.unit,
              COALESCE(m.qty,0) month_qty, COALESCE(m.amount,0) month_amount,
              COALESCE(m.unpaid_qty,0) month_unpaid_qty, COALESCE(m.unpaid_amt,0) month_unpaid_amount,
              COALESCE(c.qty,0) total_qty, COALESCE(c.amount,0) total_amount,
              COALESCE(c.paid_qty,0) total_paid_qty, COALESCE(c.paid_amt,0) total_paid_amount,
              COALESCE(c.unpaid_qty,0) total_unpaid_qty, COALESCE(c.unpaid_amt,0) total_unpaid_amount
       FROM products p
       LEFT JOIN (
         SELECT i.product_id,
                COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount,
                COALESCE(SUM(MAX(0, i.quantity - COALESCE(pd.paid_qty,0))),0) unpaid_qty,
                COALESCE(SUM(MAX(0, i.amount - COALESCE(pd.paid_amt,0))),0) unpaid_amt
         FROM stock_in s JOIN stock_in_items i ON i.stock_in_id=s.id
         LEFT JOIN (
           SELECT stock_in_item_id, SUM(quantity) paid_qty, SUM(amount) paid_amt
           FROM purchase_payments WHERE pay_date<=? GROUP BY stock_in_item_id
         ) pd ON pd.stock_in_item_id=i.id
         WHERE s.source_type='purchase' AND substr(s.occur_date,1,7)=?
         GROUP BY i.product_id
       ) m ON m.product_id=p.id
       LEFT JOIN (
         SELECT i.product_id,
                COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.amount),0) amount,
                COALESCE(SUM(COALESCE(pd.paid_qty,0)),0) paid_qty,
                COALESCE(SUM(COALESCE(pd.paid_amt,0)),0) paid_amt,
                COALESCE(SUM(MAX(0, i.quantity - COALESCE(pd.paid_qty,0))),0) unpaid_qty,
                COALESCE(SUM(MAX(0, i.amount - COALESCE(pd.paid_amt,0))),0) unpaid_amt
         FROM stock_in s JOIN stock_in_items i ON i.stock_in_id=s.id
         LEFT JOIN (
           SELECT stock_in_item_id, SUM(quantity) paid_qty, SUM(amount) paid_amt
           FROM purchase_payments WHERE pay_date<=? GROUP BY stock_in_item_id
         ) pd ON pd.stock_in_item_id=i.id
         WHERE s.source_type='purchase' AND substr(s.occur_date,1,7)<=?
         GROUP BY i.product_id
       ) c ON c.product_id=p.id
       WHERE ${where.join(' AND ')}
       ORDER BY p.category, p.id`,
      [periodEnd, month, periodEnd, month, ...params],
    )

    return c.json({ month, rows, totals: sumPurchase(rows) })
  })
}
