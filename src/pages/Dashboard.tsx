import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import ReactECharts from 'echarts-for-react/lib/core'
import echarts from '../lib/echarts'
import {
  CHART_COLORS,
  chartTooltip,
  chartSplitLine,
  chartAxisLabel,
  chartCategoryLabel,
  chartLegend,
  chartBarLabel,
  barRadius,
} from '../lib/chart-theme'
import { ArrowRight, ArrowUpRight, Boxes, ClipboardCheck, Inbox, Wallet } from 'lucide-react'
import { get } from '../lib/api'
import { fetchOutDetail, toOutHoverItems } from '../lib/docDetail'
import { BIZ_LABEL, money, num } from '../lib/format'
import { Badge, DataTable, ErrorBox, Loading, PageHeader, type Column } from '../components/ui'
import DocHoverCard from '../components/DocHoverCard'
import StockMatrix from '../components/StockMatrix'
import { useAuth } from '../lib/auth'

interface Stats {
  counts: Record<string, number>
  receive: { total: number; received: number; balance: number }
  monthly: { month: string; qty: number; amount: number; received: number }[]
  byProduct: { name: string; qty: number; amount: number }[]
  byWarehouse: { name: string; qty: number; amount: number }[]
  byPartner: { name: string; amount: number; qty: number; balance: number }[]
  stock: {
    sku: string; name: string; spec: string; unit: string
    wh: Record<string, number>; total: number; value: number
  }[]
  stockByWh: { code?: string; name: string; qty: number }[]
  totalStock: { qty: number }
  currentMonth: { qty: number; amount: number }
  recent: Record<string, any>[]
}

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="flex h-[300px] flex-col items-center justify-center gap-2 text-slate-400">
      <Inbox size={26} className="text-slate-300" />
      <span className="text-xs">{text}</span>
    </div>
  )
}

export default function Dashboard() {
  const { perms } = useAuth()
  const navigate = useNavigate()
  const [stats, setStats] = useState<Stats | null>(null)
  const [products, setProducts] = useState<Record<string, any>[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    get<Stats>('/stats').then(setStats).catch((e) => setError((e as Error).message))
    void get<Record<string, any>[]>('/products').then(setProducts).catch(() => {})
  }, [])

  if (error) return <ErrorBox message={error} />
  if (!stats) return <Loading />

  const whNames = [...new Set(stats.stock.flatMap((s) => Object.keys(s.wh)))]
  const units = [...new Set(stats.stock.map((s) => s.unit).filter(Boolean))]

  const collectionRate = stats.receive.total > 0
    ? Math.min(100, Math.round((stats.receive.received / stats.receive.total) * 100))
    : 100

  const barLabel = chartBarLabel
  const splitLine = chartSplitLine
  const monthNames = stats.monthly.map((m) => m.month)

  const monthlyQtyOption = {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      ...chartTooltip,
      formatter: (params: any[]) =>
        `${String(params[0]?.name ?? '')}<br/>${params[0]?.marker ?? ''}销售数量：<b>${num(Number(params[0]?.value ?? 0))}</b>`,
    },
    legend: { data: ['销售数量'], bottom: 0, textStyle: chartLegend.textStyle },
    grid: { left: 16, right: 54, top: 14, bottom: 36, containLabel: true },
    xAxis: { type: 'value', splitLine, axisLabel: chartAxisLabel },
    yAxis: { type: 'category', data: monthNames, inverse: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: chartCategoryLabel },
    series: [
      {
        name: '销售数量',
        type: 'bar',
        barMaxWidth: 18,
        data: stats.monthly.map((m) => Number(m.qty)),
        itemStyle: { color: CHART_COLORS.brand, borderRadius: barRadius },
        label: { ...barLabel, formatter: (p: any) => num(Number(p.value)) },
      },
    ],
  }

  const monthlyAmountOption = {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      ...chartTooltip,
      formatter: (params: any[]) =>
        `${String(params[0]?.name ?? '')}<br/>${params[0]?.marker ?? ''}销售金额：<b>¥${money(Number(params[0]?.value ?? 0))}</b>`,
    },
    legend: { data: ['销售金额'], bottom: 0, textStyle: chartLegend.textStyle },
    grid: { left: 16, right: 78, top: 14, bottom: 36, containLabel: true },
    xAxis: { type: 'value', splitLine, axisLabel: { ...chartAxisLabel, fontSize: 10, formatter: (v: number) => num(v / 100) } },
    yAxis: { type: 'category', data: monthNames, inverse: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: chartCategoryLabel },
    series: [
      {
        name: '销售金额',
        type: 'bar',
        barMaxWidth: 18,
        data: stats.monthly.map((m) => Number(m.amount)),
        itemStyle: { color: CHART_COLORS.violet, borderRadius: barRadius },
        label: { ...barLabel, formatter: (p: any) => `¥${money(Number(p.value))}` },
      },
    ],
  }

  const productNames = stats.stock.map((s) => s.name)
  const salesByName = new Map(stats.byProduct.map((p) => [p.name, p]))

  const salesQtyOption = {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      ...chartTooltip,
      formatter: (params: any[]) => [
        String(params[0]?.name ?? ''),
        ...params.map((p) => `${p.marker}${p.seriesName}：<b>${num(Number(p.value))}</b>`),
      ].join('<br/>'),
    },
    legend: { data: ['累计销售数量', '当前库存'], bottom: 0, textStyle: chartLegend.textStyle },
    grid: { left: 16, right: 56, top: 14, bottom: 36, containLabel: true },
    xAxis: { type: 'value', splitLine, axisLabel: chartAxisLabel },
    yAxis: { type: 'category', data: productNames, inverse: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: chartCategoryLabel },
    series: [
      {
        name: '累计销售数量',
        type: 'bar',
        barMaxWidth: 13,
        data: stats.stock.map((s) => Number(salesByName.get(s.name)?.qty ?? 0)),
        itemStyle: { color: CHART_COLORS.brand, borderRadius: barRadius },
        label: { ...barLabel, formatter: (p: any) => num(Number(p.value)) },
      },
      {
        name: '当前库存',
        type: 'bar',
        barMaxWidth: 13,
        data: stats.stock.map((s) => Number(s.total)),
        itemStyle: { color: CHART_COLORS.emerald, borderRadius: barRadius },
        label: { ...barLabel, formatter: (p: any) => num(Number(p.value)) },
      },
    ],
  }

  const salesAmountOption = {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      ...chartTooltip,
      formatter: (params: any[]) =>
        `${String(params[0]?.name ?? '')}<br/>${params[0]?.marker ?? ''}累计销售金额：<b>¥${money(Number(params[0]?.value ?? 0))}</b>`,
    },
    legend: { data: ['累计销售金额'], bottom: 0, textStyle: chartLegend.textStyle },
    grid: { left: 16, right: 78, top: 14, bottom: 36, containLabel: true },
    xAxis: { type: 'value', splitLine, axisLabel: { ...chartAxisLabel, fontSize: 10, formatter: (v: number) => num(v / 100) } },
    yAxis: { type: 'category', data: productNames, inverse: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: chartCategoryLabel },
    series: [
      {
        name: '累计销售金额',
        type: 'bar',
        barMaxWidth: 18,
        data: stats.stock.map((s) => Number(salesByName.get(s.name)?.amount ?? 0)),
        itemStyle: { color: CHART_COLORS.violet, borderRadius: barRadius },
        label: { ...barLabel, formatter: (p: any) => `¥${money(Number(p.value))}` },
      },
    ],
  }

  const recentCols: Column<Record<string, any>>[] = [
    { key: 'date', title: '日期', render: (r) => <span className="text-slate-600">{String(r.occur_date)}</span> },
    {
      key: 'doc', title: '单号',
      render: (r) => (
        <DocHoverCard
          docNo={String(r.doc_no)}
          load={() => fetchOutDetail(Number(r.id)).then((d) => toOutHoverItems(d, products))}
          onOpen={() =>
            navigate(
              perms.update
                ? `/stock-outs?doc=${encodeURIComponent(String(r.doc_no))}`
                : '/stock-outs',
            )
          }
          kindLabel="出库明细"
          variant="document"
          hint={perms.update ? '悬停看明细，双击修改' : '悬停看明细，双击查看出库单'}
          width={380}
        />
      ),
    },
    {
      key: 'type',
      title: '类型',
      render: (r) => (
        <Badge tone={r.biz_type === 'sale' ? 'blue' : r.biz_type === 'transfer' ? 'amber' : 'slate'}>
          {BIZ_LABEL[r.biz_type] ?? String(r.biz_type)}
        </Badge>
      ),
    },
    { key: 'wh', title: '发货仓', render: (r) => String(r.warehouse_name ?? '—') },
    { key: 'partner', title: '客户', render: (r) => String(r.partner_name ?? '—') },
    { key: 'amount', title: '金额(元)', align: 'right', render: (r) => <span className="font-medium">¥{money(Number(r.amount))}</span> },
  ]

  return (
    <>
      <PageHeader title="仪表盘" desc="按产品、仓库、客户查看出库与应收概况" />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card flex flex-col justify-between p-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-slate-500">总库存</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{num(stats.totalStock.qty)}</div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <Boxes size={20} />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
            {stats.stockByWh.map((w) => (
              <span key={w.code ?? w.name} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                <span>{w.name}</span>
                <strong className="tabular-nums text-slate-800">{num(w.qty)}</strong>
              </span>
            ))}
          </div>
        </div>

        <div className="card flex flex-col justify-between p-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-slate-500">本月销售金额</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">¥{money(stats.currentMonth.amount)}</div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <ArrowUpRight size={20} />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-500">
            <span>本月销售数量</span>
            <span className="font-semibold tabular-nums text-emerald-600">{num(stats.currentMonth.qty)}</span>
          </div>
        </div>

        <div className="card flex flex-col justify-between p-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-slate-500">累计销售金额</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">¥{money(stats.receive.total)}</div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
              <Wallet size={20} />
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
              <span>累计回款率</span>
              <span className="font-semibold tabular-nums text-violet-700">{collectionRate}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-violet-500 transition-all" style={{ width: `${collectionRate}%` }} />
            </div>
          </div>
        </div>

        <Link to="/receivables" className="card group flex flex-col justify-between p-4 transition-colors hover:border-amber-200 hover:bg-amber-50/20">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-medium text-slate-500">应收余额(元)</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-amber-600">¥{money(stats.receive.balance)}</div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <ClipboardCheck size={20} />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-500">
            <span>已收(元)：¥{money(stats.receive.received)}</span>
            <span className="inline-flex items-center gap-0.5 font-medium text-amber-700 group-hover:translate-x-0.5 transition-transform">
              明细 <ArrowRight size={12} />
            </span>
          </div>
        </Link>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">各月销售数量合计</div>
          {stats.monthly.length > 0 ? <ReactECharts echarts={echarts} option={monthlyQtyOption} style={{ height: 300 }} notMerge /> : <EmptyChart text="暂无数据" />}
        </div>
        <div className="card overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">各月销售金额合计</div>
          {stats.monthly.length > 0 ? <ReactECharts echarts={echarts} option={monthlyAmountOption} style={{ height: 300 }} notMerge /> : <EmptyChart text="暂无数据" />}
        </div>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">各产品累计销售数量与当前库存</div>
          {stats.stock.length > 0 ? <ReactECharts echarts={echarts} option={salesQtyOption} style={{ height: 320 }} notMerge /> : <EmptyChart text="暂无数据" />}
        </div>
        <div className="card overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">各产品累计销售金额</div>
          {stats.stock.length > 0 ? <ReactECharts echarts={echarts} option={salesAmountOption} style={{ height: 320 }} notMerge /> : <EmptyChart text="暂无数据" />}
        </div>
      </div>

      <div className="mb-5">
        <StockMatrix
          rows={stats.stock.map((s) => ({
            key: s.sku,
            sku: s.sku,
            name: s.name,
            spec: s.spec,
            wh: s.wh,
            total: s.total,
          }))}
          warehouses={whNames}
          units={units}
        />
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <span className="text-sm font-semibold text-slate-700">最近出库单</span>
          <Link to="/stock-outs" className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">
            全部 <ArrowRight size={13} />
          </Link>
        </div>
        <div className="p-2">
          <DataTable columns={recentCols} rows={stats.recent} rowKey={(r) => String(r.doc_no)} empty="暂无出库单" />
        </div>
      </div>
    </>
  )
}
