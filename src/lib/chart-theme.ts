// 仪表盘 ECharts 统一色板与坐标轴 / 提示框样式，避免散落的硬编码颜色。
// 色值与 tailwind.config.js 的 brand / slate 及常用语义色保持一致。
export const CHART_COLORS = {
  brand: '#327dff', // brand-500：销售数量
  violet: '#8b5cf6', // 金额
  emerald: '#10b981', // 库存
  amber: '#f59e0b',
  red: '#ef4444',
} as const

export const CHART_TEXT = {
  axis: '#64748b', // slate-500：刻度 / 图例
  category: '#334155', // slate-700：类目轴
  split: '#e2e8f0', // slate-200：网格线
  tooltipBg: 'rgba(15,23,42,0.92)', // slate-900
  tooltipText: '#f8fafc', // slate-50
} as const

export const chartTooltip = {
  backgroundColor: CHART_TEXT.tooltipBg,
  borderWidth: 0,
  textStyle: { color: CHART_TEXT.tooltipText, fontSize: 12 },
} as const

export const chartSplitLine = { lineStyle: { type: 'dashed' as const, color: CHART_TEXT.split } }
export const chartAxisLabel = { fontSize: 11, color: CHART_TEXT.axis }
export const chartCategoryLabel = { fontSize: 11, color: CHART_TEXT.category }
export const chartLegend = { textStyle: { fontSize: 11, color: CHART_TEXT.axis } }
export const chartBarLabel = { show: true, position: 'right' as const, fontSize: 10, color: CHART_TEXT.axis }
export const barRadius: [number, number, number, number] = [0, 5, 5, 0]