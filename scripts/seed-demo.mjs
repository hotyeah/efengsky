#!/usr/bin/env node
// 演示数据生成脚本：模拟一家日用百货贸易公司 6 个月（2026-07 ~ 2026-12）的进销存业务。
//
// 全部数据通过项目自身的 HTTP API 写入，单据编号、主键序列、库存、流水、
// 收付款核销都由服务端按真实业务规则生成，保证数据口径与人工录入完全一致。
//
// 用法：
//   1) 先清空业务数据（保留账号与自动备份）：
//        npx wrangler d1 execute efengsky-db --remote --file=db/demo-reset.sql
//   2) 再运行本脚本：
//        node scripts/seed-demo.mjs
//   可选环境变量：
//        BASE_URL        目标站点，默认 https://efengsky.pages.dev（本地可填 http://localhost:8801）
//        ADMIN_USERNAME  管理员账号，默认 admin
//        ADMIN_PASSWORD  管理员密码，默认 Admin@2026
//        SEED            随机种子，默认 20261225（相同种子生成相同业务数据）
//
// 数据规模：3 个仓库（总仓 / 北区仓 / 南区仓）、4 个品类、22 个产品、5 个供应商、10 个客户、
// 3 个收付款人；每月 20~30 张单据（采购入库、销售出库、仓库调拨、促销赠品），
// 销售单按账期生成收款核销，采购单生成付款核销，其余形成应收 / 应付余额。

const BASE = (process.env.BASE_URL || 'https://efengsky.pages.dev').replace(/\/+$/, '')
const USERNAME = process.env.ADMIN_USERNAME || 'admin'
const PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@2026'
const SEED = Number(process.env.SEED || 20261225)

// ---------------------------------------------------------------- 随机数（可复现）
function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = mulberry32(SEED)
const randInt = (min, max) => Math.floor(rand() * (max - min + 1)) + min
const pick = (list) => list[Math.floor(rand() * list.length)]
const pickWeighted = (pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0)
  let r = rand() * total
  for (const [value, w] of pairs) {
    r -= w
    if (r < 0) return value
  }
  return pairs[pairs.length - 1][0]
}
const pickN = (list, n) => {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr.slice(0, Math.min(n, arr.length))
}
const roundTo10 = (fen) => Math.round(fen / 10) * 10
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------- 日期工具
const END = '2026-12-25'
function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}
function monthDays(ym) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
function dateInMonth(ym, day) {
  return `${ym}-${String(day).padStart(2, '0')}`
}

// ---------------------------------------------------------------- 基础资料定义
const CATEGORIES = [
  { code: 'daily', name: '日用品', tone: 'blue' },
  { code: 'food', name: '食品', tone: 'green' },
  { code: 'grain', name: '粮油', tone: 'amber' },
  { code: 'drink', name: '饮料', tone: 'red' },
]

const WAREHOUSES = [
  { code: 'WH01', name: '总仓', location: '城东物流园 A 区 3 栋' },
  { code: 'WH02', name: '北区仓', location: '城北批发市场 3 号库' },
  { code: 'WH03', name: '南区仓', location: '城南商贸城 B 座 1 层' },
]

const SUPPLIERS = [
  { code: 'S001', name: '华联日化用品有限公司', contact: '王经理', phone: '13800001001' },
  { code: 'S002', name: '康乐食品有限公司', contact: '李经理', phone: '13800001002' },
  { code: 'S003', name: '金穗粮油贸易有限公司', contact: '张经理', phone: '13800001003' },
  { code: 'S004', name: '清源饮品有限公司', contact: '陈经理', phone: '13800001004' },
  { code: 'S005', name: '恒信纸品有限公司', contact: '刘经理', phone: '13800001005' },
]

// tier：wholesale 批发大客户 / chain 连锁便利 / catering 餐饮配送 / retail 零售小店
const CUSTOMERS = [
  { code: 'C001', name: '惠民超市', contact: '赵采购', phone: '13900002001', tier: 'wholesale' },
  { code: 'C002', name: '家和便利店', contact: '钱店长', phone: '13900002002', tier: 'retail' },
  { code: 'C003', name: '鑫源副食店', contact: '孙老板', phone: '13900002003', tier: 'retail' },
  { code: 'C004', name: '老街坊生活超市', contact: '周经理', phone: '13900002004', tier: 'wholesale' },
  { code: 'C005', name: '悦客便利连锁', contact: '吴主管', phone: '13900002005', tier: 'chain' },
  { code: 'C006', name: '顺意餐饮配送', contact: '郑经理', phone: '13900002006', tier: 'catering' },
  { code: 'C007', name: '兴隆百货店', contact: '冯老板', phone: '13900002007', tier: 'retail' },
  { code: 'C008', name: '好邻居便利店', contact: '陈店长', phone: '13900002008', tier: 'retail' },
  { code: 'C009', name: '百汇批发部', contact: '褚经理', phone: '13900002009', tier: 'wholesale' },
  { code: 'C010', name: '福满多超市', contact: '卫采购', phone: '13900002010', tier: 'wholesale' },
]

const RECEIVERS = ['陈静', '刘伟', '赵敏']

// price 参考售价（分）、cost 采购成本（分）、supplier 主供应商编码
const PRODUCTS = [
  // 日用品
  { sku: 'D-001', name: '洗衣液', spec: '2kg/瓶', unit: '瓶', category: 'daily', price: 2800, cost: 1950, supplier: 'S001' },
  { sku: 'D-002', name: '洗洁精', spec: '1.5kg/瓶', unit: '瓶', category: 'daily', price: 1200, cost: 820, supplier: 'S001' },
  { sku: 'D-003', name: '抽纸', spec: '3层100抽×24包', unit: '箱', category: 'daily', price: 6800, cost: 4800, supplier: 'S005' },
  { sku: 'D-004', name: '卷纸', spec: '10卷/提', unit: '提', category: 'daily', price: 2200, cost: 1550, supplier: 'S005' },
  { sku: 'D-005', name: '牙膏', spec: '120g/支', unit: '支', category: 'daily', price: 1500, cost: 980, supplier: 'S001' },
  { sku: 'D-006', name: '洗发水', spec: '400ml/瓶', unit: '瓶', category: 'daily', price: 3500, cost: 2400, supplier: 'S001' },
  { sku: 'D-007', name: '香皂', spec: '100g×4块', unit: '组', category: 'daily', price: 1200, cost: 800, supplier: 'S001' },
  { sku: 'D-008', name: '垃圾袋', spec: '45×50cm 5卷/包', unit: '包', category: 'daily', price: 990, cost: 620, supplier: 'S001' },
  // 食品
  { sku: 'F-001', name: '方便面（红烧牛肉）', spec: '105g×5包', unit: '提', category: 'food', price: 1500, cost: 1080, supplier: 'S002' },
  { sku: 'F-002', name: '纯牛奶', spec: '250ml×12盒', unit: '箱', category: 'food', price: 4500, cost: 3550, supplier: 'S002' },
  { sku: 'F-003', name: '饼干（原味）', spec: '500g/盒', unit: '盒', category: 'food', price: 1800, cost: 1200, supplier: 'S002' },
  { sku: 'F-004', name: '火腿肠', spec: '40g×10支', unit: '袋', category: 'food', price: 1200, cost: 820, supplier: 'S002' },
  { sku: 'F-005', name: '生抽酱油', spec: '500ml/瓶', unit: '瓶', category: 'food', price: 900, cost: 580, supplier: 'S002' },
  { sku: 'F-006', name: '食用盐', spec: '400g/袋', unit: '袋', category: 'food', price: 300, cost: 190, supplier: 'S002' },
  { sku: 'F-007', name: '白砂糖', spec: '400g/袋', unit: '袋', category: 'food', price: 650, cost: 430, supplier: 'S002' },
  // 粮油
  { sku: 'G-001', name: '东北大米', spec: '10kg/袋', unit: '袋', category: 'grain', price: 5900, cost: 4750, supplier: 'S003' },
  { sku: 'G-002', name: '压榨花生油', spec: '5L/桶', unit: '桶', category: 'grain', price: 11900, cost: 9800, supplier: 'S003' },
  { sku: 'G-003', name: '小麦面粉', spec: '5kg/袋', unit: '袋', category: 'grain', price: 2500, cost: 1950, supplier: 'S003' },
  // 饮料
  { sku: 'R-001', name: '饮用纯净水', spec: '550ml×24瓶', unit: '箱', category: 'drink', price: 2800, cost: 1950, supplier: 'S004' },
  { sku: 'R-002', name: '可乐汽水', spec: '330ml×24罐', unit: '箱', category: 'drink', price: 5200, cost: 4050, supplier: 'S004' },
  { sku: 'R-003', name: '橙汁饮料', spec: '1L×12盒', unit: '箱', category: 'drink', price: 6000, cost: 4650, supplier: 'S004' },
  { sku: 'R-004', name: '绿茶饮料', spec: '500ml×15瓶', unit: '箱', category: 'drink', price: 4500, cost: 3400, supplier: 'S004' },
]

// 客户类型 → 售价系数区间（相对参考售价）
const TIER_FACTOR = {
  wholesale: [0.88, 0.92],
  chain: [0.9, 0.94],
  catering: [0.91, 0.95],
  retail: [0.95, 1.0],
}

// 每月单据计划（20~30 张）：7 月另有 3 张期初入库
const MONTH_PLAN = [
  { ym: '2026-07', purchase: 6, transfer: 2, sale: 14, gift: 1 },
  { ym: '2026-08', purchase: 7, transfer: 2, sale: 15, gift: 1 },
  { ym: '2026-09', purchase: 7, transfer: 1, sale: 15, gift: 1 },
  { ym: '2026-10', purchase: 7, transfer: 2, sale: 16, gift: 1 },
  { ym: '2026-11', purchase: 8, transfer: 2, sale: 16, gift: 1 },
  { ym: '2026-12', purchase: 6, transfer: 1, sale: 14, gift: 1 },
]

// ---------------------------------------------------------------- HTTP 客户端
let cookie = ''
async function api(method, path, body) {
  let lastErr
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const headers = {}
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      if (cookie) headers.Cookie = cookie
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      const cookies =
        typeof res.headers.getSetCookie === 'function'
          ? res.headers.getSetCookie()
          : [res.headers.get('set-cookie')].filter(Boolean)
      for (const sc of cookies) {
        const m = /^inv_session=([^;]*)/.exec(sc)
        if (m) cookie = `inv_session=${m[1]}`
      }
      const text = await res.text()
      let data
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
      if (!res.ok) {
        const msg = data && typeof data === 'object' && data.error ? data.error : text.slice(0, 200)
        const err = new Error(`${method} ${path} → ${res.status}：${msg}`)
        err.status = res.status
        throw err
      }
      return data
    } catch (e) {
      lastErr = e
      if (e.status && e.status < 500) throw e
      if (attempt < 4) {
        await sleep(500 * attempt * attempt)
        continue
      }
      throw e
    }
  }
  throw lastErr
}

// ---------------------------------------------------------------- 库存台账（生成时同步维护，保证不超卖）
const stock = new Map()
const skey = (pid, wid) => `${pid}:${wid}`
const getStock = (pid, wid) => stock.get(skey(pid, wid)) || 0
const addStock = (pid, wid, delta) => stock.set(skey(pid, wid), getStock(pid, wid) + delta)

// 待生成的收付款单（全部单据建完后再按日期顺序写入）
const vouchers = []

/** 生成一张销售/采购单的收付款计划；返回 null 表示挂账未收/未付 */
function planPayment(occurDate, kind) {
  const age = daysBetween(occurDate, END)
  const r = rand()
  let ratio = 1
  let delay = 0
  if (kind === 'sale') {
    if (age <= 2) {
      if (r < 0.3) {
        ratio = 1
        delay = randInt(0, Math.min(1, age))
      } else if (r < 0.45) {
        ratio = 0.5 + rand() * 0.3
        delay = randInt(0, Math.min(1, age))
      } else {
        return null
      }
    } else if (r < 0.72) {
      ratio = 1
      delay = randInt(2, Math.min(20, age))
    } else if (r < 0.88) {
      ratio = 0.45 + rand() * 0.4
      delay = randInt(3, Math.min(25, age))
    } else {
      return null
    }
  } else {
    if (age <= 2) {
      if (r < 0.4) {
        ratio = 1
        delay = randInt(0, Math.min(1, age))
      } else {
        return null
      }
    } else if (r < 0.78) {
      ratio = 1
      delay = randInt(1, Math.min(12, age))
    } else if (r < 0.9) {
      ratio = 0.5 + rand() * 0.4
      delay = randInt(2, Math.min(18, age))
    } else {
      return null
    }
  }
  const payDate = addDays(occurDate, delay)
  if (payDate > END) return null
  return { payDate, ratio: Math.min(1, Math.round(ratio * 1000) / 1000) }
}

/** 按比例把一张单据的明细拆成核销行；金额与数量均不超过明细行 */
function buildAllocations(docId, items, ratio) {
  const out = []
  for (const it of items) {
    const lineAmount = Math.round(Number(it.amount))
    const lineQty = Number(it.quantity)
    if (!(lineAmount > 0)) continue
    let amount = Math.round(lineAmount * ratio)
    if (amount <= 0) continue
    let quantity = Math.round(lineQty * (amount / lineAmount) * 1000) / 1000
    if (amount >= lineAmount) {
      amount = lineAmount
      quantity = lineQty
    }
    if (quantity > lineQty) quantity = lineQty
    out.push({ doc_id: docId, item_id: Number(it.id), amount, quantity })
  }
  return out
}

function queueVoucher(kind, doc, detail, plan) {
  const allocations = buildAllocations(doc.id, detail.items, plan.ratio)
  if (!allocations.length) return false
  const amount = allocations.reduce((s, a) => s + a.amount, 0)
  const method = pickWeighted(
    kind === 'receipt'
      ? [['转账', 0.55], ['现金', 0.3], ['银行承兑', 0.15]]
      : [['转账', 0.7], ['现金', 0.15], ['银行承兑', 0.15]],
  )
  vouchers.push({
    direction: kind === 'receipt' ? 'receipt' : 'payment',
    partner_id: detail.partner_id,
    bank_date: plan.payDate,
    amount,
    method,
    receiver_id: kind === 'receipt' ? pick(receivers).id : null,
    remark: kind === 'receipt' ? '货款' : '采购货款',
    allocations,
  })
  return true
}

// ---------------------------------------------------------------- 业务单据生成
let warehouses = []
let receivers = []
let products = [] // 带 id 的产品
let suppliers = [] // 带 id 的供应商
let customers = [] // 带 id 的客户
const HQ = () => warehouses[0]
const NORTH = () => warehouses[1]
const SOUTH = () => warehouses[2]

async function createOpening(wh) {
  const isHQ = wh.code === 'WH01'
  let list = isHQ ? products : products.filter(() => rand() < 0.68)
  if (list.length < 8) list = products.slice(0, 14)
  const items = list.map((p) => ({
    product_id: p.id,
    warehouse_id: wh.id,
    quantity: isHQ ? randInt(50, 120) : randInt(15, 45),
    unit_price: p.cost,
  }))
  const doc = await api('POST', '/api/stock-ins', {
    source_type: 'opening',
    occur_date: '2026-07-01',
    warehouse_id: wh.id,
    partner_id: null,
    remark: '期初建账库存',
    items,
  })
  for (const it of items) addStock(it.product_id, wh.id, it.quantity)
  return doc
}

async function createPurchase(date) {
  const supplier = pick(suppliers)
  const pool = products.filter((p) => p.supplier === supplier.code)
  const chosen = pickN(pool, randInt(2, Math.min(5, pool.length)))
  const r = rand()
  const wh = r < 0.68 ? HQ() : r < 0.84 ? NORTH() : SOUTH()
  const items = chosen.map((p) => {
    const bigUnit = ['箱', '提', '桶', '袋', '包'].includes(p.unit)
    const base = bigUnit ? randInt(20, 60) : randInt(30, 90)
    const quantity = wh.code === 'WH01' ? base : Math.max(8, Math.round(base * 0.6))
    const unit_price = roundTo10(p.cost * (0.97 + rand() * 0.06))
    return { product_id: p.id, warehouse_id: wh.id, quantity, unit_price }
  })
  const remark = pick(['常规采购', '月度补货', '畅销品补货', '库存补充'])
  const doc = await api('POST', '/api/stock-ins', {
    source_type: 'purchase',
    occur_date: date,
    warehouse_id: wh.id,
    partner_id: supplier.id,
    remark,
    items,
  })
  for (const it of items) addStock(it.product_id, wh.id, it.quantity)

  const plan = planPayment(date, 'purchase')
  if (plan) {
    const detail = await api('GET', `/api/stock-ins/${doc.id}`)
    queueVoucher('payment', doc, detail, plan)
  }
}

async function createTransfer(date) {
  const to = pick([NORTH(), SOUTH()])
  const cands = products.filter((p) => getStock(p.id, HQ().id) >= 25)
  if (!cands.length) return false
  const chosen = pickN(cands, randInt(2, Math.min(4, cands.length)))
  const items = []
  for (const p of chosen) {
    const avail = getStock(p.id, HQ().id)
    const qty = Math.min(Math.floor(avail * 0.25), randInt(8, 30))
    if (qty >= 3) items.push({ product_id: p.id, quantity: qty })
  }
  if (!items.length) return false
  await api('POST', '/api/transfers', {
    occur_date: date,
    from_warehouse_id: HQ().id,
    to_warehouse_id: to.id,
    remark: '门店补货调拨',
    items,
  })
  for (const it of items) {
    addStock(it.product_id, HQ().id, -it.quantity)
    addStock(it.product_id, to.id, it.quantity)
  }
  return true
}

async function createSale(date) {
  let wh = pickWeighted([[HQ(), 0.45], [NORTH(), 0.27], [SOUTH(), 0.28]])
  let cands = products.filter((p) => getStock(p.id, wh.id) >= 2)
  if (cands.length < 2) {
    wh = HQ()
    cands = products.filter((p) => getStock(p.id, wh.id) >= 2)
  }
  if (!cands.length) return false
  const customer = pick(customers)
  const want = pickWeighted([[2, 0.25], [3, 0.35], [4, 0.25], [5, 0.15]])
  const chosen = pickN(cands, Math.min(want, cands.length))
  const items = []
  for (const p of chosen) {
    const avail = getStock(p.id, wh.id)
    const maxQty = Math.floor(avail * 0.55)
    if (maxQty < 1) continue
    const bigUnit = ['箱', '提', '桶', '袋'].includes(p.unit)
    let quantity = randInt(2, bigUnit ? 16 : 24)
    if (quantity > maxQty) quantity = maxQty
    if (quantity < 1) quantity = 1
    const [lo, hi] = TIER_FACTOR[customer.tier] || TIER_FACTOR.retail
    let unit_price = roundTo10(p.price * (lo + rand() * (hi - lo)))
    if (unit_price < p.cost + 100) unit_price = p.cost + 100
    items.push({ product_id: p.id, warehouse_id: wh.id, quantity, unit_price })
  }
  if (!items.length) return false
  const doc = await api('POST', '/api/stock-outs', {
    biz_type: 'sale',
    occur_date: date,
    warehouse_id: wh.id,
    partner_id: customer.id,
    receiver_id: pick(receivers).id,
    remark: '销售出库',
    items,
  })
  for (const it of items) addStock(it.product_id, wh.id, -it.quantity)

  const plan = planPayment(date, 'sale')
  if (plan) {
    const detail = await api('GET', `/api/stock-outs/${doc.id}`)
    queueVoucher('receipt', doc, detail, plan)
  }
  return true
}

async function createGift(date) {
  const wh = pick([HQ(), NORTH(), SOUTH()])
  const cands = products.filter((p) => getStock(p.id, wh.id) >= 6)
  if (!cands.length) return false
  const customer = pick(customers)
  const chosen = pickN(cands, randInt(1, 2))
  const items = chosen.map((p) => {
    const maxQty = Math.min(5, getStock(p.id, wh.id))
    return {
      product_id: p.id,
      warehouse_id: wh.id,
      quantity: randInt(2, Math.max(2, maxQty)),
      unit_price: 0,
      remark: '促销赠品',
    }
  })
  await api('POST', '/api/stock-outs', {
    biz_type: 'gift',
    occur_date: date,
    warehouse_id: wh.id,
    partner_id: customer.id,
    receiver_id: null,
    remark: '促销赠品',
    items,
  })
  for (const it of items) addStock(it.product_id, wh.id, -it.quantity)
  return true
}

// ---------------------------------------------------------------- 主流程
const ORDER = { opening: 0, purchase: 1, transfer: 2, sale: 3, gift: 4 }

async function main() {
  console.log(`目标站点：${BASE}`)
  const health = await api('GET', '/api/health')
  console.log(`健康检查：${JSON.stringify(health)}`)

  await api('POST', '/api/auth/login', { username: USERNAME, password: PASSWORD })
  const me = await api('GET', '/api/auth/me')
  console.log(`登录成功：${me.user?.username}（${me.user?.display_name}）`)

  // 防重复写入：要求业务表为空
  const existing = await api('GET', '/api/products')
  if (Array.isArray(existing) && existing.length) {
    throw new Error(
      `目标库已有 ${existing.length} 个产品，请先执行 db/demo-reset.sql 清空业务数据后再运行本脚本`,
    )
  }

  // 1) 基础资料
  await api('PUT', '/api/product-categories', { categories: CATEGORIES })
  for (const w of WAREHOUSES) {
    const r = await api('POST', '/api/warehouses', w)
    warehouses.push({ ...w, id: r.id })
  }
  for (const s of SUPPLIERS) {
    const r = await api('POST', '/api/partners', { ...s, type: 'supplier' })
    suppliers.push({ ...s, id: r.id })
  }
  for (const c of CUSTOMERS) {
    const r = await api('POST', '/api/partners', {
      code: c.code,
      name: c.name,
      type: 'customer',
      contact: c.contact,
      phone: c.phone,
    })
    customers.push({ ...c, id: r.id })
  }
  for (const name of RECEIVERS) {
    const r = await api('POST', '/api/receivers', { name })
    receivers.push({ ...r, name })
  }
  for (const p of PRODUCTS) {
    const r = await api('POST', '/api/products', {
      sku: p.sku,
      name: p.name,
      category: p.category,
      unit: p.unit,
      spec: p.spec,
      reference_price: p.price,
    })
    products.push({ ...p, id: r.id })
  }
  await api('PUT', '/api/print-settings', {
    company_name: 'efengsky 日用百货贸易有限公司',
    company_contact: '地址：城东物流园 A 区 3 栋　电话：0571-8888 6666',
    footer_note: '货物请当面点清，签收后视为验收合格。',
  })
  console.log(
    `基础资料：${warehouses.length} 个仓库、${products.length} 个产品、${suppliers.length} 个供应商、${customers.length} 个客户、${receivers.length} 个收付款人`,
  )

  // 2) 逐月生成业务单据
  const monthly = []
  for (const plan of MONTH_PLAN) {
    const maxDay = plan.ym === '2026-12' ? 25 : monthDays(plan.ym)
    const events = []
    let seq = 0
    if (plan.ym === '2026-07') {
      for (const wh of warehouses) events.push({ type: 'opening', date: '2026-07-01', seq: seq++ })
    }
    for (let i = 0; i < plan.purchase; i++) {
      events.push({ type: 'purchase', date: dateInMonth(plan.ym, randInt(1, maxDay)), seq: seq++ })
    }
    for (let i = 0; i < plan.transfer; i++) {
      events.push({
        type: 'transfer',
        date: dateInMonth(plan.ym, randInt(3, Math.max(3, maxDay - 2))),
        seq: seq++,
      })
    }
    for (let i = 0; i < plan.sale; i++) {
      events.push({ type: 'sale', date: dateInMonth(plan.ym, randInt(1, maxDay)), seq: seq++ })
    }
    for (let i = 0; i < plan.gift; i++) {
      events.push({ type: 'gift', date: dateInMonth(plan.ym, randInt(5, maxDay)), seq: seq++ })
    }
    events.sort(
      (a, b) => a.date.localeCompare(b.date) || ORDER[a.type] - ORDER[b.type] || a.seq - b.seq,
    )

    const count = { opening: 0, purchase: 0, transfer: 0, sale: 0, gift: 0 }
    for (const ev of events) {
      let ok = true
      if (ev.type === 'opening') {
        const wh = warehouses[count.opening]
        await createOpening(wh)
      } else if (ev.type === 'purchase') {
        await createPurchase(ev.date)
      } else if (ev.type === 'transfer') {
        ok = await createTransfer(ev.date)
      } else if (ev.type === 'sale') {
        ok = await createSale(ev.date)
      } else if (ev.type === 'gift') {
        ok = await createGift(ev.date)
      }
      if (ok) count[ev.type]++
    }
    const total = count.opening + count.purchase + count.transfer + count.sale + count.gift
    monthly.push({ ym: plan.ym, ...count, total })
    console.log(
      `${plan.ym}：共 ${total} 张单据（期初 ${count.opening}、采购入库 ${count.purchase}、调拨 ${count.transfer}、销售 ${count.sale}、赠品 ${count.gift}）`,
    )
  }

  // 3) 按日期顺序写入收付款单（收款核销 / 付款核销）
  vouchers.sort((a, b) => a.bank_date.localeCompare(b.bank_date))
  let receiptCount = 0
  let paymentCount = 0
  for (let i = 0; i < vouchers.length; i++) {
    const v = vouchers[i]
    await api('POST', '/api/vouchers', v)
    if (v.direction === 'receipt') receiptCount++
    else paymentCount++
    if ((i + 1) % 20 === 0) console.log(`  已写入收付款单 ${i + 1}/${vouchers.length}`)
  }
  console.log(`收付款单：收款 ${receiptCount} 张、付款 ${paymentCount} 张，共核销 ${vouchers.reduce((s, v) => s + v.allocations.length, 0)} 行`)

  // 4) 汇总
  const docTotal = monthly.reduce((s, m) => s + m.total, 0)
  const min = Math.min(...monthly.map((m) => m.total))
  const max = Math.max(...monthly.map((m) => m.total))
  console.log(`完成：6 个月共 ${docTotal} 张业务单据，每月 ${min}~${max} 张`)
  console.log(`访问 ${BASE} 查看仪表盘、库存查询、应收应付与报表。`)
}

main().catch((e) => {
  console.error('生成失败：', e.message || e)
  process.exit(1)
})
