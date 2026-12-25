import { get } from './api'

export type CategoryTone = 'blue' | 'green' | 'amber' | 'red' | 'slate'

export interface ProductCategory {
  code: string
  name: string
  tone: CategoryTone
}

export const CATEGORY_TONES: { value: CategoryTone; label: string }[] = [
  { value: 'blue', label: '蓝色' },
  { value: 'green', label: '绿色' },
  { value: 'amber', label: '橙色' },
  { value: 'red', label: '红色' },
  { value: 'slate', label: '灰色' },
]

export const DEFAULT_CATEGORIES: ProductCategory[] = [
  { code: 'rice', name: '大米', tone: 'blue' },
  { code: 'flour', name: '面粉', tone: 'amber' },
  { code: 'spice', name: '香料', tone: 'green' },
]

const TONES = CATEGORY_TONES.map((t) => t.value)

export function normalizeCategories(input: unknown): ProductCategory[] {
  if (!Array.isArray(input)) return DEFAULT_CATEGORIES.map((c) => ({ ...c }))
  const out: ProductCategory[] = []
  const used = new Set<string>()
  input.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const raw = item as Record<string, unknown>
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 20) : ''
    const code = typeof raw.code === 'string' ? raw.code.trim() : ''
    if (!name || !code || used.has(code)) return
    used.add(code)
    const tone = TONES.includes(raw.tone as CategoryTone)
      ? (raw.tone as CategoryTone)
      : TONES[index % TONES.length]
    out.push({ code, name, tone })
  })
  return out.length ? out : DEFAULT_CATEGORIES.map((c) => ({ ...c }))
}

export async function fetchCategories(): Promise<ProductCategory[]> {
  return normalizeCategories(await get<unknown>('/product-categories'))
}

export function categoryName(categories: ProductCategory[], code: string): string {
  const found = categories.find((c) => c.code === code)
  if (found) return found.name
  const fallback = DEFAULT_CATEGORIES.find((c) => c.code === code)
  return fallback ? fallback.name : code
}

export function categoryTone(categories: ProductCategory[], code: string): CategoryTone {
  const found = categories.find((c) => c.code === code)
  if (found) return found.tone
  const fallback = DEFAULT_CATEGORIES.find((c) => c.code === code)
  return fallback ? fallback.tone : 'slate'
}

export function newCategoryCode(existing: ProductCategory[]): string {
  const used = new Set(existing.map((c) => c.code))
  for (let i = 0; i < 50; i++) {
    const code = `cat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    if (!used.has(code)) return code
  }
  let n = 1
  while (used.has(`cat_${n}`)) n++
  return `cat_${n}`
}
