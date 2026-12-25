import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { ToastProvider } from './components/Toast'
import ErrorBoundary from './components/ErrorBoundary'
import { autoReloadForChunkError } from './lib/chunk-reload'
import './index.css'

// 发布新版本后，旧页面按需加载旧分包可能失败；自动刷新一次以获取最新入口。
// 不调用 preventDefault，保留原始加载错误，交给 ErrorBoundary 展示友好提示。
window.addEventListener('vite:preloadError', () => {
  autoReloadForChunkError()
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
