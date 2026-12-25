import { Hono } from 'hono'
import { z } from 'zod'
import { all, one, run, type Bindings } from '../db'
import { logOperation } from '../audit'

type App = Hono<{ Bindings: Bindings }>

const ENTITY_LABEL: Record<string, string> = {
  products: '产品',
  warehouses: '仓库',
  partners: '往来单位',
  receivers: '收付款人',
}

function entityName(row: Record<string, unknown> | null, fallback: unknown): string {
  return String(row?.name ?? row?.sku ?? fallback ?? '')
}

// ---------------- 入参校验（zod） ----------------
const reqText = (label: string, max = 100) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v)),
    z.string().trim().min(1, `${label}不能为空`).max(max, `${label}过长`),
  )

const optText = (max = 200) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v)),
    z.string().trim().max(max, '内容过长'),
  )

const optInt = (label: string, min = 0) =>
  z.preprocess(
    (v) => (v === null || v === undefined || v === '' ? undefined : v),
    z.coerce.number().int(`${label}必须为整数`).min(min, `${label}不能为负`).optional(),
  )

const activeFlag = z.preprocess(
  (v) => (v === null || v === undefined || v === '' ? undefined : v),
  z.coerce.number().int().min(0).max(1).optional(),
)

const productSchema = z.object({
  sku: reqText('产品编码', 50),
  name: reqText('产品名称', 100),
  category: optText(50),
  unit: optText(20),
  spec: optText(500),
  reference_price: optInt('参考单价'),
  is_active: activeFlag,
})

const warehouseSchema = z.object({
  code: reqText('仓库编码', 50),
  name: reqText('仓库名称', 100),
  location: optText(200),
  is_active: activeFlag,
})

const partnerSchema = z.object({
  code: reqText('往来单位编码', 50),
  name: reqText('往来单位名称', 100),
  type: z.preprocess(
    (v) => (v === null || v === undefined || v === '' ? undefined : v),
    z.enum(['customer', 'supplier'], { errorMap: () => ({ message: '类型只能是客户或供应商' }) }).optional(),
  ),
  contact: optText(50),
  phone: optText(30),
  is_active: activeFlag,
})

const receiverSchema = z.object({
  name: reqText('收付款人姓名', 50),
})

interface CrudConfig {
  table: string
  fields: string[]
  order?: string
  defaults?: Record<string, unknown>
  schema: z.AnyZodObject
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? '参数不合法'
}

function definedValues(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v
  }
  return out
}

function registerCrud(app: App, path: string, cfg: CrudConfig & { timestamps?: boolean }) {
  app.get(`/api/${path}`, async (c) => {
    const rows = await all(c.env.DB, `SELECT * FROM ${cfg.table} ORDER BY ${cfg.order ?? 'id'}`)
    return c.json(rows)
  })

  app.get(`/api/${path}/:id`, async (c) => {
    const row = await one(c.env.DB, `SELECT * FROM ${cfg.table} WHERE id=?`, [c.req.param('id')])
    return row ? c.json(row) : c.json({ error: 'not found' }, 404)
  })

  app.post(`/api/${path}`, async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const values: Record<string, unknown> = { ...(cfg.defaults ?? {}) }
    for (const f of cfg.fields) {
      if (body[f] !== undefined) values[f] = body[f]
    }
    const parsed = cfg.schema.safeParse(values)
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400)
    const clean = definedValues(parsed.data as Record<string, unknown>)
    const cols = Object.keys(clean)
    if (!cols.length) return c.json({ error: 'empty payload' }, 400)
    const sql = `INSERT INTO ${cfg.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
    const id = await run(c.env.DB, sql, cols.map((k) => clean[k] ?? null))
    const label = ENTITY_LABEL[path] ?? path
    const code = clean.sku ?? clean.code
    await logOperation(
      c,
      'create',
      `新增${label}「${entityName(clean, id)}」`,
      code ? `编码 ${code}` : '',
    )
    return c.json({ id }, 201)
  })

  app.put(`/api/${path}/:id`, async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const values: Record<string, unknown> = {}
    for (const f of cfg.fields) {
      if (body[f] !== undefined) values[f] = body[f]
    }
    const parsed = cfg.schema.partial().safeParse(values)
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400)
    const clean = definedValues(parsed.data as Record<string, unknown>)
    const cols = Object.keys(clean)
    if (cols.length) {
      // receivers 表没有 updated_at 列，不能盲目追加
      const stamp = cfg.timestamps === false ? '' : ", updated_at=datetime('now')"
      const sql = `UPDATE ${cfg.table} SET ${cols.map((k) => `${k}=?`).join(',')}${stamp} WHERE id=?`
      await run(c.env.DB, sql, [...cols.map((k) => clean[k] ?? null), c.req.param('id')])
      const row = await one<Record<string, unknown>>(
        c.env.DB, `SELECT * FROM ${cfg.table} WHERE id=?`, [c.req.param('id')],
      )
      if (row) {
        const label = ENTITY_LABEL[path] ?? path
        await logOperation(c, 'update', `修改${label}「${entityName(row, c.req.param('id'))}」`)
      }
    }
    return c.json({ ok: true })
  })

  app.delete(`/api/${path}/:id`, async (c) => {
    const id = c.req.param('id')
    const row = await one<Record<string, unknown>>(c.env.DB, `SELECT * FROM ${cfg.table} WHERE id=?`, [id])
    await run(c.env.DB, `DELETE FROM ${cfg.table} WHERE id=?`, [id])
    if (row) {
      const label = ENTITY_LABEL[path] ?? path
      await logOperation(c, 'delete', `删除${label}「${entityName(row, id)}」`, `ID ${id}`)
    }
    return c.json({ ok: true })
  })
}

export function basicRoutes(app: App) {
  registerCrud(app, 'products', {
    table: 'products',
    fields: ['sku', 'name', 'category', 'unit', 'spec', 'reference_price', 'is_active'],
    defaults: { category: 'rice', unit: '包', reference_price: 0, is_active: 1 },
    order: 'category, id',
    schema: productSchema,
  })

  registerCrud(app, 'warehouses', {
    table: 'warehouses',
    fields: ['code', 'name', 'location', 'is_active'],
    defaults: { is_active: 1 },
    schema: warehouseSchema,
  })

  registerCrud(app, 'partners', {
    table: 'partners',
    fields: ['code', 'name', 'type', 'contact', 'phone', 'is_active'],
    defaults: { type: 'customer', is_active: 1 },
    schema: partnerSchema,
  })

  registerCrud(app, 'receivers', {
    table: 'receivers',
    fields: ['name'],
    timestamps: false, // receivers 表无 updated_at 列
    schema: receiverSchema,
  })
}
