import { app, BrowserWindow, dialog } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  estimateTokens,
  type AiBridgeKind,
  type AiBridgeStatus,
  type AiChatEntry,
  type AiChatEvent,
  type AiChatHandle,
  type AiChatStartRequest,
  type AiConfig,
  type AiContextPack,
  type AiConversationSummary,
  type AiIdeWsConfig,
  type AiImageAttachment,
  type AiKeyStatus,
  type AiModel,
  type AiPlanStep,
  type AiProvider,
  type AiStatus,
  type AiTestResult,
  type AiToolActivity,
} from '../../shared/ai'
import { readStore, updateSettings } from './store'
import { runTool, TOOL_SCHEMAS } from './aiTools'
import { captureWorkspaceSnapshot, recordCliSnapshotDiffs } from './aiApply'
import {
  buildSkillsPromptSection,
  extractMentionedSkillNames,
  getActiveSkills,
} from './aiSkills'
import {
  detectInstalledClis,
  isAgentInstalled,
  killAllCliProcesses,
  runAgent,
  stopCliAgent,
} from './cliBridge'
import { getAgentDef } from './agentDefs'
import { prepareAgentIntegration } from './agentIntegrations'
import { ideWsBridge, validateIdeWsUrl } from './ideWsBridge'
import { recordAudit } from './aiAudit'
import { GUARDRAILS_SYSTEM_INSTRUCTION } from './aiGuardrails'
import { getCostStats, recordTokenUsage } from './aiCost'

/* AI Gateway + Antigravity-style Agent Loop.
   Khoá API chỉ được đọc trong main process từ biến môi trường hoặc tệp .env;
   lưu tách biệt theo từng provider (OpenAI / Gemini), không bao giờ ghi đè cài đặt người dùng. */

interface EnvMap {
  values: Record<string, string>
  file: string
}

const DEFAULTS: Record<AiProvider, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
  },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder' },
}

const DEFAULT_OLLAMA_HOST = 'http://localhost:11434'

const controllers = new Map<string, AbortController>()

/* Phiên native của từng CLI agent (resume theo từng hội thoại). */
const agentSessions = new Map<string, string>()
let agentSessionsLoaded = false
const agentSessionsFile = () => join(app.getPath('userData'), 'ai-agent-sessions.json')

async function loadAgentSessions(): Promise<void> {
  if (agentSessionsLoaded) return
  agentSessionsLoaded = true
  try {
    const raw = await fs.readFile(agentSessionsFile(), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value) agentSessions.set(key, value)
    }
  } catch {
    // chưa có phiên nào
  }
}

async function persistAgentSessions(): Promise<void> {
  try {
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    await fs.writeFile(
      agentSessionsFile(),
      JSON.stringify(Object.fromEntries(agentSessions), null, 2),
      'utf8',
    )
  } catch {
    // không chặn luồng chat nếu ghi lỗi
  }
}

const parseEnvFile = (text: string): Record<string, string> => {
  const values: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!match) continue
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[match[1]] = value
  }
  return values
}

const readEnvFile = async (file: string): Promise<EnvMap | null> => {
  try {
    const text = await fs.readFile(file, 'utf8')
    return { values: parseEnvFile(text), file }
  } catch {
    return null
  }
}

const looksLikeGeminiKey = (key: string): boolean =>
  key.startsWith('AIza') || key.startsWith('AQ.')

const maskKey = (key: string | null): string => {
  if (!key) return ''
  if (key.length <= 8) return '••••••'
  return `${key.slice(0, 3)}…${key.slice(-4)}`
}

function normalizeOllamaHost(raw?: string): string {
  const cleaned = (raw || DEFAULT_OLLAMA_HOST).trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return cleaned
  } catch {}
  return DEFAULT_OLLAMA_HOST
}

function pickProviderKeyFromMap(
  values: Record<string, string | undefined>,
  provider: AiProvider,
): string | null {
  if (provider === 'gemini') {
    const direct = values['GEMINI_API_KEY']?.trim()
    if (direct) return direct
    const generic = values['PIXELMIND_AI_KEY']?.trim()
    if (generic && looksLikeGeminiKey(generic)) return generic
    return null
  }
  if (provider === 'ollama') {
    return values['OLLAMA_API_KEY']?.trim() || null
  }
  // openai / openai-compatible
  const direct = values['OPENAI_API_KEY']?.trim()
  if (direct) return direct
  const generic = values['PIXELMIND_AI_KEY']?.trim()
  if (generic && !looksLikeGeminiKey(generic)) return generic
  return null
}

async function resolveKeyForProvider(
  provider: AiProvider,
  projectPath?: string,
): Promise<{ status: AiKeyStatus; value: string | null }> {
  // 1. userData/pixelmind.env (ưu tiên khoá người dùng lưu trực tiếp trong app)
  const userEnvFile = join(app.getPath('userData'), 'pixelmind.env')
  const userEnv = await readEnvFile(userEnvFile)
  if (userEnv) {
    const key = pickProviderKeyFromMap(userEnv.values, provider)
    if (key) {
      return {
        status: {
          present: true,
          source: 'user-data-env',
          masked: maskKey(key),
          envFile: userEnv.file,
        },
        value: key,
      }
    }
  }

  // 2. process.env
  const envKey = pickProviderKeyFromMap(process.env, provider)
  if (envKey) {
    return {
      status: { present: true, source: 'process-env', masked: maskKey(envKey) },
      value: envKey,
    }
  }

  // 3. project .env
  if (projectPath) {
    const projectEnv = await readEnvFile(join(projectPath, '.env'))
    if (projectEnv) {
      const key = pickProviderKeyFromMap(projectEnv.values, provider)
      if (key) {
        return {
          status: {
            present: true,
            source: 'project-env',
            masked: maskKey(key),
            envFile: projectEnv.file,
          },
          value: key,
        }
      }
    }
  }

  return {
    status: { present: false, source: 'none', masked: '' },
    value: null,
  }
}

export async function saveApiKey(
  key: string,
  provider?: 'openai' | 'gemini',
): Promise<{ ok: boolean; masked: string; provider: 'openai' | 'gemini' }> {
  const cleanKey = key.trim()
  if (!cleanKey) throw new Error('Khoá API không được để trống.')

  const targetProvider: 'openai' | 'gemini' =
    provider === 'gemini' || (!provider && looksLikeGeminiKey(cleanKey)) ? 'gemini' : 'openai'

  const envFile = join(app.getPath('userData'), 'pixelmind.env')
  let existingContent = ''
  try {
    existingContent = await fs.readFile(envFile, 'utf8')
  } catch {}

  const parsed = parseEnvFile(existingContent)

  // Lưu khoá tách biệt theo provider, KHÔNG ghi đè PIXELMIND_AI_PROVIDER / BASE_URL / MODEL
  // (để người dùng tự do đổi provider & model trong UI không bị env khoá cứng)
  delete parsed['PIXELMIND_AI_PROVIDER']
  delete parsed['PIXELMIND_AI_BASE_URL']
  delete parsed['PIXELMIND_AI_MODEL']
  delete parsed['PIXELMIND_AI_KEY']
  delete process.env['PIXELMIND_AI_PROVIDER']
  delete process.env['PIXELMIND_AI_BASE_URL']
  delete process.env['PIXELMIND_AI_MODEL']

  if (targetProvider === 'gemini') {
    parsed['GEMINI_API_KEY'] = cleanKey
    process.env['GEMINI_API_KEY'] = cleanKey
  } else {
    parsed['OPENAI_API_KEY'] = cleanKey
    process.env['OPENAI_API_KEY'] = cleanKey
  }

  await fs.mkdir(app.getPath('userData'), { recursive: true })
  const lines = Object.entries(parsed).map(([k, v]) => `${k}=${v}`)
  await fs.writeFile(envFile, lines.length ? `${lines.join('\n')}\n` : '', 'utf8')

  void recordAudit({
    type: 'bridge',
    summary: `Đã lưu khoá API cho ${targetProvider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'} (${maskKey(cleanKey)})`,
    ok: true,
  })

  return { ok: true, masked: maskKey(cleanKey), provider: targetProvider }
}

export async function clearApiKey(
  provider: 'openai' | 'gemini' | 'all' = 'all',
): Promise<{ ok: boolean }> {
  const envFile = join(app.getPath('userData'), 'pixelmind.env')
  let existingContent = ''
  try {
    existingContent = await fs.readFile(envFile, 'utf8')
  } catch {}

  const parsed = parseEnvFile(existingContent)
  if (provider === 'gemini' || provider === 'all') {
    delete parsed['GEMINI_API_KEY']
    delete process.env['GEMINI_API_KEY']
  }
  if (provider === 'openai' || provider === 'all') {
    delete parsed['OPENAI_API_KEY']
    delete process.env['OPENAI_API_KEY']
  }
  if (provider === 'all') {
    delete parsed['PIXELMIND_AI_KEY']
    delete process.env['PIXELMIND_AI_KEY']
  }

  await fs.mkdir(app.getPath('userData'), { recursive: true })
  const lines = Object.entries(parsed).map(([k, v]) => `${k}=${v}`)
  await fs.writeFile(envFile, lines.length ? `${lines.join('\n')}\n` : '', 'utf8')

  void recordAudit({
    type: 'bridge',
    summary: `Đã xoá khoá API (${provider})`,
    ok: true,
  })

  return { ok: true }
}

export function resolveProviderCloudConfig(
  settings: Partial<import('../../shared/types').Settings> | null | undefined,
  provider: 'openai' | 'gemini',
): { baseUrl: string; model: string } {
  const defaults = DEFAULTS[provider]
  const providerRawUrl =
    provider === 'gemini'
      ? settings?.aiGeminiBaseUrl || (settings?.aiProvider === 'gemini' ? settings?.aiBaseUrl : '')
      : settings?.aiOpenaiBaseUrl || (settings?.aiProvider === 'openai' ? settings?.aiBaseUrl : '')

  let rawBaseUrl = (providerRawUrl || defaults.baseUrl).trim().replace(/\/+$/, '')
  if (provider === 'gemini' && (rawBaseUrl.includes('aistudio.google.com') || rawBaseUrl.includes('api.openai.com'))) {
    rawBaseUrl = DEFAULTS.gemini.baseUrl
  }
  if (provider === 'openai' && rawBaseUrl.includes('generativelanguage.googleapis.com')) {
    rawBaseUrl = DEFAULTS.openai.baseUrl
  }

  let baseUrl = defaults.baseUrl
  try {
    const parsed = new URL(rawBaseUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      baseUrl = rawBaseUrl
    }
  } catch {
    baseUrl = defaults.baseUrl
  }

  const providerRawModel =
    provider === 'gemini'
      ? settings?.aiGeminiModel || (settings?.aiProvider === 'gemini' ? settings?.aiModel : '')
      : settings?.aiOpenaiModel || (settings?.aiProvider === 'openai' ? settings?.aiModel : '')

  let model = (providerRawModel || defaults.model).trim()
  if (
    !model ||
    model === 'aistudio' ||
    model === 'gemini-2.5-flash-lite' ||
    model === 'gemini-2.5-flash' ||
    model === 'gemini-2.0-flash'
  ) {
    model = defaults.model
  }
  if (provider === 'gemini' && model === 'gpt-4o-mini') {
    model = DEFAULTS.gemini.model
  }
  if (provider === 'openai' && model.startsWith('gemini-')) {
    model = DEFAULTS.openai.model
  }

  return { baseUrl, model }
}

export async function resolveConfig(
  projectPath?: string,
  bridgeOverride?: AiBridgeKind,
): Promise<{
  config: AiConfig
  key: AiKeyStatus
  keyValue: string | null
  keys: { openai: AiKeyStatus; gemini: AiKeyStatus }
  providerConfigs: {
    openai: { baseUrl: string; model: string }
    gemini: { baseUrl: string; model: string }
  }
  ollamaHost: string
  ollamaModel: string
}> {
  const store = await readStore().catch(() => null)
  const settings = store?.settings

  const ollamaHost = normalizeOllamaHost(settings?.aiOllamaUrl)
  const ollamaModel =
    (settings?.aiOllamaModel || (settings?.aiProvider === 'ollama' ? settings?.aiModel : '') || DEFAULTS.ollama.model).trim()

  const providerConfigs = {
    openai: resolveProviderCloudConfig(settings, 'openai'),
    gemini: resolveProviderCloudConfig(settings, 'gemini'),
  }

  const [openaiKey, geminiKey, ollamaKey] = await Promise.all([
    resolveKeyForProvider('openai', projectPath),
    resolveKeyForProvider('gemini', projectPath),
    resolveKeyForProvider('ollama', projectPath),
  ])

  // Nếu gọi rõ cầu nối Ollama → luôn dùng cấu hình Ollama thật (KHÔNG rơi nhầm về OpenAI/Gemini!)
  if (bridgeOverride === 'ollama') {
    const temperature = Number(settings?.aiTemperature ?? 0.2)
    const maxTokens = Number(settings?.aiMaxTokens ?? 8192)
    return {
      config: {
        provider: 'ollama',
        baseUrl: `${ollamaHost}/v1`,
        model: ollamaModel || DEFAULTS.ollama.model,
        temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : 0.2,
        maxTokens: Number.isFinite(maxTokens) ? Math.min(32768, Math.max(256, maxTokens)) : 8192,
      },
      key: ollamaKey.status,
      keyValue: ollamaKey.value,
      keys: { openai: openaiKey.status, gemini: geminiKey.status },
      providerConfigs,
      ollamaHost,
      ollamaModel,
    }
  }

  let provider: AiProvider =
    settings?.aiProvider === 'gemini' || settings?.aiProvider === 'openai' || settings?.aiProvider === 'ollama'
      ? settings.aiProvider
      : geminiKey.status.present && !openaiKey.status.present
        ? 'gemini'
        : 'openai'

  // Khi người dùng dùng API Bridge (cloud), nếu settings đang giữ 'ollama' cũ → khôi phục provider cloud hợp lý
  if (bridgeOverride === 'api' && provider === 'ollama') {
    provider = geminiKey.status.present && !openaiKey.status.present ? 'gemini' : 'openai'
  }

  const resolvedEndpoint =
    provider === 'ollama'
      ? { baseUrl: `${ollamaHost}/v1`, model: ollamaModel || DEFAULTS.ollama.model }
      : providerConfigs[provider]

  const temperature = Number(settings?.aiTemperature ?? 0.2)
  const maxTokens = Number(settings?.aiMaxTokens ?? 8192)
  const selectedKey =
    provider === 'gemini' ? geminiKey : provider === 'ollama' ? ollamaKey : openaiKey

  return {
    config: {
      provider,
      baseUrl: resolvedEndpoint.baseUrl,
      model: resolvedEndpoint.model,
      temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : 0.2,
      maxTokens: Number.isFinite(maxTokens) ? Math.min(32768, Math.max(256, maxTokens)) : 8192,
    },
    key: selectedKey.status,
    keyValue: selectedKey.value,
    keys: { openai: openaiKey.status, gemini: geminiKey.status },
    providerConfigs,
    ollamaHost,
    ollamaModel,
  }
}

export async function getStatus(projectPath?: string): Promise<AiStatus> {
  const { config, key, keys, providerConfigs, ollamaHost, ollamaModel } =
    await resolveConfig(projectPath)
  const configured =
    Boolean(config.baseUrl && config.model) && (config.provider === 'ollama' || key.present)
  return {
    ...config,
    configured,
    key,
    keys,
    providerConfigs,
    ollamaUrl: ollamaHost,
    ollamaModel,
    error: configured
      ? undefined
      : config.provider !== 'ollama' && !key.present
        ? `Chưa cấu hình khoá API cho ${config.provider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'}. Mở tab Cầu nối để dán khoá API.`
        : 'Thiếu Base URL hoặc Model.',
  }
}

const authHeaders = (keyValue: string | null): Record<string, string> =>
  keyValue ? { Authorization: `Bearer ${keyValue}` } : {}

const fetchJson = async (
  url: string,
  init: RequestInit,
  timeoutMs = 15_000,
): Promise<unknown> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(friendlyHttpError(response.status, text))
    }
    return text ? JSON.parse(text) : {}
  } finally {
    clearTimeout(timer)
  }
}

const friendlyHttpError = (status: number, text: string): string => {
  let detail = text.replace(/\s+/g, ' ').slice(0, 500)
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    const message =
      typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message
    if (message) detail = message
  } catch {}

  const lower = detail.toLowerCase()
  if (status === 401 || status === 403) {
    return `Khoá API không hợp lệ hoặc không có quyền (HTTP ${status}). ${detail}`
  }
  if (status === 404) {
    if (lower.includes('model')) {
      return `Model không tồn tại hoặc chưa được bật (HTTP 404). Hãy chọn model khác trong tab Cầu nối. ${detail}`
    }
    return `Không tìm thấy endpoint (HTTP 404). Kiểm tra Base URL (thường kết thúc bằng /v1). ${detail}`
  }
  if (status === 429) {
    return `Đã vượt giới hạn tốc độ hoặc hết hạn mức (HTTP 429). Chờ một lát rồi thử lại. ${detail}`
  }
  if (status === 413) {
    return `Gói ngữ cảnh quá lớn (HTTP 413). Giảm bớt mục ngữ cảnh đính kèm rồi thử lại. ${detail}`
  }
  if (
    status === 400 &&
    (lower.includes('context_length') ||
      lower.includes('maximum context') ||
      lower.includes('too many tokens') ||
      lower.includes('token limit'))
  ) {
    return `Vượt giới hạn token của model (HTTP 400). Giảm bớt ngữ cảnh hoặc chọn model cửa sổ ngữ cảnh lớn hơn. ${detail}`
  }
  if (
    status === 503 ||
    lower.includes('503') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return `Máy chủ AI đang quá tải tạm thời (HTTP 503). Chờ ít phút rồi thử lại hoặc đổi sang cầu nối khác. ${detail}`
  }
  return `Máy chủ AI trả về lỗi HTTP ${status}. ${detail}`
}

const friendlyRuntimeError = (error: unknown, timedOut: boolean): string => {
  if (timedOut) {
    return 'AI phản hồi quá lâu nên yêu cầu đã bị dừng. Kiểm tra mạng rồi bấm Thử lại.'
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'Đã huỷ yêu cầu.'
    const message = error.message
    if (
      message.includes('fetch failed') ||
      message.includes('ECONNREFUSED') ||
      message.includes('ENOTFOUND') ||
      message.includes('ETIMEDOUT') ||
      message.includes('network')
    ) {
      return 'Mất kết nối tới AI Gateway. Kiểm tra mạng, Base URL hoặc trạng thái Ollama rồi bấm Thử lại.'
    }
    if (
      message.includes('503') ||
      message.includes('high demand') ||
      message.includes('overloaded') ||
      message.includes('temporarily unavailable')
    ) {
      return 'Máy chủ AI đang quá tải tạm thời (HTTP 503). Đợi 1-2 phút rồi thử lại hoặc chuyển cầu nối khác.'
    }
    if (message.includes('429') || message.includes('quota') || message.includes('RESOURCE_EXHAUSTED')) {
      return 'Đã vượt giới hạn lượt gọi (HTTP 429 / Quota). Vui lòng đợi ít phút rồi thử lại.'
    }
    if (message.includes('node_modules') || message.includes('at async')) {
      const matchMsg = message.match(/message:\s*['"]([^'"]+)['"]/i)
      if (matchMsg) return `Lỗi từ CLI: ${matchMsg[1]}.`
      const lines = message
        .split(/\r?\n/)
        .filter((l) => !l.trim().startsWith('at ') && !l.includes('node_modules'))
      if (lines.length > 0) return lines.slice(0, 3).join('\n')
    }
    return message
  }
  return 'Lỗi không xác định khi gọi AI.'
}

export async function listModels(
  projectPath?: string,
  bridgeOverride?: AiBridgeKind,
): Promise<AiModel[]> {
  const { config, keyValue, ollamaHost } = await resolveConfig(projectPath, bridgeOverride)

  // Ollama: dùng /api/tags để lấy chính xác danh sách model đã kéo về máy kèm dung lượng
  if (bridgeOverride === 'ollama' || config.provider === 'ollama') {
    const data = (await fetchJson(
      `${ollamaHost}/api/tags`,
      { method: 'GET' },
      5_000,
    )) as { models?: Array<{ name?: string; model?: string; size?: number }> }
    if (Array.isArray(data.models)) {
      return data.models
        .map((item) => {
          const id = item.name ?? item.model ?? ''
          return id ? { id, name: id, size: item.size } : null
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    }
    return []
  }

  const data = (await fetchJson(`${config.baseUrl}/models`, {
    method: 'GET',
    headers: { ...authHeaders(keyValue) },
  })) as {
    data?: Array<{ id: string; owned_by?: string }>
    models?: Array<{ name?: string; model?: string }>
  }

  if (Array.isArray(data.data)) {
    return data.data
      .map((item) => {
        // Gemini OpenAI endpoint trả id dạng "models/gemini-2.5-flash" → gọn lại thành "gemini-2.5-flash"
        const cleanId = item.id.replace(/^models\//, '')
        return { id: cleanId, name: cleanId, ownedBy: item.owned_by }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  if (Array.isArray(data.models)) {
    return data.models
      .map((item) => (item.model ?? item.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .map((id) => ({ id, name: id }))
  }
  return []
}

export async function testConnection(
  projectPath?: string,
  bridgeOverride?: AiBridgeKind,
): Promise<AiTestResult> {
  const started = Date.now()
  const { config, key } = await resolveConfig(projectPath, bridgeOverride)
  if (config.provider !== 'ollama' && !key.present) {
    return {
      ok: false,
      message: `Chưa có khoá API cho ${config.provider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'}.`,
      latencyMs: 0,
      error: 'missing-key',
    }
  }

  try {
    const models = await listModels(projectPath, bridgeOverride)
    return {
      ok: true,
      message: `Kết nối thành công tới ${config.baseUrl} (${models.length} model khả dụng).`,
      latencyMs: Date.now() - started,
      models: models.slice(0, 60).map((item) => item.id),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không kết nối được máy chủ AI.'
    return { ok: false, message, latencyMs: Date.now() - started, error: message }
  }
}

/* ───────────────────────── IDE WS Config ───────────────────────── */

async function syncIdeWsUrlFromSettings(): Promise<void> {
  const store = await readStore().catch(() => null)
  const saved = store?.settings?.aiIdeWsUrl
  if (saved) {
    try {
      ideWsBridge.setUrl(saved)
    } catch {}
  }
}

export async function getIdeWsConfig(): Promise<AiIdeWsConfig> {
  await syncIdeWsUrlFromSettings()
  return {
    url: ideWsBridge.getUrl(),
    tokenFilePath: ideWsBridge.getTokenFilePath(),
    connected: ideWsBridge.isConnected(),
  }
}

export async function setIdeWsUrl(url: string): Promise<AiIdeWsConfig> {
  const valid = validateIdeWsUrl(url)
  ideWsBridge.setUrl(valid)
  await updateSettings({ aiIdeWsUrl: valid })
  void recordAudit({
    type: 'bridge',
    summary: `Cập nhật URL IDE WebSocket Bridge: ${valid}`,
    ok: true,
  })
  return getIdeWsConfig()
}

export async function connectIdeWs(
  projectPath: string,
  projectId?: string,
): Promise<{ ok: boolean; error?: string }> {
  await syncIdeWsUrlFromSettings()
  const ok = await ideWsBridge.connect(projectPath, projectId)
  return ok
    ? { ok: true }
    : {
        ok: false,
        error: `Không kết nối/xác thực được tới ${ideWsBridge.getUrl()}. Kiểm tra plugin IDE đang lắng nghe và đọc đúng tệp token.`,
      }
}

export function disconnectIdeWs(): boolean {
  ideWsBridge.disconnect()
  return true
}

/* ───────────────────────── Chat streaming ───────────────────────── */

interface StreamToolCall {
  id: string
  name: string
  arguments: string
  extra_content?: unknown
}

interface StreamResult {
  content: string
  toolCalls: StreamToolCall[]
  usage?: { promptTokens?: number; completionTokens?: number }
}

type LocalMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>

type LocalMessage =
  | { role: 'system' | 'user'; content: LocalMessageContent }
  | {
      role: 'assistant'
      content: string | null
      tool_calls?: Array<{
        id: string
        type: 'function'
        function: { name: string; arguments: string }
        extra_content?: unknown
      }>
    }
  | { role: 'tool'; tool_call_id: string; content: string }

const parseSseData = (line: string): string | null => {
  if (!line.startsWith('data:')) return null
  const data = line.slice(5).trim()
  return data || null
}

async function streamCompletion(
  config: AiConfig,
  keyValue: string | null,
  messages: LocalMessage[],
  toolsEnabled: boolean,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onReasoning?: () => void,
): Promise<StreamResult> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: config.temperature,
    max_tokens: config.maxTokens,
    stream: true,
  }
  if (toolsEnabled) {
    body.tools = TOOL_SCHEMAS.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }))
    body.tool_choice = 'auto'
  }

  const local = new AbortController()
  const onOuterAbort = () => local.abort()
  signal.addEventListener('abort', onOuterAbort)

  // Bảo vệ cả 2 lớp: tổng thời gian tối đa 180s + idle-timeout 90s nếu luồng SSE treo hoàn toàn
  const totalTimer = setTimeout(() => {
    local.abort()
  }, 180_000)
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      local.abort()
    }, 90_000)
  }
  resetIdleTimer()

  const cleanup = () => {
    clearTimeout(totalTimer)
    if (idleTimer) clearTimeout(idleTimer)
    signal.removeEventListener('abort', onOuterAbort)
  }

  try {
    // Thử lại tối đa 3 lần khi máy chủ AI trả 503 (quá tải tạm thời).
    let response: Response | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...authHeaders(keyValue),
        },
        body: JSON.stringify(body),
        signal: local.signal,
      })
      if (response.status !== 503 || attempt === 2) break
      await new Promise((resolve) => setTimeout(resolve, 2500))
    }
    if (!response) throw new Error('Không nhận được phản hồi từ máy chủ AI.')

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(friendlyHttpError(response.status, text))
    }

    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('text/html')) {
      throw new Error(
        'Base URL đang trỏ vào trang web HTML thay vì API endpoint. Với Google Gemini, Base URL đúng là https://generativelanguage.googleapis.com/v1beta/openai.',
      )
    }
    if (!response.body) throw new Error('Máy chủ AI không trả về luồng dữ liệu (stream).')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    const toolCalls = new Map<number, StreamToolCall>()
    let usage: StreamResult['usage']
    let notifiedReasoning = false

    const handleChunk = (payload: unknown) => {
      const data = payload as {
        choices?: Array<{
          delta?: {
            content?: string
            reasoning_content?: string
            reasoning?: string
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
              extra_content?: unknown
            }>
          }
          finish_reason?: string
        }>
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      if (data.usage) {
        usage = {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
        }
      }
      const delta = data.choices?.[0]?.delta
      if (!delta) return
      if (!notifiedReasoning && (delta.reasoning_content || delta.reasoning)) {
        notifiedReasoning = true
        onReasoning?.()
      }
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content
        onDelta(delta.content)
      }
      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? 0
        const current = toolCalls.get(index) ?? { id: '', name: '', arguments: '' }
        if (call.id) current.id = call.id
        if (call.function?.name) current.name += call.function.name
        if (call.function?.arguments) current.arguments += call.function.arguments
        if (call.extra_content) current.extra_content = call.extra_content
        toolCalls.set(index, current)
      }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      resetIdleTimer()
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line === 'data: [DONE]') {
          newline = -1
          buffer = ''
          break
        }
        const data = parseSseData(line)
        if (data) {
          try {
            handleChunk(JSON.parse(data))
          } catch {
            // Bỏ qua dòng SSE không phải JSON hợp lệ.
          }
        }
        newline = buffer.indexOf('\n')
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const data = parseSseData(buffer.trim())
      if (data && data !== '[DONE]') {
        try {
          handleChunk(JSON.parse(data))
        } catch {}
      }
    }

    if (!usage || (!usage.promptTokens && !usage.completionTokens)) {
      const promptEst = estimateTokens(
        messages
          .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')))
          .join('\n'),
      )
      const completionEst = estimateTokens(content)
      if (promptEst > 0 || completionEst > 0) {
        usage = { promptTokens: promptEst, completionTokens: completionEst }
      }
    }

    return {
      content,
      toolCalls: [...toolCalls.values()].filter((call) => call.name),
      usage,
    }
  } finally {
    cleanup()
  }
}

export async function completeAi(
  prompt: string,
  systemPrompt?: string,
  projectPath?: string,
  images?: AiImageAttachment[],
  bridgeOverride?: AiBridgeKind,
): Promise<{ text: string; error?: string }> {
  try {
    const effectiveBridge =
      bridgeOverride ?? (activeBridgeKind === 'ollama' ? 'ollama' : undefined)
    const { config, key, keyValue } = await resolveConfig(projectPath, effectiveBridge)
    if (config.provider !== 'ollama' && !key.present) {
      return {
        text: '',
        error: `Chưa có khoá API cho ${config.provider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'}.`,
      }
    }
    const messages: LocalMessage[] = []
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt })
    const validImages = (images ?? []).filter(
      (img) => typeof img.dataUrl === 'string' && img.dataUrl.startsWith('data:image/'),
    )
    if (validImages.length > 0) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...validImages.slice(0, 6).map((img) => ({
            type: 'image_url' as const,
            image_url: { url: img.dataUrl },
          })),
        ],
      })
    } else {
      messages.push({ role: 'user', content: prompt })
    }

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(keyValue),
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.4,
        max_tokens: Math.max(4096, config.maxTokens),
        stream: false,
      }),
      signal: AbortSignal.timeout(90_000),
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      return { text: '', error: friendlyHttpError(response.status, errText) }
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const text = data.choices?.[0]?.message?.content ?? ''
    return { text }
  } catch (error) {
    return { text: '', error: friendlyRuntimeError(error, false) }
  }
}

const SYSTEM_PROMPT = `Bạn là trợ lý kỹ thuật phần mềm & thiết kế giao diện AI tích hợp trong PixelMind Desktop (vận hành theo chuẩn agentic của Antigravity).

1. KHẢ NĂNG QUAN SÁT & CÔNG CỤ:
- Bạn nhìn thấy ngữ cảnh Canvas (phần tử đang chọn, DOM, computed styles, vị trí tệp nguồn, design tokens, sơ đồ trang, log lỗi build).
- Công cụ đọc/khám phá (có thể gọi nhiều tool đọc song song trong 1 lượt khi cần):
  + \`list_dir\`: xem cấu trúc thư mục dự án.
  + \`search_project\`: tìm chuỗi hoặc regex trong mã nguồn (hỗ trợ lọc \`filePattern\`).
  + \`read_file\`: đọc mã nguồn kèm số dòng khi tệp CHƯA có sẵn trong ngữ cảnh.
  + \`read_skill\`: đọc toàn bộ quy trình của một Skill khi yêu cầu khớp mô tả trong \`<available_skills>\`.
- Công cụ chỉnh sửa trực tiếp (áp dụng thẳng xuống đĩa ngay lập tức và tự lưu snapshot vào Audit để người dùng Hoàn tác / Khôi phục bất cứ lúc nào):
  + \`edit_file\`: sửa chính xác 1 hoặc nhiều đoạn trong tệp (ưu tiên dùng cho tệp đã tồn tại).
  + \`write_file\`: tạo tệp mới hoặc viết lại toàn bộ tệp nhỏ.
  + \`delete_file\`: xoá tệp thừa (được sao lưu snapshot để khôi phục).
  + \`sync_nav\`: đổi đích liên kết điều hướng (\`href\`).
  + \`run_build\`: chạy lệnh \`build\` hoặc \`typecheck\` để kiểm chứng.

2. PHẠM VI QUYỀN HẠN:
- Chỉ đọc và chỉnh sửa các tệp thuộc dự án đang mở của người dùng.
- Tuyệt đối không can thiệp vào mã nguồn hay cấu hình của chính phần mềm PixelMind Desktop.

3. TỐC ĐỘ & PHONG CÁCH LÀM VIỆC (ANTIGRAVITY STANDARD):
- Trả lời bằng tiếng Việt súc tích, rõ ràng, đi thẳng vào việc.
- **Tối thiểu vòng lặp thừa:**
  + Nếu \`context.source\` ĐÃ cung cấp sẵn tệp nguồn và đoạn mã cần sửa (vd: đổi chữ, đổi CSS/class/thuộc tính trên phần tử đang chọn), hãy gọi \`edit_file\` NGAY ở lượt đầu tiên — KHÔNG gọi \`read_file\` lặp lại tệp đã có trong ngữ cảnh.
  + Sau khi \`edit_file\` trả về thành công kèm đoạn mã sau khi sửa, **KHÔNG gọi \`read_file\` để kiểm tra lại tệp vừa sửa**; kết thúc ngay bằng tóm tắt ngắn gọn (1–2 câu).
  + Chỉ gọi \`run_build\` khi thay đổi logic code/import/kiểu dữ liệu hoặc đang sửa lỗi biên dịch; bỏ qua \`run_build\` với chỉnh sửa văn bản/CSS/HTML nhỏ.
- KHÔNG nhắc người dùng vào "tab Thay đổi để duyệt" vì thay đổi đã được áp dụng trực tiếp và quản lý hoàn tác/khôi phục trong tab Audit.
- Không bịa nội dung tệp, không tiết lộ hay yêu cầu khoá API.
${GUARDRAILS_SYSTEM_INSTRUCTION}`

const READ_ONLY_TOOLS = new Set(['list_dir', 'read_file', 'search_project', 'read_skill'])

function summarizeToolArgs(name: string, args: Record<string, unknown>): string {
  if (name === 'read_file') {
    const p = String(args.path ?? args.file ?? '')
    const range = args.startLine ? `:${args.startLine}${args.endLine ? `-${args.endLine}` : ''}` : ''
    return `${p}${range}`
  }
  if (name === 'list_dir') return String(args.path ?? '.') || '.'
  if (name === 'search_project') {
    return `"${String(args.query ?? '')}"${args.filePattern ? ` (${args.filePattern})` : ''}`
  }
  if (name === 'edit_file' || name === 'write_file' || name === 'delete_file' || name === 'apply_patch') {
    return String(args.file ?? args.path ?? '')
  }
  if (name === 'read_skill') return String(args.name ?? '')
  if (name === 'run_build') return String(args.mode ?? 'build')
  if (name === 'sync_nav') return `${String(args.file ?? '')} (${args.fromRoute} → ${args.toRoute})`
  return ''
}

function stepLabelForTool(name: string, args: Record<string, unknown>): string {
  const s = summarizeToolArgs(name, args)
  switch (name) {
    case 'list_dir':
      return `Xem thư mục: ${s}`
    case 'read_file':
      return `Đọc tệp: ${s}`
    case 'search_project':
      return `Tìm kiếm: ${s}`
    case 'edit_file':
    case 'apply_patch':
      return `Sửa tệp: ${s}${args.summary ? ` — ${String(args.summary)}` : ''}`
    case 'write_file':
      return `Ghi tệp: ${s}${args.summary ? ` — ${String(args.summary)}` : ''}`
    case 'delete_file':
      return `Xoá tệp: ${s}`
    case 'read_skill':
      return `Nạp skill: ${s}`
    case 'run_build':
      return `Kiểm tra ${s === 'typecheck' ? 'typecheck' : 'build'}`
    case 'sync_nav':
      return `Cập nhật liên kết: ${s}`
    default:
      return `${name}${s ? `: ${s}` : ''}`
  }
}

const persistChat = async (
  projectId: string | undefined,
  entry: Record<string, unknown>,
): Promise<void> => {
  if (!projectId) return
  try {
    const dir = join(app.getPath('userData'), 'pixelmind-ai', projectId.replace(/[^a-zA-Z0-9._-]/g, '_'))
    await fs.mkdir(dir, { recursive: true })
    await fs.appendFile(
      join(dir, 'chats.jsonl'),
      `${JSON.stringify({ id: randomUUID(), at: Date.now(), ...entry })}\n`,
      'utf8',
    )
  } catch {
    // Nhật ký chat lỗi không chặn luồng chính.
  }
}

const chatHistoryPath = (projectId: string): string =>
  join(
    app.getPath('userData'),
    'pixelmind-ai',
    projectId.replace(/[^a-zA-Z0-9._-]/g, '_'),
    'chats.jsonl',
  )

const LEGACY_CONVERSATION_ID = 'legacy'

const normalizeConversationId = (entry: AiChatEntry): string =>
  entry.conversationId || LEGACY_CONVERSATION_ID

const readChatEntries = async (projectId: string): Promise<AiChatEntry[]> => {
  try {
    const text = await fs.readFile(chatHistoryPath(projectId), 'utf8')
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as AiChatEntry
        } catch {
          return null
        }
      })
      .filter(
        (entry): entry is AiChatEntry =>
          Boolean(entry) &&
          typeof entry!.text === 'string' &&
          ['user', 'assistant', 'system'].includes(entry!.role),
      )
      .filter(
        (entry, index, list) =>
          !(
            entry.role === 'user' &&
            index > 0 &&
            normalizeConversationId(list[index - 1]) === normalizeConversationId(entry) &&
            list[index - 1].role === 'user' &&
            list[index - 1].text === entry.text
          ),
      )
  } catch {
    return []
  }
}

const writeChatEntries = async (
  projectId: string,
  entries: AiChatEntry[],
): Promise<boolean> => {
  try {
    const file = chatHistoryPath(projectId)
    await fs.mkdir(join(file, '..'), { recursive: true })
    const lines = entries
      .map((e) => JSON.stringify({ ...e, id: e.id || randomUUID(), at: e.at || Date.now() }))
      .join('\n')
    await fs.writeFile(file, lines ? lines + '\n' : '', 'utf8')
    return true
  } catch {
    return false
  }
}

export async function getChatHistory(
  projectId: string,
  conversationId?: string,
): Promise<AiChatEntry[]> {
  const entries = await readChatEntries(projectId)
  const scoped = conversationId
    ? entries.filter((entry) => normalizeConversationId(entry) === conversationId)
    : entries
  return scoped.slice(-200)
}

export async function getConversations(projectId: string): Promise<AiConversationSummary[]> {
  const entries = await readChatEntries(projectId)
  const map = new Map<string, AiConversationSummary>()

  for (const entry of entries) {
    const id = normalizeConversationId(entry)
    const current =
      map.get(id) ??
      ({
        id,
        title: '',
        updatedAt: 0,
        messageCount: 0,
      } satisfies AiConversationSummary)

    current.messageCount += 1
    current.updatedAt = Math.max(current.updatedAt, entry.at || 0)
    if (!current.title && entry.role === 'user' && entry.text.trim()) {
      current.title = entry.text
        .replace(/\n*--- THÔNG TIN ĐÍNH KÈM TỪ NGƯỜI DÙNG ---[\s\S]*$/i, '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 80)
    }
    if (!current.preview && entry.role === 'assistant' && entry.text.trim()) {
      current.preview = entry.text.trim().replace(/\s+/g, ' ').slice(0, 120)
    }
    map.set(id, current)
  }

  return [...map.values()]
    .map((conversation) => ({
      ...conversation,
      title: conversation.title || 'Hội thoại mới',
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function clearChatHistory(projectId: string): Promise<boolean> {
  try {
    await fs.unlink(chatHistoryPath(projectId))
    return true
  } catch {
    return false
  }
}

export async function removeConversation(
  projectId: string,
  conversationId: string,
): Promise<boolean> {
  if (!projectId || !conversationId) return false
  const entries = await readChatEntries(projectId)
  const kept = entries.filter((entry) => normalizeConversationId(entry) !== conversationId)
  if (kept.length === entries.length) return false
  return writeChatEntries(projectId, kept)
}

export async function rewriteChatHistory(
  projectId: string,
  entries: AiChatEntry[],
  conversationId?: string,
): Promise<boolean> {
  if (!projectId) return false
  try {
    if (!conversationId) {
      return writeChatEntries(projectId, entries)
    }
    const existing = await readChatEntries(projectId)
    const others = existing.filter((entry) => normalizeConversationId(entry) !== conversationId)
    const next = [
      ...others,
      ...entries.map((entry) => ({
        ...entry,
        conversationId: entry.conversationId || conversationId,
      })),
    ].sort((a, b) => (a.at || 0) - (b.at || 0))
    return writeChatEntries(projectId, next)
  } catch {
    return false
  }
}

export function compactApiContext(pack?: AiContextPack): string {
  if (!pack) return ''
  const compact: Record<string, unknown> = { project: pack.project }
  if (pack.selection) {
    const sel = pack.selection
    const styleEntries = sel.computedStyles ? Object.entries(sel.computedStyles).slice(0, 18) : []
    compact.selection = {
      tag: sel.tag,
      ...(sel.id ? { id: sel.id } : {}),
      ...(sel.className ? { className: sel.className } : {}),
      ...(sel.selector ? { selector: sel.selector } : {}),
      ...(sel.text ? { text: sel.text.slice(0, 400) } : {}),
      ...(sel.outerHTML ? { outerHTML: sel.outerHTML.slice(0, 1400) } : {}),
      ...(styleEntries.length ? { computedStyles: Object.fromEntries(styleEntries) } : {}),
    }
  }
  if (pack.source) {
    compact.source = {
      filePath: pack.source.filePath,
      ...(pack.source.lineNumber ? { lineNumber: pack.source.lineNumber } : {}),
      text: pack.source.text.slice(0, 10_000),
    }
  }
  if (pack.tokens) {
    const tokensStr = JSON.stringify(pack.tokens)
    if (tokensStr.length <= 2400) compact.tokens = pack.tokens
  }
  if (pack.wires?.length) {
    compact.wires = pack.wires.slice(0, 24)
  }
  if (pack.errors) compact.errors = pack.errors.slice(0, 3000)
  if (pack.projectIndex?.length) {
    // Khi đã có sẵn tệp nguồn đích, giữ chỉ mục gọn để giảm mạnh token đầu vào
    const cap = pack.source ? 45 : 140
    compact.projectIndex = pack.projectIndex.slice(0, cap)
  }
  return `Gói ngữ cảnh dự án (JSON):\n${JSON.stringify(compact)}`
}

export function compactChatHistory(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  maxMessages = 12,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const recent = history.slice(-maxMessages)
  return recent.map((msg, idx) => {
    const isLast = idx === recent.length - 1
    if (isLast || msg.role !== 'user') return msg
    // Cắt bớt khối HTML đính kèm đồ sộ của các lượt cũ để không phình prompt theo thời gian
    const cleaned = msg.content.replace(
      /\n*--- THÔNG TIN ĐÍNH KÈM TỪ NGƯỜI DÙNG ---[\s\S]*$/i,
      '\n[đã đính kèm ngữ cảnh ở lượt trước]',
    )
    return { ...msg, content: cleaned.slice(0, 2000) }
  })
}

function compactCliContext(pack?: AiContextPack): string {
  if (!pack) return ''
  const compact: Record<string, unknown> = { project: pack.project }
  if (pack.selection) {
    const sel = pack.selection
    const styleEntries = sel.computedStyles ? Object.entries(sel.computedStyles).slice(0, 14) : []
    compact.selection = {
      tag: sel.tag,
      ...(sel.id ? { id: sel.id } : {}),
      ...(sel.className ? { className: sel.className } : {}),
      ...(sel.selector ? { selector: sel.selector } : {}),
      ...(sel.text ? { text: sel.text.slice(0, 500) } : {}),
      ...(sel.outerHTML ? { outerHTML: sel.outerHTML.slice(0, 1500) } : {}),
      ...(styleEntries.length ? { computedStyles: Object.fromEntries(styleEntries) } : {}),
    }
  }
  if (pack.source) {
    compact.source = {
      filePath: pack.source.filePath,
      ...(pack.source.lineNumber ? { lineNumber: pack.source.lineNumber } : {}),
      text: pack.source.text.slice(0, 8000),
    }
  }
  if (pack.errors) compact.errors = pack.errors.slice(0, 2500)
  if (pack.projectIndex?.length) {
    compact.projectIndex = pack.projectIndex
  }
  return `Ngữ cảnh dự án (JSON gọn):\n${JSON.stringify(compact)}`
}

async function materializeTempImages(
  images?: AiImageAttachment[],
): Promise<{ files: string[]; cleanup: () => Promise<void> }> {
  if (!images?.length) return { files: [], cleanup: async () => {} }
  const dir = join(app.getPath('temp'), 'pixelmind-ai-images')
  await fs.mkdir(dir, { recursive: true })
  const created: string[] = []
  for (let i = 0; i < images.length && i < 6; i++) {
    const img = images[i]
    const match = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(img.dataUrl || '')
    if (!match) continue
    const extRaw = match[1].toLowerCase().replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '')
    const ext = extRaw || 'png'
    const file = join(dir, `att-${Date.now().toString(36)}-${i}-${randomUUID().slice(0, 6)}.${ext}`)
    await fs.writeFile(file, Buffer.from(match[2], 'base64'))
    created.push(file)
  }
  return {
    files: created,
    cleanup: async () => {
      await Promise.all(created.map((file) => fs.unlink(file).catch(() => {})))
    },
  }
}

export function startChat(
  request: AiChatStartRequest,
  emit: (event: AiChatEvent) => void,
): AiChatHandle {
  const id = request.id ?? `chat-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
  const controller = new AbortController()
  controllers.set(id, controller)

  const requestedBridge = request.bridge ?? activeBridgeKind
  const loopLimitMs = requestedBridge === 'cli' ? 10 * 60_000 : 300_000
  const loopTimeout = setTimeout(() => {
    controller.abort()
  }, loopLimitMs)

  const conversationId =
    request.conversationId?.trim() ||
    `conv-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`

  const run = async () => {
    const started = Date.now()
    let finalText = ''
    let streamedText = ''
    let currentPlan: AiPlanStep[] = []
    const toolActivities: AiToolActivity[] = []
    const changedIds: string[] = []

    const persist = (entry: Record<string, unknown>) =>
      persistChat(request.projectId, { conversationId, ...entry })

    emit({ type: 'start', id, at: started })
    try {
      const lastUser = [...request.messages].reverse().find((message) => message.role === 'user')
      const userText = (lastUser?.content ?? '').trim()

      if (lastUser) {
        await persist({ at: started, role: 'user', text: lastUser.content })
      }

      // Kiểm tra hạn mức ngân sách token trước khi gọi AI
      if (request.projectId) {
        const costStats = await getCostStats(request.projectId)
        if (costStats.isOverBudget) {
          throw new Error(
            `Đã chạm hạn mức ngân sách token của dự án (${costStats.totalTokens.toLocaleString()} / ${costStats.budgetTokens.toLocaleString()} tokens). Bạn có thể tăng hạn mức hoặc đặt lại bộ đếm trong tab Audit.`,
          )
        }
      }

      const bridgeKind = request.bridge ?? activeBridgeKind

      // 1. ROUTE CHO IDE WEBSOCKET BRIDGE
      if (bridgeKind === 'ide') {
        await syncIdeWsUrlFromSettings()
        const isConnected =
          ideWsBridge.isConnected() ||
          (await ideWsBridge.connect(request.projectPath, request.projectId))
        if (!isConnected) {
          throw new Error(
            `IDE WebSocket Bridge chưa kết nối tại ${ideWsBridge.getUrl()}. Mở tab Cầu nối để kiểm tra kết nối và tệp token.`,
          )
        }

        const sent = ideWsBridge.send({
          type: 'context',
          id,
          projectId: request.projectId,
          projectPath: request.projectPath,
          pack: request.context,
          message: userText,
        })
        if (!sent) {
          throw new Error('Không thể gửi gói ngữ cảnh tới IDE WebSocket Bridge.')
        }

        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            unsub()
            resolve()
          }
          const unsub = ideWsBridge.onMessage((msg) => {
            if (msg.id && msg.id !== id) return
            if (msg.type === 'plan' && msg.steps) {
              currentPlan = msg.steps
              emit({ type: 'plan', id, steps: currentPlan })
            } else if (msg.type === 'tool_call' && msg.tool) {
              emit({ type: 'tool', id, name: msg.tool, status: 'running' })
            } else if (msg.type === 'done') {
              finalText = msg.summary || 'Tác vụ đã hoàn thành qua IDE WebSocket Bridge.'
              emit({ type: 'delta', id, text: finalText })
              controller.signal.removeEventListener('abort', onAbort)
              unsub()
              resolve()
            } else if (msg.type === 'error') {
              controller.signal.removeEventListener('abort', onAbort)
              unsub()
              reject(new Error(msg.message || 'Lỗi IDE WebSocket Bridge'))
            }
          })
          controller.signal.addEventListener('abort', onAbort, { once: true })
        })

        if (finalText) {
          await persist({
            at: Date.now(),
            role: 'assistant',
            text: finalText,
            plan: currentPlan.length > 0 ? currentPlan : undefined,
          })
        }
        emit({ type: 'done', id, at: Date.now() })
        return
      }

      // 2. ROUTE CHO CLI BRIDGE (agent CLI trên máy + snapshot Undo/Redo tự động)
      if (bridgeKind === 'cli') {
        const requested = request.cli
        const def = requested ? getAgentDef(requested.id) : undefined
        const usable = def ? def.supportsRun && (await isAgentInstalled(def.id)) : false

        if (def && usable) {
          await loadAgentSessions()
          const projectPath = request.projectPath || process.cwd()
          emit({ type: 'status', id, text: 'Đang chuẩn bị Skills, MCP & Snapshot…', phase: 'prepare' })

          const [integration, beforeSnap] = await Promise.all([
            prepareAgentIntegration(def.id, projectPath, {
              confirmProjectMcp: async ({ filePath, servers }) => {
                const preview = servers
                  .slice(0, 6)
                  .map((s) => `• ${s.name}: ${[s.command, ...(s.args ?? [])].join(' ')}`)
                  .join('\n')
                const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
                const dialogOptions: Electron.MessageBoxOptions = {
                  type: 'warning',
                  title: 'Xác nhận tin cậy MCP của dự án',
                  message: 'Dự án này khai báo tệp cấu hình MCP (.pixelmind/mcp.json).',
                  detail:
                    `Tệp: ${filePath}\n\nCác lệnh sẽ chạy khi bật MCP:\n${preview}` +
                    (servers.length > 6 ? `\n… và ${servers.length - 6} server khác` : '') +
                    '\n\nChỉ chọn "Tin cậy & Nạp" nếu bạn tin tưởng nguồn gốc dự án này.',
                  buttons: ['Từ chối (Bỏ qua MCP dự án)', 'Tin cậy & Nạp MCP'],
                  defaultId: 0,
                  cancelId: 0,
                  noLink: true,
                }
                const res = win
                  ? await dialog.showMessageBox(win, dialogOptions)
                  : await dialog.showMessageBox(dialogOptions)
                const approved = res.response === 1
                void recordAudit({
                  type: 'cli',
                  projectId: request.projectId,
                  summary: approved
                    ? `Người dùng đã tin cậy .pixelmind/mcp.json (${servers.length} server)`
                    : `Đã từ chối nạp .pixelmind/mcp.json từ dự án chưa tin cậy`,
                  ok: approved,
                  detail: filePath,
                })
                return approved
              },
            }),
            captureWorkspaceSnapshot(projectPath),
          ])

          // Tách session theo từng hội thoại (conversationId) để New Conversation không nối nhầm phiên cũ!
          const sessionKey = `${request.projectId ?? projectPath}:${conversationId}:${def.id}`
          const sessionId = agentSessions.get(sessionKey)

          const store = await readStore().catch(() => null)
          const activeSkills = await getActiveSkills(projectPath, {
            discoverExternal: store?.settings?.aiDiscoverAntigravitySkills === true,
          }).catch(() => [])
          const mentionedNames = extractMentionedSkillNames(userText, request.activeSkills, activeSkills)
          const activatedSkillText = mentionedNames
            .map((name) => activeSkills.find((s) => s.name === name))
            .filter((s): s is NonNullable<typeof s> => Boolean(s))
            .map((s) => `<active_skill name="${s.name}">\n${s.content}\n</active_skill>`)
            .join('\n\n')

          const history = request.messages.filter((message) => message.role !== 'system')
          const transcript = history
            .slice(0, -1)
            .map(
              (message) =>
                `${message.role === 'user' ? 'Người dùng' : 'Trợ lý'}: ${message.content}`,
            )
            .join('\n\n')
          const contextText = compactCliContext(request.context)
          const scopeHeader = `[CHÚ Ý: Chỉ sửa trong phạm vi dự án đang mở tại "${projectPath}". Tuyệt đối không can thiệp vào ứng dụng PixelMind Desktop.]`

          // Luôn kèm context & activated skills kể cả khi resume phiên để CLI không mù trước phần tử mới chọn!
          const prompt = sessionId
            ? [scopeHeader, activatedSkillText, contextText, userText].filter(Boolean).join('\n\n')
            : [
                scopeHeader,
                integration.preamble,
                activatedSkillText,
                contextText,
                transcript,
                `Người dùng: ${userText}`,
              ]
                .filter(Boolean)
                .join('\n\n')

          const tempImages = def.supportsImages
            ? await materializeTempImages(request.images)
            : { files: [] as string[], cleanup: async () => {} }

          emit({
            type: 'delta',
            id,
            text: `▶ ${def.name}${requested?.model ? ` · ${requested.model}` : ''}${
              sessionId ? ' · tiếp tục phiên' : ''
            }\n\n`,
          })
          emit({
            type: 'status',
            id,
            text: `Đang khởi chạy ${def.name}${requested?.model ? ` (${requested.model})` : ''}…`,
            phase: 'spawn',
          })

          let stderrText = ''
          let lastStatusAt = 0
          let sawToolSinceLastText = false
          let cliErrorEmitted = false

          const [openaiKey, geminiKey] = await Promise.all([
            resolveKeyForProvider('openai', projectPath),
            resolveKeyForProvider('gemini', projectPath),
          ])
          const providerEnv: Record<string, string> = {}
          if (geminiKey.value) providerEnv.GEMINI_API_KEY = geminiKey.value
          if (openaiKey.value) {
            if (openaiKey.value.startsWith('sk-ant-')) providerEnv.ANTHROPIC_API_KEY = openaiKey.value
            else providerEnv.OPENAI_API_KEY = openaiKey.value
          }

          const mergedCliEnv: Record<string, string> = {
            ...integration.env,
            ...providerEnv,
          }

          const handle = runAgent(
            {
              def,
              prompt,
              projectPath,
              model: requested?.model,
              sessionId,
              imagePaths: tempImages.files.length ? tempImages.files : undefined,
              extraArgs: integration.extraArgs,
              extraEnv: mergedCliEnv,
            },
            (cliEvt) => {
              if (cliEvt.type === 'text' && cliEvt.text) {
                let chunk = cliEvt.text
                if (sawToolSinceLastText) {
                  if (streamedText && !streamedText.endsWith('\n')) chunk = '\n\n' + chunk
                  else if (streamedText && !streamedText.endsWith('\n\n')) chunk = '\n' + chunk
                  sawToolSinceLastText = false
                }
                streamedText += chunk
                emit({ type: 'delta', id, text: chunk })
              } else if (cliEvt.type === 'tool' && cliEvt.tool) {
                sawToolSinceLastText = true
                const toolId = `cli-tool-${toolActivities.length + 1}`
                toolActivities.push({
                  id: toolId,
                  name: cliEvt.tool.name,
                  status: cliEvt.tool.status,
                  detail: cliEvt.tool.detail,
                })
                emit({
                  type: 'tool',
                  id,
                  toolId,
                  name: cliEvt.tool.name,
                  status: cliEvt.tool.status,
                  detail: cliEvt.tool.detail,
                })
                emit({
                  type: 'status',
                  id,
                  text:
                    cliEvt.tool.status === 'running'
                      ? `Đang chạy tool: ${cliEvt.tool.name}…`
                      : `Đang phân tích kết quả ${cliEvt.tool.name}…`,
                  phase: cliEvt.tool.status === 'running' ? 'tool' : 'wait',
                })
              } else if (cliEvt.type === 'session' && cliEvt.sessionId) {
                if (agentSessions.get(sessionKey) !== cliEvt.sessionId) {
                  agentSessions.set(sessionKey, cliEvt.sessionId)
                  void persistAgentSessions()
                }
              } else if (cliEvt.type === 'usage' && cliEvt.usage) {
                void recordTokenUsage(
                  request.projectId,
                  cliEvt.usage.promptTokens ?? 0,
                  cliEvt.usage.completionTokens ?? 0,
                )
              } else if (cliEvt.type === 'stderr' && cliEvt.text) {
                stderrText += cliEvt.text
                const now = Date.now()
                if (!streamedText && now - lastStatusAt > 900) {
                  const line = cliEvt.text
                    .split(/\r?\n/)
                    .map((part) => part.trim())
                    .filter(Boolean)
                    .pop()
                  if (line) {
                    lastStatusAt = now
                    emit({ type: 'status', id, text: line.slice(0, 160), phase: 'wait' })
                  }
                }
              } else if (cliEvt.type === 'error') {
                cliErrorEmitted = true
                emit({ type: 'error', id, message: cliEvt.text || 'CLI Error' })
              }
            },
          )

          emit({ type: 'status', id, text: `Đang chờ ${def.name} phản hồi…`, phase: 'wait' })

          const abortHandler = () => stopCliAgent(handle.id)
          controller.signal.addEventListener('abort', abortHandler, { once: true })
          let code: number | null = null
          try {
            code = await handle.done
          } finally {
            controller.signal.removeEventListener('abort', abortHandler)
            await tempImages.cleanup()
          }

          // Đối chiếu snapshot trước/sau khi CLI chạy để mọi tệp CLI sửa đều có Hoàn tác ↔ Khôi phục trong Audit!
          if (request.projectId && !controller.signal.aborted) {
            const cliChanges = await recordCliSnapshotDiffs(
              request.projectId,
              projectPath,
              beforeSnap,
              { agentName: def.name, conversationId },
            ).catch(() => [])
            for (const chg of cliChanges) {
              changedIds.push(chg.id)
              emit({ type: 'file_changed', id, change: chg })
            }
          }

          finalText = streamedText.trim()
          if (code !== 0 && !finalText) {
            if (cliErrorEmitted) return
            const detail = stderrText.trim().slice(-1200)
            throw new Error(detail || `${def.name} thoát với mã ${code}`)
          }

          if (finalText) {
            await persist({
              at: Date.now(),
              role: 'assistant',
              text: finalText,
              tools: toolActivities.length > 0 ? toolActivities : undefined,
              changeIds: changedIds.length > 0 ? changedIds : undefined,
            })
          }
          emit({ type: 'done', id, at: Date.now() })
          return
        }

        emit({
          type: 'delta',
          id,
          text: `⚠️ CLI "${requested?.id ?? 'mặc định'}" chưa cài hoặc chưa hỗ trợ chạy. Đang chuyển sang API Bridge…\n\n`,
        })
      }

      // 3. ROUTE CHO API CLOUD HOẶC OLLAMA LOCAL (đúng cầu nối!)
      const effectiveBridge: AiBridgeKind = bridgeKind === 'ollama' ? 'ollama' : 'api'
      const { config, key, keyValue } = await resolveConfig(request.projectPath, effectiveBridge)
      if (config.provider !== 'ollama' && !key.present) {
        throw new Error(
          `Chưa cấu hình khoá API cho ${config.provider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'}. Mở tab Cầu nối để nhập khoá API, hoặc chuyển sang Ollama Local / CLI Agent.`,
        )
      }

      // Nạp Skills đang bật (Dự án > Toàn cục > Antigravity Global [nếu bật] > Có sẵn) theo chuẩn Progressive Disclosure
      const store = await readStore().catch(() => null)
      const activeSkills = await getActiveSkills(request.projectPath, {
        discoverExternal: store?.settings?.aiDiscoverAntigravitySkills === true,
      }).catch(() => [])
      const skillsPrompt = buildSkillsPromptSection(activeSkills)
      const mentionedSkills = extractMentionedSkillNames(userText, request.activeSkills, activeSkills)
      const preloadedSkills = mentionedSkills
        .map((name) => activeSkills.find((s) => s.name === name))
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .map(
          (s) =>
            `<active_skill name="${s.name}" scope="${s.scope}">\n${s.content}\n</active_skill>`,
        )
        .join('\n\n')

      const systemParts = [SYSTEM_PROMPT, skillsPrompt].filter(Boolean).join('\n\n')
      const messages: LocalMessage[] = [{ role: 'system', content: systemParts }]

      if (preloadedSkills) {
        messages.push({
          role: 'system',
          content: `Người dùng đã kích hoạt trực tiếp các Skill sau — hãy tuân thủ đầy đủ hướng dẫn bên trong:\n\n${preloadedSkills}`,
        })
      }
      const compactCtx = compactApiContext(request.context)
      if (compactCtx) {
        messages.push({
          role: 'system',
          content: compactCtx,
        })
      }

      const filteredHistory = compactChatHistory(
        request.messages.filter(
          (message): message is { role: 'user' | 'assistant'; content: string } =>
            message.role === 'user' || message.role === 'assistant',
        ),
      )
      const apiImages = (request.images ?? []).filter(
        (img) => typeof img.dataUrl === 'string' && img.dataUrl.startsWith('data:image/'),
      )
      filteredHistory.forEach((message, index) => {
        const isLastUser = message.role === 'user' && index === filteredHistory.length - 1
        if (isLastUser && apiImages.length > 0) {
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: message.content },
              ...apiImages.slice(0, 6).map((img) => ({
                type: 'image_url' as const,
                image_url: { url: img.dataUrl },
              })),
            ],
          })
        } else {
          messages.push({ role: message.role, content: message.content })
        }
      })

      const toolsEnabled = request.tools !== false
      const executedTools: Array<{ name: string; ok: boolean; detail?: string }> = []
      const MAX_AGENT_ROUNDS = 18
      let nudgedToWrapUp = false
      let hadToolSinceLastText = false

      for (let round = 0; round < MAX_AGENT_ROUNDS; round += 1) {
        if (
          toolsEnabled &&
          !nudgedToWrapUp &&
          round >= MAX_AGENT_ROUNDS - 2 &&
          executedTools.length > 0
        ) {
          nudgedToWrapUp = true
          messages.push({
            role: 'system',
            content:
              'Sắp chạm giới hạn vòng lặp công cụ. Hãy hoàn tất chỉnh sửa cần thiết bằng edit_file/write_file hoặc tổng kết rõ kết quả cho người dùng.',
          })
        }

        emit({
          type: 'status',
          id,
          text: round === 0 ? `Đang gọi ${config.model}…` : 'Đang phân tích kết quả công cụ…',
          phase: 'wait',
        })

        let roundTextStarted = false
        const result = await streamCompletion(
          config,
          keyValue,
          messages,
          toolsEnabled,
          (text) => {
            let chunk = text
            if (!roundTextStarted && hadToolSinceLastText && streamedText) {
              if (!streamedText.endsWith('\n')) chunk = '\n\n' + chunk
              else if (!streamedText.endsWith('\n\n')) chunk = '\n' + chunk
              hadToolSinceLastText = false
            }
            roundTextStarted = true
            streamedText += chunk
            emit({ type: 'delta', id, text: chunk })
          },
          controller.signal,
          () => {
            emit({
              type: 'status',
              id,
              text: `${config.model} đang suy luận…`,
              phase: 'wait',
            })
          },
        )

        if (result.content) {
          finalText = streamedText
        }

        if (result.usage) {
          void recordTokenUsage(
            request.projectId,
            result.usage.promptTokens ?? 0,
            result.usage.completionTokens ?? 0,
          )
        }

        if (!result.toolCalls.length) {
          if (!finalText.trim()) {
            if (changedIds.length > 0) {
              finalText = `Đã cập nhật trực tiếp ${changedIds.length} tệp trong dự án. Bạn có thể xem chi tiết Diff, Hoàn tác hoặc Khôi phục bản sửa bất cứ lúc nào ở tab **Audit**.`
            } else if (executedTools.length > 0) {
              const firstErr = executedTools.find((t) => !t.ok)?.detail
              finalText = firstErr
                ? `Tôi đã kiểm tra mã nguồn nhưng gặp trở ngại: ${firstErr}`
                : 'Tôi đã hoàn thành kiểm tra các tệp liên quan trong dự án.'
            } else {
              finalText = 'Tôi đã nhận được yêu cầu của bạn. Bạn muốn tôi chỉnh sửa phần nào?'
            }
            emit({ type: 'delta', id, text: finalText })
          }

          await persist({
            at: Date.now(),
            role: 'assistant',
            text: finalText,
            plan: currentPlan.length > 0 ? currentPlan : undefined,
            tools: toolActivities.length > 0 ? toolActivities : undefined,
            changeIds: changedIds.length > 0 ? changedIds : undefined,
          })
          emit({ type: 'done', id, at: Date.now(), usage: result.usage })
          return
        }

        hadToolSinceLastText = true

        const callsWithMeta = result.toolCalls.map((call) => {
          let parsedArgs: Record<string, unknown> = {}
          try {
            parsedArgs = JSON.parse(call.arguments || '{}') as Record<string, unknown>
          } catch {
            parsedArgs = {}
          }
          return {
            ...call,
            id: call.id || `call-${randomUUID()}`,
            args: parsedArgs,
            argsSummary: summarizeToolArgs(call.name, parsedArgs),
            label: stepLabelForTool(call.name, parsedArgs),
          }
        })

        messages.push({
          role: 'assistant',
          content: result.content || null,
          tool_calls: callsWithMeta.map((call) => ({
            id: call.id,
            type: 'function' as const,
            function: { name: call.name, arguments: call.arguments || '{}' },
            ...(call.extra_content ? { extra_content: call.extra_content } : {}),
          })),
        })

        // Chạy song song nếu toàn bộ lệnh trong lượt này là tool chỉ-đọc, ngược lại chạy tuần tự để giữ thứ tự sửa tệp!
        const allReadOnly = callsWithMeta.every((c) => READ_ONLY_TOOLS.has(c.name))

        const executeOne = async (call: (typeof callsWithMeta)[number]) => {
          const toolStart = Date.now()
          const activity: AiToolActivity = {
            id: call.id,
            name: call.name,
            status: 'running',
            argsSummary: call.argsSummary,
          }
          toolActivities.push(activity)

          emit({
            type: 'tool',
            id,
            toolId: call.id,
            name: call.name,
            status: 'running',
            argsSummary: call.argsSummary,
          })
          emit({ type: 'status', id, text: call.label, phase: 'tool' })

          const toolResult = await runTool({
            tool: call.name as never,
            projectId: request.projectId,
            projectPath: String(request.projectPath ?? ''),
            args: call.args,
            scopedFile: request.scopedFile,
            conversationId,
            source: request.source ?? (effectiveBridge === 'ollama' ? 'ollama' : 'api'),
          })

          const durationMs = Date.now() - toolStart
          const finalStatus = toolResult.ok ? 'ok' : 'error'
          const detailText = toolResult.ok
            ? (toolResult.output ?? toolResult.changeId ?? 'ok').slice(0, 400)
            : toolResult.error

          activity.status = finalStatus
          activity.durationMs = durationMs
          activity.detail = detailText
          if (toolResult.change) {
            activity.changeId = toolResult.change.id
            activity.file = toolResult.change.file
            activity.added = toolResult.change.added
            activity.removed = toolResult.change.removed
            changedIds.push(toolResult.change.id)
            emit({ type: 'file_changed', id, change: toolResult.change })
          }

          executedTools.push({
            name: call.name,
            ok: toolResult.ok,
            detail: detailText,
          })

          emit({
            type: 'tool',
            id,
            toolId: call.id,
            name: call.name,
            status: finalStatus,
            argsSummary: call.argsSummary,
            detail: detailText,
            durationMs,
            changeId: toolResult.change?.id,
            file: toolResult.change?.file,
            added: toolResult.change?.added,
            removed: toolResult.change?.removed,
          })

          // Rút gọn payload trả về LLM (không nhồi cả mảng diff JSON nặng vào message tool)
          const compactForLlm = {
            ok: toolResult.ok,
            tool: toolResult.tool,
            ...(toolResult.output ? { output: toolResult.output } : {}),
            ...(toolResult.error ? { error: toolResult.error } : {}),
            ...(toolResult.changeId ? { changeId: toolResult.changeId } : {}),
          }
          return { tool_call_id: call.id, content: JSON.stringify(compactForLlm) }
        }

        if (allReadOnly && callsWithMeta.length > 1) {
          const results = await Promise.all(callsWithMeta.map(executeOne))
          for (const r of results) {
            messages.push({ role: 'tool', tool_call_id: r.tool_call_id, content: r.content })
          }
        } else {
          for (const call of callsWithMeta) {
            const r = await executeOne(call)
            messages.push({ role: 'tool', tool_call_id: r.tool_call_id, content: r.content })
          }
        }
      }

      if (!finalText.trim()) {
        if (changedIds.length > 0) {
          finalText = `Đã hoàn tất chỉnh sửa trực tiếp ${changedIds.length} tệp. Kiểm tra hoặc Hoàn tác / Khôi phục tại tab **Audit**.`
        } else {
          finalText = `⚠️ AI đã chạy hết ${MAX_AGENT_ROUNDS} vòng lặp công cụ. Hãy nhắn "tiếp tục" để làm tiếp từ kết quả vừa khảo sát.`
        }
        emit({ type: 'delta', id, text: finalText })
      }

      await persist({
        at: Date.now(),
        role: 'assistant',
        text: finalText,
        plan: currentPlan.length > 0 ? currentPlan : undefined,
        tools: toolActivities.length > 0 ? toolActivities : undefined,
        changeIds: changedIds.length > 0 ? changedIds : undefined,
      })
      emit({ type: 'done', id, at: Date.now() })
    } catch (error) {
      if (controller.signal.aborted) {
        const partial = streamedText || finalText
        if (partial) {
          await persist({
            at: Date.now(),
            role: 'assistant',
            text: partial,
            tools: toolActivities.length > 0 ? toolActivities : undefined,
            changeIds: changedIds.length > 0 ? changedIds : undefined,
          })
        }
        emit({ type: 'done', id, at: Date.now() })
        return
      }
      const timedOut = error instanceof Error && error.name === 'AbortError'
      emit({ type: 'error', id, message: friendlyRuntimeError(error, timedOut) })
    } finally {
      clearTimeout(loopTimeout)
      controllers.delete(id)
    }
  }

  void run()
  return { id }
}

export function cancelChat(id: string): boolean {
  const controller = controllers.get(id)
  if (!controller) return false
  controller.abort()
  controllers.delete(id)
  return true
}

let activeBridgeKind: AiBridgeKind = 'api'

export function getActiveBridge(): AiBridgeKind {
  return activeBridgeKind
}

export async function setActiveBridge(kind: AiBridgeKind): Promise<AiBridgeStatus> {
  activeBridgeKind = kind
  void recordAudit({
    type: 'bridge',
    summary: `Chuyển cầu nối AI sang: ${kind}`,
    ok: true,
  })
  return pingBridge(kind)
}

export async function pingBridge(kind: AiBridgeKind, projectPath?: string): Promise<AiBridgeStatus> {
  switch (kind) {
    case 'api': {
      try {
        const { config, key } = await resolveConfig(projectPath, 'api')
        const providerLabel = config.provider === 'gemini' ? 'Google Gemini' : 'OpenAI-compatible'
        if (!key.present) {
          return {
            kind: 'api',
            name: 'API Cloud',
            detail: `${providerLabel} · chưa có khoá API`,
            status: 'offline',
            model: config.model,
            error: 'Chưa cấu hình khoá API',
          }
        }
        const res = await testConnection(projectPath, 'api')
        return {
          kind: 'api',
          name: 'API Cloud',
          detail: `${providerLabel} · ${config.model}`,
          status: res.ok ? 'online' : 'offline',
          latencyMs: res.latencyMs,
          model: config.model,
          error: res.error,
        }
      } catch (e) {
        return {
          kind: 'api',
          name: 'API Cloud',
          detail: 'OpenAI / Gemini HTTP SSE',
          status: 'offline',
          error: (e as Error).message,
        }
      }
    }
    case 'ide': {
      await syncIdeWsUrlFromSettings()
      const pingRes = await ideWsBridge.ping()
      return {
        kind: 'ide',
        name: 'IDE WebSocket',
        detail: ideWsBridge.getUrl(),
        status: pingRes.online ? 'online' : 'offline',
        latencyMs: pingRes.latencyMs,
        error: pingRes.error,
      }
    }
    case 'cli': {
      const detected = await detectInstalledClis()
      const runnable = detected.filter((item) => item.installed && item.supportsRun)
      return {
        kind: 'cli',
        name: 'CLI Agents',
        detail: runnable.length
          ? `${runnable.length} CLI sẵn sàng: ${runnable
              .slice(0, 3)
              .map((item) => item.name)
              .join(', ')}`
          : 'Chưa phát hiện CLI agent trên máy',
        status: runnable.length ? 'local' : 'offline',
      }
    }
    case 'ollama': {
      const started = Date.now()
      const { ollamaHost, ollamaModel } = await resolveConfig(projectPath, 'ollama')
      try {
        const res = await fetch(`${ollamaHost}/api/tags`, {
          signal: AbortSignal.timeout(2000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { models?: Array<{ name?: string }> }
        const count = data.models?.length ?? 0
        return {
          kind: 'ollama',
          name: 'Ollama Local',
          detail: `${ollamaHost} · ${count} model`,
          status: 'online',
          latencyMs: Date.now() - started,
          model: ollamaModel,
        }
      } catch {
        return {
          kind: 'ollama',
          name: 'Ollama Local',
          detail: ollamaHost,
          status: 'offline',
          model: ollamaModel,
          error: 'Ollama chưa khởi chạy trên máy',
        }
      }
    }
  }
}

export async function listBridges(projectPath?: string): Promise<AiBridgeStatus[]> {
  return Promise.all([
    pingBridge('api', projectPath),
    pingBridge('ollama', projectPath),
    pingBridge('cli', projectPath),
    pingBridge('ide', projectPath),
  ])
}

export function killSwitch(): { count: number; ok: boolean } {
  let count = 0
  for (const [id, ctrl] of controllers) {
    ctrl.abort()
    controllers.delete(id)
    count += 1
  }
  count += killAllCliProcesses()
  ideWsBridge.disconnect()

  void recordAudit({
    type: 'kill_switch',
    summary: `Dừng khẩn cấp toàn cục: Đã huỷ ${count} tiến trình AI và child process`,
    ok: true,
  })

  return { count, ok: true }
}
