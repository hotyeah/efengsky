export interface ExportColumn {
  header: string
  key: string
  width?: number
}

export async function exportXlsx(
  filename: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
) {
  // 动态导入：exceljs 体积大，仅在真正导出时加载
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('数据')
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 16 }))
  rows.forEach((r) => ws.addRow(r))
  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
