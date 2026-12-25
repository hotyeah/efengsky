export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (res.status === 401) {
    window.dispatchEvent(new Event('auth-required'))
  }
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`
    try {
      const body = (await res.json()) as { error?: string }
      msg = body.error || msg
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }
  return (await res.json()) as T
}

export const get = <T>(path: string) => api<T>(path)
export const post = <T>(path: string, body: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body) })
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) })
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' })

/**
 * 下载文件（JSON / xlsx 等）。统一处理 401 与错误信息，
 * 文件名优先取响应头 Content-Disposition，返回实际使用的文件名。
 */
export async function download(path: string, fallbackName: string): Promise<string> {
  const res = await fetch(`/api${path}`)
  if (res.status === 401) {
    window.dispatchEvent(new Event('auth-required'))
    throw new Error('登录已过期，请重新登录')
  }
  if (!res.ok) {
    let msg = `下载失败 (${res.status})`
    try {
      msg = ((await res.json()) as { error?: string }).error || msg
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const match = disposition.match(/filename="?([^";]+)"?/)
  const name = match?.[1] || fallbackName
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return name
}
