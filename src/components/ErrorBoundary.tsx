import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { autoReloadForChunkError, isChunkLoadError } from '../lib/chunk-reload'

interface Props { children: ReactNode }
interface State { error: Error | null; reloading: boolean }

/** 页面渲染异常兜底，避免整站白屏 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reloading: false }

  static getDerivedStateFromError(error: Error): State {
    return { error, reloading: false }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('页面渲染错误', error, info.componentStack)
    // 旧页面引用已不存在的分包时，自动刷新一次拿最新入口
    if (isChunkLoadError(error) && autoReloadForChunkError()) {
      this.setState({ reloading: true })
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    if (this.state.reloading) {
      return (
        <div className="flex min-h-full items-center justify-center bg-slate-50 p-6">
          <div className="card w-full max-w-md p-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <RefreshCw size={24} className="animate-spin" />
            </div>
            <h1 className="text-lg font-semibold text-slate-900">系统已更新</h1>
            <p className="mt-2 text-sm text-slate-500">正在加载最新版本，请稍候…</p>
          </div>
        </div>
      )
    }
    const chunkError = isChunkLoadError(this.state.error)
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50 p-6">
        <div className="card w-full max-w-md p-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <AlertTriangle size={24} />
          </div>
          <h1 className="text-lg font-semibold text-slate-900">
            {chunkError ? '页面资源加载失败' : '页面出现异常'}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {chunkError
              ? '系统可能刚刚发布新版本，请刷新页面加载最新内容。你的数据不会因此丢失。'
              : '抱歉，当前页面渲染失败。你的数据不会因此丢失，刷新后通常可以恢复。'}
          </p>
          <p className="mt-2 break-words rounded-lg bg-slate-50 p-2 text-xs text-slate-400">
            {this.state.error.message}
          </p>
          <button className="btn-primary mt-4 w-full justify-center" onClick={() => window.location.reload()}>
            <RefreshCw size={15} /> 刷新重试
          </button>
        </div>
      </div>
    )
  }
}
