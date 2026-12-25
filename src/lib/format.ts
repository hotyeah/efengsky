import dayjs from 'dayjs'

export const money = (fen: number | null | undefined) =>
  (Number(fen ?? 0) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })

export const num = (v: number | null | undefined) =>
  Number(v ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 3 })

export const date = (v: string | null | undefined) =>
  v ? dayjs(v).format('YYYY-MM-DD') : ''

export const BIZ_LABEL: Record<string, string> = {
  sale: '销售',
  transfer: '调拨',
  gift: '赠送',
  return: '退货',
}
export const SOURCE_LABEL: Record<string, string> = {
  purchase: '采购',
  opening: '期初',
  transfer_in: '调入',
  return: '退货',
  adjust: '调整',
}
export const LEDGER_LABEL: Record<string, string> = {
  ...BIZ_LABEL,
  ...SOURCE_LABEL,
  sale: '销售出库',
  transfer_out: '调拨出库',
  gift: '赠送出库',
  purchase: '采购入库',
  opening: '期初入库',
  transfer_in: '调拨入库',
  return: '退货入库',
  void: '单据冲销',
}
