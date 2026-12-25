import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  SPECS,
  OPTIONAL_TABLES,
  KEEP_AUTO_BACKUPS,
  RestoreError,
  buildSnapshot,
  createAutoBackup,
  dataFingerprint,
  restoreFromData,
} from '../server/backup-core'

// ---------------------------------------------------------------------------
// 用 node:sqlite 搭一个最小 D1 适配器，覆盖 backup-core 用到的
// prepare / bind / run / all / first / batch 接口。
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>

const SCHEMA = `
CREATE TABLE warehouses (id INTEGER PRIMARY KEY, code TEXT, name TEXT, location TEXT, is_active INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE products (id INTEGER PRIMARY KEY, sku TEXT, name TEXT, category TEXT, unit TEXT, spec TEXT, reference_price INTEGER, is_active INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE partners (id INTEGER PRIMARY KEY, code TEXT, name TEXT, type TEXT, contact TEXT, phone TEXT, is_active INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE receivers (id INTEGER PRIMARY KEY, name TEXT, created_at TEXT);
CREATE TABLE stock_out (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_no TEXT, biz_type TEXT, occur_date TEXT, warehouse_id INTEGER, dest_warehouse_id INTEGER, partner_id INTEGER, receiver_id INTEGER, remark TEXT, source TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE stock_in (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_no TEXT, source_type TEXT, occur_date TEXT, warehouse_id INTEGER, partner_id INTEGER, total_amount INTEGER, remark TEXT, source TEXT, linked_out_id INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE stock_out_items (id INTEGER PRIMARY KEY AUTOINCREMENT, stock_out_id INTEGER, product_id INTEGER, warehouse_id INTEGER, quantity INTEGER, unit_price INTEGER, amount INTEGER, received_quantity INTEGER, received_amount INTEGER, remark TEXT);
CREATE TABLE stock_in_items (id INTEGER PRIMARY KEY AUTOINCREMENT, stock_in_id INTEGER, product_id INTEGER, warehouse_id INTEGER, quantity INTEGER, unit_price INTEGER, amount INTEGER, remark TEXT);
CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_no TEXT, stock_out_id INTEGER, stock_out_item_id INTEGER, partner_id INTEGER, pay_date TEXT, quantity INTEGER, amount INTEGER, method TEXT, receiver_id INTEGER, voucher_id INTEGER, remark TEXT, created_at TEXT);
CREATE TABLE purchase_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_no TEXT, stock_in_id INTEGER, stock_in_item_id INTEGER, partner_id INTEGER, pay_date TEXT, amount INTEGER, quantity INTEGER, voucher_id INTEGER, method TEXT, remark TEXT, created_at TEXT);
CREATE TABLE money_vouchers (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_no TEXT, direction TEXT, partner_id INTEGER, bank_date TEXT, amount INTEGER, method TEXT, receiver_id INTEGER, bank_ref TEXT, bank_account TEXT, counterparty TEXT, remark TEXT, created_at TEXT);
CREATE TABLE stock_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, occur_date TEXT, product_id INTEGER, warehouse_id INTEGER, txn_type TEXT, quantity INTEGER, balance_after INTEGER, ref_doc_type TEXT, ref_doc_id INTEGER, remark TEXT, created_at TEXT);
CREATE TABLE inventory (product_id INTEGER, warehouse_id INTEGER, quantity INTEGER, updated_at TEXT, PRIMARY KEY (product_id, warehouse_id));
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE auto_backups (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, exported_at TEXT, source TEXT, total_records INTEGER, size_bytes INTEGER, payload TEXT, data_hash TEXT);
CREATE TABLE operation_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT, summary TEXT, detail TEXT, user_id INTEGER, username TEXT, display_name TEXT, created_at TEXT);
CREATE TABLE id_sequences (name TEXT PRIMARY KEY, value INTEGER);
`

function makeD1(sqlite: DatabaseSync) {
  const prepare = (sql: string) => {
    let params: unknown[] = []
    const isRead = /^\s*(SELECT|WITH|PRAGMA)/i.test(sql)
    const norm = () => params.map((p) => (p === undefined ? null : p)) as never[]
    const stmt = {
      bind(...args: unknown[]) {
        params = args
        return stmt
      },
      async run() {
        const r = sqlite.prepare(sql).run(...norm())
        return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }
      },
      async all() {
        return { success: true, results: sqlite.prepare(sql).all(...norm()) as Row[] }
      },
      async first() {
        return (sqlite.prepare(sql).get(...norm()) as Row | undefined) ?? null
      },
      // batch 内按语句类型取结果：读语句返回 results，写语句返回 meta
      _exec() {
        if (isRead) return { success: true, results: sqlite.prepare(sql).all(...norm()) as Row[] }
        const r = sqlite.prepare(sql).run(...norm())
        return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }
      },
    }
    return stmt
  }
  return {
    prepare,
    async batch(stmts: Array<{ _exec: () => unknown }>) {
      sqlite.exec('BEGIN')
      try {
        const out = stmts.map((s) => s._exec())
        sqlite.exec('COMMIT')
        return out
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
  }
}

type D1 = ReturnType<typeof makeD1>

function freshDb(): { d1: D1; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(SCHEMA)
  return { d1: makeD1(sqlite), sqlite }
}

async function rows(d1: D1, table: string): Promise<Row[]> {
  const r = await d1.prepare(`SELECT * FROM ${table}`).all()
  return r.results
}

async function setting(d1: D1, key: string): Promise<string | null> {
  const r = await d1.prepare('SELECT value FROM settings WHERE key=?').bind(key).first() as { value?: string } | null
  return r?.value ?? null
}

/** 一份最小但完整、可通过全部校验的 14 表数据集 */
function validData(): Record<string, Row[]> {
  return {
    warehouses: [{ id: 1, code: 'W1', name: '主仓', is_active: 1 }],
    products: [{ id: 1, sku: 'P001', name: '产品A', unit: '个', reference_price: 1000, is_active: 1 }],
    partners: [{ id: 1, code: 'C1', name: '客户A', type: 'customer', is_active: 1 }],
    receivers: [{ id: 1, name: '张三' }],
    stock_out: [{ id: 1, doc_no: 'XS001', biz_type: 'sale', occur_date: '2026-01-01', warehouse_id: 1, partner_id: 1, source: 'manual' }],
    stock_in: [],
    stock_out_items: [{ id: 1, stock_out_id: 1, product_id: 1, warehouse_id: 1, quantity: 2, unit_price: 1000, amount: 2000 }],
    stock_in_items: [],
    money_vouchers: [{ id: 1, doc_no: 'SK001', direction: 'receipt', partner_id: 1, bank_date: '2026-01-02', amount: 2000, method: '现金' }],
    payments: [{ id: 1, doc_no: 'SK001', stock_out_id: 1, stock_out_item_id: 1, partner_id: 1, pay_date: '2026-01-02', quantity: 2, amount: 2000, voucher_id: 1 }],
    purchase_payments: [],
    stock_ledger: [],
    inventory: [{ product_id: 1, warehouse_id: 1, quantity: 5 }],
    settings: [{ key: 'company_name', value: '测试公司' }],
  }
}

/** 往空库写入少量真实数据，供 buildSnapshot / createAutoBackup 使用 */
async function seed(d1: D1): Promise<void> {
  await restoreFromData(d1, validData())
}

// ---------------------------------------------------------------------------
describe('restoreFromData 校验', () => {
  let d1: D1
  beforeEach(() => { d1 = freshDb().d1 })

  it('拒绝非对象 / 数组 / null 格式', async () => {
    for (const bad of [null, [], 'x', 42]) {
      await assert.rejects(() => restoreFromData(d1, bad), RestoreError)
    }
  })

  it('缺少必需表时报错', async () => {
    const data = validData()
    delete data.warehouses
    await assert.rejects(() => restoreFromData(d1, data), /备份缺少表 warehouses/)
  })

  it('没有产品数据时报错', async () => {
    const data = validData()
    data.products = []
    await assert.rejects(() => restoreFromData(d1, data), /没有产品数据/)
  })

  it('产品编码为空时报错', async () => {
    const data = validData()
    data.products[0].sku = '  '
    await assert.rejects(() => restoreFromData(d1, data), /产品编码不能为空/)
  })

  it('产品编码重复时报错', async () => {
    const data = validData()
    data.products.push({ id: 2, sku: 'P001', name: '重复', unit: '个', reference_price: 1, is_active: 1 })
    await assert.rejects(() => restoreFromData(d1, data), /产品编码重复：P001/)
  })

  it('外键引用不存在的记录时报错', async () => {
    const data = validData()
    data.stock_out_items[0].product_id = 999
    await assert.rejects(() => restoreFromData(d1, data), /stock_out_items\.product_id 引用了不存在的记录/)
  })

  it('凭证金额与分配合计不一致时报错', async () => {
    const data = validData()
    data.money_vouchers[0].amount = 9999
    await assert.rejects(() => restoreFromData(d1, data), /凭证 .* 的金额 .* 与分配合计 .* 不一致/)
  })

  it('记录数超过 5000 上限时报错', async () => {
    const data = validData()
    data.stock_ledger = Array.from({ length: 5001 }, (_, i) => ({
      id: i + 1, occur_date: '2026-01-01', product_id: 1, warehouse_id: 1,
      txn_type: 'sale', quantity: 1, balance_after: 0, ref_doc_type: 'stock_out', ref_doc_id: 1,
    }))
    await assert.rejects(() => restoreFromData(d1, data), /超过上限/)
  })

  it('校验失败时不改动现有数据（错误在写库前抛出）', async () => {
    await seed(d1)
    const before = await rows(d1, 'products')
    const data = validData()
    data.products.push({ id: 2, sku: 'P001', name: '重复', unit: '个', reference_price: 1, is_active: 1 })
    await assert.rejects(() => restoreFromData(d1, data), RestoreError)
    const after = await rows(d1, 'products')
    assert.deepEqual(after, before)
  })
})

describe('restoreFromData 成功路径', () => {
  let d1: D1
  beforeEach(() => { d1 = freshDb().d1 })

  it('完全替换数据并返回各表计数', async () => {
    // 先放一条不同的产品，验证恢复会替换而非追加
    await d1.prepare("INSERT INTO products (id, sku, name, unit, reference_price, is_active) VALUES (99, 'OLD', '旧产品', '个', 1, 1)").run()
    const result = await restoreFromData(d1, validData())
    const products = await rows(d1, 'products')
    assert.equal(products.length, 1)
    assert.equal(products[0].sku, 'P001')
    assert.equal(result.counts.products, 1)
    assert.equal(result.counts.stock_out_items, 1)
    assert.equal(result.total, Object.values(result.counts).reduce((s, n) => s + n, 0))
  })

  it('保留当前库的备份元数据，不被旧快照覆盖', async () => {
    await d1.prepare("INSERT INTO settings (key, value) VALUES ('last_backup', 'CURRENT')").run()
    await d1.prepare("INSERT INTO settings (key, value) VALUES ('last_backup_count', '999')").run()
    const data = validData()
    data.settings.push({ key: 'last_backup', value: 'OLD' }, { key: 'last_backup_count', value: '1' })
    await restoreFromData(d1, data)
    assert.equal(await setting(d1, 'last_backup'), 'CURRENT')
    assert.equal(await setting(d1, 'last_backup_count'), '999')
    assert.equal(await setting(d1, 'company_name'), '测试公司')
    // last_restore 由恢复动作本身写入
    assert.ok(await setting(d1, 'last_restore'))
  })

  it('允许缺少可选表，并为旧付款行合成凭证', async () => {
    const data = validData()
    delete data.purchase_payments
    delete data.money_vouchers
    assert.ok(OPTIONAL_TABLES.has('purchase_payments') && OPTIONAL_TABLES.has('money_vouchers'))
    const result = await restoreFromData(d1, data)
    // payments 仍引用 voucher_id=1，缺凭证头时应自动补一张金额一致的凭证
    assert.equal(result.counts.money_vouchers, 1)
    assert.equal(result.counts.purchase_payments, 0)
    const vouchers = await rows(d1, 'money_vouchers')
    assert.equal(Number(vouchers[0].amount), 2000)
    const payments = await rows(d1, 'payments')
    assert.equal(Number(payments[0].voucher_id), Number(vouchers[0].id))
  })

  it('恢复后重置 ID 序列到当前最大 ID 之上', async () => {
    await restoreFromData(d1, validData())
    const seq = await d1.prepare("SELECT value FROM id_sequences WHERE name='stock_out'").first() as { value: number }
    assert.ok(Number(seq.value) >= 1)
  })
})

describe('buildSnapshot', () => {
  it('导出全部 14 张业务表且 total 为各表行数之和', async () => {
    const { d1 } = freshDb()
    await seed(d1)
    const { snapshot, total } = await buildSnapshot(d1)
    assert.equal(snapshot.app, 'inventory-web')
    assert.deepEqual(Object.keys(snapshot.data).sort(), Object.keys(SPECS).sort())
    const sum = Object.values(snapshot.data).reduce((s, r) => s + r.length, 0)
    assert.equal(total, sum)
    assert.equal(snapshot.data.products.length, 1)
  })
})

describe('createAutoBackup', () => {
  let d1: D1
  let sqlite: DatabaseSync
  beforeEach(() => { ({ d1, sqlite } = freshDb()) })

  it('写入快照、更新 settings 元数据并记录操作日志', async () => {
    await seed(d1)
    const res = await createAutoBackup(d1, 'manual', { id: 1, username: 'admin', display_name: '管理员' })
    assert.ok(res.id > 0)
    assert.equal(res.source, 'manual')
    assert.ok(res.total_records > 0)
    assert.ok(res.size_bytes > 0)
    assert.equal(await setting(d1, 'last_backup_count'), String(res.total_records))
    assert.ok(await setting(d1, 'last_backup'))
    const logs = await rows(d1, 'operation_logs')
    assert.equal(logs.length, 1)
    assert.equal(logs[0].action, 'backup')
    const backups = await rows(d1, 'auto_backups')
    assert.equal(backups.length, 1)
    // payload 是可解析的完整快照
    const parsed = JSON.parse(String(backups[0].payload))
    assert.equal(parsed.app, 'inventory-web')
  })

  it(`只保留最近 ${KEEP_AUTO_BACKUPS} 份（轮转删除最旧）`, async () => {
    await seed(d1)
    const n = KEEP_AUTO_BACKUPS + 3
    let lastId = 0
    for (let i = 0; i < n; i++) {
      const res = await createAutoBackup(d1, 'cron')
      lastId = res.id
    }
    const backups = await rows(d1, 'auto_backups')
    assert.equal(backups.length, KEEP_AUTO_BACKUPS)
    assert.equal(lastId, n)
    const ids = backups.map((b) => Number(b.id)).sort((a, b) => a - b)
    // 最旧的 3 份（id 1..3）应被删除
    assert.equal(ids[0], n - KEEP_AUTO_BACKUPS + 1)
    assert.equal(ids[ids.length - 1], n)
    // 操作日志不随快照轮转删除
    const logs = await rows(d1, 'operation_logs')
    assert.equal(logs.length, n)
    void sqlite
  })
})

describe('dataFingerprint 数据指纹', () => {
  it('相同数据指纹一致；行序/字段序不影响结果', async () => {
    const a = validData()
    const b = validData()
    // 打乱行序与字段序
    b.products = [{ ...b.products[0] }]
    const reordered: Row = {}
    for (const k of Object.keys(b.products[0]).reverse()) reordered[k] = b.products[0][k]
    b.products[0] = reordered
    b.stock_out = [...b.stock_out].reverse()
    assert.equal(await dataFingerprint(a), await dataFingerprint(b))
  })

  it('业务数据变化则指纹不同', async () => {
    const a = validData()
    const b = validData()
    b.products[0].name = '改名了'
    assert.notEqual(await dataFingerprint(a), await dataFingerprint(b))
  })

  it('settings 备份元数据键变化不影响指纹（避免备份自触发）', async () => {
    const a = validData()
    const b = validData()
    b.settings.push(
      { key: 'last_backup', value: '2026-12-20T03:00:00Z' },
      { key: 'last_backup_count', value: '999' },
      { key: 'last_restore', value: '2026-12-19T00:00:00Z' },
    )
    assert.equal(await dataFingerprint(a), await dataFingerprint(b))
  })

  it('普通 settings 键变化会影响指纹', async () => {
    const a = validData()
    const b = validData()
    b.settings.push({ key: 'company_name', value: '另一家公司' })
    assert.notEqual(await dataFingerprint(a), await dataFingerprint(b))
  })
})

describe('createAutoBackup 无变化跳过（定时）', () => {
  let d1: D1
  beforeEach(() => { d1 = freshDb().d1 })

  it('首次无历史备份时正常写入', async () => {
    await seed(d1)
    const res = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    assert.ok(!res.skipped)
    assert.ok(res.id > 0)
    assert.equal((await rows(d1, 'auto_backups')).length, 1)
  })

  it('数据无变化时第二次跳过，不新增快照', async () => {
    await seed(d1)
    const first = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    const second = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    assert.ok(second.skipped)
    assert.equal(second.id, first.id)
    assert.equal((await rows(d1, 'auto_backups')).length, 1)
  })

  it('数据变化后再次触发会正常写入新快照', async () => {
    await seed(d1)
    await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    // 改动一条业务数据
    await d1.prepare("UPDATE products SET name='新产品名' WHERE id=1").run()
    const res = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    assert.ok(!res.skipped)
    assert.equal((await rows(d1, 'auto_backups')).length, 2)
  })

  it('手动备份（不传 skipIfUnchanged）即使无变化也强制写入', async () => {
    await seed(d1)
    await createAutoBackup(d1, 'manual')
    const res = await createAutoBackup(d1, 'manual')
    assert.ok(!res.skipped)
    assert.equal((await rows(d1, 'auto_backups')).length, 2)
  })

  it('旧备份无 data_hash 时从 payload 回填并正确跳过', async () => {
    await seed(d1)
    const first = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    // 模拟升级前的旧备份：清掉指纹列
    await d1.prepare('UPDATE auto_backups SET data_hash=NULL WHERE id=?').bind(first.id).run()
    const second = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    assert.ok(second.skipped)
    assert.equal((await rows(d1, 'auto_backups')).length, 1)
    // 指纹已回填
    const row = await d1.prepare('SELECT data_hash FROM auto_backups WHERE id=?').bind(first.id).first() as { data_hash: string }
    assert.ok(row.data_hash)
  })

  it('跳过时不更新 last_backup（仍指向最近一次真实备份）', async () => {
    await seed(d1)
    const first = await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    const before = await setting(d1, 'last_backup')
    await createAutoBackup(d1, 'cron', undefined, { skipIfUnchanged: true })
    assert.equal(await setting(d1, 'last_backup'), before)
    assert.equal(before, first.exported_at)
  })
})