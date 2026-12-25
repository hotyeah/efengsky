import { Hono } from 'hono'
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import {
  all,
  one,
  docNo,
  AppError,
  allocateIds,
  chunkArray,
  inventoryBalances,
  assertNoNegativeStock,
  moveStatements,
  recalcReceivedStmt,
  type Bindings,
  type Move,
} from '../db'
import { logOperation } from '../audit'

type App = Hono<{ Bindings: Bindings }>

/** 可选分页：仅当传 limit 时启用，返回 {rows,total,limit,offset}；否则保持数组兼容 */
function pageParams(q: Record<string, string>): { limit: number; offset: number } | null {
  if (!q.limit) return null
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200)
  const offset = Math.max(Number(q.offset) || 0, 0)
  return { limit, offset }
}

async function listWithPage(
  db: Bindings['DB'],
  sql: string,
  params: unknown[],
  q: Record<string, string>,
) {
  const page = pageParams(q)
  if (!page) return all(db, sql, params)
  const totalRow = await one<{ total: number }>(db, `SELECT COUNT(*) total FROM (${sql})`, params)
  const rows = await all(db, `${sql} LIMIT ? OFFSET ?`, [...params, page.limit, page.offset])
  return { rows, total: Number(totalRow?.total ?? 0), limit: page.limit, offset: page.offset }
}

interface LineInput {
  id?: number
  product_id: number
  warehouse_id?: number
  quantity: number
  unit_price?: number
  amount?: number
  remark?: string | null
}

interface DocInput {
  doc_no?: string
  occur_date: string
  warehouse_id: number
  dest_warehouse_id?: number | null
  partner_id?: number | null
  receiver_id?: number | null
  remark?: string | null
  items: LineInput[]
}

const OUT_TXN: Record<string, string> = {
  sale: 'sale',
  transfer: 'transfer_out',
  gift: 'gift',
}

/**
 * 预分配主键让父子表能在同一 db.batch 内互相引用；
 * 并发下 MAX(id) 可能被读取两次，仅对 UNIQUE 冲突重试整个原子批次。
 */
async function atomic<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i < tries; i++) {
    try {
      return await fn()
    } catch (e) {
      lastErr = e
      const msg = String((e as { message?: unknown })?.message ?? e)
      if (!/UNIQUE constraint|constraint failed|duplicate/i.test(msg)) throw e
    }
  }
  throw lastErr
}

function itemAmount(it: LineInput): number {
  const unitPrice = Math.round(Number(it.unit_price ?? 0))
  return it.amount !== undefined
    ? Math.round(Number(it.amount))
    : Math.round(unitPrice * Number(it.quantity))
}

/** 出库明细的发货仓：优先取明细行自己的仓库，旧客户端未传时回退到单据仓库 */
function outItemWarehouse(it: { warehouse_id?: number | null }, fallback: number | null | undefined): number {
  const own = Number(it.warehouse_id ?? 0)
  if (Number.isFinite(own) && own > 0) return own
  const docWh = Number(fallback ?? 0)
  return Number.isFinite(docWh) && docWh > 0 ? docWh : 0
}

/** 入库明细的入库仓：优先取明细行自己的仓库，旧客户端未传时回退到单据仓库 */
function inItemWarehouse(it: { warehouse_id?: number | null }, fallback: number | null | undefined): number {
  const own = Number(it.warehouse_id ?? 0)
  if (Number.isFinite(own) && own > 0) return own
  const docWh = Number(fallback ?? 0)
  return Number.isFinite(docWh) && docWh > 0 ? docWh : 0
}

/** 校验真实存在的 YYYY-MM-DD */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** 批量检查产品 ID 是否存在，遵守 D1 单查询 100 个绑定参数的限制 */
async function assertProductsExist(db: Bindings['DB'], productIds: number[]): Promise<void> {
  const unique = [...new Set(productIds)]
  for (const chunk of chunkArray(unique, 90)) {
    const marks = chunk.map(() => '?').join(',')
    const found = await all<{ id: number }>(db, `SELECT id FROM products WHERE id IN (${marks})`, chunk)
    if (found.length !== chunk.length) throw new AppError('明细中包含不存在的产品')
  }
}

async function assertWarehouse(db: Bindings['DB'], id: number): Promise<void> {
  if (!Number.isInteger(id) || id <= 0) throw new AppError('请选择仓库')
  const row = await one<{ id: number }>(db, 'SELECT id FROM warehouses WHERE id=?', [id])
  if (!row) throw new AppError('仓库不存在')
}

async function assertPartner(db: Bindings['DB'], id: number | null | undefined): Promise<void> {
  if (id === null || id === undefined) return
  const value = Number(id)
  if (!Number.isInteger(value) || value <= 0) throw new AppError('往来单位无效')
  const row = await one<{ id: number }>(db, 'SELECT id FROM partners WHERE id=?', [value])
  if (!row) throw new AppError('往来单位不存在')
}

/** 单据公共校验：日期、仓库、往来单位、产品、数量、单价、类型 */
async function validateDocFields(
  db: Bindings['DB'],
  b: DocInput,
  opts: { type: string; allowedTypes: string[]; label: string },
): Promise<void> {
  if (!isDate(String(b.occur_date ?? ''))) throw new AppError('请填写有效的单据日期')
  if (!opts.allowedTypes.includes(opts.type)) throw new AppError('单据类型不合法')
  await assertWarehouse(db, Number(b.warehouse_id))
  await assertPartner(db, b.partner_id)
  if (!b.items?.length) throw new AppError(`请至少填写一条${opts.label}明细`)
  for (const it of b.items) {
    const quantity = Number(it.quantity)
    if (!Number.isFinite(quantity) || !(quantity > 0)) throw new AppError('明细数量必须大于 0')
    const unitPrice = Math.round(Number(it.unit_price ?? 0))
    if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new AppError('单价不能为负数')
    if (it.amount !== undefined) {
      const amount = Math.round(Number(it.amount))
      if (!Number.isFinite(amount) || amount < 0) throw new AppError('明细金额不能为负数')
    }
    if (it.id !== undefined) {
      const itemId = Number(it.id)
      if (!Number.isInteger(itemId) || itemId <= 0) throw new AppError('明细行无效')
    }
  }
  await assertProductsExist(db, b.items.map((it) => Number(it.product_id)))
}

/** 调拨校验：两个仓库都必须存在且不能相同 */
async function validateTransferFields(
  db: Bindings['DB'],
  b: {
    occur_date: string
    from_warehouse_id: number
    to_warehouse_id: number
    items: LineInput[]
  },
): Promise<void> {
  if (!isDate(String(b.occur_date ?? ''))) throw new AppError('请填写有效的调拨日期')
  await assertWarehouse(db, Number(b.from_warehouse_id))
  await assertWarehouse(db, Number(b.to_warehouse_id))
  if (Number(b.from_warehouse_id) === Number(b.to_warehouse_id)) {
    throw new AppError('调出仓库和调入仓库不能相同')
  }
  if (!b.items?.length) throw new AppError('请至少填写一条调拨明细')
  for (const it of b.items) {
    const quantity = Number(it.quantity)
    if (!Number.isFinite(quantity) || !(quantity > 0)) throw new AppError('调拨数量必须大于 0')
  }
  await assertProductsExist(db, b.items.map((it) => Number(it.product_id)))
}

interface PaidSummary {
  count: number
  amount: number
  quantity: number
}

/** 调拨单必须成对维护，禁止从普通出库/入库接口单边改动 */
async function ensureNotTransfer(db: Bindings['DB'], doc: { id: number; biz_type: string }): Promise<void> {
  if (doc.biz_type === 'transfer') throw new AppError('调拨单据请从「仓库调拨」页面编辑或删除')
  const linked = await one<{ id: number }>(db, 'SELECT id FROM stock_in WHERE linked_out_id=?', [doc.id])
  if (linked) throw new AppError('该出库单有关联的调拨入库单，请从「仓库调拨」页面编辑或删除')
}

function buildOutMoves(
  input: DocInput & { biz_type: string },
  docId: number,
  items: LineInput[],
): Move[] {
  return items.map((it) => ({
    product_id: Number(it.product_id),
    warehouse_id: outItemWarehouse(it, input.warehouse_id),
    delta: -Math.abs(Number(it.quantity)),
    txn_type: OUT_TXN[input.biz_type] ?? 'sale',
    occur_date: input.occur_date,
    ref_doc_type: 'stock_out',
    ref_doc_id: docId,
    remark: it.remark ?? input.remark ?? null,
  }))
}

/** 按原出库单生成反向库存流水（冲销）；仓库取各明细行原发货仓 */
async function reverseOutMoves(db: Bindings['DB'], docId: number): Promise<Move[]> {
  const doc = await one<{
    id: number; biz_type: string; occur_date: string; warehouse_id: number; remark: string | null
  }>(db, 'SELECT * FROM stock_out WHERE id=?', [docId])
  if (!doc) return []
  const items = await all<{ product_id: number; quantity: number; warehouse_id: number | null }>(
    db, 'SELECT product_id, quantity, warehouse_id FROM stock_out_items WHERE stock_out_id=?', [docId],
  )
  return items.map((it) => ({
    product_id: Number(it.product_id),
    warehouse_id: outItemWarehouse(it, doc.warehouse_id),
    delta: Math.abs(Number(it.quantity)),
    txn_type: 'void',
    occur_date: doc.occur_date,
    ref_doc_type: 'stock_out',
    ref_doc_id: docId,
    remark: doc.remark,
  }))
}

/** 按原入库单生成反向库存流水（冲销）；仓库取各明细行原入库仓 */
async function reverseInMoves(db: Bindings['DB'], docId: number): Promise<Move[]> {
  const doc = await one<{
    id: number; source_type: string; occur_date: string; warehouse_id: number; remark: string | null
  }>(db, 'SELECT * FROM stock_in WHERE id=?', [docId])
  if (!doc) return []
  const items = await all<{ product_id: number; quantity: number; warehouse_id: number | null }>(
    db, 'SELECT product_id, quantity, warehouse_id FROM stock_in_items WHERE stock_in_id=?', [docId],
  )
  return items.map((it) => ({
    product_id: Number(it.product_id),
    warehouse_id: inItemWarehouse(it, doc.warehouse_id),
    delta: -Math.abs(Number(it.quantity)),
    txn_type: 'void',
    occur_date: doc.occur_date,
    ref_doc_type: 'stock_in',
    ref_doc_id: docId,
    remark: doc.remark,
  }))
}

/** 调拨成对编辑：出/入两张单据、明细与两侧库存一次提交 */
async function applyTransferEdit(
  db: Bindings['DB'],
  outId: number,
  inId: number,
  b: {
    occur_date: string
    from_warehouse_id: number
    to_warehouse_id: number
    remark?: string
    items: LineInput[]
  },
): Promise<void> {
  await validateTransferFields(db, b)
  const oldOut = await one<{
    occur_date: string; remark: string | null; warehouse_id: number; dest_warehouse_id: number | null
  }>(db, 'SELECT * FROM stock_out WHERE id=?', [outId])
  const oldIn = await one<{ occur_date: string; remark: string | null; warehouse_id: number }>(
    db, 'SELECT * FROM stock_in WHERE id=?', [inId],
  )
  if (!oldOut || !oldIn) throw new AppError('调拨单据不存在')

  const reverse: Move[] = []
  const outItemsOld = await all<{ product_id: number; quantity: number; warehouse_id: number | null }>(
    db, 'SELECT product_id, quantity, warehouse_id FROM stock_out_items WHERE stock_out_id=?', [outId],
  )
  for (const it of outItemsOld) {
    reverse.push({
      product_id: Number(it.product_id),
      warehouse_id: outItemWarehouse(it, oldOut.warehouse_id),
      delta: Math.abs(Number(it.quantity)),
      txn_type: 'void',
      occur_date: oldOut.occur_date,
      ref_doc_type: 'stock_out',
      ref_doc_id: outId,
      remark: oldOut.remark,
    })
  }
  const inItemsOld = await all<{ product_id: number; quantity: number; warehouse_id: number | null }>(
    db, 'SELECT product_id, quantity, warehouse_id FROM stock_in_items WHERE stock_in_id=?', [inId],
  )
  for (const it of inItemsOld) {
    reverse.push({
      product_id: Number(it.product_id),
      warehouse_id: inItemWarehouse(it, oldIn.warehouse_id),
      delta: -Math.abs(Number(it.quantity)),
      txn_type: 'void',
      occur_date: oldIn.occur_date,
      ref_doc_type: 'stock_in',
      ref_doc_id: inId,
      remark: oldIn.remark,
    })
  }

  const moves: Move[] = []
  for (const it of b.items) {
    moves.push({
      product_id: Number(it.product_id),
      warehouse_id: Number(b.from_warehouse_id),
      delta: -Math.abs(Number(it.quantity)),
      txn_type: 'transfer_out',
      occur_date: b.occur_date,
      ref_doc_type: 'stock_out',
      ref_doc_id: outId,
      remark: b.remark,
    })
    moves.push({
      product_id: Number(it.product_id),
      warehouse_id: Number(b.to_warehouse_id),
      delta: Math.abs(Number(it.quantity)),
      txn_type: 'transfer_in',
      occur_date: b.occur_date,
      ref_doc_type: 'stock_in',
      ref_doc_id: inId,
      remark: b.remark,
    })
  }

  const allMoves = [...reverse, ...moves]
  const balances = await inventoryBalances(db, allMoves)
  await assertNoNegativeStock(db, balances, allMoves)

  const outItemIds = await allocateIds(db, 'stock_out_items', b.items.length)
  const inItemIds = await allocateIds(db, 'stock_in_items', b.items.length)
  const stmts: D1PreparedStatement[] = [
    db.prepare('UPDATE stock_out SET occur_date=?, warehouse_id=?, dest_warehouse_id=?, remark=? WHERE id=?')
      .bind(b.occur_date, b.from_warehouse_id, b.to_warehouse_id, b.remark ?? null, outId),
    db.prepare('UPDATE stock_in SET occur_date=?, warehouse_id=?, remark=? WHERE id=?')
      .bind(b.occur_date, b.to_warehouse_id, b.remark ?? null, inId),
    db.prepare('DELETE FROM stock_out_items WHERE stock_out_id=?').bind(outId),
    db.prepare('DELETE FROM stock_in_items WHERE stock_in_id=?').bind(inId),
  ]
  b.items.forEach((it, i) => {
    stmts.push(
      db.prepare(
        'INSERT INTO stock_out_items (id, stock_out_id, product_id, warehouse_id, quantity, unit_price, amount, remark) VALUES (?,?,?,?,?,0,0,?)',
      ).bind(outItemIds[i], outId, it.product_id, Number(b.from_warehouse_id), Number(it.quantity), it.remark ?? null),
      db.prepare(
        'INSERT INTO stock_in_items (id, stock_in_id, product_id, warehouse_id, quantity, unit_price, amount, remark) VALUES (?,?,?,?,?,0,0,?)',
      ).bind(inItemIds[i], inId, it.product_id, Number(b.to_warehouse_id), Number(it.quantity), it.remark ?? null),
    )
  })
  stmts.push(...moveStatements(db, reverse, balances, { writeLedger: false }))
  stmts.push(
    db.prepare(
      "DELETE FROM stock_ledger WHERE (ref_doc_type='stock_out' AND ref_doc_id=?) OR (ref_doc_type='stock_in' AND ref_doc_id=?)",
    ).bind(outId, inId),
  )
  stmts.push(...moveStatements(db, moves, balances))
  await db.batch(stmts)
}

export function documentRoutes(app: App) {
  // ---------------- 出库单 ----------------
  app.get('/api/stock-outs', async (c) => {
    const q = c.req.query()
    const where: string[] = []
    const params: unknown[] = []
    if (q.warehouse_id) {
      where.push('EXISTS (SELECT 1 FROM stock_out_items x WHERE x.stock_out_id=o.id AND COALESCE(x.warehouse_id, o.warehouse_id)=?)')
      params.push(Number(q.warehouse_id))
    }
    if (q.biz_type) { where.push('o.biz_type=?'); params.push(q.biz_type) }
    if (q.partner_id) { where.push('o.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) {
      where.push('EXISTS (SELECT 1 FROM stock_out_items x WHERE x.stock_out_id=o.id AND x.product_id=?)')
      params.push(q.product_id)
    }
    if (q.start) { where.push('o.occur_date>=?'); params.push(q.start) }
    if (q.end) { where.push('o.occur_date<=?'); params.push(q.end) }
    const sql = `
      SELECT o.*, COALESCE(REPLACE(GROUP_CONCAT(DISTINCT iw.name), ',', '、'), w.name) warehouse_name,
             dw.name dest_warehouse_name,
             p.name partner_name, r.name receiver_name,
             COALESCE(SUM(i.amount),0) total_amount,
             COALESCE(SUM(i.received_amount),0) received_amount,
             COALESCE(SUM(i.quantity),0) total_quantity
      FROM stock_out o
      LEFT JOIN warehouses w ON w.id=o.warehouse_id
      LEFT JOIN warehouses dw ON dw.id=o.dest_warehouse_id
      LEFT JOIN partners p ON p.id=o.partner_id
      LEFT JOIN receivers r ON r.id=o.receiver_id
      LEFT JOIN stock_out_items i ON i.stock_out_id=o.id
      LEFT JOIN warehouses iw ON iw.id=COALESCE(i.warehouse_id, o.warehouse_id)
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY o.id
      ORDER BY o.occur_date DESC, o.id DESC`
    return c.json(await listWithPage(c.env.DB, sql, params, q))
  })

  app.get('/api/stock-outs/:id', async (c) => {
    const id = c.req.param('id')
    const doc = await one<{ id: number; warehouse_id: number }>(c.env.DB, 'SELECT * FROM stock_out WHERE id=?', [id])
    if (!doc) return c.json({ error: 'not found' }, 404)
    const items = await all(
      c.env.DB,
      `SELECT i.*, w.name warehouse_name, p.name product_name, p.unit
         FROM stock_out_items i
         LEFT JOIN warehouses w ON w.id=COALESCE(i.warehouse_id, ?)
         LEFT JOIN products p ON p.id=i.product_id
        WHERE i.stock_out_id=?`,
      [doc.warehouse_id, id],
    )
    const payments = await all(
      c.env.DB,
      `SELECT py.*, v.doc_no voucher_doc_no, v.bank_date voucher_bank_date
         FROM payments py
         JOIN stock_out_items i ON i.id=py.stock_out_item_id
         LEFT JOIN money_vouchers v ON v.id=py.voucher_id
        WHERE i.stock_out_id=?
        ORDER BY py.pay_date, py.id`,
      [id],
    )
    return c.json({ ...doc, items, payments, has_payments: payments.length > 0 })
  })

  app.post('/api/stock-outs', async (c) => {
    const raw = await c.req.json() as DocInput & { biz_type: string; payments?: unknown[] }
    if (raw.biz_type === 'transfer') {
      throw new AppError('调拨单据请使用「仓库调拨」页面创建，否则只会产生一侧库存')
    }
    if (Array.isArray(raw.payments) && raw.payments.length) {
      throw new AppError('出库单不再直接登记收款，请在「收款管理」中录入银行流水并核销')
    }
    const bizType = raw.biz_type || 'sale'
    const items: LineInput[] = (raw.items ?? []).map((it) => ({
      ...it,
      warehouse_id: outItemWarehouse(it, raw.warehouse_id),
    }))
    if (!items.length) throw new AppError('请至少填写一条出库明细')
    if (items.some((it) => !(Number(it.warehouse_id) > 0))) {
      throw new AppError('请为每条明细选择发货仓库')
    }
    const docWarehouseId = Number(items[0].warehouse_id)
    const b: DocInput & { biz_type: string } = { ...raw, warehouse_id: docWarehouseId, items }
    const db = c.env.DB
    await validateDocFields(db, b, { type: bizType, allowedTypes: ['sale', 'gift'], label: '出库' })
    for (const wid of new Set(items.map((it) => Number(it.warehouse_id)))) {
      await assertWarehouse(db, wid)
    }

    const result = await atomic(async () => {
      const [docId] = await allocateIds(db, 'stock_out', 1)
      const itemIds = await allocateIds(db, 'stock_out_items', items.length)
      const docNoValue = b.doc_no || docNo('CK', docId)

      const stmts: D1PreparedStatement[] = [
        db.prepare(
          `INSERT INTO stock_out
             (id, doc_no, biz_type, occur_date, warehouse_id, dest_warehouse_id, partner_id, receiver_id, remark, source)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
        ).bind(
          docId, docNoValue, bizType, b.occur_date, b.warehouse_id,
          b.dest_warehouse_id ?? null, b.partner_id ?? null, b.receiver_id ?? null,
          b.remark ?? null, 'manual',
        ),
      ]

      items.forEach((it, i) => {
        stmts.push(
          db.prepare(
            `INSERT INTO stock_out_items
               (id, stock_out_id, product_id, warehouse_id, quantity, unit_price, amount, received_quantity, received_amount, remark)
             VALUES (?,?,?,?,?,?,?,0,0,?)`,
          ).bind(
            itemIds[i], docId, it.product_id, Number(it.warehouse_id), Number(it.quantity),
            Math.round(Number(it.unit_price ?? 0)), itemAmount(it), it.remark ?? null,
          ),
        )
      })

      const moves = buildOutMoves({ ...b, biz_type: bizType }, docId, items)
      const balances = await inventoryBalances(db, moves)
      await assertNoNegativeStock(db, balances, moves)
      stmts.push(...moveStatements(db, moves, balances))

      await db.batch(stmts)
      return { id: docId, doc_no: docNoValue }
    })
    await logOperation(
      c,
      'create',
      `新增出库单 ${result.doc_no}`,
      `日期 ${b.occur_date} · ${items.length} 行明细`,
    )
    return c.json(result, 201)
  })

  app.put('/api/stock-outs/:id', async (c) => {
    const db = c.env.DB
    const id = Number(c.req.param('id'))
    const raw = await c.req.json() as DocInput & { biz_type: string }
    const items: LineInput[] = (raw.items ?? []).map((it) => ({
      ...it,
      warehouse_id: outItemWarehouse(it, raw.warehouse_id),
    }))
    if (!items.length) throw new AppError('请至少填写一条出库明细')
    if (items.some((it) => !(Number(it.warehouse_id) > 0))) {
      throw new AppError('请为每条明细选择发货仓库')
    }
    const docWarehouseId = Number(items[0].warehouse_id)
    const b: DocInput & { biz_type: string } = { ...raw, warehouse_id: docWarehouseId, items }

    const docNoValue = await atomic(async () => {
      const doc = await one<{
        id: number; doc_no: string; biz_type: string; occur_date: string; warehouse_id: number
        dest_warehouse_id: number | null; partner_id: number | null
        receiver_id: number | null; remark: string | null; source: string
      }>(db, 'SELECT * FROM stock_out WHERE id=?', [id])
      if (!doc) throw new AppError('单据不存在', 404)
      await ensureNotTransfer(db, doc)

      const bizType = b.biz_type || doc.biz_type
      await validateDocFields(db, b, { type: bizType, allowedTypes: ['sale', 'gift'], label: '出库' })
      for (const wid of new Set(items.map((it) => Number(it.warehouse_id)))) {
        await assertWarehouse(db, wid)
      }

      const oldItems = await all<{
        id: number; amount: number; quantity: number; product_id: number; warehouse_id: number | null
      }>(
        db, 'SELECT id, amount, quantity, product_id, warehouse_id FROM stock_out_items WHERE stock_out_id=?', [id],
      )
      const oldIds = new Set(oldItems.map((it) => Number(it.id)))
      const paidRows = await all<{ item_id: number; count: number; amount: number; quantity: number }>(
        db,
        `SELECT stock_out_item_id item_id, COUNT(*) count,
                COALESCE(SUM(amount),0) amount, COALESCE(SUM(quantity),0) quantity
           FROM payments WHERE stock_out_id=? GROUP BY stock_out_item_id`,
        [id],
      )
      const paid = new Map<number, PaidSummary>()
      for (const row of paidRows) {
        paid.set(Number(row.item_id), {
          count: Number(row.count ?? 0), amount: Number(row.amount ?? 0), quantity: Number(row.quantity ?? 0),
        })
      }
      if (paid.size) {
        if (bizType !== doc.biz_type) throw new AppError('该出库单已有收款，不能修改业务类型')
        if (Number(b.partner_id ?? 0) !== Number(doc.partner_id ?? 0)) throw new AppError('该出库单已有收款，不能修改客户')
      }

      for (const it of items) {
        if (!it.id) continue
        const itemId = Number(it.id)
        if (!oldIds.has(itemId)) throw new AppError('明细行不属于该单据')
        const old = oldItems.find((x) => Number(x.id) === itemId)!
        const p = paid.get(itemId)
        if (!p) continue
        if (Number(it.product_id) !== Number(old.product_id)) throw new AppError('已收款的明细行不能修改产品')
        if (Number(it.warehouse_id) !== outItemWarehouse(old, doc.warehouse_id)) {
          throw new AppError('已收款的明细行不能修改发货仓库')
        }
        if (itemAmount(it) < p.amount) throw new AppError('修改后应收金额不能小于已收金额')
        if (Number(it.quantity) < p.quantity) throw new AppError('修改后数量不能小于已收数量')
      }

      const keepIds = new Set(items.filter((it) => it.id).map((it) => Number(it.id)))
      for (const it of oldItems) {
        if (keepIds.has(Number(it.id))) continue
        if (paid.has(Number(it.id))) {
          throw new AppError('已收款的明细行不能删除，请先删除对应收款单')
        }
      }

      // 先按「旧内容」抓反向流水，后续写操作不影响该快照
      const reverse = await reverseOutMoves(db, id)
      const newMoves = buildOutMoves(
        { ...b, biz_type: bizType, warehouse_id: b.warehouse_id, occur_date: b.occur_date },
        id, items,
      )
      const allMoves = [...reverse, ...newMoves]
      const balances = await inventoryBalances(db, allMoves)
      await assertNoNegativeStock(db, balances, allMoves)

      const newCount = items.filter((it) => !it.id).length
      const newIds = await allocateIds(db, 'stock_out_items', newCount)
      let ni = 0
      const stmts: D1PreparedStatement[] = []

      for (const it of oldItems) {
        if (keepIds.has(Number(it.id))) continue
        stmts.push(db.prepare('DELETE FROM stock_out_items WHERE id=?').bind(it.id))
      }

      const touched: number[] = []
      for (const it of items) {
        const itemId = it.id ? Number(it.id) : newIds[ni++]
        touched.push(itemId)
        const unitPrice = Math.round(Number(it.unit_price ?? 0))
        if (it.id) {
          stmts.push(
            db.prepare(
              'UPDATE stock_out_items SET product_id=?, warehouse_id=?, quantity=?, unit_price=?, amount=?, remark=? WHERE id=?',
            ).bind(it.product_id, Number(it.warehouse_id), Number(it.quantity), unitPrice, itemAmount(it), it.remark ?? null, itemId),
          )
        } else {
          stmts.push(
            db.prepare(
              `INSERT INTO stock_out_items
                 (id, stock_out_id, product_id, warehouse_id, quantity, unit_price, amount, received_quantity, received_amount, remark)
               VALUES (?,?,?,?,?,?,?,0,0,?)`,
            ).bind(itemId, id, it.product_id, Number(it.warehouse_id), Number(it.quantity), unitPrice, itemAmount(it), it.remark ?? null),
          )
        }
      }

      stmts.push(
        db.prepare(
          `UPDATE stock_out
              SET biz_type=?, occur_date=?, warehouse_id=?, dest_warehouse_id=?, partner_id=?, receiver_id=?, remark=?
            WHERE id=?`,
        ).bind(
          bizType, b.occur_date, b.warehouse_id,
          b.dest_warehouse_id ?? null, b.partner_id ?? null,
          b.receiver_id ?? null, b.remark ?? null, id,
        ),
      )
      for (const itemId of touched) stmts.push(recalcReceivedStmt(db, itemId))
      // 改单不保留冲销流水：回滚旧库存，替换该单据的流水为新记录
      stmts.push(...moveStatements(db, reverse, balances, { writeLedger: false }))
      stmts.push(
        db.prepare("DELETE FROM stock_ledger WHERE ref_doc_type='stock_out' AND ref_doc_id=?").bind(id),
      )
      stmts.push(...moveStatements(db, newMoves, balances))

      await db.batch(stmts)
      return doc.doc_no
    })
    await logOperation(
      c,
      'update',
      `修改出库单 ${docNoValue}`,
      `日期 ${b.occur_date} · ${items.length} 行明细`,
    )
    return c.json({ ok: true })
  })

  app.delete('/api/stock-outs/:id', async (c) => {
    const db = c.env.DB
    const id = Number(c.req.param('id'))
    const doc = await one<{
      id: number; doc_no: string; biz_type: string; occur_date: string; warehouse_id: number; remark: string | null
    }>(db, 'SELECT * FROM stock_out WHERE id=?', [id])
    if (!doc) throw new AppError('单据不存在', 404)
    await ensureNotTransfer(db, doc)

    const paid = await one<{ count: number }>(
      db,
      `SELECT COUNT(*) count FROM payments p
         JOIN stock_out_items i ON i.id=p.stock_out_item_id
        WHERE i.stock_out_id=?`,
      [id],
    )
    if (Number(paid?.count ?? 0) > 0) {
      throw new AppError('该出库单已有收款，请先在「收款管理」删除对应收款单')
    }

    const items = await all<{ id: number; product_id: number; quantity: number; warehouse_id: number | null }>(
      db, 'SELECT id, product_id, quantity, warehouse_id FROM stock_out_items WHERE stock_out_id=?', [id],
    )
    const moves: Move[] = items.map((it) => ({
      product_id: Number(it.product_id),
      warehouse_id: outItemWarehouse(it, doc.warehouse_id),
      delta: Math.abs(Number(it.quantity)),
      txn_type: 'void',
      occur_date: doc.occur_date,
      ref_doc_type: 'stock_out',
      ref_doc_id: id,
      remark: doc.remark,
    }))
    const balances = await inventoryBalances(db, moves)
    const stmts: D1PreparedStatement[] = []
    // 删单不保留冲销流水：回滚库存并移除该单据的流水
    stmts.push(...moveStatements(db, moves, balances, { writeLedger: false }))
    stmts.push(
      db.prepare("DELETE FROM stock_ledger WHERE ref_doc_type='stock_out' AND ref_doc_id=?").bind(id),
    )
    stmts.push(db.prepare('DELETE FROM stock_out WHERE id=?').bind(id))
    await db.batch(stmts)
    await logOperation(c, 'delete', `删除出库单 ${doc.doc_no}`, `日期 ${doc.occur_date}`)
    return c.json({ ok: true })
  })

  // ---------------- 入库单 ----------------
  app.get('/api/stock-ins', async (c) => {
    const q = c.req.query()
    const where: string[] = []
    const params: unknown[] = []
    if (q.warehouse_id) {
      where.push('EXISTS (SELECT 1 FROM stock_in_items x WHERE x.stock_in_id=s.id AND COALESCE(x.warehouse_id, s.warehouse_id)=?)')
      params.push(Number(q.warehouse_id))
    }
    if (q.source_type) { where.push('s.source_type=?'); params.push(q.source_type) }
    if (q.partner_id) { where.push('s.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) {
      where.push('EXISTS (SELECT 1 FROM stock_in_items x WHERE x.stock_in_id=s.id AND x.product_id=?)')
      params.push(q.product_id)
    }
    if (q.start) { where.push('s.occur_date>=?'); params.push(q.start) }
    if (q.end) { where.push('s.occur_date<=?'); params.push(q.end) }
    const sql = `
      SELECT s.*, COALESCE(REPLACE(GROUP_CONCAT(DISTINCT iw.name), ',', '、'), w.name) warehouse_name,
             p.name partner_name,
             COALESCE(SUM(i.amount),0) total_amount,
             COALESCE(SUM(i.quantity),0) total_quantity
      FROM stock_in s
      LEFT JOIN warehouses w ON w.id=s.warehouse_id
      LEFT JOIN partners p ON p.id=s.partner_id
      LEFT JOIN stock_in_items i ON i.stock_in_id=s.id
      LEFT JOIN warehouses iw ON iw.id=COALESCE(i.warehouse_id, s.warehouse_id)
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY s.id
      ORDER BY s.occur_date DESC, s.id DESC`
    return c.json(await listWithPage(c.env.DB, sql, params, q))
  })

  app.get('/api/stock-ins/:id', async (c) => {
    const id = c.req.param('id')
    const doc = await one<{ id: number; warehouse_id: number }>(c.env.DB, 'SELECT * FROM stock_in WHERE id=?', [id])
    if (!doc) return c.json({ error: 'not found' }, 404)
    const items = await all(
      c.env.DB,
      `SELECT i.*, w.name warehouse_name,
              COALESCE(pd.paid_quantity,0) paid_quantity, COALESCE(pd.paid_amount,0) paid_amount
         FROM stock_in_items i
         LEFT JOIN warehouses w ON w.id=COALESCE(i.warehouse_id, ?)
         LEFT JOIN (
           SELECT stock_in_item_id, SUM(quantity) paid_quantity, SUM(amount) paid_amount
             FROM purchase_payments GROUP BY stock_in_item_id
         ) pd ON pd.stock_in_item_id=i.id
        WHERE i.stock_in_id=?
        ORDER BY i.id`,
      [doc.warehouse_id, id],
    )
    const payments = await all(
      c.env.DB,
      `SELECT py.*, v.doc_no voucher_doc_no, v.bank_date voucher_bank_date
         FROM purchase_payments py
         LEFT JOIN money_vouchers v ON v.id=py.voucher_id
        WHERE py.stock_in_id=? ORDER BY py.pay_date, py.id`,
      [id],
    )
    return c.json({ ...doc, items, payments, has_payments: payments.length > 0 })
  })

  app.post('/api/stock-ins', async (c) => {
    const raw = await c.req.json() as DocInput & { source_type: string }
    const items: LineInput[] = (raw.items ?? []).map((it) => ({
      ...it,
      warehouse_id: inItemWarehouse(it, raw.warehouse_id),
    }))
    if (!items.length) throw new AppError('请至少填写一条入库明细')
    if (items.some((it) => !(Number(it.warehouse_id) > 0))) {
      throw new AppError('请为每条明细选择入库仓库')
    }
    const docWarehouseId = Number(items[0].warehouse_id)
    const b: DocInput & { source_type: string } = { ...raw, warehouse_id: docWarehouseId, items }
    const sourceType = b.source_type || 'purchase'
    const db = c.env.DB
    await validateDocFields(db, b, {
      type: sourceType, allowedTypes: ['purchase', 'opening', 'return', 'adjust'], label: '入库',
    })
    for (const wid of new Set(items.map((it) => Number(it.warehouse_id)))) {
      await assertWarehouse(db, wid)
    }

    const result = await atomic(async () => {
      const [docId] = await allocateIds(db, 'stock_in', 1)
      const itemIds = await allocateIds(db, 'stock_in_items', items.length)
      const docNoValue = b.doc_no || docNo('RK', docId)
      const totalAmount = items.reduce((s, it) => s + itemAmount(it), 0)

      const stmts: D1PreparedStatement[] = [
        db.prepare(
          `INSERT INTO stock_in
             (id, doc_no, source_type, occur_date, warehouse_id, partner_id, total_amount, remark, source)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        ).bind(
          docId, docNoValue, sourceType, b.occur_date, b.warehouse_id,
          b.partner_id ?? null, Math.round(totalAmount), b.remark ?? null, 'manual',
        ),
      ]
      items.forEach((it, i) => {
        stmts.push(
          db.prepare(
            `INSERT INTO stock_in_items
               (id, stock_in_id, product_id, warehouse_id, quantity, unit_price, amount, remark)
             VALUES (?,?,?,?,?,?,?,?)`,
          ).bind(
            itemIds[i], docId, it.product_id, Number(it.warehouse_id), Number(it.quantity),
            Math.round(Number(it.unit_price ?? 0)), itemAmount(it), it.remark ?? null,
          ),
        )
      })

      const moves: Move[] = items.map((it) => ({
        product_id: Number(it.product_id),
        warehouse_id: Number(it.warehouse_id),
        delta: Math.abs(Number(it.quantity)),
        txn_type: sourceType,
        occur_date: b.occur_date,
        ref_doc_type: 'stock_in',
        ref_doc_id: docId,
        remark: it.remark ?? b.remark ?? null,
      }))
      const balances = await inventoryBalances(db, moves)
      stmts.push(...moveStatements(db, moves, balances))

      await db.batch(stmts)
      return { id: docId, doc_no: docNoValue }
    })
    await logOperation(
      c,
      'create',
      `新增入库单 ${result.doc_no}`,
      `日期 ${b.occur_date} · ${items.length} 行明细`,
    )
    return c.json(result, 201)
  })

  app.put('/api/stock-ins/:id', async (c) => {
    const db = c.env.DB
    const id = Number(c.req.param('id'))
    const raw = await c.req.json() as DocInput & { source_type: string }
    const items: LineInput[] = (raw.items ?? []).map((it) => ({
      ...it,
      warehouse_id: inItemWarehouse(it, raw.warehouse_id),
    }))
    if (!items.length) throw new AppError('请至少填写一条入库明细')
    if (items.some((it) => !(Number(it.warehouse_id) > 0))) {
      throw new AppError('请为每条明细选择入库仓库')
    }
    const docWarehouseId = Number(items[0].warehouse_id)
    const b: DocInput & { source_type: string } = { ...raw, warehouse_id: docWarehouseId, items }

    const docNoValue = await atomic(async () => {
      const doc = await one<{
        id: number; doc_no: string; source_type: string; linked_out_id: number | null
        occur_date: string; warehouse_id: number; partner_id: number | null; remark: string | null
      }>(db, 'SELECT * FROM stock_in WHERE id=?', [id])
      if (!doc) throw new AppError('单据不存在', 404)

      // 调拨入库单必须成对编辑
      if (doc.linked_out_id) {
        const out = await one<{
          id: number; occur_date: string; warehouse_id: number; dest_warehouse_id: number | null
        }>(db, 'SELECT * FROM stock_out WHERE id=?', [doc.linked_out_id])
        if (!out) throw new AppError('关联的调拨出库单不存在', 404)
        await applyTransferEdit(db, Number(out.id), id, {
          occur_date: b.occur_date,
          from_warehouse_id: Number(out.warehouse_id),
          to_warehouse_id: b.warehouse_id,
          remark: b.remark ?? undefined,
          items,
        })
        return doc.doc_no
      }

      const sourceType = b.source_type || doc.source_type
      await validateDocFields(db, b, {
        type: sourceType, allowedTypes: ['purchase', 'opening', 'return', 'adjust'], label: '入库',
      })
      for (const wid of new Set(items.map((it) => Number(it.warehouse_id)))) {
        await assertWarehouse(db, wid)
      }

      const oldItems = await all<{
        id: number; product_id: number; quantity: number; amount: number; warehouse_id: number | null
      }>(
        db, 'SELECT id, product_id, quantity, amount, warehouse_id FROM stock_in_items WHERE stock_in_id=?', [id],
      )
      const oldIds = new Set(oldItems.map((it) => Number(it.id)))
      const paidRows = await all<{ item_id: number; count: number; amount: number; quantity: number }>(
        db,
        `SELECT stock_in_item_id item_id, COUNT(*) count,
                COALESCE(SUM(amount),0) amount, COALESCE(SUM(quantity),0) quantity
           FROM purchase_payments WHERE stock_in_id=? GROUP BY stock_in_item_id`,
        [id],
      )
      const paid = new Map<number, PaidSummary>()
      for (const row of paidRows) {
        paid.set(Number(row.item_id), {
          count: Number(row.count ?? 0), amount: Number(row.amount ?? 0), quantity: Number(row.quantity ?? 0),
        })
      }
      if (paid.size) {
        if (sourceType !== doc.source_type) throw new AppError('该入库单已有付款，不能修改入库类型')
        if (Number(b.partner_id ?? 0) !== Number(doc.partner_id ?? 0)) throw new AppError('该入库单已有付款，不能修改供应商')
      }

      for (const it of items) {
        if (!it.id) continue
        const itemId = Number(it.id)
        if (!oldIds.has(itemId)) throw new AppError('明细行不属于该单据')
        const old = oldItems.find((x) => Number(x.id) === itemId)!
        const p = paid.get(itemId)
        if (!p) continue
        if (Number(it.product_id) !== Number(old.product_id)) throw new AppError('已付款的明细行不能修改产品')
        if (Number(it.warehouse_id) !== inItemWarehouse(old, doc.warehouse_id)) {
          throw new AppError('已付款的明细行不能修改入库仓库')
        }
        if (itemAmount(it) < p.amount) throw new AppError('修改后应付金额不能小于已付金额')
        if (Number(it.quantity) < p.quantity) throw new AppError('修改后数量不能小于已付数量')
      }

      const keepIds = new Set(items.filter((it) => it.id).map((it) => Number(it.id)))
      for (const it of oldItems) {
        if (keepIds.has(Number(it.id))) continue
        if (paid.has(Number(it.id))) {
          throw new AppError('已付款的明细行不能删除，请先删除对应付款单')
        }
      }

      const reverse = await reverseInMoves(db, id)
      const totalAmount = items.reduce((s, it) => s + itemAmount(it), 0)
      const moves: Move[] = items.map((it) => ({
        product_id: Number(it.product_id),
        warehouse_id: Number(it.warehouse_id),
        delta: Math.abs(Number(it.quantity)),
        txn_type: sourceType,
        occur_date: b.occur_date,
        ref_doc_type: 'stock_in',
        ref_doc_id: id,
        remark: it.remark ?? b.remark ?? null,
      }))
      const allMoves = [...reverse, ...moves]
      const balances = await inventoryBalances(db, allMoves)
      const newCount = items.filter((it) => !it.id).length
      const newIds = await allocateIds(db, 'stock_in_items', newCount)
      let ni = 0

      const stmts: D1PreparedStatement[] = []
      for (const it of oldItems) {
        if (keepIds.has(Number(it.id))) continue
        stmts.push(db.prepare('DELETE FROM stock_in_items WHERE id=?').bind(it.id))
      }
      for (const it of items) {
        const unitPrice = Math.round(Number(it.unit_price ?? 0))
        if (it.id) {
          stmts.push(
            db.prepare(
              'UPDATE stock_in_items SET product_id=?, warehouse_id=?, quantity=?, unit_price=?, amount=?, remark=? WHERE id=?',
            ).bind(it.product_id, Number(it.warehouse_id), Number(it.quantity), unitPrice, itemAmount(it), it.remark ?? null, Number(it.id)),
          )
        } else {
          const itemId = newIds[ni++]
          stmts.push(
            db.prepare(
              `INSERT INTO stock_in_items
                 (id, stock_in_id, product_id, warehouse_id, quantity, unit_price, amount, remark)
               VALUES (?,?,?,?,?,?,?,?)`,
            ).bind(
              itemId, id, it.product_id, Number(it.warehouse_id), Number(it.quantity), unitPrice, itemAmount(it), it.remark ?? null,
            ),
          )
        }
      }
      stmts.push(
        db.prepare(
          `UPDATE stock_in
              SET source_type=?, occur_date=?, warehouse_id=?, partner_id=?, total_amount=?, remark=?
            WHERE id=?`,
        ).bind(
          sourceType, b.occur_date, b.warehouse_id,
          b.partner_id ?? null, Math.round(totalAmount), b.remark ?? null, id,
        ),
      )
      // 改单不保留冲销流水：回滚旧库存，替换该单据的流水为新记录
      stmts.push(...moveStatements(db, reverse, balances, { writeLedger: false }))
      stmts.push(
        db.prepare("DELETE FROM stock_ledger WHERE ref_doc_type='stock_in' AND ref_doc_id=?").bind(id),
      )
      stmts.push(...moveStatements(db, moves, balances))
      await db.batch(stmts)
      return doc.doc_no
    })
    await logOperation(
      c,
      'update',
      `修改入库单 ${docNoValue}`,
      `日期 ${b.occur_date} · ${items.length} 行明细`,
    )
    return c.json({ ok: true })
  })

  app.delete('/api/stock-ins/:id', async (c) => {
    const db = c.env.DB
    const id = Number(c.req.param('id'))
    const doc = await one<{
      id: number; doc_no: string; linked_out_id: number | null; occur_date: string; warehouse_id: number; remark: string | null
    }>(db, 'SELECT * FROM stock_in WHERE id=?', [id])
    if (!doc) throw new AppError('单据不存在', 404)
    if (doc.linked_out_id) throw new AppError('调拨入库单请从「仓库调拨」页面删除，否则另一侧库存不会冲销')

    const paid = await one<{ count: number }>(
      db, 'SELECT COUNT(*) count FROM purchase_payments WHERE stock_in_id=?', [id],
    )
    if (Number(paid?.count ?? 0) > 0) {
      throw new AppError('该入库单已有付款，请先在「应付管理」删除对应付款单')
    }

    const items = await all<{ product_id: number; quantity: number; warehouse_id: number | null }>(
      db, 'SELECT product_id, quantity, warehouse_id FROM stock_in_items WHERE stock_in_id=?', [id],
    )
    const moves: Move[] = items.map((it) => ({
      product_id: Number(it.product_id),
      warehouse_id: inItemWarehouse(it, doc.warehouse_id),
      delta: -Math.abs(Number(it.quantity)),
      txn_type: 'void',
      occur_date: doc.occur_date,
      ref_doc_type: 'stock_in',
      ref_doc_id: id,
      remark: doc.remark,
    }))
    const balances = await inventoryBalances(db, moves)
    const stmts: D1PreparedStatement[] = [
      // 删单不保留冲销流水：回滚库存并移除该单据的流水
      ...moveStatements(db, moves, balances, { writeLedger: false }),
      db.prepare("DELETE FROM stock_ledger WHERE ref_doc_type='stock_in' AND ref_doc_id=?").bind(id),
      db.prepare('DELETE FROM stock_in_items WHERE stock_in_id=?').bind(id),
      db.prepare('DELETE FROM stock_in WHERE id=?').bind(id),
    ]
    await db.batch(stmts)
    await logOperation(c, 'delete', `删除入库单 ${doc.doc_no}`, `日期 ${doc.occur_date}`)
    return c.json({ ok: true })
  })

  // ---------------- 调拨单 ----------------
  app.post('/api/transfers', async (c) => {
    const b = await c.req.json() as {
      occur_date: string
      from_warehouse_id: number
      to_warehouse_id: number
      remark?: string
      items: LineInput[]
    }
    const items = b.items ?? []
    const db = c.env.DB
    await validateTransferFields(db, b)

    const result = await atomic(async () => {
      const [outId] = await allocateIds(db, 'stock_out', 1)
      const [inId] = await allocateIds(db, 'stock_in', 1)
      const outItemIds = await allocateIds(db, 'stock_out_items', items.length)
      const inItemIds = await allocateIds(db, 'stock_in_items', items.length)
      const outNo = docNo('DB', outId)
      const inNo = docNo('DBI', inId)
      const remark = b.remark ?? '仓库调拨'

      const stmts: D1PreparedStatement[] = [
        db.prepare(
          `INSERT INTO stock_out
             (id, doc_no, biz_type, occur_date, warehouse_id, dest_warehouse_id, remark, source)
           VALUES (?,?,?,?,?,?,?,?)`,
        ).bind(outId, outNo, 'transfer', b.occur_date, b.from_warehouse_id, b.to_warehouse_id, remark, 'manual'),
        db.prepare(
          `INSERT INTO stock_in
             (id, doc_no, source_type, occur_date, warehouse_id, partner_id, remark, source, linked_out_id)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        ).bind(inId, inNo, 'transfer_in', b.occur_date, b.to_warehouse_id, null, remark, 'manual', outId),
      ]
      const moves: Move[] = []
      items.forEach((it, i) => {
        stmts.push(
          db.prepare(
            `INSERT INTO stock_out_items
               (id, stock_out_id, product_id, warehouse_id, quantity, unit_price, amount, remark)
             VALUES (?,?,?,?,?,0,0,?)`,
          ).bind(outItemIds[i], outId, it.product_id, Number(b.from_warehouse_id), Number(it.quantity), it.remark ?? null),
          db.prepare(
            `INSERT INTO stock_in_items
               (id, stock_in_id, product_id, warehouse_id, quantity, unit_price, amount, remark)
             VALUES (?,?,?,?,?,0,0,?)`,
          ).bind(inItemIds[i], inId, it.product_id, Number(b.to_warehouse_id), Number(it.quantity), it.remark ?? null),
        )
        moves.push(
          {
            product_id: Number(it.product_id),
            warehouse_id: Number(b.from_warehouse_id),
            delta: -Math.abs(Number(it.quantity)),
            txn_type: 'transfer_out',
            occur_date: b.occur_date,
            ref_doc_type: 'stock_out',
            ref_doc_id: outId,
            remark: b.remark,
          },
          {
            product_id: Number(it.product_id),
            warehouse_id: Number(b.to_warehouse_id),
            delta: Math.abs(Number(it.quantity)),
            txn_type: 'transfer_in',
            occur_date: b.occur_date,
            ref_doc_type: 'stock_in',
            ref_doc_id: inId,
            remark: b.remark,
          },
        )
      })
      const balances = await inventoryBalances(db, moves)
      await assertNoNegativeStock(db, balances, moves)
      stmts.push(...moveStatements(db, moves, balances))

      await db.batch(stmts)
      return { out_id: outId, in_id: inId, out_doc_no: outNo, in_doc_no: inNo }
    })
    await logOperation(
      c,
      'create',
      `新增调拨单 ${result.out_doc_no}`,
      `入库单 ${result.in_doc_no} · ${items.length} 行明细`,
    )
    return c.json(result, 201)
  })

  app.get('/api/transfers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const db = c.env.DB
    const out = await one<Record<string, unknown>>(
      db,
      `SELECT o.*, fw.name from_warehouse_name, tw.name to_warehouse_name
       FROM stock_out o
       LEFT JOIN warehouses fw ON fw.id=o.warehouse_id
       LEFT JOIN warehouses tw ON tw.id=o.dest_warehouse_id
       WHERE o.id=? AND o.biz_type='transfer'`,
      [id],
    )
    if (!out) return c.json({ error: 'not found' }, 404)
    const items = await all<Record<string, unknown>>(
      db, 'SELECT * FROM stock_out_items WHERE stock_out_id=?', [id],
    )
    const inDoc = await one<{ id: number }>(
      db, 'SELECT id FROM stock_in WHERE linked_out_id=?', [id],
    )
    return c.json({ ...out, items, in_id: inDoc?.id ?? null })
  })

  app.put('/api/transfers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const db = c.env.DB
    const b = await c.req.json() as {
      occur_date: string
      from_warehouse_id: number
      to_warehouse_id: number
      remark?: string
      items: LineInput[]
    }
    const inDoc = await one<{ id: number }>(db, 'SELECT id FROM stock_in WHERE linked_out_id=?', [id])
    if (!inDoc) throw new AppError('未找到关联的调拨入库单', 404)
    const outDoc = await one<{ doc_no: string }>(db, 'SELECT doc_no FROM stock_out WHERE id=?', [id])
    await atomic(() => applyTransferEdit(db, id, Number(inDoc.id), b))
    await logOperation(
      c,
      'update',
      `修改调拨单 ${outDoc?.doc_no ?? `#${id}`}`,
      `${b.items?.length ?? 0} 行明细`,
    )
    return c.json({ ok: true })
  })

  app.delete('/api/transfers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const db = c.env.DB
    const out = await one<{
      id: number; doc_no: string; occur_date: string; warehouse_id: number; dest_warehouse_id: number | null; remark: string | null
    }>(db, "SELECT * FROM stock_out WHERE id=? AND biz_type='transfer'", [id])
    if (!out) throw new AppError('调拨单不存在', 404)
    const inDoc = await one<{ id: number; doc_no: string; occur_date: string; warehouse_id: number; remark: string | null }>(
      db, 'SELECT id, doc_no, occur_date, warehouse_id, remark FROM stock_in WHERE linked_out_id=?', [id],
    )

    const moves: Move[] = []
    const outItems = await all<{ product_id: number; quantity: number }>(
      db, 'SELECT product_id, quantity FROM stock_out_items WHERE stock_out_id=?', [id],
    )
    for (const it of outItems) {
      moves.push({
        product_id: Number(it.product_id),
        warehouse_id: Number(out.warehouse_id),
        delta: Math.abs(Number(it.quantity)),
        txn_type: 'void',
        occur_date: out.occur_date,
        ref_doc_type: 'stock_out',
        ref_doc_id: id,
        remark: out.remark,
      })
    }
    if (inDoc) {
      const inItems = await all<{ product_id: number; quantity: number }>(
        db, 'SELECT product_id, quantity FROM stock_in_items WHERE stock_in_id=?', [inDoc.id],
      )
      for (const it of inItems) {
        moves.push({
          product_id: Number(it.product_id),
          warehouse_id: Number(inDoc.warehouse_id),
          delta: -Math.abs(Number(it.quantity)),
          txn_type: 'void',
          occur_date: inDoc.occur_date,
          ref_doc_type: 'stock_in',
          ref_doc_id: Number(inDoc.id),
          remark: inDoc.remark,
        })
      }
    }
    const balances = await inventoryBalances(db, moves)
    const stmts: D1PreparedStatement[] = [
      // 删单不保留冲销流水：回滚库存并移除调拨出/入两侧的流水
      ...moveStatements(db, moves, balances, { writeLedger: false }),
      db.prepare(
        "DELETE FROM stock_ledger WHERE (ref_doc_type='stock_out' AND ref_doc_id=?) OR (ref_doc_type='stock_in' AND ref_doc_id=?)",
      ).bind(id, inDoc ? Number(inDoc.id) : -1),
      db.prepare('DELETE FROM stock_out_items WHERE stock_out_id=?').bind(id),
      db.prepare('DELETE FROM stock_out WHERE id=?').bind(id),
    ]
    if (inDoc) {
      stmts.push(
        db.prepare('DELETE FROM stock_in_items WHERE stock_in_id=?').bind(inDoc.id),
        db.prepare('DELETE FROM stock_in WHERE id=?').bind(inDoc.id),
      )
    }
    await db.batch(stmts)
    await logOperation(
      c,
      'delete',
      `删除调拨单 ${out.doc_no}`,
      inDoc ? `入库单 ${inDoc.doc_no} · 日期 ${out.occur_date}` : `日期 ${out.occur_date}`,
    )
    return c.json({ ok: true })
  })

  // ---------------- 收款 ----------------
  app.get('/api/payments', async (c) => {
    const q = c.req.query()
    const where: string[] = []
    const params: unknown[] = []
    if (q.partner_id) { where.push('py.partner_id=?'); params.push(q.partner_id) }
    if (q.product_id) { where.push('i.product_id=?'); params.push(q.product_id) }
    if (q.warehouse_id) { where.push('COALESCE(i.warehouse_id, o.warehouse_id)=?'); params.push(Number(q.warehouse_id)) }
    if (q.start) { where.push('py.pay_date>=?'); params.push(q.start) }
    if (q.end) { where.push('py.pay_date<=?'); params.push(q.end) }
    const rows = await all(
      c.env.DB,
      `SELECT py.*, p.name partner_name, r.name receiver_name, i.quantity line_quantity, i.amount line_amount,
              o.doc_no out_doc_no, o.occur_date out_date, pr.name product_name,
              o.id out_id, i.id item_id, i.received_amount line_received
       FROM payments py
       LEFT JOIN partners p ON p.id=py.partner_id
       LEFT JOIN receivers r ON r.id=py.receiver_id
       LEFT JOIN stock_out_items i ON i.id=py.stock_out_item_id
       LEFT JOIN stock_out o ON o.id=i.stock_out_id
       LEFT JOIN products pr ON pr.id=i.product_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY py.pay_date DESC, py.id DESC`,
      params,
    )
    const summary = await one<Record<string, number>>(
      c.env.DB,
      `SELECT
         (SELECT COALESCE(SUM(amount),0) FROM payments WHERE substr(pay_date,1,7)=strftime('%Y-%m','now')) AS month_paid,
         (SELECT COALESCE(SUM(unpaid_amount),0) FROM v_out_pay WHERE biz_type='sale') AS receivable,
         (SELECT COUNT(*) FROM v_out_pay WHERE biz_type='sale' AND unpaid_amount>0) AS open_count`,
    )
    return c.json({ rows, summary })
  })

  // 待收款出库单（含各明细行的剩余未收）；日期筛选只作用于收款记录，不影响待收单据
  app.get('/api/payments/open-outs', async (c) => {
    const q = c.req.query()
    const where = ["v.biz_type='sale'", 'v.unpaid_amount>0']
    const params: unknown[] = []
    if (q.partner_id) { where.push('v.partner_id=?'); params.push(q.partner_id) }
    if (q.warehouse_id) {
      where.push('EXISTS (SELECT 1 FROM stock_out_items x WHERE x.stock_out_id=v.id AND COALESCE(x.warehouse_id, v.warehouse_id)=?)')
      params.push(Number(q.warehouse_id))
    }
    if (q.product_id) {
      where.push('EXISTS (SELECT 1 FROM v_item_pay ip WHERE ip.stock_out_id=v.id AND ip.product_id=? AND ip.unpaid_amount>0)')
      params.push(q.product_id)
    }

    const docs = await all<Record<string, unknown>>(
      c.env.DB,
      `SELECT v.id, v.doc_no, v.occur_date, v.partner_id, v.partner_name, v.warehouse_name,
              v.amount, v.paid_amount, v.unpaid_amount, v.pay_state
       FROM v_out_pay v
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
        `SELECT v.item_id, v.stock_out_id, v.product_id, v.product_name, v.quantity, v.amount,
                v.received_quantity, v.received_amount, v.unpaid_quantity, v.unpaid_amount
         FROM v_item_pay v
         WHERE v.stock_out_id IN (${marks})
         ${q.product_id ? 'AND v.product_id=?' : ''}
         ORDER BY v.stock_out_id, v.item_id`,
        q.product_id ? [...chunk, q.product_id] : chunk,
      )
      items.push(...part)
    }
    const byDoc = new Map<number, Record<string, unknown>[]>()
    for (const it of items) {
      const id = Number(it.stock_out_id)
      const arr = byDoc.get(id) ?? []
      arr.push(it)
      byDoc.set(id, arr)
    }
    // 按筛选后的明细重算单据金额，避免选产品后仍显示整单口径
    const rows = docs.map((d) => {
      const lines = byDoc.get(Number(d.id)) ?? []
      const amount = lines.reduce((s, it) => s + Number(it.amount), 0)
      const paid = lines.reduce((s, it) => s + Number(it.received_amount), 0)
      const unpaid = Math.max(0, amount - paid)
      const payState = amount <= 0 ? 'no_amount' : paid <= 0 ? 'pending' : paid >= amount ? 'paid' : 'partial'
      return { ...d, amount, paid_amount: paid, unpaid_amount: unpaid, pay_state: payState, items: lines }
    })
    return c.json({ rows })
  })

}
