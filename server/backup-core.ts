import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { reseedSequences } from './db'

export interface Spec {
  cols: string[]
  numbers?: string[]
}

// 备份/恢复的业务表（不含 users / sessions：账号与登录状态不受影响）
// 也不含 auto_backups：自动备份快照自身不参与备份/恢复，避免递归
export const SPECS: Record<string, Spec> = {
  warehouses: {
    cols: ['id', 'code', 'name', 'location', 'is_active', 'created_at', 'updated_at'],
    numbers: ['id', 'is_active'],
  },
  products: {
    cols: ['id', 'sku', 'name', 'category', 'unit', 'spec', 'reference_price', 'is_active', 'created_at', 'updated_at'],
    numbers: ['id', 'reference_price', 'is_active'],
  },
  partners: {
    cols: ['id', 'code', 'name', 'type', 'contact', 'phone', 'is_active', 'created_at', 'updated_at'],
    numbers: ['id', 'is_active'],
  },
  receivers: {
    cols: ['id', 'name', 'created_at'],
    numbers: ['id'],
  },
  stock_out: {
    cols: ['id', 'doc_no', 'biz_type', 'occur_date', 'warehouse_id', 'dest_warehouse_id', 'partner_id', 'receiver_id', 'remark', 'source', 'created_at', 'updated_at'],
    numbers: ['id', 'warehouse_id', 'dest_warehouse_id', 'partner_id', 'receiver_id'],
  },
  stock_in: {
    cols: ['id', 'doc_no', 'source_type', 'occur_date', 'warehouse_id', 'partner_id', 'total_amount', 'remark', 'source', 'linked_out_id', 'created_at', 'updated_at'],
    numbers: ['id', 'warehouse_id', 'partner_id', 'total_amount', 'linked_out_id'],
  },
  stock_out_items: {
    cols: ['id', 'stock_out_id', 'product_id', 'warehouse_id', 'quantity', 'unit_price', 'amount', 'received_quantity', 'received_amount', 'remark'],
    numbers: ['id', 'stock_out_id', 'product_id', 'warehouse_id', 'quantity', 'unit_price', 'amount', 'received_quantity', 'received_amount'],
  },
  stock_in_items: {
    cols: ['id', 'stock_in_id', 'product_id', 'warehouse_id', 'quantity', 'unit_price', 'amount', 'remark'],
    numbers: ['id', 'stock_in_id', 'product_id', 'warehouse_id', 'quantity', 'unit_price', 'amount'],
  },
  payments: {
    cols: ['id', 'doc_no', 'stock_out_id', 'stock_out_item_id', 'partner_id', 'pay_date', 'quantity', 'amount', 'method', 'receiver_id', 'voucher_id', 'remark', 'created_at'],
    numbers: ['id', 'stock_out_id', 'stock_out_item_id', 'partner_id', 'quantity', 'amount', 'receiver_id', 'voucher_id'],
  },
  purchase_payments: {
    cols: ['id', 'doc_no', 'stock_in_id', 'stock_in_item_id', 'partner_id', 'pay_date', 'amount', 'quantity', 'voucher_id', 'method', 'remark', 'created_at'],
    numbers: ['id', 'stock_in_id', 'stock_in_item_id', 'partner_id', 'amount', 'quantity', 'voucher_id'],
  },
  money_vouchers: {
    cols: ['id', 'doc_no', 'direction', 'partner_id', 'bank_date', 'amount', 'method', 'receiver_id', 'bank_ref', 'bank_account', 'counterparty', 'remark', 'created_at'],
    numbers: ['id', 'partner_id', 'amount', 'receiver_id'],
  },
  stock_ledger: {
    cols: ['id', 'occur_date', 'product_id', 'warehouse_id', 'txn_type', 'quantity', 'balance_after', 'ref_doc_type', 'ref_doc_id', 'remark', 'created_at'],
    numbers: ['id', 'product_id', 'warehouse_id', 'quantity', 'balance_after', 'ref_doc_id'],
  },
  inventory: {
    cols: ['product_id', 'warehouse_id', 'quantity', 'updated_at'],
    numbers: ['product_id', 'warehouse_id', 'quantity'],
  },
  settings: {
    cols: ['key', 'value'],
  },
}

// 008 之前没有收付款单头；旧备份允许缺这两张表，恢复时自动补凭证
export const OPTIONAL_TABLES = new Set(['purchase_payments', 'money_vouchers'])

const DELETE_ORDER = [
  'payments', 'purchase_payments', 'money_vouchers', 'stock_out_items', 'stock_in_items', 'stock_ledger', 'inventory',
  'stock_out', 'stock_in', 'products', 'warehouses', 'partners', 'receivers',
]
const INSERT_ORDER = [
  'warehouses', 'products', 'partners', 'receivers',
  'stock_out', 'stock_in', 'stock_out_items', 'stock_in_items',
  'money_vouchers', 'payments', 'purchase_payments', 'stock_ledger', 'inventory',
]

/** 自动备份保留份数 */
export const KEEP_AUTO_BACKUPS = 30

// 备份/恢复的元数据键：属于「当前库」的状态，不应被旧快照覆盖
const SETTINGS_META_KEYS = new Set(['last_backup', 'last_restore', 'last_backup_count'])

/** 自动备份来源：cron = 定时触发，manual = 页面手动触发 */
export type AutoBackupSource = 'cron' | 'manual'

/** 业务校验失败（恢复接口按 400/404 返回） */
export class RestoreError extends Error {
  constructor(message: string, public status: 400 | 404 = 400) {
    super(message)
  }
}

function now() {
  return new Date().toISOString()
}

function lit(v: unknown): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0'
  return `'${String(v).replace(/'/g, "''")}'`
}

function rowParams(spec: Spec, row: Record<string, unknown>): unknown[] {
  return spec.cols.map((c) => {
    const v = row[c]
    if (v === null || v === undefined || v === '') return null
    if (spec.numbers?.includes(c)) {
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }
    return String(v)
  })
}

function idSet(rows: Record<string, unknown>[], key: string): Set<number> {
  return new Set(rows.map((r) => Number(r[key])).filter((n) => Number.isFinite(n)))
}

function checkRef(
  value: unknown,
  valid: Set<number>,
  label: string,
): string | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || !valid.has(n)) return `${label} 引用了不存在的记录 (${value})`
  return null
}

function partnerOf(
  map: Map<number, number | null>,
  docId: unknown,
  fallback: unknown,
): number | null {
  if (fallback !== null && fallback !== undefined && fallback !== '') {
    const n = Number(fallback)
    if (Number.isFinite(n)) return n
  }
  const id = Number(docId)
  if (!Number.isFinite(id)) return null
  return map.get(id) ?? null
}

/** 为没有凭证头的旧付款/收款行生成合成凭证，并回填 voucher_id */
function synthesizeVouchers(tables: Record<string, Record<string, unknown>[]>): void {
  const vouchers = tables.money_vouchers
  let maxId = 0
  for (const v of vouchers) {
    const id = Number(v.id)
    if (Number.isFinite(id) && id > maxId) maxId = id
  }
  const validIds = new Set<number>()
  for (const v of vouchers) {
    const id = Number(v.id)
    if (Number.isFinite(id)) validIds.add(id)
  }
  const nextId = () => {
    do { maxId += 1 } while (validIds.has(maxId))
    validIds.add(maxId)
    return maxId
  }

  const outPartner = new Map<number, number | null>()
  for (const d of tables.stock_out) {
    outPartner.set(Number(d.id), d.partner_id === null || d.partner_id === undefined ? null : Number(d.partner_id))
  }
  const inPartner = new Map<number, number | null>()
  for (const d of tables.stock_in) {
    inPartner.set(Number(d.id), d.partner_id === null || d.partner_id === undefined ? null : Number(d.partner_id))
  }

  for (const p of tables.payments) {
    const current = Number(p.voucher_id)
    if (Number.isFinite(current) && validIds.has(current)) continue
    const id = nextId()
    p.voucher_id = id
    vouchers.push({
      id,
      doc_no: `OLD-SK-${p.id ?? id}`,
      direction: 'receipt',
      partner_id: partnerOf(outPartner, p.stock_out_id, p.partner_id),
      bank_date: p.pay_date ?? now().slice(0, 10),
      amount: Math.round(Number(p.amount ?? 0)),
      method: p.method ?? '现金',
      receiver_id: p.receiver_id ?? null,
      bank_ref: null,
      bank_account: null,
      counterparty: null,
      remark: p.remark ?? null,
      created_at: p.created_at ?? now(),
    })
  }

  for (const p of tables.purchase_payments) {
    const current = Number(p.voucher_id)
    if (Number.isFinite(current) && validIds.has(current)) continue
    const id = nextId()
    p.voucher_id = id
    vouchers.push({
      id,
      doc_no: `OLD-FK-${p.id ?? id}`,
      direction: 'payment',
      partner_id: partnerOf(inPartner, p.stock_in_id, p.partner_id),
      bank_date: p.pay_date ?? now().slice(0, 10),
      amount: Math.round(Number(p.amount ?? 0)),
      method: p.method ?? '转账',
      receiver_id: null,
      bank_ref: null,
      bank_account: null,
      counterparty: null,
      remark: p.remark ?? null,
      created_at: p.created_at ?? now(),
    })
  }
}

export interface BackupSnapshot {
  app: 'inventory-web'
  exported_at: string
  data: Record<string, unknown[]>
}

/** 生成与「完整备份」下载文件完全一致的快照对象 */
export async function buildSnapshot(db: D1Database): Promise<{ snapshot: BackupSnapshot; total: number }> {
  const data: Record<string, unknown[]> = {}
  for (const table of Object.keys(SPECS)) {
    const r = await db.prepare(`SELECT * FROM ${table}`).all()
    data[table] = (r.results ?? []) as unknown[]
  }
  const total = Object.values(data).reduce((s, rows) => s + rows.length, 0)
  return {
    snapshot: { app: 'inventory-web', exported_at: now(), data },
    total,
  }
}

export interface AutoBackupResult {
  id: number
  created_at: string
  exported_at: string
  source: AutoBackupSource
  total_records: number
  size_bytes: number
  /** true = 数据与最近一份备份完全一致，本次跳过写入（id 等字段为最近一份备份的信息） */
  skipped?: boolean
}

/** 稳定序列化：对象键排序；用于数据指纹，字段顺序不影响结果 */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`
  const obj = v as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

/**
 * 业务数据指纹（SHA-256）：
 * - 排除 settings 中的备份/恢复元数据键（它们每次备份都会变，不代表业务数据变化）
 * - 行序、字段序均不影响结果
 * 供定时备份判断「当前数据是否与最近一份备份完全一致」。
 */
export async function dataFingerprint(data: Record<string, unknown[]>): Promise<string> {
  const parts: string[] = []
  for (const table of Object.keys(SPECS).sort()) {
    let rows = (Array.isArray(data[table]) ? data[table] : []) as Record<string, unknown>[]
    if (table === 'settings') {
      rows = rows.filter((r) => !SETTINGS_META_KEYS.has(String(r?.key ?? '')))
    }
    parts.push(`${table}=${rows.map(stableStringify).sort().join('|')}`)
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n')))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface Operator {
  id: number | null
  username: string
  display_name: string
}

/**
 * 生成一份完整快照写入 auto_backups，并：
 * - 更新 settings.last_backup / last_backup_count
 * - 只保留最近 KEEP_AUTO_BACKUPS 份
 * - 写入操作日志（action = backup）
 *
 * opts.skipIfUnchanged = true（定时任务用）：先算数据指纹，若与最近一份备份
 * 完全一致则跳过写入，返回 skipped=true（不占新空间）。手动备份默认不跳过。
 */
export async function createAutoBackup(
  db: D1Database,
  source: AutoBackupSource = 'cron',
  operator?: Operator,
  opts: { skipIfUnchanged?: boolean } = {},
): Promise<AutoBackupResult> {
  const { snapshot, total } = await buildSnapshot(db)
  const payload = JSON.stringify(snapshot)
  const stamp = snapshot.exported_at
  const size = new TextEncoder().encode(payload).length
  const hash = await dataFingerprint(snapshot.data as Record<string, unknown[]>)

  // 定时备份：数据与最近一份一致则跳过，避免重复快照占用空间
  if (opts.skipIfUnchanged) {
    const latest = await db.prepare(
      `SELECT id, created_at, exported_at, source, total_records, size_bytes, data_hash, payload
         FROM auto_backups ORDER BY created_at DESC, id DESC LIMIT 1`,
    ).first() as unknown as {
      id: number; created_at: string; exported_at: string; source: AutoBackupSource
      total_records: number; size_bytes: number; data_hash: string | null; payload: string
    } | null
    if (latest) {
      let latestHash = latest.data_hash
      // 旧备份没有指纹列：从其 payload 现算一次并回填，避免首次升级后误判
      if (!latestHash) {
        try {
          const parsed = JSON.parse(latest.payload) as { data?: Record<string, unknown[]> }
          if (parsed?.data) {
            latestHash = await dataFingerprint(parsed.data)
            await db.prepare('UPDATE auto_backups SET data_hash=? WHERE id=?').bind(latestHash, latest.id).run()
          }
        } catch {
          latestHash = null
        }
      }
      if (latestHash && latestHash === hash) {
        return {
          id: Number(latest.id),
          created_at: latest.created_at,
          exported_at: latest.exported_at,
          source,
          total_records: Number(latest.total_records),
          size_bytes: Number(latest.size_bytes),
          skipped: true,
        }
      }
    }
  }

  const ins = await db
    .prepare(
      `INSERT INTO auto_backups (created_at, exported_at, source, total_records, size_bytes, payload, data_hash)
       VALUES (?,?,?,?,?,?,?)`,
    )
    .bind(stamp, stamp, source, total, size, payload, hash)
    .run()
  const meta = (ins as unknown as { meta?: { last_row_id?: number } }).meta
  const id = Number(meta?.last_row_id ?? 0)

  const displayName = source === 'cron'
    ? '系统'
    : (operator?.display_name || operator?.username || '手动')
  const summary = source === 'cron' ? '自动备份数据' : '手动创建自动备份'
  const detail = `快照 #${id} · ${total} 条记录 · ${(size / 1024).toFixed(1)} KB · 保留最近 ${KEEP_AUTO_BACKUPS} 份`

  const stmts: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO settings (key, value) VALUES ('last_backup', ?), ('last_backup_count', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
    ).bind(stamp, String(total)),
    db.prepare(
      `DELETE FROM auto_backups
        WHERE id NOT IN (
          SELECT id FROM auto_backups ORDER BY created_at DESC, id DESC LIMIT ${KEEP_AUTO_BACKUPS}
        )`,
    ),
    db.prepare(
      `INSERT INTO operation_logs (action, summary, detail, user_id, username, display_name, created_at)
       VALUES ('backup', ?, ?, ?, ?, ?, ?)`,
    ).bind(
      summary,
      detail,
      operator?.id ?? null,
      operator?.username ?? '',
      displayName,
      stamp,
    ),
  ]
  await db.batch(stmts)

  return {
    id,
    created_at: stamp,
    exported_at: stamp,
    source,
    total_records: total,
    size_bytes: size,
  }
}

export interface RestoreResult {
  counts: Record<string, number>
  restored_at: string
  total: number
}

/**
 * 从备份的 data 表集合恢复全部业务数据（完全替换）。
 * 校验失败抛 RestoreError；成功返回各表计数。
 */
export async function restoreFromData(
  db: D1Database,
  data: unknown,
  _exportedAt?: string | null,
): Promise<RestoreResult> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new RestoreError('备份文件格式不正确')
  }
  const rawData = data as Record<string, unknown>
  for (const table of Object.keys(SPECS)) {
    if (!Array.isArray(rawData[table]) && !OPTIONAL_TABLES.has(table)) {
      throw new RestoreError(`备份缺少表 ${table}`)
    }
  }

  const tables: Record<string, Record<string, unknown>[]> = {}
  for (const table of Object.keys(SPECS)) {
    const raw = rawData[table]
    const rows = Array.isArray(raw) ? raw : []
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new RestoreError(`${table} 中存在无效记录`)
      }
    }
    tables[table] = rows as Record<string, unknown>[]
  }
  // settings 中的备份/恢复元数据保留当前库的值，不被旧快照覆盖
  tables.settings = tables.settings.filter(
    (r) => !SETTINGS_META_KEYS.has(String(r.key ?? '')),
  )
  if (!tables.products.length) throw new RestoreError('备份文件没有产品数据')

  synthesizeVouchers(tables)

  const total = Object.values(tables).reduce((s, rows) => s + rows.length, 0)
  if (total > 5000) throw new RestoreError('备份记录数超过上限（5000），请拆分后恢复')

  // 产品编号唯一
  const codes = new Set<string>()
  for (const p of tables.products) {
    const code = String(p.sku ?? '').trim()
    if (!code) throw new RestoreError('产品编码不能为空')
    if (codes.has(code)) throw new RestoreError(`产品编码重复：${code}`)
    codes.add(code)
  }

  const warehouseIds = idSet(tables.warehouses, 'id')
  const productIds = idSet(tables.products, 'id')
  const partnerIds = idSet(tables.partners, 'id')
  const receiverIds = idSet(tables.receivers, 'id')
  const outIds = idSet(tables.stock_out, 'id')
  const outItemIds = idSet(tables.stock_out_items, 'id')
  const inIds = idSet(tables.stock_in, 'id')
  const inItemIds = idSet(tables.stock_in_items, 'id')
  const voucherIds = idSet(tables.money_vouchers, 'id')

  // 外键完整性校验
  const refChecks: Record<string, [string, Set<number>][]> = {
    stock_out: [
      ['warehouse_id', warehouseIds], ['dest_warehouse_id', warehouseIds],
      ['partner_id', partnerIds], ['receiver_id', receiverIds],
    ],
    stock_in: [
      ['warehouse_id', warehouseIds], ['partner_id', partnerIds], ['linked_out_id', outIds],
    ],
    stock_out_items: [
      ['stock_out_id', outIds], ['product_id', productIds], ['warehouse_id', warehouseIds],
    ],
    stock_in_items: [
      ['stock_in_id', inIds], ['product_id', productIds], ['warehouse_id', warehouseIds],
    ],
    money_vouchers: [
      ['partner_id', partnerIds], ['receiver_id', receiverIds],
    ],
    payments: [
      ['stock_out_id', outIds], ['stock_out_item_id', outItemIds],
      ['partner_id', partnerIds], ['receiver_id', receiverIds], ['voucher_id', voucherIds],
    ],
    purchase_payments: [
      ['stock_in_id', inIds], ['stock_in_item_id', inItemIds],
      ['partner_id', partnerIds], ['voucher_id', voucherIds],
    ],
    stock_ledger: [
      ['product_id', productIds], ['warehouse_id', warehouseIds],
    ],
    inventory: [
      ['product_id', productIds], ['warehouse_id', warehouseIds],
    ],
  }
  for (const [table, checks] of Object.entries(refChecks)) {
    for (const row of tables[table]) {
      for (const [field, valid] of checks) {
        const err = checkRef(row[field], valid, `${table}.${field}`)
        if (err) throw new RestoreError(err)
      }
    }
  }

  // 每一张凭证的银行金额必须等于其分配合计
  const receiptSums = new Map<number, number>()
  for (const p of tables.payments) {
    const vid = Number(p.voucher_id)
    receiptSums.set(vid, (receiptSums.get(vid) ?? 0) + Math.round(Number(p.amount ?? 0)))
  }
  const paymentSums = new Map<number, number>()
  for (const p of tables.purchase_payments) {
    const vid = Number(p.voucher_id)
    paymentSums.set(vid, (paymentSums.get(vid) ?? 0) + Math.round(Number(p.amount ?? 0)))
  }
  for (const v of tables.money_vouchers) {
    const id = Number(v.id)
    const amount = Math.round(Number(v.amount ?? 0))
    const sum = String(v.direction ?? 'receipt') === 'payment'
      ? (paymentSums.get(id) ?? 0)
      : (receiptSums.get(id) ?? 0)
    if (amount !== sum) {
      throw new RestoreError(
        `凭证 ${v.doc_no ?? id} 的金额 ${(amount / 100).toFixed(2)} 与分配合计 ${(sum / 100).toFixed(2)} 不一致`,
      )
    }
  }

  const stmts: D1PreparedStatement[] = []
  // 删除顺序：子表 → 父表
  for (const table of DELETE_ORDER) stmts.push(db.prepare(`DELETE FROM ${table}`))

  // 插入顺序：父表 → 子表（保留原 ID）；使用字面量避免 D1 批量绑定参数超限
  const addInserts = (table: string, onConflict = '') => {
    const spec = SPECS[table]
    const rows = tables[table]
    if (!rows.length) return
    const chunk = 20
    for (let i = 0; i < rows.length; i += chunk) {
      const part = rows.slice(i, i + chunk)
      const values = part.map((r) => `(${rowParams(spec, r).map(lit).join(',')})`).join(',')
      const sql = `INSERT INTO ${table} (${spec.cols.join(',')}) VALUES ${values}${onConflict}`
      stmts.push(db.prepare(sql))
    }
  }

  for (const table of INSERT_ORDER) addInserts(table)
  // settings 合并，不覆盖账号相关（本就不含）
  addInserts('settings', ' ON CONFLICT(key) DO UPDATE SET value=excluded.value')

  // 旧备份没有明细仓库：回填为所属出库单的发货仓
  stmts.push(db.prepare(
    `UPDATE stock_out_items
        SET warehouse_id = (SELECT warehouse_id FROM stock_out WHERE stock_out.id = stock_out_items.stock_out_id)
      WHERE warehouse_id IS NULL`,
  ))

  // 旧备份没有明细仓库：回填为所属入库单的入库仓
  stmts.push(db.prepare(
    `UPDATE stock_in_items
        SET warehouse_id = (SELECT warehouse_id FROM stock_in WHERE stock_in.id = stock_in_items.stock_in_id)
      WHERE warehouse_id IS NULL`,
  ))

  // 用付款行重算已收，避免旧备份里的冗余字段与明细不一致
  stmts.push(db.prepare(
    `UPDATE stock_out_items
        SET received_quantity = COALESCE((SELECT SUM(quantity) FROM payments WHERE stock_out_item_id=stock_out_items.id), 0),
            received_amount = COALESCE((SELECT SUM(amount) FROM payments WHERE stock_out_item_id=stock_out_items.id), 0)`,
  ))

  // 恢复后重置 ID 序列，避免继续使用历史 ID
  stmts.push(...reseedSequences(db))

  const stamp = now()
  stmts.push(
    db.prepare(
      `INSERT INTO settings (key, value) VALUES ('last_restore', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
    ).bind(stamp),
  )

  await db.batch(stmts)

  const counts: Record<string, number> = {}
  for (const table of Object.keys(SPECS)) counts[table] = tables[table].length
  return { counts, restored_at: stamp, total }
}
