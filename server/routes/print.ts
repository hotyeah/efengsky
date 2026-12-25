import { Hono } from 'hono'
import { one, run, type Bindings } from '../db'
import { logOperation } from '../audit'

type App = Hono<{ Bindings: Bindings }>

const SETTINGS_KEY = 'print_config'

interface PrintConfig {
  company_name: string
  company_contact: string
  footer_note: string
  stock_in_signers: string[]
  stock_out_signers: string[]
  show_signers: boolean
}

const DEFAULT_CONFIG: PrintConfig = {
  company_name: '',
  company_contact: '',
  footer_note: '',
  stock_in_signers: ['制单', '仓管', '送货', '验收'],
  stock_out_signers: ['制单', '仓管', '送货', '收货'],
  show_signers: true,
}

const cloneDefaults = (): PrintConfig => ({
  ...DEFAULT_CONFIG,
  stock_in_signers: [...DEFAULT_CONFIG.stock_in_signers],
  stock_out_signers: [...DEFAULT_CONFIG.stock_out_signers],
})

function cleanText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function cleanSigners(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const list = v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().slice(0, 12))
    .filter(Boolean)
    .slice(0, 6)
  return list.length ? list : null
}

async function readConfig(c: { env: { DB: Bindings['DB'] } }): Promise<PrintConfig> {
  const base = cloneDefaults()
  const row = await one<{ value: string | null }>(
    c.env.DB,
    'SELECT value FROM settings WHERE key=?',
    [SETTINGS_KEY],
  )
  if (!row?.value) return base
  try {
    const raw = JSON.parse(row.value) as Record<string, unknown>
    return {
      company_name: typeof raw.company_name === 'string' ? raw.company_name.slice(0, 60) : base.company_name,
      company_contact: typeof raw.company_contact === 'string' ? raw.company_contact.slice(0, 120) : base.company_contact,
      footer_note: typeof raw.footer_note === 'string' ? raw.footer_note.slice(0, 300) : base.footer_note,
      stock_in_signers: cleanSigners(raw.stock_in_signers) ?? base.stock_in_signers,
      stock_out_signers: cleanSigners(raw.stock_out_signers) ?? base.stock_out_signers,
      show_signers: typeof raw.show_signers === 'boolean' ? raw.show_signers : base.show_signers,
    }
  } catch {
    return base
  }
}

export function printRoutes(app: App) {
  app.get('/api/print-settings', async (c) => {
    return c.json(await readConfig(c))
  })

  app.put('/api/print-settings', async (c) => {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const cur = await readConfig(c)
    const next: PrintConfig = {
      company_name: body.company_name !== undefined ? cleanText(body.company_name, 60) : cur.company_name,
      company_contact: body.company_contact !== undefined ? cleanText(body.company_contact, 120) : cur.company_contact,
      footer_note: body.footer_note !== undefined ? cleanText(body.footer_note, 300) : cur.footer_note,
      stock_in_signers: body.stock_in_signers !== undefined
        ? (cleanSigners(body.stock_in_signers) ?? [...DEFAULT_CONFIG.stock_in_signers])
        : cur.stock_in_signers,
      stock_out_signers: body.stock_out_signers !== undefined
        ? (cleanSigners(body.stock_out_signers) ?? [...DEFAULT_CONFIG.stock_out_signers])
        : cur.stock_out_signers,
      show_signers: typeof body.show_signers === 'boolean' ? body.show_signers : cur.show_signers,
    }
    await run(
      c.env.DB,
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [SETTINGS_KEY, JSON.stringify(next)],
    )
    await logOperation(c, 'update', '修改打印模板设置')
    return c.json(next)
  })
}
