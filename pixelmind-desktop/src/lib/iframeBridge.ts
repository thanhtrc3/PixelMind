/* Cầu nối postMessage an toàn (cross-origin) giữa renderer PixelMind và iframe xem trước.
   Hoạt động đầy đủ khi bật webSecurity: true + Site Isolation mà không cần truy cập iframe.contentDocument. */

interface PendingRequest {
  resolve: (value: unknown) => void
  timer: number
  source: Window | null
}

let nextRequestId = 1
const pending = new Map<string, PendingRequest>()
let listenerInstalled = false

function ensureListener(): void {
  if (listenerInstalled || typeof window === 'undefined') return
  listenerInstalled = true
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data
    if (!data || data.type !== 'PM_RPC_RES' || typeof data.requestId !== 'string') return
    const entry = pending.get(data.requestId)
    if (!entry) return
    if (entry.source && event.source !== entry.source) return
    pending.delete(data.requestId)
    window.clearTimeout(entry.timer)
    entry.resolve(data.ok ? data.result : null)
  })
}

/** Gửi lệnh 1 chiều sang iframe xem trước qua postMessage (an toàn cross-origin). */
export function sendToIframe(
  iframe: HTMLIFrameElement | null | undefined,
  type: string,
  payload?: Record<string, unknown>,
): boolean {
  const win = iframe?.contentWindow
  if (!win) return false
  try {
    win.postMessage(payload ? { type, ...payload } : { type }, '*')
    return true
  } catch {
    return false
  }
}

/** Gọi RPC sang Inspector script trong iframe xem trước; trả null nếu quá hạn hoặc chưa sẵn sàng. */
export function requestFromIframe<T>(
  iframe: HTMLIFrameElement | null | undefined,
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = 1500,
): Promise<T | null> {
  const win = iframe?.contentWindow
  if (!win || typeof window === 'undefined') return Promise.resolve(null)
  ensureListener()
  const requestId = `pmrpc_${Date.now().toString(36)}_${nextRequestId++}`
  return new Promise<T | null>((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(requestId)
      resolve(null)
    }, timeoutMs)
    pending.set(requestId, {
      resolve: (val) => resolve((val ?? null) as T | null),
      timer,
      source: win,
    })
    try {
      win.postMessage({ type: 'PM_RPC_REQ', requestId, method, payload: payload ?? {} }, '*')
    } catch {
      pending.delete(requestId)
      window.clearTimeout(timer)
      resolve(null)
    }
  })
}
