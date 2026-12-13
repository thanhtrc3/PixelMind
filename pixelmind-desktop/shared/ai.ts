/* Hợp đồng dữ liệu AI dùng chung giữa main process, preload và renderer.
   Khoá API KHÔNG bao giờ nằm trong các kiểu dữ liệu gửi xuống renderer. */

export type AiProvider = 'openai' | 'ollama' | 'gemini'

export type AiBridgeKind = 'api' | 'ide' | 'cli' | 'ollama'

export interface AiBridgeStatus {
  kind: AiBridgeKind
  name: string
  detail: string
  status: 'online' | 'offline' | 'local'
  latencyMs?: number
  model?: string
  error?: string
}

export type AiAuditEventType =
  | 'file_change'
  | 'tool_call'
  | 'patch'
  | 'undo'
  | 'redo'
  | 'cli'
  | 'kill_switch'
  | 'bridge'
  | 'guardrail_blocked'
  | 'skill'

export interface AiAuditEntry {
  id: string
  at: number
  type: AiAuditEventType
  summary: string
  ok: boolean
  projectId?: string
  detail?: string
  durationMs?: number
  /** Mã bản ghi thay đổi tệp có thể Hoàn tác / Khôi phục trong Audit. */
  changeId?: string
  file?: string
  added?: number
  removed?: number
}

export interface AiCostStats {
  projectId?: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimatedCostUsd: number
  budgetTokens: number
  percentageUsed: number
  isOverBudget: boolean
  isNearBudget: boolean
}

export interface AiPlanStep {
  id: string
  label: string
  status: 'pending' | 'running' | 'done' | 'failed'
}

export interface AiToolActivity {
  id: string
  name: string
  status: 'running' | 'ok' | 'error'
  argsSummary?: string
  detail?: string
  durationMs?: number
  changeId?: string
  file?: string
  added?: number
  removed?: number
}

export type AiMessageRole = 'system' | 'user' | 'assistant'

export interface AiChatMessage {
  role: AiMessageRole
  content: string
}

/** Phần tử người dùng đang chọn trên canvas (do renderer gửi lên khi đóng gói ngữ cảnh). */
export interface AiSelection {
  tag: string
  id?: string
  className?: string
  text?: string
  filePath?: string
  lineNumber?: number
  outerHTML?: string
  computedStyles?: Record<string, string>
  selector?: string
}

export interface AiKeyStatus {
  present: boolean
  /** Nguồn khoá: biến môi trường, tệp pixelmind.env trong userData, hoặc .env của dự án. */
  source: 'process-env' | 'user-data-env' | 'project-env' | 'none'
  /** Khoá đã che, ví dụ: sk-…9f2a. Không bao giờ trả về khoá đầy đủ. */
  masked: string
  envFile?: string
}

export interface AiConfig {
  provider: AiProvider
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
}

export interface AiStatus extends AiConfig {
  configured: boolean
  key: AiKeyStatus
  /** Trạng thái khoá riêng cho từng provider cloud để không ghi đè chéo. */
  keys?: {
    openai: AiKeyStatus
    gemini: AiKeyStatus
  }
  /** Cấu hình model & Base URL đã lưu riêng theo từng provider cloud để không bị đặt lại khi chuyển qua lại. */
  providerConfigs?: {
    openai: { baseUrl: string; model: string }
    gemini: { baseUrl: string; model: string }
  }
  ollamaUrl?: string
  ollamaModel?: string
  /** Chỉ có khi kiểm tra thất bại. */
  error?: string
}

export interface AiModel {
  id: string
  name?: string
  ownedBy?: string
  size?: number
}

export interface AiTestResult {
  ok: boolean
  message: string
  latencyMs: number
  models?: string[]
  error?: string
}

/* ───────────────────────── Skills (Global & Project) ───────────────────────── */

export type AiSkillScope = 'project' | 'global' | 'external' | 'builtin'

export interface AiSkill {
  /** Định danh duy nhất: "<scope>:<name>" */
  id: string
  /** Tên định danh chữ thường, gạch nối (ví dụ: "ui-polish") */
  name: string
  /** Mô tả ngắn cho AI biết khi nào cần kích hoạt (Progressive Disclosure) */
  description: string
  /** Nội dung hướng dẫn Markdown (không kèm frontmatter) */
  content: string
  scope: AiSkillScope
  /** Đường dẫn tệp SKILL.md trên đĩa (rỗng nếu là built-in) */
  filePath: string
  /** Skill có đang được bật cho AI sử dụng hay không */
  enabled: boolean
  /** Có cho phép sửa/xoá trực tiếp trong UI hay không (project & global = true) */
  editable: boolean
  /** Nếu một scope ưu tiên cao hơn cùng tên đang bật (vd: project ghi đè global) */
  overriddenBy?: AiSkillScope
  /** Nhãn nguồn hiển thị (vd: ".pixelmind/skills", "Toàn cục", "Antigravity Global") */
  sourceLabel: string
  updatedAt?: number
}

export interface AiSkillSaveRequest {
  scope: 'project' | 'global'
  projectPath?: string
  originalName?: string
  name: string
  description: string
  content: string
  enabled?: boolean
}

/* ───────────────────────── MCP & IDE WS ───────────────────────── */

export interface AiMcpServerConfig {
  name: string
  command: string
  args?: string[]
  env?: Record<string, string>
}

export interface AiMcpListResult {
  global: AiMcpServerConfig[]
  project: AiMcpServerConfig[]
  projectTrusted: boolean
  projectHasFile: boolean
  projectFilePath?: string
  globalFilePath: string
}

export interface AiIdeWsConfig {
  url: string
  tokenFilePath: string
  connected: boolean
}

/* ───────────────────────── Context Packer ───────────────────────── */

export interface AiContextRequest {
  projectPath: string
  projectId?: string
  projectName?: string
  route?: string
  selection?: AiSelection | null
  /** Các mục ngữ cảnh người dùng bật. */
  include?: Array<'selection' | 'source' | 'tokens' | 'wires' | 'logs' | 'project'>
  errorLog?: string
  tokenBudget?: number
}

export interface AiContextSource {
  filePath: string
  lineNumber?: number
  text: string
  language?: string
  truncated: boolean
}

export interface AiContextWire {
  pageId?: string
  route: string
  title?: string
  navLinkSelector?: string
}

export interface AiContextPack {
  version: 1
  createdAt: number
  mode: 'selection' | 'page' | 'project'
  project: {
    id?: string
    name?: string
    path: string
    route?: string
  }
  selection?: {
    tag: string
    id?: string
    className?: string
    text?: string
    selector?: string
    outerHTML?: string
    computedStyles?: Record<string, string>
  }
  source?: AiContextSource
  tokens?: {
    colors: Array<{ name: string; value: string }>
    spacing: Array<{ name: string; value: string }>
    radius: Array<{ name: string; value: string }>
    typography: Array<{ name: string; value: string }>
  }
  wires?: AiContextWire[]
  errors?: string
  projectIndex?: string[]
}

export interface AiContextResult {
  pack: AiContextPack
  json: string
  tokens: number
  budget: number
  dropped: string[]
  notes: string[]
}

/* ───────────────────────── Direct-Apply Checkpoints (Audit Undo ↔ Redo) ───────────────────────── */

export type AiChangeStatus = 'applied' | 'reverted'

export type AiChangeSource = 'api' | 'ollama' | 'cli' | 'design' | 'autofix'

export interface AiDiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk'
  text: string
}

export interface AiChange {
  id: string
  projectId: string
  /** Đường dẫn tương đối trong dự án. */
  file: string
  fullPath: string
  summary: string
  added: number
  removed: number
  status: AiChangeStatus
  diff: AiDiffLine[]
  createdAt: number
  appliedAt?: number
  revertedAt?: number
  /** Tệp có tồn tại trước khi AI chỉnh sửa hay không (false = AI tạo mới tệp). */
  existedBefore?: boolean
  /** Tệp có tồn tại sau khi AI chỉnh sửa hay không (false = AI xoá tệp). */
  existedAfter?: boolean
  conversationId?: string
  source?: AiChangeSource
  task?: string
}

export interface AiApplyChangeRequest {
  projectId: string
  projectPath: string
  file: string
  /** Nội dung mới (bỏ trống khi action === 'delete'). */
  content?: string
  action?: 'write' | 'delete'
  summary: string
  task?: string
  conversationId?: string
  source?: AiChangeSource
}

export interface AiChangeActionResult {
  ok: boolean
  changes: AiChange[]
  change?: AiChange
  /** True nếu tệp trên đĩa đã bị sửa tay khác với snapshot mong đợi. */
  conflict?: boolean
  conflictMessage?: string
  error?: string
}

/* ───────────────────────── Tools ───────────────────────── */

export type AiToolName =
  | 'list_dir'
  | 'read_file'
  | 'search_project'
  | 'edit_file'
  | 'write_file'
  | 'delete_file'
  | 'read_skill'
  | 'run_build'
  | 'sync_nav'
  | 'apply_patch'

export interface AiToolSchema {
  name: AiToolName
  description: string
  risk: 'read' | 'write' | 'exec'
  requiresApproval: boolean
  parameters: Record<string, unknown>
}

export interface AiToolCallRequest {
  tool: AiToolName
  projectId?: string
  projectPath: string
  args: Record<string, unknown>
  /** Giới hạn phạm vi: chỉ cho phép sửa tệp này (nếu gọi tool sửa tệp). */
  scopedFile?: string
  conversationId?: string
  source?: AiChangeSource
}

export interface AiToolResult {
  ok: boolean
  tool: AiToolName
  output?: string
  error?: string
  changeId?: string
  change?: AiChange
  data?: unknown
}

export interface AiToolLogEntry {
  id: string
  at: number
  projectId?: string
  tool: string
  args: string
  ok: boolean
  durationMs: number
  summary: string
}

export interface AiToolCall {
  id: string
  name: string
  arguments: string
}

export interface AiImageAttachment {
  name: string
  dataUrl: string
}

export interface AiChatRequest {
  projectId?: string
  projectPath?: string
  messages: AiChatMessage[]
  context?: AiContextPack
  images?: AiImageAttachment[]
  /** Cho phép mô hình gọi tool nội bộ (mặc định true). */
  tools?: boolean
  title?: string
  conversationId?: string
  /** Giới hạn phạm vi: chỉ cho phép sửa tệp này (nếu gọi tool sửa tệp). */
  scopedFile?: string
  /** Cầu nối người dùng chọn tại thời điểm gửi. */
  bridge?: AiBridgeKind
  /** CLI agent đích khi dùng CLI Bridge. */
  cli?: AiCliTarget
  /** Danh sách tên skill người dùng chủ động đính kèm (@skill). */
  activeSkills?: string[]
  /** Ghi chú nguồn tác vụ (vd: 'autofix'). */
  source?: AiChangeSource
}

export interface DetectedCli {
  id: string
  binary: string
  name: string
  version?: string
  path?: string
  installed: boolean
  description: string
  supportsRun: boolean
  auth?: 'ok' | 'missing' | 'unknown'
  models?: string[]
  note?: string
}

export interface AiCliTarget {
  id: string
  model?: string
}

export interface AiCliRunRequest {
  id?: string
  binary: string
  args: string[]
  projectPath: string
  timeoutMs?: number
  stdinText?: string
  env?: Record<string, string>
}

export interface AiCliEvent {
  id: string
  type:
    | 'stdout'
    | 'stderr'
    | 'exit'
    | 'error'
    | 'text'
    | 'tool'
    | 'session'
    | 'usage'
  text?: string
  code?: number
  tool?: { name: string; status: 'running' | 'ok' | 'error'; detail?: string }
  sessionId?: string
  usage?: { promptTokens?: number; completionTokens?: number }
}

export type AiChatEvent =
  | { type: 'start'; id: string; at: number }
  | { type: 'delta'; id: string; text: string }
  | { type: 'plan'; id: string; steps: AiPlanStep[] }
  | { type: 'step_update'; id: string; stepId: string; status: 'running' | 'done' | 'failed' }
  | {
      type: 'tool'
      id: string
      toolId?: string
      name: string
      status: 'running' | 'ok' | 'error'
      argsSummary?: string
      detail?: string
      durationMs?: number
      changeId?: string
      file?: string
      added?: number
      removed?: number
    }
  | { type: 'file_changed'; id: string; change: AiChange }
  | { type: 'status'; id: string; text: string; phase?: 'prepare' | 'spawn' | 'wait' | 'tool' | 'stream' }
  | { type: 'done'; id: string; at: number; usage?: { promptTokens?: number; completionTokens?: number } }
  | { type: 'error'; id: string; message: string }

export interface AiChatHandle {
  id: string
}

/** Một dòng lịch sử chat đã lưu trong userData. */
export interface AiChatEntry {
  id: string
  at: number
  role: AiMessageRole
  text: string
  plan?: AiPlanStep[]
  tools?: AiToolActivity[]
  changeIds?: string[]
  conversationId?: string
}

/** Tóm tắt một hội thoại để hiển thị trong danh sách của chatbox. */
export interface AiConversationSummary {
  id: string
  title: string
  updatedAt: number
  messageCount: number
  preview?: string
}

export interface AiChatStartRequest extends AiChatRequest {
  id?: string
}

export interface AiApi {
  status(projectPath?: string): Promise<AiStatus>
  models(projectPath?: string, bridge?: AiBridgeKind): Promise<AiModel[]>
  test(projectPath?: string, bridge?: AiBridgeKind): Promise<AiTestResult>
  saveKey(key: string, provider?: 'openai' | 'gemini'): Promise<{ ok: boolean; masked: string; provider: 'openai' | 'gemini' }>
  clearKey(provider?: 'openai' | 'gemini' | 'all'): Promise<{ ok: boolean }>
  chat(request: AiChatStartRequest): Promise<AiChatHandle>
  complete(request: {
    prompt: string
    system?: string
    projectPath?: string
    bridge?: AiBridgeKind
    images?: AiImageAttachment[]
  }): Promise<{ text: string; error?: string }>
  cancel(id: string): Promise<boolean>
  killSwitch(): Promise<{ count: number; ok: boolean }>
  onChatEvent(callback: (event: AiChatEvent) => void): () => void
  bridges: {
    getActive(): Promise<AiBridgeKind>
    setActive(kind: AiBridgeKind): Promise<AiBridgeStatus>
    list(projectPath?: string): Promise<AiBridgeStatus[]>
    ping(kind: AiBridgeKind, projectPath?: string): Promise<AiBridgeStatus>
  }
  skills: {
    list(projectPath?: string): Promise<AiSkill[]>
    save(request: AiSkillSaveRequest): Promise<AiSkill[]>
    toggle(id: string, enabled: boolean, projectPath?: string): Promise<AiSkill[]>
    remove(scope: 'project' | 'global', name: string, projectPath?: string): Promise<AiSkill[]>
    importFile(scope: 'project' | 'global', projectPath?: string): Promise<{ canceled: boolean; skills?: AiSkill[]; importedName?: string; error?: string }>
    openFolder(scope: 'project' | 'global', projectPath?: string): Promise<boolean>
  }
  mcp: {
    list(projectPath?: string): Promise<AiMcpListResult>
    save(scope: 'global' | 'project', servers: AiMcpServerConfig[], projectPath?: string): Promise<AiMcpListResult>
  }
  audit: {
    list(projectId?: string): Promise<AiAuditEntry[]>
    clear(projectId?: string): Promise<boolean>
  }
  cost: {
    get(projectId?: string): Promise<AiCostStats>
    setBudget(projectId: string, budgetTokens: number): Promise<AiCostStats>
    reset(projectId?: string): Promise<boolean>
  }
  cli: {
    run(request: AiCliRunRequest): Promise<{ id: string }>
    stop(id: string): Promise<boolean>
    detect(force?: boolean): Promise<DetectedCli[]>
    models(id: string): Promise<string[]>
    onEvent(callback: (event: AiCliEvent) => void): () => void
  }
  ws: {
    send(message: unknown): Promise<boolean>
    status(): Promise<{ online: boolean; latencyMs: number; error?: string }>
    getConfig(): Promise<AiIdeWsConfig>
    setUrl(url: string): Promise<AiIdeWsConfig>
    connect(projectPath: string, projectId?: string): Promise<{ ok: boolean; error?: string }>
    disconnect(): Promise<boolean>
  }
  chats: {
    history(projectId: string, conversationId?: string): Promise<AiChatEntry[]>
    conversations(projectId: string): Promise<AiConversationSummary[]>
    clear(projectId: string): Promise<boolean>
    rewrite(projectId: string, entries: AiChatEntry[], conversationId?: string): Promise<boolean>
    remove(projectId: string, conversationId: string): Promise<boolean>
  }
  context(request: AiContextRequest): Promise<AiContextResult>
  changes: {
    list(projectId: string): Promise<AiChange[]>
    apply(request: AiApplyChangeRequest): Promise<AiChange>
    undo(projectId: string, changeId: string, force?: boolean): Promise<AiChangeActionResult>
    redo(projectId: string, changeId: string, force?: boolean): Promise<AiChangeActionResult>
    diffStats?(projectPath: string): Promise<Array<{ file: string; added: number; removed: number }>>
    gitRevert?(projectPath: string, files?: string[]): Promise<boolean>
  }
  tools: {
    list(): Promise<AiToolSchema[]>
    run(request: AiToolCallRequest): Promise<AiToolResult>
    logs(projectId?: string): Promise<AiToolLogEntry[]>
  }
}

/** Ước lượng token thô, đủ dùng cho ngân sách ngữ cảnh (không phải tokenizer thật). */
export function estimateTokens(text: string): number {
  if (!text) return 0
  // Văn bản Việt/Anh lẫn mã nguồn: trung bình ~3.6 ký tự/token.
  return Math.max(1, Math.ceil(text.length / 3.6))
}
