import dayjs from 'dayjs'

export interface PrintConfig {
  company_name: string
  company_contact: string
  footer_note: string
  stock_in_signers: string[]
  stock_out_signers: string[]
  show_signers: boolean
}

export const DEFAULT_PRINT_CONFIG: PrintConfig = {
  company_name: '',
  company_contact: '',
  footer_note: '',
  stock_in_signers: ['制单', '仓管', '送货', '验收'],
  stock_out_signers: ['制单', '仓管', '送货', '收货'],
  show_signers: true,
}

const cleanText = (v: unknown, fallback: string, max: number) =>
  typeof v === 'string' ? v.trim().slice(0, max) : fallback

const cleanSigners = (v: unknown, fallback: string[]) => {
  if (!Array.isArray(v)) return [...fallback]
  const list = v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().slice(0, 12))
    .filter(Boolean)
    .slice(0, 6)
  return list.length ? list : [...fallback]
}

/** 把接口/本地配置补齐成完整结构，避免缺字段或空签字栏 */
export function normalizePrintConfig(input?: Partial<PrintConfig> | null): PrintConfig {
  const src = input && typeof input === 'object' ? input : {}
  return {
    company_name: cleanText(src.company_name, DEFAULT_PRINT_CONFIG.company_name, 60),
    company_contact: cleanText(src.company_contact, DEFAULT_PRINT_CONFIG.company_contact, 120),
    footer_note: cleanText(src.footer_note, DEFAULT_PRINT_CONFIG.footer_note, 300),
    stock_in_signers: cleanSigners(src.stock_in_signers, DEFAULT_PRINT_CONFIG.stock_in_signers),
    stock_out_signers: cleanSigners(src.stock_out_signers, DEFAULT_PRINT_CONFIG.stock_out_signers),
    show_signers:
      typeof src.show_signers === 'boolean' ? src.show_signers : DEFAULT_PRINT_CONFIG.show_signers,
  }
}

export const STOCK_IN_TYPE_LABEL: Record<string, string> = {
  purchase: '采购入库',
  opening: '期初入库',
  transfer_in: '调拨入库',
  return: '退货入库',
  adjust: '库存调整',
}

export const STOCK_OUT_TYPE_LABEL: Record<string, string> = {
  sale: '销售出库',
  gift: '赠送/不收款',
}

export interface PrintItemInput {
  product_id: number
  warehouse_id?: number
  quantity: number
  unit_price_yuan: number
  remark?: string
}

export interface PrintDocItem {
  name: string
  spec: string
  unit: string
  warehouseName: string
  quantity: number
  unitPriceYuan: number
  amountCents: number
  remark: string
}

export interface PrintDocData {
  kind: 'stock_in' | 'stock_out'
  title: string
  typeLabel: string
  docNo: string
  isNew: boolean
  occurDate: string
  warehouseName: string
  counterpartyLabel: string
  counterpartyName: string
  counterpartyContact: string
  items: PrintDocItem[]
  totalQuantity: number
  totalAmountCents: number
  remark: string
  printedAt: string
}

function makePrintItems(
  items: PrintItemInput[],
  products: Record<string, any>[],
  warehouses: Record<string, any>[] = [],
): PrintDocItem[] {
  const productMap = new Map<number, Record<string, any>>()
  for (const p of products) productMap.set(Number(p.id), p)
  const warehouseMap = new Map<number, Record<string, any>>()
  for (const w of warehouses) warehouseMap.set(Number(w.id), w)

  const out: PrintDocItem[] = []
  for (const it of items) {
    const productId = Number(it.product_id)
    const qty = Number(it.quantity)
    if (!productId || !Number.isFinite(qty) || qty <= 0) continue
    const price = Number(it.unit_price_yuan)
    const unitPriceYuan = Number.isFinite(price) ? price : 0
    const product = productMap.get(productId)
    out.push({
      name: String(product?.name ?? `产品#${productId}`),
      spec: String(product?.spec ?? ''),
      unit: String(product?.unit ?? ''),
      warehouseName: String(warehouseMap.get(Number(it.warehouse_id ?? 0))?.name ?? ''),
      quantity: qty,
      unitPriceYuan,
      amountCents: Math.round(qty * unitPriceYuan * 100),
      remark: String(it.remark ?? ''),
    })
  }
  return out
}

function contactOf(partner: Record<string, any> | undefined): string {
  return [partner?.contact, partner?.phone]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join(' / ')
}

export function buildStockInPrintDoc(args: {
  form: Record<string, any>
  items: PrintItemInput[]
  products: Record<string, any>[]
  warehouses: Record<string, any>[]
  partners: Record<string, any>[]
  isNew: boolean
}): PrintDocData {
  const { form, items, products, warehouses, partners, isNew } = args
  const warehouse = warehouses.find((w) => Number(w.id) === Number(form.warehouse_id))
  const partner = partners.find((p) => Number(p.id) === Number(form.partner_id))
  const printItems = makePrintItems(items, products, warehouses)
  // 入库明细可能分别入库到不同仓库，表头汇总显示全部入库仓
  const itemWhNames = [...new Set(printItems.map((it) => it.warehouseName).filter(Boolean))]
  const warehouseName = itemWhNames.length ? itemWhNames.join('、') : String(warehouse?.name ?? '—')
  return {
    kind: 'stock_in',
    title: '入库单',
    typeLabel: STOCK_IN_TYPE_LABEL[String(form.source_type ?? '')] ?? String(form.source_type ?? ''),
    docNo: String(form.doc_no ?? ''),
    isNew,
    occurDate: String(form.occur_date ?? ''),
    warehouseName,
    counterpartyLabel: '供应商',
    counterpartyName: String(partner?.name ?? '—'),
    counterpartyContact: contactOf(partner),
    items: printItems,
    totalQuantity: printItems.reduce((s, it) => s + it.quantity, 0),
    totalAmountCents: printItems.reduce((s, it) => s + it.amountCents, 0),
    remark: String(form.remark ?? ''),
    printedAt: dayjs().format('YYYY-MM-DD HH:mm'),
  }
}

export function buildStockOutPrintDoc(args: {
  form: Record<string, any>
  items: PrintItemInput[]
  products: Record<string, any>[]
  warehouses: Record<string, any>[]
  partners: Record<string, any>[]
  isNew: boolean
}): PrintDocData {
  const { form, items, products, warehouses, partners, isNew } = args
  const warehouse = warehouses.find((w) => Number(w.id) === Number(form.warehouse_id))
  const partner = partners.find((p) => Number(p.id) === Number(form.partner_id))
  const printItems = makePrintItems(items, products, warehouses)
  // 出库明细可能分别从不同仓库发货，表头汇总显示全部发货仓
  const itemWhNames = [...new Set(printItems.map((it) => it.warehouseName).filter(Boolean))]
  const warehouseName = itemWhNames.length ? itemWhNames.join('、') : String(warehouse?.name ?? '—')
  return {
    kind: 'stock_out',
    title: '出库单',
    typeLabel: STOCK_OUT_TYPE_LABEL[String(form.biz_type ?? '')] ?? String(form.biz_type ?? ''),
    docNo: String(form.doc_no ?? ''),
    isNew,
    occurDate: String(form.occur_date ?? ''),
    warehouseName,
    counterpartyLabel: '客户',
    counterpartyName: String(partner?.name ?? '—'),
    counterpartyContact: contactOf(partner),
    items: printItems,
    totalQuantity: printItems.reduce((s, it) => s + it.quantity, 0),
    totalAmountCents: printItems.reduce((s, it) => s + it.amountCents, 0),
    remark: String(form.remark ?? ''),
    printedAt: dayjs().format('YYYY-MM-DD HH:mm'),
  }
}
