// 按需引入 ECharts，避免把完整 echarts 打进首屏包。
// 仪表盘只用到柱状图 + 直角坐标系 + tooltip + legend。
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])

export default echarts
