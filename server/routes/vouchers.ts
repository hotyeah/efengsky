import { Hono } from 'hono'
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { allocateIds, all, AppError, chunkArray, docNo, one, recalcReceivedStmt, type Bindings } from '../db'
import { logOperation } from '../audit'

type App = Hono<{ Bindings: Bindings }>
type Direction = 'receipt' | 'payment'

interface AllocationInput {
  doc_id: number
  item_id: number
  amount: number
  quantity?: number
}

interface VoucherInput {
  direction?: Direction
  partner_id?: number | null
  bank_date: string
  amount: number
  method?: string
  receiver_id?: number | null
  bank_ref?: string | null
  bank_account?: string | null
  counterparty?: string | null
  remark?: string | null
  allocations: AllocationInput[]
}

interface ItemRow {
  id: number
  doc_id: number
  doc_no: string
  line_amount: number
  line_quantity: number
  partner_id: number | null
  partner_name: string | null
  product_name: string
  kind: string
}

interface Aggregated {
  amount: number
  quantity: number
  docId: number
}

/** 与单据写入一致：预分配 ID 后在单个 D1 批次落库，唯一键冲突时重试 */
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

function tableOf(direction: Direction) {
  return direction === 'receipt' ? 'payments' : 'purchase_payments'
}

function docTableOf(direction: Direction) {
  return direction === 'receipt' ? 'stock_out' : 'stock_in'
}

function itemTableOf(direction: Direction) {
  return direction === 'receipt' ? 'stock_out_items' : 'stock_in_items'
}

function docIdField(direction: Direction) {
  return direction === 'receipt' ? 'stock_out_id' : 'stock_in_id'
}

function itemIdField(direction: Direction) {
  return direction === 'receipt' ? 'stock_out_item_id' : 'stock_in_item_id'
}

/** 校验真实存在的 YYYY-MM-DD */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function validateHeader(b: VoucherInput): { date: string; amount: number } {
  const date = String(b.bank_date ?? '')
  if (!isDate(date)) throw new AppError('请填写有效的银行日期')
  const amount = Math.round(Number(b.amount))
  if (!Number.isFinite(amount) || !(amount > 0)) throw new AppError('银行金额必须大于 0')
  const list = b.allocations ?? []
  if (!list.length) throw new AppError('请至少添加一条核销明细')
  const allocated = list.reduce((s, a) => s + Math.round(Number(a.amount)), 0)
  if (allocated !== amount) {
    throw new AppError(`分配金额合计 ${(allocated / 100).toFixed(2)} 元与银行金额 ${(amount / 100).toFixed(2)} 元不一致`)
  }
  return { date, amount }
}

/**
 * 汇总并校验本次提交的分配行：
 * - 同一明细多行先合并再比较，避免「每行都不超、合计超额」
 * - 编辑时排除当前凭证自身的分配，避免被自己挡住
 * - 所有分配行必须属于同一往来单位，单据头不再接受任意 partner_id
 */
async function validateAllocations(
  db: Bindings['DB'],
  direction: Direction,
  allocations: AllocationInput[],
  excludeVoucherId?: number,
): Promise<{ partnerId: number | null; itemIds: number[] }> {
  const table = tableOf(direction)
  const itemTable = itemTableOf(direction)
  const docTable = docTableOf(direction)
  const itemField = itemIdField(direction)
  const docField = docIdField(direction)

  const aggregated = new Map<number, Aggregated>()
  for (const a of allocations) {
    const itemId = Number(a.item_id)
    const docId = Number(a.doc_id)
    const amount = Math.round(Number(a.amount))
    const quantity = Number(a.quantity ?? 0)
    if (!Number.isInteger(itemId) || itemId <= 0) throw new AppError('分配明细行无效，请重新选择单据')
    if (!Number.isInteger(docId) || docId <= 0) throw new AppError('分配单据无效，请重新选择单据')
    if (!Number.isFinite(amount) || !(amount > 0)) throw new AppError('分配金额必须大于 0')
    if (!Number.isFinite(quantity) || quantity < 0) throw new AppError('分配数量不能为负数')
    const cur = aggregated.get(itemId)
    if (!cur) {
      aggregated.set(itemId, { amount, quantity, docId })
    } else {
      if (cur.docId !== docId) throw new AppError('同一明细行不能同时分配到两张单据')
      cur.amount += amount
      cur.quantity += quantity
    }
  }

  const itemIds = [...aggregated.keys()]
  if (!itemIds.length) throw new AppError('请至少添加一条核销明细')

  const otherMap = new Map<number, { amount: number; quantity: number }>()
  for (const chunk of chunkArray(itemIds, 90)) {
    const marks = chunk.map(() => '?').join(',')
    const exclude = excludeVoucherId === undefined ? '' : ` AND COALESCE(voucher_id,-1)<>?`
    const params: unknown[] = [...chunk]
    if (excludeVoucherId !== undefined) params.push(excludeVoucherId)
    const rows = await all<{ item_id: number; amount: number; quantity: number }>(
      db,
      `SELECT ${itemField} item_id, COALESCE(SUM(amount),0) amount, COALESCE(SUM(quantity),0) quantity
         FROM ${table}
        WHERE ${itemField} IN (${marks})${exclude}
        GROUP BY ${itemField}`,
      params,
    )
    for (const r of rows) {
      otherMap.set(Number(r.item_id), { amount: Number(r.amount ?? 0), quantity: Number(r.quantity ?? 0) })
    }
  }

  const rowsById = new Map<number, ItemRow>()
  for (const chunk of chunkArray(itemIds, 90)) {
    const marks = chunk.map(() => '?').join(',')
    const kindColumn = direction === 'receipt' ? 'd.biz_type' : 'd.source_type'
    const rows = await all<ItemRow>(
      db,
      `SELECT i.id, i.${docField} doc_id, d.doc_no, i.amount line_amount, i.quantity line_quantity,
              d.partner_id, pt.name partner_name, pr.name product_name, ${kindColumn} kind
         FROM ${itemTable} i
         JOIN ${docTable} d ON d.id=i.${docField}
         JOIN products pr ON pr.id=i.product_id
         LEFT JOIN partners pt ON pt.id=d.partner_id
        WHERE i.id IN (${marks})`,
      chunk,
    )
    for (const r of rows) rowsById.set(Number(r.id), r)
  }

  const partners = new Map<string, string>()
  let partnerId: number | null = null
  for (const [itemId, wanted] of aggregated) {
    const row = rowsById.get(itemId)
    if (!row) throw new AppError('关联的单据明细不存在，请刷新后重试')
    if (Number(row.doc_id) !== wanted.docId) throw new AppError('单据与明细行不匹配，请重新选择单据')
    if (direction === 'receipt' && row.kind !== 'sale') {
      throw new AppError('只有销售出库单可以收款')
    }
    if (direction === 'payment' && row.kind !== 'purchase') {
      throw new AppError('只有采购入库单需要付款')
    }

    const other = otherMap.get(itemId) ?? { amount: 0, quantity: 0 }
    const availableAmount = Number(row.line_amount) - other.amount
    if (wanted.amount > availableAmount + 0.000001) {
      throw new AppError(`「${row.doc_no} ${row.product_name}」分配金额超过剩余未收/未付金额`)
    }
    const availableQuantity = Number(row.line_quantity) - other.quantity
    if (wanted.quantity > availableQuantity + 0.000001) {
      throw new AppError(`「${row.doc_no} ${row.product_name}」分配数量超过剩余未收/未付数量`)
    }

    const key = row.partner_id === null || row.partner_id === undefined ? 'null' : String(row.partner_id)
    if (!partners.has(key)) partners.set(key, row.partner_name ?? '未指定往来单位')
    if (partnerId === null && row.partner_id !== null && row.partner_id !== undefined) {
      partnerId = Number(row.partner_id)
    }
  }

  if (partners.size > 1) {
    throw new AppError(`一张收付款单只能核销同一往来单位的单据（当前包含：${[...partners.values()].join('、')}）`)
  }

  return { partnerId, itemIds }
}

function allocSelect(direction: Direction): string {
  return direction === 'receipt'
    ? `SELECT a.id, a.doc_no, a.amount, a.quantity, a.stock_out_id doc_id, a.stock_out_item_id item_id,
              o.doc_no out_doc_no, o.occur_date, o.partner_id, pt.name partner_name,
              pr.id product_id, pr.name product_name,
              i.quantity line_quantity, i.amount line_amount,
              i.received_quantity, i.received_amount,
              MAX(0, i.amount - COALESCE((SELECT SUM(p.amount) FROM payments p
                   WHERE p.stock_out_item_id=i.id AND COALESCE(p.voucher_id,-1)<>?),0)) unpaid_amount,
              MAX(0, i.quantity - COALESCE((SELECT SUM(p.quantity) FROM payments p
                   WHERE p.stock_out_item_id=i.id AND COALESCE(p.voucher_id,-1)<>?),0)) unpaid_quantity
       FROM payments a
       JOIN stock_out_items i ON i.id=a.stock_out_item_id
       JOIN stock_out o ON o.id=i.stock_out_id
       JOIN products pr ON pr.id=i.product_id
       LEFT JOIN partners pt ON pt.id=o.partner_id
       WHERE a.voucher_id=? ORDER BY a.id`
    : `SELECT a.id, a.doc_no, a.amount, a.quantity, a.stock_in_id doc_id, a.stock_in_item_id item_id,
              s.doc_no in_doc_no, s.occur_date, s.partner_id, pt.name partner_name,
              pr.id product_id, pr.name product_name,
              i.quantity line_quantity, i.amount line_amount,
              COALESCE(pd.paid_quantity,0) received_quantity, COALESCE(pd.paid_amount,0) received_amount,
              MAX(0, i.amount - COALESCE((SELECT SUM(p.amount) FROM purchase_payments p
                   WHERE p.stock_in_item_id=i.id AND COALESCE(p.voucher_id,-1)<>?),0)) unpaid_amount,
              MAX(0, i.quantity - COALESCE((SELECT SUM(p.quantity) FROM purchase_payments p
                   WHERE p.stock_in_item_id=i.id AND COALESCE(p.voucher_id,-1)<>?),0)) unpaid_quantity
       FROM purchase_payments a
       JOIN stock_in_items i ON i.id=a.stock_in_item_id
       JOIN stock_in s ON s.id=i.stock_in_id
       JOIN products pr ON pr.id=i.product_id
       LEFT JOIN partners pt ON pt.id=s.partner_id
       LEFT JOIN (
         SELECT stock_in_item_id, SUM(quantity) paid_quantity, SUM(amount) paid_amount
         FROM purchase_payments GROUP BY stock_in_item_id
       ) pd ON pd.stock_in_item_id=i.id
       WHERE a.voucher_id=? ORDER BY a.id`
}

function allocationDocNo(voucherDocNo: string, index: number): string {
  return `${voucherDocNo}-${String(index + 1).padStart(2, '0')}`
}

export function voucherRoutes(app: App) {
  // 收付款单列表（一张银行流水一张单）
  app.get('/api/vouchers', async (c) => {
    const q = c.req.query()
    const direction: Direction = q.direction === 'payment' ? 'payment' : 'receipt'
    const table = tableOf(direction)
    const docTable = docTableOf(direction)
    const itemTable = itemTableOf(direction)
    const docId = docIdField(direction)
    const where = ['v.direction=?']
    const params: unknown[] = [direction]
    if (q.partner_id) { where.push('v.partner_id=?'); params.push(q.partner_id) }
    if (q.start) { where.push('v.bank_date>=?'); params.push(q.start) }
    if (q.end) { where.push('v.bank_date<=?'); params.push(q.end) }
    if (q.product_id || q.warehouse_id) {
      const conds = [`a.voucher_id=v.id`]
      const sub: unknown[] = []
      if (q.product_id) { conds.push('i.product_id=?'); sub.push(q.product_id) }
      if (q.warehouse_id) { conds.push('COALESCE(i.warehouse_id, d.warehouse_id)=?'); sub.push(Number(q.warehouse_id)) }
      where.push(
        `EXISTS (SELECT 1 FROM ${table} a JOIN ${itemTable} i ON i.id=a.${itemIdField(direction)}
                 JOIN ${docTable} d ON d.id=a.${docId} WHERE ${conds.join(' AND ')})`,
      )
      params.push(...sub)
    }

    const rows = await all<Record<string, unknown>>(
      c.env.DB,
      `SELECT v.*, p.name partner_name, r.name receiver_name,
              (SELECT COUNT(*) FROM ${table} a WHERE a.voucher_id=v.id) alloc_count,
              (SELECT COALESCE(SUM(amount),0) FROM ${table} a WHERE a.voucher_id=v.id) allocated_amount
       FROM money_vouchers v
       LEFT JOIN partners p ON p.id=v.partner_id
       LEFT JOIN receivers r ON r.id=v.receiver_id
       WHERE ${where.join(' AND ')}
       ORDER BY v.bank_date DESC, v.id DESC`,
      params,
    )
    return c.json({ rows })
  })

  // 全局 KPI（不随筛选变化）
  app.get('/api/vouchers/summary', async (c) => {
    const direction: Direction = c.req.query().direction === 'payment' ? 'payment' : 'receipt'
    const s = await one<Record<string, number>>(
      c.env.DB,
      direction === 'receipt'
        ? `SELECT
             (SELECT COALESCE(SUM(amount),0) FROM money_vouchers
              WHERE direction='receipt' AND substr(bank_date,1,7)=strftime('%Y-%m','now')) AS period_amount,
             (SELECT COALESCE(SUM(unpaid_amount),0) FROM v_out_pay WHERE biz_type='sale') AS outstanding,
             (SELECT COUNT(*) FROM v_out_pay WHERE biz_type='sale' AND unpaid_amount>0) AS open_count`
        : `SELECT
             (SELECT COALESCE(SUM(amount),0) FROM money_vouchers
              WHERE direction='payment' AND substr(bank_date,1,7)=strftime('%Y-%m','now')) AS period_amount,
             (SELECT COALESCE(SUM(unpaid_amount),0) FROM v_in_pay WHERE source_type='purchase') AS outstanding,
             (SELECT COUNT(*) FROM v_in_pay WHERE source_type='purchase' AND unpaid_amount>0) AS open_count`,
    )
    return c.json(s)
  })

  app.get('/api/vouchers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const voucher = await one<Record<string, unknown>>(
      c.env.DB,
      `SELECT v.*, p.name partner_name, r.name receiver_name
         FROM money_vouchers v
         LEFT JOIN partners p ON p.id=v.partner_id
         LEFT JOIN receivers r ON r.id=v.receiver_id
        WHERE v.id=?`,
      [id],
    )
    if (!voucher) throw new AppError('收付款单不存在', 404)
    const direction = voucher.direction as Direction
    const allocations = await all<Record<string, unknown>>(
      c.env.DB,
      allocSelect(direction),
      [id, id, id],
    )
    const allocated = allocations.reduce((s, a) => s + Number(a.amount ?? 0), 0)
    return c.json({
      ...voucher,
      allocations,
      allocated_amount: allocated,
      balanced: allocated === Number(voucher.amount ?? 0),
    })
  })

  app.post('/api/vouchers', async (c) => {
    const b = await c.req.json() as VoucherInput
    const direction: Direction = b.direction === 'payment' ? 'payment' : 'receipt'
    const { date, amount } = validateHeader(b)
    const db = c.env.DB
    const result = await atomic(async () => {
      const { partnerId, itemIds } = await validateAllocations(db, direction, b.allocations)
      const [voucherId] = await allocateIds(db, 'money_vouchers', 1)
      const allocIds = await allocateIds(db, tableOf(direction), b.allocations.length)
      const doc = docNo(direction === 'receipt' ? 'SK' : 'FK', voucherId)
      const stmts: D1PreparedStatement[] = [
        db.prepare(
          `INSERT INTO money_vouchers
             (id, doc_no, direction, partner_id, bank_date, amount, method, receiver_id,
              bank_ref, bank_account, counterparty, remark)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).bind(
          voucherId, doc, direction, partnerId, date, amount,
          b.method || '转账', b.receiver_id ?? null,
          b.bank_ref ?? null, b.bank_account ?? null, b.counterparty ?? null, b.remark ?? null,
        ),
      ]
      b.allocations.forEach((a, i) => {
        const allocationDoc = allocationDocNo(doc, i)
        if (direction === 'receipt') {
          stmts.push(
            db.prepare(
              `INSERT INTO payments
                 (id, doc_no, stock_out_id, stock_out_item_id, partner_id, pay_date, quantity, amount, method, receiver_id, voucher_id, remark)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            ).bind(
              allocIds[i], allocationDoc, a.doc_id, a.item_id,
              partnerId, date, Number(a.quantity ?? 0),
              Math.round(Number(a.amount)), b.method || '转账', b.receiver_id ?? null,
              voucherId, b.remark ?? null,
            ),
          )
        } else {
          stmts.push(
            db.prepare(
              `INSERT INTO purchase_payments
                 (id, doc_no, stock_in_id, stock_in_item_id, partner_id, pay_date, quantity, amount, method, voucher_id, remark)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            ).bind(
              allocIds[i], allocationDoc, a.doc_id, a.item_id,
              partnerId, date, Number(a.quantity ?? 0),
              Math.round(Number(a.amount)), b.method || '转账', voucherId, b.remark ?? null,
            ),
          )
        }
      })
      if (direction === 'receipt') {
        for (const itemId of itemIds) stmts.push(recalcReceivedStmt(db, itemId))
      }
      await db.batch(stmts)
      return { id: voucherId, doc_no: doc, partner_id: partnerId }
    })
    const voucherLabel = direction === 'receipt' ? '收款单' : '付款单'
    await logOperation(
      c,
      'create',
      `新增${voucherLabel} ${result.doc_no}`,
      `金额 ${(amount / 100).toFixed(2)} 元 · ${b.allocations.length} 笔核销`,
    )
    return c.json(result, 201)
  })

  app.put('/api/vouchers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const b = await c.req.json() as VoucherInput
    const db = c.env.DB
    const saved = await atomic(async () => {
      const cur = await one<{ direction: Direction; doc_no: string }>(
        db, 'SELECT direction, doc_no FROM money_vouchers WHERE id=?', [id],
      )
      if (!cur) throw new AppError('收付款单不存在', 404)
      if (b.direction && b.direction !== cur.direction) throw new AppError('不能修改收付款方向')
      const direction = cur.direction
      const { date, amount } = validateHeader(b)
      const old = await all<{ id: number; item_id: number }>(
        db, `SELECT id, ${itemIdField(direction)} item_id FROM ${tableOf(direction)} WHERE voucher_id=?`, [id],
      )
      const { partnerId, itemIds } = await validateAllocations(db, direction, b.allocations, id)
      const allocIds = await allocateIds(db, tableOf(direction), b.allocations.length)
      const stmts: D1PreparedStatement[] = [
        db.prepare(
          `UPDATE money_vouchers
              SET partner_id=?, bank_date=?, amount=?, method=?, receiver_id=?,
                  bank_ref=?, bank_account=?, counterparty=?, remark=?
            WHERE id=?`,
        ).bind(
          partnerId, date, amount, b.method || '转账', b.receiver_id ?? null,
          b.bank_ref ?? null, b.bank_account ?? null, b.counterparty ?? null, b.remark ?? null, id,
        ),
      ]
      for (const o of old) stmts.push(db.prepare(`DELETE FROM ${tableOf(direction)} WHERE id=?`).bind(o.id))
      b.allocations.forEach((a, i) => {
        const allocationDoc = allocationDocNo(cur.doc_no, i)
        if (direction === 'receipt') {
          stmts.push(
            db.prepare(
              `INSERT INTO payments
                 (id, doc_no, stock_out_id, stock_out_item_id, partner_id, pay_date, quantity, amount, method, receiver_id, voucher_id, remark)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            ).bind(
              allocIds[i], allocationDoc, a.doc_id, a.item_id,
              partnerId, date, Number(a.quantity ?? 0), Math.round(Number(a.amount)),
              b.method || '转账', b.receiver_id ?? null, id, b.remark ?? null,
            ),
          )
        } else {
          stmts.push(
            db.prepare(
              `INSERT INTO purchase_payments
                 (id, doc_no, stock_in_id, stock_in_item_id, partner_id, pay_date, quantity, amount, method, voucher_id, remark)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            ).bind(
              allocIds[i], allocationDoc, a.doc_id, a.item_id,
              partnerId, date, Number(a.quantity ?? 0), Math.round(Number(a.amount)),
              b.method || '转账', id, b.remark ?? null,
            ),
          )
        }
      })
      if (direction === 'receipt') {
        const touched = new Set<number>(old.map((o) => Number(o.item_id)))
        for (const itemId of itemIds) touched.add(itemId)
        for (const itemId of touched) stmts.push(recalcReceivedStmt(db, itemId))
      }
      await db.batch(stmts)
      return { doc_no: cur.doc_no, direction }
    })
    const voucherLabel = saved.direction === 'receipt' ? '收款单' : '付款单'
    await logOperation(
      c,
      'update',
      `修改${voucherLabel} ${saved.doc_no}`,
      `金额 ${(Number(b.amount) / 100).toFixed(2)} 元 · ${b.allocations.length} 笔核销`,
    )
    return c.json({ ok: true })
  })

  app.delete('/api/vouchers/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const db = c.env.DB
    const voucher = await one<{ direction: Direction; doc_no: string }>(
      db, 'SELECT direction, doc_no FROM money_vouchers WHERE id=?', [id],
    )
    if (!voucher) throw new AppError('收付款单不存在', 404)
    const direction = voucher.direction
    const old = await all<{ id: number; item_id: number }>(
      db, `SELECT id, ${itemIdField(direction)} item_id FROM ${tableOf(direction)} WHERE voucher_id=?`, [id],
    )
    const stmts: D1PreparedStatement[] = [
      ...old.map((o) => db.prepare(`DELETE FROM ${tableOf(direction)} WHERE id=?`).bind(o.id)),
      db.prepare('DELETE FROM money_vouchers WHERE id=?').bind(id),
    ]
    if (direction === 'receipt') {
      for (const itemId of new Set(old.map((o) => Number(o.item_id)))) stmts.push(recalcReceivedStmt(db, itemId))
    }
    await db.batch(stmts)
    const voucherLabel = direction === 'receipt' ? '收款单' : '付款单'
    await logOperation(c, 'delete', `删除${voucherLabel} ${voucher.doc_no}`, `${old.length} 笔核销已回退`)
    return c.json({ ok: true })
  })
}
