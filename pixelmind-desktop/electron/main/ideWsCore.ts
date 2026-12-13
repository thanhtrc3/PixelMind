import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import type { AiContextPack, AiToolCallRequest, AiToolName, AiToolResult } from '../../shared/ai.ts'

export type IdeWsMessageType =
  | 'hello'
  | 'context'
  | 'plan'
  | 'tool_call'
  | 'tool_result'
  | 'patch'
  | 'approval'
  | 'done'
  | 'error'

export interface IdeWsMessage {
  type: IdeWsMessageType
  id?: string
  client?: string
  version?: string
  nonce?: string
  authProof?: string
  projectId?: string
  projectPath?: string
  pack?: AiContextPack
  steps?: Array<{ id: string; label: string; status: 'pending' | 'running' | 'done' | 'failed' }>
  tool?: string
  args?: Record<string, unknown>
  toolResult?: AiToolResult
  patch?: { file: string; content?: string; summary?: string }
  approval?: { changeId: string; approved: boolean }
  summary?: string
  message?: string
  code?: number
}

export interface IdeWsBridgeDeps {
  userDataDir: () => string
  requireOpenedProject: (projectPath: string) => Promise<unknown>
  runTool: (request: AiToolCallRequest) => Promise<AiToolResult>
  recordAudit: (entry: {
    type: 'bridge'
    summary: string
    ok: boolean
    projectId?: string
    detail?: string
  }) => Promise<unknown>
}

export const DEFAULT_IDE_WS_URL = 'ws://127.0.0.1:45678'
export const IDE_WS_TOKEN_FILENAME = 'ide-ws-token'

/** Chỉ các tool chỉ-đọc, không yêu cầu phê duyệt mới được tự động chạy qua IDE WebSocket Bridge. */
export const IDE_WS_AUTO_ALLOWED_TOOLS = new Set<AiToolName>(['read_file', 'search_project', 'list_dir'])

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const HEX_64_RE = /^[a-f0-9]{64}$/i

export function validateIdeWsUrl(url: string): string {
  if (!url || typeof url !== 'string') {
    throw new Error('URL IDE WebSocket không hợp lệ.')
  }
  const trimmed = url.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('URL IDE WebSocket không đúng định dạng.')
  }
  if (parsed.protocol !== 'ws:') {
    throw new Error('IDE WebSocket Bridge chỉ chấp nhận giao thức ws: cục bộ.')
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL IDE WebSocket không được chứa thông tin đăng nhập.')
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('IDE WebSocket Bridge chỉ cho phép kết nối tới địa chỉ loopback cục bộ.')
  }
  return trimmed
}

export function computeIdeWsAuthProof(token: string, nonce: string): string {
  return createHmac('sha256', token).update(nonce).digest('hex')
}

export function verifyIdeWsAuthProof(token: string, nonce: string, proof: unknown): boolean {
  if (typeof proof !== 'string' || !HEX_64_RE.test(proof)) return false
  const expected = computeIdeWsAuthProof(token, nonce)
  const left = Buffer.from(expected, 'hex')
  const right = Buffer.from(proof.toLowerCase(), 'hex')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function samePath(a?: string, b?: string): boolean {
  if (!a || !b) return false
  const left = resolve(a).replace(/[\\/]+$/, '')
  const right = resolve(b).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

function toPlainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export class IdeWebSocketBridge {
  private ws: WebSocket | null = null
  private url: string = DEFAULT_IDE_WS_URL
  private listeners = new Set<(msg: IdeWsMessage) => void>()
  private connectPromise: Promise<boolean> | null = null
  private connectingProjectPath?: string
  private connectingProjectId?: string
  private sessionToken: string | null = null
  private authenticated = false
  private activeProjectPath?: string
  private activeProjectId?: string
  private deps: IdeWsBridgeDeps

  constructor(deps: IdeWsBridgeDeps) {
    this.deps = deps
  }

  setUrl(url: string) {
    this.url = validateIdeWsUrl(url)
  }

  getUrl(): string {
    return this.url
  }

  getTokenFilePath(): string {
    return join(this.deps.userDataDir(), IDE_WS_TOKEN_FILENAME)
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.authenticated
  }

  private async ensureSessionToken(): Promise<string> {
    if (!this.sessionToken) {
      this.sessionToken = randomBytes(32).toString('hex')
    }
    const dir = this.deps.userDataDir()
    const file = join(dir, IDE_WS_TOKEN_FILENAME)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(file, `${this.sessionToken}\n`, { encoding: 'utf8', mode: 0o600 })
    await fs.chmod(file, 0o600).catch(() => {})
    return this.sessionToken
  }

  async ping(targetUrl = this.url): Promise<{ online: boolean; latencyMs: number; error?: string }> {
    const start = Date.now()
    let validatedUrl: string
    try {
      validatedUrl = validateIdeWsUrl(targetUrl)
    } catch (err) {
      return {
        online: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : String(err),
      }
    }

    return new Promise((resolvePing) => {
      let settled = false
      try {
        const testWs = new WebSocket(validatedUrl)

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true
            try {
              testWs.close()
            } catch {}
            resolvePing({
              online: false,
              latencyMs: Date.now() - start,
              error: 'Hết thời gian kết nối (Timeout 1500ms)',
            })
          }
        }, 1500)

        testWs.onopen = () => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            const latency = Date.now() - start
            try {
              testWs.close()
            } catch {}
            resolvePing({ online: true, latencyMs: latency })
          }
        }

        testWs.onerror = () => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolvePing({
              online: false,
              latencyMs: Date.now() - start,
              error: 'Không thể kết nối đến IDE WebSocket',
            })
          }
        }
      } catch (err) {
        resolvePing({ online: false, latencyMs: Date.now() - start, error: String(err) })
      }
    })
  }

  async connect(projectPath?: string, projectId?: string): Promise<boolean> {
    if (!projectPath) return false
    try {
      validateIdeWsUrl(this.url)
      await this.deps.requireOpenedProject(projectPath)
    } catch {
      return false
    }

    if (this.isConnected()) {
      if (samePath(this.activeProjectPath, projectPath) && this.activeProjectId === projectId) {
        return true
      }
      // Dự án đổi sang thư mục khác -> đóng phiên cũ để ghim lại dự án mới.
      this.disconnect()
    }
    if (this.connectPromise) {
      if (samePath(this.connectingProjectPath, projectPath) && this.connectingProjectId === projectId) {
        return this.connectPromise
      }
      this.disconnect()
    }

    let token: string
    try {
      token = await this.ensureSessionToken()
    } catch {
      return false
    }

    const nonce = randomBytes(16).toString('hex')
    const pinnedProjectPath = projectPath
    const pinnedProjectId = projectId
    this.connectingProjectPath = pinnedProjectPath
    this.connectingProjectId = pinnedProjectId

    this.connectPromise = new Promise<boolean>((resolveConnect) => {
      let settled = false
      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.connectPromise = null
        this.connectingProjectPath = undefined
        this.connectingProjectId = undefined
        resolveConnect(ok)
      }

      const abortUnauthorized = (ws: WebSocket, reason: string) => {
        this.authenticated = false
        void this.deps.recordAudit({
          type: 'bridge',
          summary: `Từ chối IDE WebSocket chưa xác thực: ${reason}`,
          ok: false,
          projectId: pinnedProjectId,
        })
        try {
          ws.close(1008, 'Unauthorized')
        } catch {}
        if (this.ws === ws) this.ws = null
        finish(false)
      }

      const timer = setTimeout(() => {
        if (this.ws) {
          abortUnauthorized(this.ws, 'Quá thời gian xác thực handshake')
        } else {
          finish(false)
        }
      }, 3000)

      try {
        const ws = new WebSocket(this.url)
        this.ws = ws
        this.authenticated = false

        ws.onopen = () => {
          // Gửi challenge nonce — tuyệt đối KHÔNG gửi token thô sang server.
          try {
            ws.send(
              JSON.stringify({
                type: 'hello',
                client: 'PixelMind Desktop',
                version: '1.0.0',
                nonce,
                projectId: pinnedProjectId,
                projectPath: pinnedProjectPath,
              } satisfies IdeWsMessage),
            )
          } catch {
            abortUnauthorized(ws, 'Không gửi được handshake hello')
          }
        }

        ws.onmessage = async (event) => {
          try {
            const raw = typeof event.data === 'string' ? event.data : String(event.data)
            const msg = JSON.parse(raw) as IdeWsMessage

            // Giai đoạn 1: bắt buộc hoàn tất xác thực HMAC(token, nonce) trước mọi thao tác khác.
            if (!this.authenticated) {
              if (msg.type === 'hello' && verifyIdeWsAuthProof(token, nonce, msg.authProof)) {
                this.authenticated = true
                this.activeProjectPath = pinnedProjectPath
                this.activeProjectId = pinnedProjectId
                void this.deps.recordAudit({
                  type: 'bridge',
                  summary: `Đã kết nối & xác thực IDE WebSocket Bridge: ${this.url}`,
                  ok: true,
                  projectId: pinnedProjectId,
                })
                finish(true)
              } else {
                abortUnauthorized(ws, `Khung tin không hợp lệ trước xác thực (${String(msg.type)})`)
              }
              return
            }

            // Giai đoạn 2: chỉ cho phép tool chỉ-đọc và luôn ghim đúng dự án đang mở.
            if (msg.type === 'tool_call' && msg.tool) {
              const toolName = String(msg.tool) as AiToolName
              if (!IDE_WS_AUTO_ALLOWED_TOOLS.has(toolName)) {
                const blockedResult: AiToolResult = {
                  ok: false,
                  tool: toolName,
                  error:
                    'Tool yêu cầu phê duyệt thủ công — không được phép tự động thực thi qua IDE WebSocket Bridge.',
                }
                void this.deps.recordAudit({
                  type: 'bridge',
                  summary: `Đã chặn tool "${toolName}" từ IDE WebSocket Bridge`,
                  ok: false,
                  projectId: this.activeProjectId,
                })
                this.send({ type: 'tool_result', id: msg.id, toolResult: blockedResult })
                return
              } else {
                const result = await this.deps.runTool({
                  tool: toolName,
                  projectId: this.activeProjectId,
                  projectPath: this.activeProjectPath ?? pinnedProjectPath,
                  args: toPlainObject(msg.args),
                })
                this.send({ type: 'tool_result', id: msg.id, toolResult: result })
              }
            }

            for (const cb of this.listeners) {
              cb(msg)
            }
          } catch {
            if (!this.authenticated) {
              abortUnauthorized(ws, 'Dữ liệu handshake không phải JSON hợp lệ')
            }
          }
        }

        ws.onclose = () => {
          if (this.ws === ws) {
            this.ws = null
            this.authenticated = false
          }
          finish(false)
        }

        ws.onerror = () => {
          if (this.ws === ws) {
            this.ws = null
            this.authenticated = false
          }
          finish(false)
        }
      } catch {
        finish(false)
      }
    })

    return this.connectPromise
  }

  send(msg: IdeWsMessage): boolean {
    if (!this.isConnected() || !this.ws) return false
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false
    try {
      this.ws.send(JSON.stringify(msg))
      return true
    } catch {
      return false
    }
  }

  disconnect() {
    if (this.ws) {
      try {
        this.ws.close()
      } catch {}
      this.ws = null
    }
    this.authenticated = false
    this.activeProjectPath = undefined
    this.activeProjectId = undefined
    this.connectingProjectPath = undefined
    this.connectingProjectId = undefined
    this.connectPromise = null
  }

  onMessage(callback: (msg: IdeWsMessage) => void): () => void {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }
}
