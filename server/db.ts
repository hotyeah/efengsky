import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

export type Bindings = { DB: D1Database }

/** 带 HTTP 状态码的业务错误，便于在 Hono onError 中统一返回 */
export class AppError extends Error {
  constructor(message: string, public status: 400 | 404 = 400) {
    super(message)
  }
}

export interface Product {
  id: number
  sku: string
  name: string
  category: string
  unit: string
  spec: string | null
  reference_price: number
  is_active: number
}
export interface Warehouse {
  id: number
  code: string
  name: string
  location: string | null
  is_active: number
}
export interface Partner {
  id: number
  code: string
  name: string
  type: string
  contact: string | null
  phone: string | null
  is_active: number
}
export interface Receiver {
  id: number
  name: string
}
export interface StockOut {
  id: number
  doc_no: string
  biz_type: string
  occur_date: string
  warehouse_id: number
  dest_warehouse_id: number | null
  partner_id: number | null
  receiver_id: number | null
  remark: string | null
  source: string
}
export interface StockIn {
  id: number
  doc_no: string
  source_type: string
  occur_date: string
  warehouse_id: number
  partner_id: number | null
  total_amount: number
  remark: string | null
  source: string
}

export async function all<T>(db: D1Database, sql: string, params: unknown[] = []): Promise<T[]> {
  const stmt: D1PreparedStatement = db.prepare(sql)
  const bound = params.length ? stmt.bind(...(params as never[])) : stmt
  const r = await bound.all()
  return (r.results ?? []) as unknown as T[]
}

export async function one<T>(db: D1Database, sql: string, params: unknown[] = []): Promise<T | null> {
  const stmt: D1PreparedStatement = db.prepare(sql)
  const bound = params.length ? stmt.bind(...(params as never[])) : stmt
  return (await bound.first()) as unknown as T | null
}

export async function run(db: D1Database, sql: string, params: unknown[] = []): Promise<number> {
  const stmt: D1PreparedStatement = db.prepare(sql)
  const bound = params.length ? stmt.bind(...(params as never[])) : stmt
  const r = await bound.run()
  return Number(r.meta?.last_row_id ?? 0)
}

export function currentYm(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).slice(0, 7)
}

export function docNo(prefix: string, seq: number): string {
  const d = new Date()
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  return `${prefix}${ymd}${String(seq).padStart(4, '0')}`
}

export const BIZ_LABEL: Record<string, string> = {
  sale: '销售出库',
  transfer: '调拨出库',
  gift: '赠送/不收款',
  return: '退货',
}
export const SOURCE_LABEL: Record<string, string> = {
  purchase: '采购入库',
  opening: '期初入库',
  transfer_in: '调拨入库',
  return: '退货入库',
  adjust: '库存调整',
}
export const LEDGER_LABEL: Record<string, string> = {
  ...BIZ_LABEL,
  ...SOURCE_LABEL,
}

export interface Move {
  product_id: number
  warehouse_id: number
  delta: number
  txn_type: string
  occur_date: string
  ref_doc_type: string
  ref_doc_id: number
  remark?: string | null
}

/** 使用显式主键的业务表；表名只来自这张白名单，避免 SQL 拼接注入 */
const ID_TABLES = [
  'stock_out',
  'stock_in',
  'stock_out_items',
  'stock_in_items',
  'payments',
  'purchase_payments',
  'money_vouchers',
] as const
type IdTable = (typeof ID_TABLES)[number]
const ID_TABLE_SET = new Set<string>(ID_TABLES)

/**
 * 为业务表预分配主键 ID。
 *
 * 不能使用 MAX(id)+1：业务表虽然声明了 AUTOINCREMENT，但这里始终显式写入 ID，
 * 删除过的 ID 会被 MAX(id)+1 重新使用，进而和旧的 doc_no 唯一键冲突。
 * 因此启动时把 id_sequences 初始化到 MAX(MAX(id), sqlite_sequence.seq)，
 * 再用一个 D1 batch 原子地「补行 + 自增 + 读回」。
 *
 * db.batch() 在 D1 中算一次查询，也避免依赖 RETURNING。
 */
export async function allocateIds(db: D1Database, table: string, count: number): Promise<number[]> {
  if (count <= 0) return []
  if (!ID_TABLE_SET.has(table)) throw new Error(`不允许分配 ID 的表：${table}`)
  const key = table as IdTable
  const [init, , sel] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO id_sequences(name, value)
         SELECT ?, MAX(
           COALESCE((SELECT MAX(id) FROM ${key}), 0),
           COALESCE((SELECT seq FROM sqlite_sequence WHERE name=?), 0)
         )`,
      )
      .bind(key, key),
    db.prepare('UPDATE id_sequences SET value = value + ? WHERE name = ?').bind(count, key),
    db.prepare('SELECT value FROM id_sequences WHERE name = ?').bind(key),
  ])
  void init
  const end = Number((sel.results?.[0] as { value?: number } | undefined)?.value)
  if (!Number.isFinite(end) || end < count) throw new AppError('ID 序列分配失败，请稍后重试', 400)
  return Array.from({ length: count }, (_, i) => end - count + 1 + i)
}

/**
 * 恢复备份后把序列重置到当前数据之上。
 * 同时参考 sqlite_sequence，避免恢复后重新使用历史上出现过的 ID。
 */
export function reseedSequences(db: D1Database): D1PreparedStatement[] {
  return ID_TABLES.map((table) =>
    db
      .prepare(
        `INSERT INTO id_sequences(name, value)
         SELECT ?, MAX(
           COALESCE((SELECT MAX(id) FROM ${table}), 0),
           COALESCE((SELECT seq FROM sqlite_sequence WHERE name=?), 0)
         )
         ON CONFLICT(name) DO UPDATE SET value=excluded.value`,
      )
      .bind(table, table),
  )
}

/** 把数组切成固定大小，用于遵守 D1 单查询最多 100 个绑定参数的限制 */
export function chunkArray<T>(list: T[], size = 90): T[][] {
  if (size <= 0) throw new Error('chunk size 必须大于 0')
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** 预取相关库存，供批量生成 ledger 的 balance_after 使用（单次查询，避免 N+1） */
export async function inventoryBalances(
  db: D1Database,
  moves: Move[],
): Promise<Map<string, number>> {
  const keys = new Set(moves.map((m) => `${m.product_id}:${m.warehouse_id}`))
  const map = new Map<string, number>()
  if (!keys.size) return map
  const rows = await all<{ product_id: number; warehouse_id: number; quantity: number }>(
    db,
    'SELECT product_id, warehouse_id, quantity FROM inventory',
  )
  for (const r of rows) {
    const key = `${r.product_id}:${r.warehouse_id}`
    if (keys.has(key)) map.set(key, Number(r.quantity ?? 0))
  }
  for (const key of keys) if (!map.has(key)) map.set(key, 0)
  return map
}

/** 校验出库/调拨后不会出现负库存（报错用产品/仓库名称，而非内部 ID） */
export async function assertNoNegativeStock(
  db: D1Database,
  balances: Map<string, number>,
  moves: Move[],
): Promise<void> {
  const net = new Map<string, number>()
  for (const m of moves) {
    const key = `${m.product_id}:${m.warehouse_id}`
    net.set(key, (net.get(key) ?? 0) + m.delta)
  }
  for (const [key, delta] of net) {
    const before = balances.get(key) ?? 0
    if (before + delta < -0.000000001) {
      const [productId, warehouseId] = key.split(':')
      const product = await one<{ name: string }>(db, 'SELECT name FROM products WHERE id=?', [productId])
      const warehouse = await one<{ name: string }>(db, 'SELECT name FROM warehouses WHERE id=?', [warehouseId])
      const productName = product?.name ?? `产品${productId}`
      const warehouseName = warehouse?.name ?? `仓库${warehouseId}`
      throw new AppError(
        `库存不足：${productName} 在 ${warehouseName} 当前可用 ${before}，本次需出库 ${-delta}`,
      )
    }
  }
}

/**
 * 把库存变动写成 D1 批量语句（ledger + inventory）。
 * writeLedger=false 时只更新 inventory 与结存快照，不写流水（用于改单/删单时回滚旧库存）。
 */
export function moveStatements(
  db: D1Database,
  moves: Move[],
  balances: Map<string, number>,
  opts: { writeLedger?: boolean } = {},
): D1PreparedStatement[] {
  const writeLedger = opts.writeLedger !== false
  const stmts: D1PreparedStatement[] = []
  for (const m of moves) {
    const key = `${m.product_id}:${m.warehouse_id}`
    const before = balances.get(key) ?? 0
    const after = before + m.delta
    balances.set(key, after)
    if (writeLedger) {
      stmts.push(
        db.prepare(
          `INSERT INTO stock_ledger
           (occur_date, product_id, warehouse_id, txn_type, quantity, balance_after, ref_doc_type, ref_doc_id, remark)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        ).bind(
          m.occur_date,
          m.product_id,
          m.warehouse_id,
          m.txn_type,
          m.delta,
          after,
          m.ref_doc_type,
          m.ref_doc_id,
          m.remark ?? null,
        ),
      )
    }
    stmts.push(
      db.prepare(
        `INSERT INTO inventory (product_id, warehouse_id, quantity, updated_at)
         VALUES (?,?,?,datetime('now'))
         ON CONFLICT(product_id, warehouse_id) DO UPDATE SET
           quantity = quantity + excluded.quantity,
           updated_at = datetime('now')`,
      ).bind(m.product_id, m.warehouse_id, m.delta),
    )
  }
  return stmts
}

/** 根据 payments 重算出库明细的已收数量/已收款（可作为 batch 内的一条语句） */
export function recalcReceivedStmt(db: D1Database, itemId: number): D1PreparedStatement {
  return db.prepare(
    `UPDATE stock_out_items
        SET received_quantity = COALESCE((SELECT SUM(quantity) FROM payments WHERE stock_out_item_id=?), 0),
            received_amount  = COALESCE((SELECT SUM(amount)  FROM payments WHERE stock_out_item_id=?), 0)
      WHERE id=?`,
  ).bind(itemId, itemId, itemId)
}

/** 独立调用时直接执行；批量写入时用 recalcReceivedStmt 放进同一个 batch */
export async function recalcReceived(db: D1Database, itemId: number): Promise<void> {
  await recalcReceivedStmt(db, itemId).run()
}

export function yuan(fen: number): string {
  return (Number(fen || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
