import { get } from './api'
import type { HoverItem } from '../components/DocHoverCard'

type Ref = Record<string, any>

// 单据详情的模块级缓存，供列表悬停浮层、详情弹窗、收付款核销复用。
// 单据或收付款变动后调用 invalidate* 失效，避免显示旧的已收/已付金额。
// 三个端点返回结构不同，各自独立缓存：
//   /stock-outs/:id                 出库单（含已收明细）
//   /stock-ins/:id                  入库单（含已付明细）
//   /purchase-payments/items/:id    采购入库单应付视图（v_in_item_pay，含未付金额）
const outCache = new Map<number, Ref>()
const inCache = new Map<number, Ref>()
const purchaseItemCache = new Map<number, Ref>()

export async function fetchOutDetail(id: number): Promise<Ref> {
  const cached = outCache.get(id)
  if (cached) return cached
  const d = await get<Ref>(`/stock-outs/${id}`)
  outCache.set(id, d)
  return d
}

export function invalidateOutDetail(id?: number): void {
  if (id === undefined) outCache.clear()
  else outCache.delete(Number(id))
}

export async function fetchInDetail(id: number): Promise<Ref> {
  const cached = inCache.get(id)
  if (cached) return cached
  const d = await get<Ref>(`/stock-ins/${id}`)
  inCache.set(id, d)
  return d
}

export function invalidateInDetail(id?: number): void {
  if (id === undefined) inCache.clear()
  else inCache.delete(Number(id))
}

export async function fetchPurchaseItemDetail(id: number): Promise<Ref> {
  const cached = purchaseItemCache.get(id)
  if (cached) return cached
  const d = await get<Ref>(`/purchase-payments/items/${id}`)
  purchaseItemCache.set(id, d)
  return d
}

export function invalidatePurchaseItemDetail(id?: number): void {
  if (id === undefined) purchaseItemCache.clear()
  else purchaseItemCache.delete(Number(id))
}

/** 出库单详情 → 悬停浮层明细（优先用详情自带的 product_name/unit，缺失时回退产品列表） */
export function toOutHoverItems(d: Ref, products: Ref[] = []): HoverItem[] {
  const productMap = new Map<number, Ref>()
  for (const p of products) productMap.set(Number(p.id), p)
  return ((d.items ?? []) as Ref[]).map((it) => {
    const p = productMap.get(Number(it.product_id))
    return {
      item_id: Number(it.id),
      product_name: String(it.product_name ?? p?.name ?? `产品#${Number(it.product_id)}`),
      quantity: Number(it.quantity),
      unit: it.unit ?? (p?.unit ? String(p.unit) : undefined),
      unit_price: Number(it.unit_price ?? 0),
      amount: Number(it.amount ?? 0),
      remark: it.remark ? String(it.remark) : undefined,
    }
  })
}