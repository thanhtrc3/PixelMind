import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Atom,
  BookOpen,
  Check,
  EllipsisVertical,
  FileCode2,
  Folder,
  History,
  Image as ImageIcon,
  MessageSquare,
  Octagon,
  Palette,
  PanelLeft,
  Plug,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { ParsedError } from '../lib/errorParser'
import type { RunLog } from '@shared/types'
import { api } from '../lib/bridge'
import type {
  AiAuditEntry,
  AiBridgeKind,
  AiBridgeStatus,
  AiChange,
  AiChatEntry,
  AiContextPack,
  AiContextResult,
  AiConversationSummary,
  AiCostStats,
  AiSkill,
  AiStatus,
  AiToolLogEntry,
  DetectedCli,
} from '@shared/ai'
import type { AiSelectedElement, AiTab } from '../lib/aiMock'
import {
  buildCanvasElementAttachment,
  formatElementAttachmentsForPrompt,
  upsertElementAttachment,
  type CanvasElementAttachMeta,
  type CanvasElementSnapshot,
} from '../lib/aiElementAttach'
import { buildAskAiAttachment, type AskAiCodePayload } from '../lib/workspaceQol'
import { AiChatTab, type ChatAttachment, type ChatUiMessage, type ContextOption } from './ai/AiChatTab'
import { AiSkillsTab } from './ai/AiSkillsTab'
import { AiBridgesTab } from './ai/AiBridgesTab'
import { AiAuditTab } from './ai/AiAuditTab'

type ToastKind = 'ok' | 'err' | 'info'

export type AiAttachment = ChatAttachment

export interface AiUndoItem {
  file: string
  added: number
  removed: number
  changeId?: string
}

interface AIPanelProps {
  open: boolean
  onClose: () => void
  projectId?: string
  projectPath?: string
  projectName?: string
  route?: string
  selected?: AiSelectedElement | null
  errorLog?: string
  parsedError?: ParsedError | null
  rawLogs?: RunLog[]
  initialTab?: AiTab
  onTriggerBuild?: () => void
  onOpenDesign: () => void
  onOpenTheme: () => void
  onOpenSettings?: () => void
  onApplied?: () => void
  onFixVerified?: () => void
  onRestart?: () => void
  onShowToast?: (kind: ToastKind, text: string) => void
  /** Đoạn code gửi từ menu chuột phải Monaco ("Hỏi AI về đoạn code này"). */
  pendingCodeContext?: (AskAiCodePayload & { seq: number }) | null
  onConsumePendingCodeContext?: () => void
  /** Mở tệp AI vừa sửa trong Monaco và tô sáng các dòng đã thay đổi. */
  onOpenChangedFile?: (chg: AiChange) => void
}

const TABS: { id: AiTab; label: string; icon: typeof MessageSquare }[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'skills', label: 'Skills', icon: BookOpen },
  { id: 'bridges', label: 'Cầu nối', icon: Plug },
  { id: 'audit', label: 'Audit', icon: History },
]

const DEFAULT_CONTEXT_OPTIONS: ContextOption[] = [
  { id: 'selection', label: 'Vùng chọn trên Canvas', checked: true },
  { id: 'source', label: 'Tệp nguồn của phần tử', checked: true },
  { id: 'tokens', label: 'Design tokens dự án', checked: true },
  { id: 'wires', label: 'Sơ đồ dây nối các trang', checked: true },
  { id: 'logs', label: 'Nhật ký lỗi build gần nhất', checked: true },
  { id: 'project', label: 'Chỉ mục tệp toàn bộ dự án', checked: true },
]

const CONTEXT_LIMIT = 12_000

const timeNow = () => {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

const timeOf = (at: number) => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

const conversationAge = (at: number): string => {
  if (!at) return ''
  const diffMin = Math.max(1, Math.floor((Date.now() - at) / 60_000))
  if (diffMin < 60) return `${diffMin}p`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}g`
  return `${Math.floor(diffHour / 24)}n`
}

let conversationSeq = 0
const newConversationId = (): string =>
  `conv-${Date.now().toString(36)}-${(conversationSeq++).toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`

const renderFileBadge = (file: string) => {
  const ext = file.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'ts') return <span className="pm-ai-undo-file-badge is-ts">TS</span>
  if (ext === 'tsx' || ext === 'jsx') {
    return (
      <span className="pm-ai-undo-file-badge is-tsx" title="React">
        <Atom size={13} style={{ color: '#38bdf8' }} />
      </span>
    )
  }
  if (ext === 'css' || ext === 'scss' || ext === 'less') {
    return <span className="pm-ai-undo-file-badge is-css">&#123;&#125;</span>
  }
  if (ext === 'js') return <span className="pm-ai-undo-file-badge is-js">JS</span>
  if (ext === 'cs') return <span className="pm-ai-undo-file-badge is-cs">C#</span>
  if (ext === 'html' || ext === 'cshtml' || ext === 'razor') {
    return <span className="pm-ai-undo-file-badge is-code">&lt;&gt;</span>
  }
  return (
    <span className="pm-ai-undo-file-badge is-code">
      <FileCode2 size={12} />
    </span>
  )
}

const AIPanel = ({
  open,
  onClose,
  projectId,
  projectPath,
  projectName,
  route,
  selected,
  errorLog,
  parsedError,
  initialTab,
  onOpenDesign,
  onOpenTheme,
  onOpenSettings,
  onApplied,
  onFixVerified,
  onRestart,
  pendingCodeContext,
  onConsumePendingCodeContext,
  onOpenChangedFile,
}: AIPanelProps) => {
  const [tab, setTab] = useState<AiTab>(initialTab || 'chat')
  const [chatNotice, setChatNotice] = useState<{
    id: number
    kind: 'ok' | 'info' | 'err'
    text: string
  } | null>(null)
  const noticeTimerRef = useRef<number | null>(null)

  const notifyChat = useCallback((kind: 'ok' | 'info' | 'err', text: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    const id = Date.now() + Math.random()
    setChatNotice({ id, kind, text })
    noticeTimerRef.current = window.setTimeout(() => {
      setChatNotice((prev) => (prev?.id === id ? null : prev))
      noticeTimerRef.current = null
    }, 3400)
  }, [])

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab])

  const lastCodeCtxSeqRef = useRef(0)
  const focusComposerTimerRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (focusComposerTimerRef.current !== null) {
        window.clearTimeout(focusComposerTimerRef.current)
      }
    },
    [],
  )
  useEffect(() => {
    if (!pendingCodeContext || pendingCodeContext.seq === lastCodeCtxSeqRef.current) return
    lastCodeCtxSeqRef.current = pendingCodeContext.seq
    const built = buildAskAiAttachment(pendingCodeContext)
    setTab('chat')
    setAttachments((prev) => [
      ...prev.filter((a) => !(a.type === 'file' && a.name === built.name)),
      {
        id: `code-${pendingCodeContext.seq}-${Date.now()}`,
        type: 'file',
        name: built.name,
        path: built.path,
        content: built.content,
        size: built.content.length,
      },
    ])
    notifyChat('ok', `Đã đính kèm đoạn mã ${built.name} vào khung Chat.`)
    onConsumePendingCodeContext?.()
    if (focusComposerTimerRef.current !== null) {
      window.clearTimeout(focusComposerTimerRef.current)
    }
    focusComposerTimerRef.current = window.setTimeout(() => {
      focusComposerTimerRef.current = null
      composerInputRef.current?.focus()
    }, 120)
  }, [pendingCodeContext, notifyChat, onConsumePendingCodeContext])

  // ─── Bridges, Status & CLI ───
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [activeBridge, setActiveBridge] = useState<AiBridgeKind>('api')
  const [bridges, setBridges] = useState<AiBridgeStatus[]>([])
  const [detectedClis, setDetectedClis] = useState<DetectedCli[]>([])
  const [scanningClis, setScanningClis] = useState(false)
  const [selectedCli, setSelectedCli] = useState<{ id: string; model?: string } | null>(() => {
    try {
      const raw = localStorage.getItem('pixelmind.ai.cliTarget')
      return raw ? (JSON.parse(raw) as { id: string; model?: string }) : null
    } catch {
      return null
    }
  })
  const [cliModels, setCliModels] = useState<string[]>([])
  const [loadingCliModels, setLoadingCliModels] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem('pixelmind.ai.cliTarget', JSON.stringify(selectedCli))
    } catch {}
  }, [selectedCli])

  // ─── Skills ───
  const [skills, setSkills] = useState<AiSkill[]>([])
  const [skillsLoading, setSkillsLoading] = useState(false)
  const [discoverExternalSkills, setDiscoverExternalSkills] = useState(false)
  const [activeSkillNames, setActiveSkillNames] = useState<string[]>([])

  // ─── Audit, Changes & Cost ───
  const [changes, setChanges] = useState<AiChange[]>([])
  const [auditLogs, setAuditLogs] = useState<AiAuditEntry[]>([])
  const [toolLogs, setToolLogs] = useState<AiToolLogEntry[]>([])
  const [costStats, setCostStats] = useState<AiCostStats | null>(null)
  const [busyChangeId, setBusyChangeId] = useState<string | null>(null)

  // ─── Chat & Conversations ───
  const [messages, setMessages] = useState<ChatUiMessage[]>([])
  const [conversationId, setConversationId] = useState<string>(() => newConversationId())
  const [conversations, setConversations] = useState<AiConversationSummary[]>([])
  const [convListOpen, setConvListOpen] = useState(false)
  const [convMenuOpen, setConvMenuOpen] = useState(false)
  const [convLoading, setConvLoading] = useState(false)
  const [convSort, setConvSort] = useState<'new' | 'old'>('new')
  const [convMenuPos, setConvMenuPos] = useState<{ top: number; right: number }>({
    top: 44,
    right: 10,
  })
  const convMenuBtnRef = useRef<HTMLButtonElement>(null)
  const convInitRef = useRef<string | null>(null)

  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [waitingPickMode, setWaitingPickMode] = useState<'single' | 'area' | null>(null)
  const waitingPickModeRef = useRef(waitingPickMode)
  waitingPickModeRef.current = waitingPickMode

  const [contexts, setContexts] = useState<ContextOption[]>(DEFAULT_CONTEXT_OPTIONS)
  const [pack, setPack] = useState<AiContextResult | null>(null)
  const [packLoading, setPackLoading] = useState(false)

  const [thinking, setThinking] = useState(false)
  const [autoFixing, setAutoFixing] = useState(false)
  const autoFixAbortRef = useRef(false)
  const [liveStatus, setLiveStatus] = useState<{ text: string; phase: string } | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [retryText, setRetryText] = useState<string | null>(null)

  const [undoTarget, setUndoTarget] = useState<{
    message: ChatUiMessage
    index: number
    items: AiUndoItem[]
    affectedChanges: AiChange[]
  } | null>(null)
  const [revertFilesChecked, setRevertFilesChecked] = useState(true)
  const [undoingTurn, setUndoingTurn] = useState(false)

  useEffect(() => {
    if (!open || !undoTarget) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (!undoingTurn) setUndoTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, undoTarget, undoingTurn])

  const msgId = useRef(0)
  const activeChatId = useRef<string | null>(null)
  const assistantId = useRef<string | null>(null)
  const lastPromptRef = useRef('')
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  const onAppliedRef = useRef(onApplied)
  onAppliedRef.current = onApplied

  // ─── Loaders ───
  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.ai.status(projectPath))
    } catch {
      setStatus(null)
    }
  }, [projectPath])

  const refreshBridges = useCallback(async () => {
    try {
      const [active, list] = await Promise.all([
        api.ai.bridges.getActive(),
        api.ai.bridges.list(projectPath),
      ])
      setActiveBridge(active)
      setBridges(list)
    } catch {}
  }, [projectPath])

  const loadCliModels = useCallback(async (id: string) => {
    setLoadingCliModels(true)
    try {
      setCliModels((await api.ai.cli.models(id)) || [])
    } catch {
      setCliModels([])
    } finally {
      setLoadingCliModels(false)
    }
  }, [])

  const scanLocalClis = useCallback(async () => {
    setScanningClis(true)
    try {
      setDetectedClis((await api.ai.cli.detect(true)) || [])
    } catch {
      setDetectedClis([])
    } finally {
      setScanningClis(false)
    }
  }, [])

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true)
    try {
      const [list, storeData] = await Promise.all([
        api.ai.skills.list(projectPath),
        api.store.get().catch(() => null),
      ])
      setSkills(list || [])
      setDiscoverExternalSkills(storeData?.settings?.aiDiscoverAntigravitySkills === true)
    } catch {
      setSkills([])
    } finally {
      setSkillsLoading(false)
    }
  }, [projectPath])

  const loadAuditAll = useCallback(async () => {
    try {
      const [chgList, auditList, tLogs, cost] = await Promise.all([
        projectId ? api.ai.changes.list(projectId) : Promise.resolve([]),
        api.ai.audit.list(projectId),
        projectId ? api.ai.tools.logs(projectId) : Promise.resolve([]),
        api.ai.cost.get(projectId),
      ])
      setChanges(chgList || [])
      setAuditLogs(auditList || [])
      setToolLogs(tLogs || [])
      setCostStats(cost || null)
    } catch {}
  }, [projectId])

  const loadConversations = useCallback(async (): Promise<AiConversationSummary[]> => {
    if (!projectId) {
      setConversations([])
      return []
    }
    setConvLoading(true)
    try {
      const list = await api.ai.chats.conversations(projectId)
      setConversations(list || [])
      return list || []
    } catch {
      setConversations([])
      return []
    } finally {
      setConvLoading(false)
    }
  }, [projectId])

  const loadHistory = useCallback(async () => {
    if (!projectId) {
      setMessages([])
      return
    }
    try {
      const entries = await api.ai.chats.history(projectId, conversationId)
      setMessages(
        entries.map((entry) => ({
          id: entry.id,
          role: entry.role,
          text: entry.text,
          time: timeOf(entry.at),
          at: entry.at,
          plan: entry.plan,
          tools: entry.tools,
          changeIds: entry.changeIds,
        })),
      )
    } catch {
      setMessages([])
    }
  }, [projectId, conversationId])

  useEffect(() => {
    if (!open) return
    void refreshStatus()
    void refreshBridges()
    void scanLocalClis()
    void loadSkills()
    void loadAuditAll()
  }, [open, refreshStatus, refreshBridges, scanLocalClis, loadSkills, loadAuditAll])

  useEffect(() => {
    if (open && tab === 'audit') void loadAuditAll()
    if (open && tab === 'skills') void loadSkills()
    if (open && tab === 'bridges') {
      void refreshStatus()
      void refreshBridges()
    }
  }, [open, tab, loadAuditAll, loadSkills, refreshStatus, refreshBridges])

  useEffect(() => {
    if (selectedCli) return
    const first = detectedClis.find((cli) => cli.installed && cli.supportsRun)
    if (first) {
      setSelectedCli({ id: first.id })
      void loadCliModels(first.id)
    }
  }, [detectedClis, selectedCli, loadCliModels])

  useEffect(() => {
    if (!open || !projectId) return
    if (convInitRef.current === projectId) return
    convInitRef.current = projectId
    void loadConversations().then((list) => {
      setConversationId(list[0]?.id ?? newConversationId())
      setMessages([])
    })
  }, [open, projectId, loadConversations])

  useEffect(() => {
    if (!open) return
    void loadHistory()
  }, [open, loadHistory])

  // ─── Stream Events from Main Process ───
  useEffect(() => {
    const off = api.ai.onChatEvent((event) => {
      if (event.id !== activeChatId.current) return
      if (event.type === 'delta') {
        if (event.text && !event.text.startsWith('▶')) setLiveStatus(null)
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId.current ? { ...m, text: m.text + event.text } : m)),
        )
      } else if (event.type === 'status') {
        setLiveStatus(event.text ? { text: event.text, phase: event.phase ?? 'wait' } : null)
      } else if (event.type === 'plan') {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId.current ? { ...m, plan: event.steps } : m)),
        )
      } else if (event.type === 'step_update') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId.current && m.plan
              ? {
                  ...m,
                  plan: m.plan.map((s) => (s.id === event.stepId ? { ...s, status: event.status } : s)),
                }
              : m,
          ),
        )
      } else if (event.type === 'tool') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId.current) return m
            const tid = event.toolId || `${event.name}-${(m.tools?.length ?? 0) + 1}`
            const list = [...(m.tools ?? [])]
            const existingIdx = list.findIndex((t) => t.id === tid)
            const nextTool = {
              id: tid,
              name: event.name,
              status: event.status,
              argsSummary: event.argsSummary ?? list[existingIdx]?.argsSummary,
              detail: event.detail ?? list[existingIdx]?.detail,
              durationMs: event.durationMs ?? list[existingIdx]?.durationMs,
              changeId: event.changeId ?? list[existingIdx]?.changeId,
              file: event.file ?? list[existingIdx]?.file,
              added: event.added ?? list[existingIdx]?.added,
              removed: event.removed ?? list[existingIdx]?.removed,
            }
            if (existingIdx >= 0) list[existingIdx] = nextTool
            else list.push(nextTool)
            return { ...m, tools: list }
          }),
        )
      } else if (event.type === 'file_changed') {
        setChanges((prev) => [event.change, ...prev.filter((c) => c.id !== event.change.id)])
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId.current) return m
            const ids = m.changeIds ?? []
            if (ids.includes(event.change.id)) return m
            return { ...m, changeIds: [...ids, event.change.id] }
          }),
        )
        onAppliedRef.current?.()
      } else if (event.type === 'done') {
        setThinking(false)
        setLiveStatus(null)
        setRetryText(null)
        activeChatId.current = null
        void loadAuditAll()
        void loadConversations()
      } else if (event.type === 'error') {
        setThinking(false)
        setLiveStatus(null)
        activeChatId.current = null
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId.current
              ? {
                  ...m,
                  failed: true,
                  text: m.text ? `${m.text}\n\n⚠️ ${event.message}` : `⚠️ ${event.message}`,
                }
              : m,
          ),
        )
        setRetryText(lastPromptRef.current || null)
        notifyChat('err', event.message)
        void loadAuditAll()
      }
    })
    return off
  }, [loadAuditAll, loadConversations, notifyChat])

  useEffect(() => {
    if (!thinking) {
      setElapsed(0)
      return
    }
    const timer = window.setInterval(() => setElapsed((v) => v + 1), 1000)
    return () => window.clearInterval(timer)
  }, [thinking])

  // ─── Canvas Pick & Context Attach Events ───
  useEffect(() => {
    let focusTimer: number | null = null
    const handleElementPicked = (e: Event) => {
      if (waitingPickModeRef.current !== 'single') return
      const payload = (e as CustomEvent).detail as CanvasElementSnapshot | undefined
      if (!payload) return
      const att = buildCanvasElementAttachment([payload])
      if (!att) return
      setAttachments((prev) => upsertElementAttachment(prev, att))
      setWaitingPickMode(null)
      notifyChat('ok', `Đã đính kèm phần tử ${att.name}.`)
    }
    const handleAreaPicked = (e: Event) => {
      if (waitingPickModeRef.current !== 'area') return
      const items = (e as CustomEvent).detail as CanvasElementSnapshot[] | undefined
      if (!Array.isArray(items) || items.length === 0) return
      const att = buildCanvasElementAttachment(items)
      if (!att) return
      setAttachments((prev) => upsertElementAttachment(prev, att))
      setWaitingPickMode(null)
      notifyChat('ok', `Đã đính kèm ${att.name}.`)
    }
    const handleContextAttach = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | ({ items?: CanvasElementSnapshot[] } & CanvasElementAttachMeta)
        | undefined
      if (!Array.isArray(detail?.items) || detail.items.length === 0) return
      const att = buildCanvasElementAttachment(detail.items, {
        filePath: detail.filePath,
        lineNumber: detail.lineNumber,
        route: detail.route,
      })
      if (!att) return
      setTab('chat')
      setWaitingPickMode(null)
      setAttachments((prev) => upsertElementAttachment(prev, att))
      notifyChat('ok', `Đã đưa ${att.name} sang AI — nhập yêu cầu ngay!`)
      if (focusTimer !== null) window.clearTimeout(focusTimer)
      focusTimer = window.setTimeout(() => {
        focusTimer = null
        composerInputRef.current?.focus()
      }, 60)
    }

    window.addEventListener('pixelmind:element-picked', handleElementPicked)
    window.addEventListener('pixelmind:area-picked', handleAreaPicked)
    window.addEventListener('pixelmind:ai-attach-elements', handleContextAttach)
    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer)
      window.removeEventListener('pixelmind:element-picked', handleElementPicked)
      window.removeEventListener('pixelmind:area-picked', handleAreaPicked)
      window.removeEventListener('pixelmind:ai-attach-elements', handleContextAttach)
    }
  }, [notifyChat])

  // ─── Actions ───
  const checkedInclude = useMemo(
    () => contexts.filter((item) => item.checked).map((item) => item.id),
    [contexts],
  )

  const buildContext = useCallback(async (): Promise<AiContextPack | undefined> => {
    if (!projectPath) return undefined
    const result = await api.ai.context({
      projectPath,
      projectId,
      projectName,
      route,
      selection: selected,
      include: checkedInclude,
      errorLog: errorLog ?? '',
      tokenBudget: CONTEXT_LIMIT,
    })
    setPack(result)
    return result.pack
  }, [projectPath, projectId, projectName, route, selected, checkedInclude, errorLog])

  const sendText = useCallback(
    async (raw: string, addUser = true, source?: 'api' | 'ollama' | 'cli' | 'autofix') => {
      const text = raw.trim()
      if ((!text && attachments.length === 0) || thinking) return
      lastPromptRef.current = text
      setRetryText(null)
      msgId.current += 1
      const time = timeNow()

      const currentAttachments = [...attachments]
      const currentSkills = [...activeSkillNames]
      setAttachments([])

      let augmentedText = text
      if (currentAttachments.length > 0) {
        const parts: string[] = []
        const fileAtts = currentAttachments.filter((a) => a.type === 'file')
        const folderAtts = currentAttachments.filter((a) => a.type === 'folder')
        const imgAtts = currentAttachments.filter((a) => a.type === 'image')
        const elAtts = currentAttachments.filter((a) => a.type === 'element')
        const areaAtts = currentAttachments.filter((a) => a.type === 'area')

        if (fileAtts.length > 0) {
          parts.push(
            `[Tệp đính kèm (${fileAtts.length})]:\n` +
              fileAtts
                .map(
                  (f) =>
                    `• ${f.name} (${f.path || ''})${f.content ? `:\n\`\`\`\n${f.content.slice(0, 4000)}\n\`\`\`` : ''}`,
                )
                .join('\n'),
          )
        }
        if (folderAtts.length > 0) {
          parts.push(`[Thư mục đính kèm]: ${folderAtts.map((f) => f.path || f.name).join(', ')}`)
        }
        if (imgAtts.length > 0) {
          parts.push(`[Ảnh đính kèm (${imgAtts.length})]: ${imgAtts.map((i) => i.name).join(', ')}`)
        }
        parts.push(...formatElementAttachmentsForPrompt(elAtts, areaAtts))
        augmentedText = text
          ? `${text}\n\n--- THÔNG TIN ĐÍNH KÈM TỪ NGƯỜI DÙNG ---\n${parts.join('\n\n')}`
          : parts.join('\n\n')
      }

      const nowMs = Date.now()
      const userMessage: ChatUiMessage = {
        id: `local-user-${msgId.current}`,
        role: 'user',
        text: text || `Đã đính kèm ${currentAttachments.length} mục`,
        time,
        at: nowMs,
        attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
        skills: currentSkills.length > 0 ? currentSkills : undefined,
      }

      const history = messages
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.failed && m.text.trim())
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.text }))

      msgId.current += 1
      const replyId = `local-ai-${msgId.current}`
      assistantId.current = replyId
      setMessages((prev) => [
        ...prev.filter((m) => !m.failed),
        ...(addUser ? [userMessage] : []),
        { id: replyId, role: 'assistant', text: '', time, at: nowMs },
      ])
      setThinking(true)
      setLiveStatus({ text: 'Đang chuẩn bị ngữ cảnh & Skills…', phase: 'prepare' })
      setElapsed(0)

      let context: AiContextPack | undefined
      try {
        context = await buildContext()
      } catch {}

      const payloadMessages =
        addUser || history[history.length - 1]?.content !== augmentedText
          ? [...history, { role: 'user' as const, content: augmentedText }]
          : history

      const payloadImages = currentAttachments
        .filter((a) => a.type === 'image' && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image/'))
        .map((a) => ({ name: a.name, dataUrl: a.dataUrl! }))

      try {
        const handle = await api.ai.chat({
          projectId,
          projectPath,
          tools: true,
          context,
          images: payloadImages.length > 0 ? payloadImages : undefined,
          conversationId,
          messages: payloadMessages,
          bridge: activeBridge,
          cli: activeBridge === 'cli' ? (selectedCli ?? undefined) : undefined,
          activeSkills: currentSkills.length > 0 ? currentSkills : undefined,
          source,
        })
        activeChatId.current = handle.id
        void loadConversations()
      } catch (error) {
        setThinking(false)
        setLiveStatus(null)
        const message = (error as Error).message
        setMessages((prev) =>
          prev.map((item) =>
            item.id === replyId ? { ...item, failed: true, text: `⚠️ ${message}` } : item,
          ),
        )
        setRetryText(text)
        notifyChat('err', message)
      }
    },
    [
      attachments,
      activeSkillNames,
      thinking,
      messages,
      buildContext,
      projectId,
      projectPath,
      conversationId,
      activeBridge,
      selectedCli,
      loadConversations,
      notifyChat,
    ],
  )

  const handleSend = () => {
    const text = draft.trim()
    if ((!text && attachments.length === 0) || thinking) return
    setDraft('')
    void sendText(text, true)
  }

  const handleStopChat = useCallback(() => {
    const id = activeChatId.current
    activeChatId.current = null
    setThinking(false)
    setLiveStatus(null)
    if (id) void api.ai.cancel(id).catch(() => {})
  }, [])

  // ─── Auto-Fix Build Error trực tiếp ngay trong Chat (không cần duyệt thủ công!) ───
  const handleRunAutoFix = useCallback(async () => {
    if (autoFixing || thinking || !projectPath || !projectId) return
    setTab('chat')
    setAutoFixing(true)
    autoFixAbortRef.current = false
    const errText =
      errorLog ||
      (parsedError ? `${parsedError.title}\n${parsedError.summary}\n${parsedError.recommendation}` : '')
    const prompt = [
      'Dự án đang gặp lỗi biên dịch / chạy sau:',
      errText.slice(0, 3500),
      parsedError?.file ? `Tệp nghi vấn: ${parsedError.file}:${parsedError.line || 1}` : '',
      'YÊU CẦU: Hãy đọc đúng tệp lỗi bằng read_file, sửa dứt điểm lỗi bằng edit_file (áp dụng thẳng vào mã nguồn), sau đó gọi run_build để kiểm chứng build thành công (exit code 0).',
    ]
      .filter(Boolean)
      .join('\n\n')

    await sendText(prompt, true, 'autofix')

    // Đợi phiên chat vừa khởi chạy kết thúc rồi kiểm tra build cuối
    const waitId = activeChatId.current
    if (waitId) {
      await new Promise<void>((resolve) => {
        const off = api.ai.onChatEvent((ev) => {
          if (ev.id !== waitId) return
          if (ev.type === 'done' || ev.type === 'error') {
            off()
            resolve()
          }
        })
      })
    }

    if (!autoFixAbortRef.current) {
      try {
        const buildRes = await api.ai.tools.run({
          tool: 'run_build',
          projectId,
          projectPath,
          args: { mode: 'build' },
        })
        if (buildRes.ok) {
          notifyChat('ok', '🎉 Đã sửa lỗi và build kiểm chứng thành công!')
          const buildTypes: ParsedError['type'][] = [
            'syntax_error',
            'build_error',
            'typescript_error',
            'missing_package',
          ]
          if (!parsedError || buildTypes.includes(parsedError.type)) onFixVerified?.()
          onRestart?.()
        }
      } catch {}
    }
    setAutoFixing(false)
    void loadAuditAll()
  }, [
    autoFixing,
    thinking,
    projectPath,
    projectId,
    errorLog,
    parsedError,
    sendText,
    notifyChat,
    onFixVerified,
    onRestart,
    loadAuditAll,
  ])

  const handleStopAutoFix = useCallback(() => {
    autoFixAbortRef.current = true
    handleStopChat()
    setAutoFixing(false)
    notifyChat('info', 'Đã dừng quy trình tự sửa lỗi.')
  }, [handleStopChat, notifyChat])

  // ─── Audit Undo ↔ Redo 2 chiều ───
  const handleUndoChange = useCallback(
    async (changeId: string, force = false) => {
      if (!projectId) return {}
      setBusyChangeId(changeId)
      try {
        const res = await api.ai.changes.undo(projectId, changeId, force)
        if (res.changes) setChanges(res.changes)
        if (res.conflict) return { conflict: true, conflictMessage: res.conflictMessage }
        if (res.ok) {
          onAppliedRef.current?.()
          void loadAuditAll()
          notifyChat('ok', 'Đã hoàn tác bản sửa AI (bấm Khôi phục bản sửa nếu muốn lấy lại).')
        } else if (res.error) {
          notifyChat('err', res.error)
        }
        return {}
      } catch (err) {
        notifyChat('err', (err as Error).message)
        return {}
      } finally {
        setBusyChangeId(null)
      }
    },
    [projectId, loadAuditAll, notifyChat],
  )

  const handleRedoChange = useCallback(
    async (changeId: string, force = false) => {
      if (!projectId) return {}
      setBusyChangeId(changeId)
      try {
        const res = await api.ai.changes.redo(projectId, changeId, force)
        if (res.changes) setChanges(res.changes)
        if (res.conflict) return { conflict: true, conflictMessage: res.conflictMessage }
        if (res.ok) {
          onAppliedRef.current?.()
          void loadAuditAll()
          notifyChat('ok', 'Đã khôi phục lại bản sửa của AI vào mã nguồn!')
        } else if (res.error) {
          notifyChat('err', res.error)
        }
        return {}
      } catch (err) {
        notifyChat('err', (err as Error).message)
        return {}
      } finally {
        setBusyChangeId(null)
      }
    },
    [projectId, loadAuditAll, notifyChat],
  )

  // ─── Bridges Handlers ───
  const handleSelectBridge = useCallback(
    async (kind: AiBridgeKind) => {
      setActiveBridge(kind)
      try {
        if (kind === 'cli' && !selectedCli) {
          const first = detectedClis.find((cli) => cli.installed && cli.supportsRun)
          if (first) {
            setSelectedCli({ id: first.id })
            void loadCliModels(first.id)
          }
        }
        const updated = await api.ai.bridges.setActive(kind)
        setBridges((prev) => prev.map((b) => (b.kind === kind ? updated : b)))
        await refreshStatus()
        notifyChat('ok', `Đã chuyển cầu nối sang ${updated.name}.`)
      } catch (err) {
        notifyChat('err', `Không thể đổi cầu nối: ${(err as Error).message}`)
      }
    },
    [selectedCli, detectedClis, loadCliModels, refreshStatus, notifyChat],
  )

  const handleSelectCli = useCallback(
    async (cli: DetectedCli) => {
      if (!cli.installed || !cli.supportsRun) return
      setSelectedCli({ id: cli.id })
      setActiveBridge('cli')
      await api.ai.bridges.setActive('cli').catch(() => {})
      notifyChat('ok', `Đã chọn CLI: ${cli.name}`)
      void loadCliModels(cli.id)
      void refreshBridges()
    },
    [loadCliModels, notifyChat, refreshBridges],
  )

  // ─── Conversation Helpers ───
  const newConversation = useCallback(() => {
    if (thinking) handleStopChat()
    setConversationId(newConversationId())
    setMessages([])
    setDraft('')
    setAttachments([])
    setRetryText(null)
    setConvListOpen(false)
    setConvMenuOpen(false)
  }, [thinking, handleStopChat])

  const selectConversation = useCallback(
    (id: string) => {
      if (id === conversationId) {
        setConvListOpen(false)
        return
      }
      if (thinking) handleStopChat()
      setConversationId(id)
      setMessages([])
      setConvListOpen(false)
      setConvMenuOpen(false)
    },
    [conversationId, thinking, handleStopChat],
  )

  const deleteConversation = useCallback(
    async (id: string) => {
      if (!projectId) return
      if (!window.confirm('Xoá hội thoại này khỏi lịch sử?')) return
      await api.ai.chats.remove(projectId, id)
      const list = await loadConversations()
      if (id === conversationId) {
        setConversationId(list[0]?.id ?? newConversationId())
        setMessages([])
      }
      notifyChat('ok', 'Đã xoá hội thoại.')
    },
    [projectId, conversationId, loadConversations, notifyChat],
  )

  const clearAllConversations = useCallback(async () => {
    if (!projectId) return
    if (!window.confirm('Xoá toàn bộ lịch sử trò chuyện của dự án này?')) return
    await api.ai.chats.clear(projectId)
    setConversations([])
    setConversationId(newConversationId())
    setMessages([])
    setConvMenuOpen(false)
    notifyChat('ok', 'Đã xoá toàn bộ lịch sử trò chuyện.')
  }, [projectId, notifyChat])

  const handleKillSwitch = useCallback(async () => {
    try {
      const res = await api.ai.killSwitch()
      setThinking(false)
      setAutoFixing(false)
      setLiveStatus(null)
      notifyChat('ok', `Đã dừng khẩn cấp ${res.count} tiến trình AI.`)
      void loadAuditAll()
    } catch (err) {
      notifyChat('err', (err as Error).message)
    }
  }, [notifyChat, loadAuditAll])

  // ─── Turn-level Undo (hoàn tác tệp về snapshot, vẫn khôi phục lại được trong Audit!) ───
  const handleOpenTurnUndo = useCallback(
    async (targetMsg: ChatUiMessage, targetIndex: number) => {
      const targetAt = targetMsg.at ?? 0
      const currentChanges = projectId ? await api.ai.changes.list(projectId).catch(() => changes) : changes
      setChanges(currentChanges)

      const affected = currentChanges.filter((chg) => {
        if (chg.status !== 'applied') return false
        if (targetAt && chg.createdAt) return chg.createdAt >= targetAt - 2000
        return false
      })

      const items: AiUndoItem[] = affected.map((chg) => ({
        file: chg.file.split(/[\\/]/).pop() || chg.file,
        added: chg.removed ?? 0,
        removed: chg.added ?? 0,
        changeId: chg.id,
      }))

      setUndoTarget({ message: targetMsg, index: targetIndex, items, affectedChanges: affected })
      setRevertFilesChecked(true)
    },
    [changes, projectId],
  )

  const handleConfirmTurnUndo = useCallback(async () => {
    if (!undoTarget || undoingTurn) return
    setUndoingTurn(true)
    try {
      const { message, index, affectedChanges } = undoTarget
      if (revertFilesChecked && projectId && affectedChanges.length > 0) {
        for (const chg of affectedChanges) {
          await api.ai.changes.undo(projectId, chg.id, true).catch(() => {})
        }
        onAppliedRef.current?.()
        await loadAuditAll()
      }

      const remaining = messages.slice(0, index)
      setMessages(remaining)
      if (message.role === 'user' && message.text) setDraft(message.text)

      if (projectId) {
        const entries: AiChatEntry[] = remaining.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          at: m.at ?? Date.now(),
          plan: m.plan,
          tools: m.tools,
          changeIds: m.changeIds,
          conversationId,
        }))
        await api.ai.chats.rewrite(projectId, entries, conversationId)
      }
      notifyChat('ok', 'Đã quay lui tin nhắn (các tệp hoàn tác vẫn có thể Khôi phục lại trong Audit).')
      setUndoTarget(null)
    } catch (err) {
      notifyChat('err', (err as Error).message)
    } finally {
      setUndoingTurn(false)
    }
  }, [undoTarget, undoingTurn, revertFilesChecked, projectId, messages, conversationId, loadAuditAll, notifyChat])

  // ─── File / Image / Folder Attachments ───
  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files?.length) return
    const next: ChatAttachment[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const filePath = (file as unknown as { path?: string }).path || file.name
      let content = ''
      try {
        content = await file.text()
      } catch {}
      next.push({
        id: `file-${Date.now()}-${i}`,
        type: 'file',
        name: file.name,
        path: filePath,
        size: file.size,
        content: content.slice(0, 10000),
      })
    }
    setAttachments((prev) => [...prev, ...next])
    e.target.value = ''
    notifyChat('ok', `Đã đính kèm ${next.length} tệp.`)
  }

  const handleFolderSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files?.length) return
    const firstPath = files[0].webkitRelativePath || ''
    const folderName = firstPath.split('/')[0] || 'Thư mục'
    const folderFullPath = (files[0] as unknown as { path?: string }).path
      ? (files[0] as unknown as { path: string }).path.replace(/[\\/][^\\/]+$/, '')
      : folderName
    setAttachments((prev) => [
      ...prev,
      { id: `folder-${Date.now()}`, type: 'folder', name: folderName, path: folderFullPath },
    ])
    e.target.value = ''
    notifyChat('ok', `Đã đính kèm thư mục "${folderName}".`)
  }

  const handleImagesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files?.length) return
    const next: ChatAttachment[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.readAsDataURL(file)
      })
      next.push({ id: `img-${Date.now()}-${i}`, type: 'image', name: file.name, dataUrl, size: file.size })
    }
    setAttachments((prev) => [...prev, ...next])
    e.target.value = ''
    notifyChat('ok', `Đã đính kèm ${next.length} ảnh.`)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile()
        if (!file) continue
        const reader = new FileReader()
        reader.onload = () => {
          setAttachments((prev) => [
            ...prev,
            {
              id: `paste-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              type: 'image',
              name: `Ảnh dán ${new Date().toLocaleTimeString('vi-VN')}`,
              dataUrl: String(reader.result || ''),
              size: file.size,
            },
          ])
          notifyChat('ok', 'Đã dán ảnh từ clipboard.')
        }
        reader.readAsDataURL(file)
      }
    }
  }

  const changesById = useMemo(() => {
    const map = new Map<string, AiChange>()
    for (const c of changes) map.set(c.id, c)
    return map
  }, [changes])

  const activeCli = detectedClis.find((cli) => cli.id === selectedCli?.id)
  const activeBridgeObj = bridges.find((b) => b.kind === activeBridge)
  const bridgePillLabel =
    activeBridge === 'ide'
      ? 'IDE WS'
      : activeBridge === 'cli'
        ? activeCli?.name || selectedCli?.id || 'CLI'
        : activeBridge === 'ollama'
          ? `Ollama · ${status?.ollamaModel || 'local'}`
          : status?.model || (status?.provider === 'gemini' ? 'Gemini' : 'OpenAI')

  const activeConversation = conversations.find((item) => item.id === conversationId)
  const conversationTitle = activeConversation?.title || 'Hội thoại mới'
  const displayConversations = useMemo(() => {
    const list = conversations.some((item) => item.id === conversationId)
      ? [...conversations]
      : [
          {
            id: conversationId,
            title: conversationTitle,
            updatedAt: Date.now(),
            messageCount: messages.length,
          } satisfies AiConversationSummary,
          ...conversations,
        ]
    return list.sort((a, b) =>
      convSort === 'new' ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt,
    )
  }, [conversations, conversationId, conversationTitle, convSort, messages.length])

  const enabledSkillsCount = useMemo(
    () => skills.filter((s) => s.enabled && !s.overriddenBy).length,
    [skills],
  )

  if (!open) return null

  return (
    <aside className="pm-ai-panel" role="complementary" aria-label="Trợ lý AI">
      {/* ── Header gọn kiểu Antigravity ── */}
      <div className="pm-ai-panel__hd">
        <span className="pm-ai-panel__logo">
          <Sparkles size={14} />
        </span>
        <button
          type="button"
          className="pm-ai-panel__title"
          onClick={() => {
            setConvListOpen((v) => {
              if (!v) void loadConversations()
              return !v
            })
          }}
          title={`${conversationTitle} — mở danh sách hội thoại`}
        >
          <b>{conversationTitle}</b>
          <span>{projectName || 'Chưa mở dự án'}</span>
        </button>

        <button
          type="button"
          className={`pm-ai-bridge__btn is-${activeBridgeObj?.status || 'offline'}`}
          onClick={() => setTab(tab === 'bridges' ? 'chat' : 'bridges')}
          title="Mở trung tâm Cầu nối AI (API Cloud, Ollama, CLI, IDE WebSocket & MCP)"
        >
          <span className={`pm-ai-dot is-${activeBridgeObj?.status || 'offline'}`} />
          <span>{bridgePillLabel}</span>
        </button>

        <div className="pm-ai-hd-actions">
          <button type="button" className="pm-ibtn" onClick={newConversation} title="Hội thoại mới">
            <Plus size={14} />
          </button>
          <button
            ref={convMenuBtnRef}
            type="button"
            className={`pm-ibtn ${convMenuOpen ? 'on' : ''}`}
            onClick={() => {
              if (convMenuBtnRef.current) {
                const r = convMenuBtnRef.current.getBoundingClientRect()
                setConvMenuPos({
                  top: Math.round(r.bottom + 4),
                  right: Math.max(8, Math.round(window.innerWidth - r.right)),
                })
              }
              setConvMenuOpen((v) => !v)
            }}
            title="Tuỳ chọn hội thoại"
          >
            <EllipsisVertical size={14} />
          </button>
          <button
            type="button"
            className={`pm-ibtn ${convListOpen ? 'on' : ''}`}
            onClick={() => {
              setConvListOpen((v) => {
                if (!v) void loadConversations()
                return !v
              })
            }}
            title="Danh sách hội thoại"
          >
            <PanelLeft size={14} />
          </button>
          <button type="button" className="pm-ibtn" onClick={onClose} title="Đóng trợ lý AI (Ctrl+Shift+A)">
            <X size={14} />
          </button>
        </div>
      </div>

      {/* ── Drawer danh sách hội thoại ── */}
      {convListOpen && (
        <div className="pm-ai-conv-drawer" role="dialog" aria-label="Danh sách hội thoại">
          <div className="pm-ai-conv-drawer__hd">
            <button
              type="button"
              className="pm-ai-conv-close"
              onClick={() => setConvListOpen(false)}
              title="Đóng danh sách"
            >
              <X size={15} />
            </button>
          </div>

          <button type="button" className="pm-ai-conv-new" onClick={newConversation}>
            <Plus size={15} />
            <span>Hội thoại mới</span>
          </button>

          <button
            type="button"
            className="pm-ai-conv-custom"
            onClick={() => {
              setConvListOpen(false)
              setTab('skills')
            }}
          >
            <BookOpen size={14} />
            <span>Skills &amp; Tuỳ biến AI ({enabledSkillsCount})</span>
          </button>

          <button
            type="button"
            className="pm-ai-conv-custom"
            onClick={() => {
              setConvListOpen(false)
              setTab('bridges')
            }}
          >
            <Plug size={14} />
            <span>Cầu nối &amp; MCP Servers</span>
          </button>

          <div className="pm-ai-conv-sec">
            <span>Lịch sử hội thoại</span>
            <div className="pm-ai-conv-sec__actions">
              <button
                type="button"
                className={convSort === 'old' ? 'is-on' : ''}
                onClick={() => setConvSort((v) => (v === 'new' ? 'old' : 'new'))}
                title={convSort === 'new' ? 'Mới nhất trước' : 'Cũ nhất trước'}
              >
                <SlidersHorizontal size={13} />
              </button>
            </div>
          </div>

          <div className="pm-ai-conv-list">
            {displayConversations.map((conv) => (
              <div className="pm-ai-conv-row" key={conv.id}>
                <button
                  type="button"
                  className={`pm-ai-conv-item ${conv.id === conversationId ? 'is-on' : ''}`}
                  onClick={() => selectConversation(conv.id)}
                  title={conv.title}
                >
                  <span className="pm-ai-conv-item__main">
                    <span className="pm-ai-conv-item__title">{conv.title}</span>
                    <span className="pm-ai-conv-item__sub">
                      <Folder size={10} />
                      {projectName || 'Chưa mở dự án'}
                    </span>
                  </span>
                  <span className="pm-ai-conv-item__time">{conversationAge(conv.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  className="pm-ai-conv-del"
                  title="Xoá hội thoại"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deleteConversation(conv.id)
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            {!convLoading && displayConversations.length === 0 && (
              <div className="pm-ai-conv-empty">Chưa có hội thoại nào</div>
            )}
          </div>
        </div>
      )}

      {/* ── Menu ⋮ ── */}
      {convMenuOpen &&
        createPortal(
          <>
            <div
              className="pm-ai-popover__scrim"
              style={{ position: 'fixed', inset: 0, zIndex: 99998 }}
              onClick={() => setConvMenuOpen(false)}
            />
            <div
              className="pm-ai-conv-menu"
              style={{ position: 'fixed', top: convMenuPos.top, right: convMenuPos.right, zIndex: 99999 }}
            >
              <button type="button" onClick={newConversation}>
                <Plus size={13} /> Hội thoại mới
              </button>
              <button
                type="button"
                onClick={() => {
                  setConvMenuOpen(false)
                  setConvListOpen(true)
                  void loadConversations()
                }}
              >
                <PanelLeft size={13} /> Danh sách hội thoại
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setConvMenuOpen(false)
                    onOpenSettings()
                  }}
                >
                  <SlidersHorizontal size={13} /> Cài đặt ứng dụng…
                </button>
              )}
              <div className="pm-ai-conv-menu__sep" />
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setConvMenuOpen(false)
                  void handleKillSwitch()
                }}
              >
                <Octagon size={13} /> Dừng khẩn cấp AI
              </button>
              <div className="pm-ai-conv-menu__sep" />
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setConvMenuOpen(false)
                  void deleteConversation(conversationId)
                }}
              >
                <Trash2 size={13} /> Xoá hội thoại này
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setConvMenuOpen(false)
                  void clearAllConversations()
                }}
              >
                <Trash2 size={13} /> Xoá toàn bộ lịch sử
              </button>
            </div>
          </>,
          document.body,
        )}

      {/* ── 4 Tab tinh gọn kiểu Antigravity: Chat · Skills · Cầu nối · Audit ── */}
      <div className="pm-ai-tabs" role="tablist">
        {TABS.map((item) => {
          const Icon = item.icon
          const badge =
            item.id === 'skills'
              ? enabledSkillsCount
              : item.id === 'audit'
                ? changes.length
                : 0
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`pm-ai-tab ${tab === item.id ? 'is-on' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <Icon size={12} />
              <span>{item.label}</span>
              {badge > 0 && <em>{badge}</em>}
            </button>
          )
        })}
      </div>

      {chatNotice && (
        <div className={`pm-ai-notice is-${chatNotice.kind}`} role="status">
          {chatNotice.kind === 'ok' && <Check size={12} />}
          {chatNotice.kind === 'err' && <AlertTriangle size={12} />}
          {chatNotice.kind === 'info' && <Sparkles size={12} />}
          <span>{chatNotice.text}</span>
          <button
            type="button"
            className="pm-ai-notice__close"
            onClick={() => setChatNotice(null)}
            title="Đóng thông báo"
          >
            <X size={11} />
          </button>
        </div>
      )}

      {/* ── Nội dung từng Tab ── */}
      <div className="pm-ai-panel__body">
        {tab === 'chat' && (
          <AiChatTab
            messages={messages}
            changesById={changesById}
            skills={skills}
            activeSkillNames={activeSkillNames}
            onToggleActiveSkill={(name) =>
              setActiveSkillNames((prev) =>
                prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name],
              )
            }
            thinking={thinking}
            liveStatus={liveStatus}
            elapsed={elapsed}
            activeAssistantId={assistantId.current}
            draft={draft}
            onDraftChange={setDraft}
            attachments={attachments}
            onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
            onFilesSelected={handleFilesSelected}
            onFolderSelected={handleFolderSelected}
            onImagesSelected={handleImagesSelected}
            onPaste={handlePaste}
            waitingPickMode={waitingPickMode}
            onPickElement={() => {
              setWaitingPickMode('single')
              window.dispatchEvent(new CustomEvent('pixelmind:enable-inspect', { detail: { mode: 'single' } }))
              notifyChat('info', 'Hãy nhấp vào 1 phần tử trên Canvas để đính kèm.')
            }}
            onPickArea={() => {
              setWaitingPickMode('area')
              window.dispatchEvent(new CustomEvent('pixelmind:enable-inspect', { detail: { mode: 'area' } }))
              notifyChat('info', 'Hãy kéo chuột khoanh vùng nhiều phần tử trên Canvas.')
            }}
            onCancelPick={() => {
              setWaitingPickMode(null)
              window.dispatchEvent(
                new CustomEvent('pixelmind:enable-inspect', { detail: { mode: null, enabled: false } }),
              )
            }}
            contexts={contexts}
            onToggleContext={(id) => {
              setContexts((prev) =>
                prev.map((item) => (item.id === id ? { ...item, checked: !item.checked } : item)),
              )
              setPack(null)
            }}
            pack={pack}
            packLoading={packLoading}
            onPreviewContext={async () => {
              setPackLoading(true)
              try {
                await buildContext()
              } finally {
                setPackLoading(false)
              }
            }}
            selected={selected}
            parsedError={parsedError}
            errorLog={errorLog}
            autoFixing={autoFixing}
            onRunAutoFix={() => void handleRunAutoFix()}
            onStopAutoFix={handleStopAutoFix}
            retryText={retryText}
            onRetry={() => {
              if (!retryText || thinking) return
              const t = retryText
              setRetryText(null)
              void sendText(t, false)
            }}
            onSend={handleSend}
            onStop={handleStopChat}
            onCopyMessage={(text) => {
              void navigator.clipboard.writeText(text)
              notifyChat('ok', 'Đã sao chép tin nhắn.')
            }}
            onOpenTurnUndo={(msg, idx) => void handleOpenTurnUndo(msg, idx)}
            onQuickUndoChange={(cid) => void handleUndoChange(cid)}
            onQuickRedoChange={(cid) => void handleRedoChange(cid)}
            onOpenChangedFile={onOpenChangedFile}
            onOpenAudit={() => setTab('audit')}
            busyChangeId={busyChangeId}
            placeholder={
              activeBridge === 'cli' && activeCli
                ? `Giao việc cho ${activeCli.name}… (Enter để gửi, @skill để gọi skill)`
                : activeBridge === 'ollama'
                  ? `Nhập yêu cầu cho Ollama (${status?.ollamaModel || 'local'})…`
                  : 'Nhập yêu cầu cho AI… (Enter để gửi, Shift+Enter xuống dòng)'
            }
            composerInputRef={composerInputRef}
          />
        )}

        {tab === 'skills' && (
          <AiSkillsTab
            projectPath={projectPath}
            skills={skills}
            loading={skillsLoading}
            discoverExternal={discoverExternalSkills}
            onRefresh={() => void loadSkills()}
            onSkillsUpdated={setSkills}
            onToggleDiscoverExternal={(enabled) => {
              setDiscoverExternalSkills(enabled)
              void api.store.updateSettings({ aiDiscoverAntigravitySkills: enabled }).then(() => loadSkills())
            }}
            onInsertMention={(skillName) => {
              setActiveSkillNames((prev) => (prev.includes(skillName) ? prev : [...prev, skillName]))
              setTab('chat')
              window.setTimeout(() => composerInputRef.current?.focus(), 60)
              notifyChat('ok', `Đã gắn @${skillName} vào khung Chat.`)
            }}
            onNotify={notifyChat}
          />
        )}

        {tab === 'bridges' && (
          <AiBridgesTab
            projectId={projectId}
            projectPath={projectPath}
            activeBridge={activeBridge}
            bridges={bridges}
            status={status}
            detectedClis={detectedClis}
            scanningClis={scanningClis}
            selectedCli={selectedCli}
            cliModels={cliModels}
            loadingCliModels={loadingCliModels}
            onSelectBridge={handleSelectBridge}
            onRefreshAll={async () => {
              await Promise.all([refreshStatus(), refreshBridges()])
            }}
            onScanClis={scanLocalClis}
            onSelectCli={handleSelectCli}
            onSelectCliModel={(model) =>
              setSelectedCli((prev) => (prev ? { ...prev, model } : prev))
            }
            onNotify={notifyChat}
          />
        )}

        {tab === 'audit' && (
          <AiAuditTab
            projectId={projectId}
            changes={changes}
            auditLogs={auditLogs}
            toolLogs={toolLogs}
            costStats={costStats}
            busyChangeId={busyChangeId}
            onUndoChange={handleUndoChange}
            onRedoChange={handleRedoChange}
            onOpenChangedFile={onOpenChangedFile}
            onRefresh={() => void loadAuditAll()}
            onClearAudit={() => {
              void api.ai.audit.clear(projectId).then(() => {
                setAuditLogs([])
                notifyChat('ok', 'Đã xoá nhật ký sự kiện Audit.')
              })
            }}
            onKillSwitch={() => void handleKillSwitch()}
            onUpdateBudget={async (tokens) => {
              if (!projectId) return
              const next = await api.ai.cost.setBudget(projectId, tokens)
              setCostStats(next)
              notifyChat('ok', `Đã cập nhật hạn mức: ${next.budgetTokens.toLocaleString()} tokens.`)
            }}
            onResetCost={async () => {
              await api.ai.cost.reset(projectId)
              await loadAuditAll()
              notifyChat('ok', 'Đã đặt lại bộ đếm token.')
            }}
          />
        )}
      </div>

      {/* ── Footer nhanh ── */}
      <div className="pm-ai-panel__ft">
        <button type="button" className="pm-ai-ft-btn" onClick={onOpenDesign} title="Chuyển ảnh thiết kế thành mã">
          <ImageIcon size={12} />
          <span>Design → Code</span>
        </button>
        <button type="button" className="pm-ai-ft-btn" onClick={onOpenTheme} title="Sinh theme và nội dung mẫu">
          <Palette size={12} />
          <span>Theme</span>
        </button>
      </div>

      {/* ── Hộp thoại xác nhận quay lui hội thoại (tiếng Việt nhất quán) ── */}
      {undoTarget && (
        <div className="pm-ai-undo-overlay" onClick={() => { if (!undoingTurn) setUndoTarget(null) }}>
          <div className="pm-ai-undo-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="pm-ai-undo-dialog__hd">
              <h3 className="pm-ai-undo-dialog__title">Xác nhận quay lui hội thoại</h3>
              <button
                type="button"
                className="pm-ai-undo-dialog__close"
                onClick={() => { if (!undoingTurn) setUndoTarget(null) }}
                disabled={undoingTurn}
                title="Đóng (Esc)"
              >
                <X size={15} />
              </button>
            </div>

            <div className="pm-ai-undo-dialog__desc">
              {undoTarget.items.length === 0
                ? 'Quay lui về trước tin nhắn này sẽ không ảnh hưởng tới tệp mã nguồn.'
                : 'Chọn hoàn tác tệp sẽ trả các tệp sau về trước lượt sửa (vẫn có thể Khôi phục bản sửa trong tab Audit):'}
            </div>

            {undoTarget.items.length > 0 && (
              <>
                <label className="pm-ai-undo-check">
                  <input
                    type="checkbox"
                    checked={revertFilesChecked}
                    onChange={(e) => setRevertFilesChecked(e.target.checked)}
                  />
                  <span>Hoàn tác các tệp đã chỉnh sửa ({undoTarget.items.length})</span>
                </label>

                {revertFilesChecked && (
                  <div className="pm-ai-undo-files">
                    {undoTarget.items.map((item, idx) => (
                      <div key={`${item.file}-${idx}`} className="pm-ai-undo-file-row">
                        {renderFileBadge(item.file)}
                        <span className="pm-ai-undo-file-name" title={item.file}>
                          {item.file}
                        </span>
                        <span className="pm-ai-undo-file-stats">
                          <span className="pm-ai-undo-diff-add">+{item.added}</span>
                          <span className="pm-ai-undo-diff-del">-{item.removed}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            <div className="pm-ai-undo-dialog__ft">
              <button
                type="button"
                className="pm-ai-undo-btn-cancel"
                onClick={() => setUndoTarget(null)}
                disabled={undoingTurn}
              >
                Huỷ
              </button>
              <button
                type="button"
                className="pm-ai-undo-btn-confirm"
                onClick={() => void handleConfirmTurnUndo()}
                disabled={undoingTurn}
              >
                {undoingTurn ? 'Đang xử lý…' : 'Xác nhận'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}

export default AIPanel
