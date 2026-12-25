import { Hono } from 'hono'
import { all, one, run, AppError, type Bindings } from '../db'
import { logOperation } from '../audit'

type App = Hono<{ Bindings: Bindings }>

const SETTINGS_KEY = 'product_categories'
const MAX_CATEGORIES = 30
const TONES = ['blue', 'green', 'amber', 'red', 'slate'] as const
type Tone = (typeof TONES)[number]

interface Category {
  code: string
  name: string
  tone: Tone
}

const DEFAULT_CATEGORIES: Category[] = [
  { code: 'rice', name: '大米', tone: 'blue' },
  { code: 'flour', name: '面粉', tone: 'amber' },
  { code: 'spice', name: '香料', tone: 'green' },
]

const cloneDefaults = (): Category[] => DEFAULT_CATEGORIES.map((c) => ({ ...c }))

const isTone = (v: unknown): v is Tone => typeof v === 'string' && (TONES as readonly string[]).includes(v)
const CODE_RE = /^[\w-]{1,32}$/

function pickTone(index: number): Tone {
  return TONES[index % TONES.length]
}

function cleanName(v: unknown, max = 20): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function generateCode(used: Set<string>): string {
  for (let i = 0; i < 50; i++) {
    const code = `cat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    if (!used.has(code)) return code
  }
  let n = 1
  while (used.has(`cat_${n}`)) n++
  return `cat_${n}`
}

/** 解析 settings 中保存的品类配置，异常或空配置回退到默认三项 */
function parseStored(value: string | null | undefined): Category[] {
  if (!value) return cloneDefaults()
  try {
    const raw = JSON.parse(value)
    if (!Array.isArray(raw)) return cloneDefaults()
    const out: Category[] = []
    const used = new Set<string>()
    raw.forEach((item, index) => {
      if (!item || typeof item !== 'object') return
      const src = item as Record<string, unknown>
      const name = cleanName(src.name)
      if (!name) return
      let code = typeof src.code === 'string' ? src.code.trim() : ''
      if (!CODE_RE.test(code) || used.has(code)) code = generateCode(used)
      used.add(code)
      if (out.length >= MAX_CATEGORIES) return
      out.push({ code, name, tone: isTone(src.tone) ? src.tone : pickTone(index) })
    })
    return out.length ? out : cloneDefaults()
  } catch {
    return cloneDefaults()
  }
}

async function readStored(c: { env: { DB: Bindings['DB'] } }): Promise<Category[]> {
  const row = await one<{ value: string | null }>(
    c.env.DB,
    'SELECT value FROM settings WHERE key=?',
    [SETTINGS_KEY],
  )
  return parseStored(row?.value)
}

/** 合并产品表里已存在但配置缺失的旧品类，保证历史数据可显示、可筛选 */
async function readEffective(c: { env: { DB: Bindings['DB'] } }): Promise<Category[]> {
  const list = await readStored(c)
  const used = new Set(list.map((x) => x.code))
  const rows = await all<{ category: string }>(
    c.env.DB,
    "SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND TRIM(category)<>'' ORDER BY category",
  )
  for (const row of rows) {
    const code = String(row.category).trim()
    if (!code || used.has(code)) continue
    const fallback = DEFAULT_CATEGORIES.find((d) => d.code === code)
    list.push(
      fallback
        ? { ...fallback }
        : { code, name: code.slice(0, 20), tone: pickTone(list.length) },
    )
    used.add(code)
  }
  return list
}

export function categoriesRoutes(app: App) {
  app.get('/api/product-categories', async (c) => {
    return c.json(await readEffective(c))
  })

  app.put('/api/product-categories', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { categories?: unknown }
    const input = body.categories
    if (!Array.isArray(input)) throw new AppError('品类列表格式不正确')
    if (input.length === 0) throw new AppError('至少保留一个品类')
    if (input.length > MAX_CATEGORIES) throw new AppError(`最多允许 ${MAX_CATEGORIES} 个品类`)

    const next: Category[] = []
    const usedCodes = new Set<string>()
    const usedNames = new Set<string>()
    for (let index = 0; index < input.length; index++) {
      const item = input[index]
      if (!item || typeof item !== 'object') throw new AppError('品类列表格式不正确')
      const src = item as Record<string, unknown>
      const name = cleanName(src.name)
      if (!name) throw new AppError('品类名称不能为空')
      if (name.length > 20) throw new AppError('品类名称不能超过 20 个字')
      if (usedNames.has(name)) throw new AppError(`品类名称「${name}」重复`)
      usedNames.add(name)

      let code = typeof src.code === 'string' ? src.code.trim() : ''
      if (!CODE_RE.test(code) || usedCodes.has(code)) code = generateCode(usedCodes)
      usedCodes.add(code)
      next.push({ code, name, tone: isTone(src.tone) ? src.tone : pickTone(index) })
    }

    const current = await readEffective(c)
    const currentByCode = new Map(current.map((x) => [x.code, x]))
    const nextCodes = new Set(next.map((x) => x.code))
    const removed = current.filter((x) => !nextCodes.has(x.code))
    if (removed.length) {
      const counts = await all<{ category: string; count: number }>(
        c.env.DB,
        'SELECT category, COUNT(*) AS count FROM products GROUP BY category',
      )
      const countMap = new Map(counts.map((r) => [String(r.category), Number(r.count)]))
      for (const cat of removed) {
        const count = countMap.get(cat.code) ?? 0
        if (count > 0) {
          const label = currentByCode.get(cat.code)?.name ?? cat.name
          throw new AppError(`品类「${label}」下还有 ${count} 个产品，不能删除`)
        }
      }
    }

    await run(
      c.env.DB,
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [SETTINGS_KEY, JSON.stringify(next)],
    )
    await logOperation(c, 'update', '修改产品品类')
    return c.json(next)
  })
}
