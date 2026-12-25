const RELOAD_KEY = 'erp_chunk_reload_at'
const COOLDOWN_MS = 15000
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|ChunkLoadError/i

/** 判断是否为「发布后旧页面加载旧分包失败」类错误 */
export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  return CHUNK_ERROR_RE.test(msg)
}

/**
 * 分包加载失败时自动刷新页面获取最新入口。
 * 15 秒内只自动刷新一次，避免网络异常时陷入反复刷新。
 */
export function autoReloadForChunkError(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Date.now() - last < COOLDOWN_MS) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    window.location.reload()
    return true
  } catch {
    return false
  }
}
