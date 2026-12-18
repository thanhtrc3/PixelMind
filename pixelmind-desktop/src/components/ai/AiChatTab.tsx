import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  Image as ImageIcon,
  Layers,
  Octagon,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Undo2,
  Wand2,
  Wrench,
  X,
} from 'lucide-react'
import type {
  AiChange,
  AiContextResult,
  AiPlanStep,
  AiSkill,
  AiToolActivity,
} from '@shared/ai'
import type { ParsedError } from '../../lib/errorParser'
import type { AiSelectedElement } from '../../lib/aiMock'
import { formatRelativeFileLabel } from '../../lib/workspaceQol'
import { AiMessageContent } from './AiMarkdown'

export interface ChatAttachment {
  id: string
  type: 'file' | 'folder' | 'image' | 'element' | 'area'
  name: string
  path?: string
  dataUrl?: string
  size?: number
  content?: string
  tag?: string
  selector?: string
  count?: number
  elements?: Array<{
    tag: string
    id?: string
    className?: string
    text?: string
    selector?: string
    outerHTML?: string
  }>
}

export interface ChatUiMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  time: string
  at?: number
  failed?: boolean
  plan?: AiPlanStep[]
  tools?: AiToolActivity[]
  changeIds?: string[]
  attachments?: ChatAttachment[]
  skills?: string[]
}

export interface ContextOption {
  id: 'selection' | 'source' | 'tokens' | 'wires' | 'logs' | 'project'
  label: string
  checked: boolean
}

interface AiChatTabProps {
  messages: ChatUiMessage[]
  changesById: Map<string, AiChange>
  skills: AiSkill[]
  activeSkillNames: string[]
  onToggleActiveSkill: (name: string) => void
  thinking: boolean
  liveStatus: { text: string; phase: string } | null
  elapsed: number
  activeAssistantId: string | null
  draft: string
  onDraftChange: (value: string) => void
  attachments: ChatAttachment[]
  onRemoveAttachment: (id: string) => void
  onFilesSelected: (e: React.ChangeEvent<HTMLInputElement>) => void
  onFolderSelected: (e: React.ChangeEvent<HTMLInputElement>) => void
  onImagesSelected: (e: React.ChangeEvent<HTMLInputElement>) => void
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  waitingPickMode: 'single' | 'area' | null
  onPickElement: () => void
  onPickArea: () => void
  onCancelPick: () => void
  contexts: ContextOption[]
  onToggleContext: (id: ContextOption['id']) => void
  pack: AiContextResult | null
  packLoading: boolean
  onPreviewContext: () => Promise<void>
  selected?: AiSelectedElement | null
  parsedError?: ParsedError | null
  errorLog?: string
  autoFixing: boolean
  onRunAutoFix: () => void
  onStopAutoFix: () => void
  retryText: string | null
  onRetry: () => void
  onSend: () => void
  onStop: () => void
  onCopyMessage: (text: string) => void
  onOpenTurnUndo: (msg: ChatUiMessage, index: number) => void
  onQuickUndoChange: (changeId: string) => void
  onQuickRedoChange: (changeId: string) => void
  onOpenChangedFile?: (chg: AiChange) => void
  onOpenAudit: () => void
  busyChangeId: string | null
  placeholder: string
  composerInputRef: React.RefObject<HTMLTextAreaElement | null>
}

const formatRelativeOrTime = (at?: number, fallback?: string) => {
  if (!at) return fallback || ''
  const diffSec = Math.floor((Date.now() - at) / 1000)
  if (diffSec < 60) return 'Vừa xong'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}p trước`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}g trước`
  return fallback || ''
}

const ToolActivityList = ({ tools }: { tools: AiToolActivity[] }) => {
  const [expanded, setExpanded] = useState(false)
  const [openToolId, setOpenToolId] = useState<string | null>(null)
  const runningCount = tools.filter((t) => t.status === 'running').length
  const errorCount = tools.filter((t) => t.status === 'error').length
  const latest = tools[tools.length - 1]

  return (
    <div className={`pm-ai-tool-group ${runningCount > 0 ? 'is-running' : ''}`}>
      <button
        type="button"
        className="pm-ai-tool-group__hd"
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded || runningCount > 0 ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {runningCount > 0 ? <RefreshCw size={11} className="pm-spin" /> : <Wrench size={11} />}
        <span className="pm-ai-tool-group__title">
          {runningCount > 0
            ? `Đang chạy ${latest?.name || 'công cụ'}${latest?.argsSummary ? ` · ${latest.argsSummary}` : ''} (${tools.length} bước)`
            : `Đã chạy ${tools.length} bước${errorCount ? ` · ${errorCount} lỗi` : ''}`}
        </span>
      </button>

      {(expanded || runningCount > 0) && (
        <div className="pm-ai-tool-group__list">
          {tools.map((t) => {
            const isOpen = openToolId === t.id
            return (
              <div key={t.id} className={`pm-ai-tool-row is-${t.status}`}>
                <button
                  type="button"
                  className="pm-ai-tool-row__hd"
                  onClick={() => setOpenToolId(isOpen ? null : t.id)}
                >
                  <span className="pm-ai-tool-row__dot">
                    {t.status === 'running' && <RefreshCw size={10} className="pm-spin" />}
                    {t.status === 'ok' && <Check size={10} strokeWidth={2.5} />}
                    {t.status === 'error' && <X size={10} strokeWidth={2.5} />}
                  </span>
                  <b className="pm-ai-tool-row__name">{t.name}</b>
                  {t.argsSummary && <span className="pm-ai-tool-row__arg">{t.argsSummary}</span>}
                  {typeof t.added === 'number' && (
                    <span className="pm-ai-diff__stat">
                      <b className="is-add">+{t.added}</b>
                      <b className="is-del">−{t.removed ?? 0}</b>
                    </span>
                  )}
                  {typeof t.durationMs === 'number' && (
                    <span className="pm-ai-tool-row__ms">{t.durationMs}ms</span>
                  )}
                </button>
                {isOpen && t.detail && <pre className="pm-ai-tool-row__detail">{t.detail}</pre>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export const AiChatTab = ({
  messages,
  changesById,
  skills,
  activeSkillNames,
  onToggleActiveSkill,
  thinking,
  liveStatus,
  elapsed,
  activeAssistantId,
  draft,
  onDraftChange,
  attachments,
  onRemoveAttachment,
  onFilesSelected,
  onFolderSelected,
  onImagesSelected,
  onPaste,
  waitingPickMode,
  onPickElement,
  onPickArea,
  onCancelPick,
  contexts,
  onToggleContext,
  pack,
  packLoading,
  onPreviewContext,
  selected,
  parsedError,
  errorLog,
  autoFixing,
  onRunAutoFix,
  onStopAutoFix,
  retryText,
  onRetry,
  onSend,
  onStop,
  onCopyMessage,
  onOpenTurnUndo,
  onQuickUndoChange,
  onQuickRedoChange,
  onOpenChangedFile,
  onOpenAudit,
  busyChangeId,
  placeholder,
  composerInputRef,
}: AiChatTabProps) => {
  const listRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const addWrapRef = useRef<HTMLDivElement>(null)
  const ctxPopoverRef = useRef<HTMLDivElement>(null)
  const ctxBtnRef = useRef<HTMLButtonElement>(null)
  const skillPopoverRef = useRef<HTMLDivElement>(null)
  const skillBtnRef = useRef<HTMLButtonElement>(null)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [ctxPopoverOpen, setCtxPopoverOpen] = useState(false)
  const [skillPickerOpen, setSkillPickerOpen] = useState(false)
  const [showPackJson, setShowPackJson] = useState(false)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [expandedChangeIds, setExpandedChangeIds] = useState<Record<string, boolean>>({})
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!addMenuOpen && !ctxPopoverOpen && !skillPickerOpen) return
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (addMenuOpen && !addWrapRef.current?.contains(target)) {
        setAddMenuOpen(false)
      }
      if (
        ctxPopoverOpen &&
        !ctxPopoverRef.current?.contains(target) &&
        !ctxBtnRef.current?.contains(target)
      ) {
        setCtxPopoverOpen(false)
      }
      if (
        skillPickerOpen &&
        !skillPopoverRef.current?.contains(target) &&
        !skillBtnRef.current?.contains(target)
      ) {
        setSkillPickerOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setAddMenuOpen(false)
      setCtxPopoverOpen(false)
      setSkillPickerOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [addMenuOpen, ctxPopoverOpen, skillPickerOpen])

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    },
    [],
  )

  const handleCopy = (msgId: string, text: string) => {
    onCopyMessage(text)
    setCopiedMsgId(msgId)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedMsgId((cur) => (cur === msgId ? null : cur))
      copyTimerRef.current = null
    }, 1500)
  }

  const enabledSkills = useMemo(
    () => skills.filter((s) => s.enabled && !s.overriddenBy),
    [skills],
  )

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, thinking])

  const checkedCtxCount = contexts.filter((c) => c.checked).length

  return (
    <>
      {/* Banner sửa lỗi build 1-click khi phát hiện lỗi thật */}
      {(parsedError || errorLog) && (
        <div className="pm-ai-err-banner">
          <div className="pm-ai-err-banner__main">
            <AlertTriangle size={13} />
            <div className="pm-ai-err-banner__txt">
              <b>{parsedError?.title || 'Phát hiện lỗi biên dịch / chạy dự án'}</b>
              <span>
                {parsedError?.file
                  ? `${parsedError.file}${parsedError.line ? `:${parsedError.line}` : ''}`
                  : (parsedError?.summary || errorLog || '').slice(0, 90)}
              </span>
            </div>
          </div>
          {autoFixing ? (
            <button type="button" className="btn xs is-danger-soft" onClick={onStopAutoFix}>
              <Octagon size={10} /> Dừng
            </button>
          ) : (
            <button
              type="button"
              className="btn xs primary"
              disabled={thinking}
              onClick={onRunAutoFix}
              title="AI đọc lỗi, sửa trực tiếp mã nguồn và chạy build kiểm chứng"
            >
              <Wand2 size={11} /> AI tự sửa
            </button>
          )}
        </div>
      )}

      {/* Luồng tin nhắn */}
      <div className="pm-ai-chat" ref={listRef}>
        {messages.length === 0 && (
          <div className="pm-ai-empty">
            <Sparkles size={22} />
            <b>Trợ lý AI sẵn sàng</b>
            <span>
              AI đọc trực tiếp mã nguồn, phần tử đang chọn và các <b>Skills</b> của bạn, áp dụng thay đổi ngay xuống dự án — mọi tệp sửa đều có <b>Hoàn tác ↔ Khôi phục</b> ở tab Audit.
            </span>
            {enabledSkills.length > 0 && (
              <div className="pm-ai-empty-skills">
                {enabledSkills.slice(0, 4).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`pm-ai-chip ${activeSkillNames.includes(s.name) ? 'is-on' : ''}`}
                    onClick={() => onToggleActiveSkill(s.name)}
                    title={s.description}
                  >
                    @{s.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((message, index) => {
          const isAssistant = message.role === 'assistant'
          const isActiveLive = thinking && message.id === activeAssistantId
          const hasTools = Boolean(isAssistant && message.tools && message.tools.length > 0)
          // Không lặp lại danh sách plan khi đã có ToolActivityList (tránh 2 khung trùng nội dung)
          const showPlan = Boolean(!hasTools && message.plan && message.plan.length > 0)
          const editedChanges = (message.changeIds ?? [])
            .map((cid) => changesById.get(cid))
            .filter((c): c is AiChange => Boolean(c))

          return (
            <div key={message.id} className={`pm-ai-msg is-${message.role}`}>
              <div className="pm-ai-msg__col">
                {message.skills && message.skills.length > 0 && (
                  <div className="pm-ai-msg__skills">
                    {message.skills.map((s) => (
                      <span key={s} className="pm-ai-skill-tag">
                        @{s}
                      </span>
                    ))}
                  </div>
                )}

                {message.attachments && message.attachments.length > 0 && (
                  <div className="pm-ai-msg__attachments">
                    {message.attachments.map((att) => (
                      <div key={att.id} className={`pm-ai-att pm-ai-att--${att.type}`} title={att.path || att.name}>
                        {att.type === 'image' && att.dataUrl ? (
                          <div className="pm-ai-att__img-wrap">
                            <img src={att.dataUrl} alt={att.name} className="pm-ai-att__img" />
                          </div>
                        ) : (
                          <>
                            <span className="pm-ai-att__icon">
                              {att.type === 'file' && <FileCode2 size={11} />}
                              {att.type === 'folder' && <Folder size={11} />}
                              {att.type === 'element' && <Pencil size={11} style={{ color: '#a78bfa' }} />}
                              {att.type === 'area' && <BoxSelect size={11} style={{ color: '#38bdf8' }} />}
                            </span>
                            <span className="pm-ai-att__name">{att.name}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Trạng thái đang xử lý (1 dòng gọn chuẩn Antigravity, không bao giờ tràn) */}
                {isActiveLive && (
                  <div className="pm-ai-live">
                    <RefreshCw size={11} className="pm-spin" />
                    <span className="pm-ai-live__text" title={liveStatus?.text || 'Đang xử lý…'}>
                      {liveStatus?.text || 'Đang xử lý…'}
                    </span>
                    <span className="pm-ai-live__time">{elapsed}s</span>
                  </div>
                )}

                {/* 1 khối hoạt động công cụ gọn có thể gập/mở */}
                {hasTools && <ToolActivityList tools={message.tools!} />}

                {/* Danh sách bước (chỉ hiện khi IDE Bridge gửi plan mà không có tools) */}
                {showPlan && (
                  <div className="pm-ai-steps is-compact">
                    {message.plan!.map((s) => (
                      <div key={s.id} className={`pm-ai-step is-${s.status}`}>
                        <span className="pm-ai-step__icon">
                          {s.status === 'done' && <Check size={10} strokeWidth={2.5} />}
                          {s.status === 'running' && <RefreshCw size={10} className="pm-spin" />}
                          {s.status === 'failed' && <AlertTriangle size={10} />}
                          {s.status === 'pending' && <CircleDot size={10} />}
                        </span>
                        <span className="pm-ai-step__label">{s.label}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Nội dung tin nhắn: User = bong bóng gọn bên phải; AI = văn bản phẳng toàn chiều rộng chuẩn Antigravity */}
                {Boolean(message.text) && (
                  <div
                    className={
                      isAssistant
                        ? `pm-ai-prose ${message.failed ? 'is-failed' : ''}`
                        : `pm-ai-bubble ${message.failed ? 'is-failed' : ''}`
                    }
                  >
                    <AiMessageContent text={message.text} isUser={message.role === 'user'} />
                  </div>
                )}

                {/* Thẻ các tệp AI vừa chỉnh sửa trực tiếp + Hoàn tác ↔ Khôi phục ngay tại chỗ */}
                {editedChanges.length > 0 && (
                  <div className="pm-ai-edited-card">
                    <div className="pm-ai-edited-card__hd">
                      <span>
                        <FileCode2 size={11} /> Đã sửa {editedChanges.length} tệp
                      </span>
                      <button type="button" className="btn xs ghost" onClick={onOpenAudit}>
                        Audit
                      </button>
                    </div>
                    {editedChanges.map((chg) => {
                      const busy = busyChangeId === chg.id
                      const isApplied = chg.status === 'applied'
                      const isExpanded = Boolean(expandedChangeIds[chg.id])
                      const { name, parentDir } = formatRelativeFileLabel(chg.file)
                      return (
                        <div
                          key={chg.id}
                          className={`pm-ai-edited-item ${isExpanded ? 'is-open' : ''}`}
                          data-testid="ai-edited-file-row"
                          data-change-id={chg.id}
                        >
                          <div className="pm-ai-edited-row">
                            <button
                              type="button"
                              className="pm-ai-edited-row__toggle"
                              onClick={() =>
                                setExpandedChangeIds((prev) => ({ ...prev, [chg.id]: !prev[chg.id] }))
                              }
                              title={`${chg.file} — bấm để xem chi tiết thay đổi (Diff)`}
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                              <span className="pm-ai-edited-row__file">
                                <span className="pm-ai-edited-row__name">{name}</span>
                                {parentDir && <span className="pm-ai-edited-row__dir">{parentDir}</span>}
                              </span>
                            </button>
                            <span className="pm-ai-diff__stat">
                              <b className="is-add">+{chg.added}</b>
                              <b className="is-del">−{chg.removed}</b>
                            </span>
                            {onOpenChangedFile && (
                              <button
                                type="button"
                                className="pm-ibtn"
                                data-testid="ai-edited-open-file-btn"
                                style={{ width: 22, height: 22 }}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onOpenChangedFile(chg)
                                }}
                                title={`Mở ${chg.file} trong trình soạn thảo & tô sáng dòng đã sửa`}
                                aria-label={`Mở ${chg.file}`}
                              >
                                <ExternalLink size={11} />
                              </button>
                            )}
                            {isApplied ? (
                              <button
                                type="button"
                                className="btn xs pm-ai-btn-undo"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onQuickUndoChange(chg.id)
                                }}
                                title="Hoàn tác chỉnh sửa tệp này"
                              >
                                <Undo2 size={10} /> Hoàn tác
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn xs primary pm-ai-btn-redo"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onQuickRedoChange(chg.id)
                                }}
                                title="Khôi phục lại bản sửa của AI"
                              >
                                <Redo2 size={10} /> Khôi phục
                              </button>
                            )}
                          </div>
                          {isExpanded && (
                            <div className="pm-ai-diff__body pm-ai-edited-diff" data-testid="ai-edited-inline-diff">
                              <div className="pm-ai-edited-diff__hd">
                                <span className="pm-ai-diff__path" title={chg.file}>
                                  {chg.file}
                                </span>
                                {onOpenChangedFile && (
                                  <button
                                    type="button"
                                    className="btn xs ghost"
                                    onClick={() => onOpenChangedFile(chg)}
                                    title="Mở tệp và tô sáng các dòng vừa sửa"
                                  >
                                    <ExternalLink size={10} /> Mở code
                                  </button>
                                )}
                              </div>
                              {chg.summary && (
                                <div className="pm-ai-edited-diff__summary">{chg.summary}</div>
                              )}
                              {chg.diff.length > 0 ? (
                                chg.diff.map((line, lineIdx) => (
                                  <div key={lineIdx} className={`pm-ai-diff__line is-${line.kind}`}>
                                    <span className="pm-ai-diff__sign">
                                      {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
                                    </span>
                                    <code>{line.text || ' '}</code>
                                  </div>
                                ))
                              ) : (
                                <div className="pm-ai-edited-diff__empty">
                                  Không có dòng diff chi tiết cho thay đổi này.
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Chân tin nhắn: câu trả lời AI chỉ cần nút Sao chép; tin nhắn người dùng giữ Sao chép + Hoàn tác lượt */}
                {(message.text || !isActiveLive) && (
                  <div className="pm-ai-msg__ft">
                    <span className="pm-ai-msg__time">{formatRelativeOrTime(message.at, message.time)}</span>
                    {message.text && (
                      <div className="pm-ai-msg__actions">
                        <button
                          type="button"
                          className={`pm-ai-msg__btn ${copiedMsgId === message.id ? 'is-copied' : ''}`}
                          title={copiedMsgId === message.id ? 'Đã sao chép' : 'Sao chép nội dung'}
                          onClick={() => handleCopy(message.id, message.text)}
                        >
                          {copiedMsgId === message.id ? <Check size={11} /> : <Copy size={11} />}
                        </button>
                        {message.role === 'user' && (
                          <button
                            type="button"
                            className="pm-ai-msg__btn"
                            title="Quay lui hội thoại từ tin nhắn này"
                            onClick={() => onOpenTurnUndo(message, index)}
                          >
                            <Undo2 size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Gợi ý nhanh khi hội thoại trống */}
      {messages.length === 0 && (
        <div className="pm-ai-quick" style={{ flexWrap: 'wrap' }}>
          {[
            'Tối ưu bố cục phần tử đang chọn',
            'Đổi màu nút theo design tokens',
            'Kiểm tra & sửa lỗi responsive',
            'Giải thích cấu trúc trang này',
          ].map((label) => (
            <button key={label} type="button" className="pm-ai-chip" onClick={() => onDraftChange(label)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Khung soạn tin nhắn */}
      <div className="pm-ai-composer">
        <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }} onChange={onFilesSelected} />
        <input
          ref={folderInputRef}
          type="file"
          // @ts-expect-error webkitdirectory is standard in Chromium
          webkitdirectory=""
          directory=""
          multiple
          style={{ display: 'none' }}
          onChange={onFolderSelected}
        />
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={onImagesSelected}
        />

        {waitingPickMode && (
          <div className="pm-ai-picking-banner">
            <span className="pm-spin">
              <Pencil size={11} />
            </span>
            <span>
              {waitingPickMode === 'single'
                ? 'Hãy nhấp vào 1 phần tử trên Canvas để đính kèm…'
                : 'Hãy kéo chuột khoanh vùng nhiều phần tử trên Canvas…'}
            </span>
            <button type="button" className="pm-ai-picking-banner__cancel" onClick={onCancelPick}>
              Huỷ
            </button>
          </div>
        )}

        {/* Popover cấu hình Ngữ cảnh gọn (thay thế tab Ngữ cảnh cũ cồng kềnh) */}
        {ctxPopoverOpen && (
          <div ref={ctxPopoverRef} className="pm-ai-composer-popover">
            <div className="pm-ai-composer-popover__hd">
              <span>
                <Layers size={11} /> Ngữ cảnh gửi kèm AI ({checkedCtxCount}/{contexts.length})
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="btn xs"
                  disabled={packLoading}
                  onClick={() => {
                    if (showPackJson && pack) {
                      setShowPackJson(false)
                      return
                    }
                    void onPreviewContext().then(() => setShowPackJson(true))
                  }}
                >
                  {packLoading ? 'Đang gói…' : showPackJson && pack ? 'Ẩn gói JSON' : 'Xem gói JSON'}
                </button>
                <button type="button" className="pm-ibtn" onClick={() => setCtxPopoverOpen(false)}>
                  <X size={11} />
                </button>
              </div>
            </div>
            <div className="pm-ai-ctx-checks">
              {contexts.map((item) => (
                <label key={item.id} className="pm-ai-ctx-check">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={() => onToggleContext(item.id)}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            {showPackJson && pack && (
              <pre className="pm-ai-pack" style={{ maxHeight: 160, marginTop: 6 }}>
                {pack.json}
              </pre>
            )}
          </div>
        )}

        {/* Popover chọn @Skill nhanh */}
        {skillPickerOpen && (
          <div ref={skillPopoverRef} className="pm-ai-composer-popover">
            <div className="pm-ai-composer-popover__hd">
              <span>
                <Sparkles size={11} /> Kích hoạt trực tiếp Skill ({enabledSkills.length} đang bật)
              </span>
              <button type="button" className="pm-ibtn" onClick={() => setSkillPickerOpen(false)}>
                <X size={11} />
              </button>
            </div>
            {enabledSkills.length === 0 ? (
              <div className="pm-ai-hint">Chưa có Skill nào đang bật. Hãy tạo hoặc bật trong tab Skills.</div>
            ) : (
              <div className="pm-ai-skill-pick-list">
                {enabledSkills.map((s) => {
                  const picked = activeSkillNames.includes(s.name)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`pm-ai-skill-pick-row ${picked ? 'is-on' : ''}`}
                      onClick={() => onToggleActiveSkill(s.name)}
                    >
                      <span className="pm-ai-skill-pick-row__main">
                        <b>@{s.name}</b>
                        <span>{s.description}</span>
                      </span>
                      {picked && <Check size={12} />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <div className="pm-ai-composer__box">
          {(attachments.length > 0 || activeSkillNames.length > 0) && (
            <>
              <div className="pm-ai-attachments">
                {activeSkillNames.map((name) => (
                  <div key={`sk-${name}`} className="pm-ai-att pm-ai-att--skill">
                    <Sparkles size={10} />
                    <span className="pm-ai-att__name">@{name}</span>
                    <button
                      type="button"
                      className="pm-ai-att__del"
                      onClick={() => onToggleActiveSkill(name)}
                      title="Bỏ skill này"
                    >
                      <X size={9} />
                    </button>
                  </div>
                ))}
                {attachments.map((att) => (
                  <div key={att.id} className={`pm-ai-att pm-ai-att--${att.type}`} title={att.path || att.name}>
                    {att.type === 'image' && att.dataUrl ? (
                      <div className="pm-ai-att__img-wrap">
                        <img src={att.dataUrl} alt={att.name} className="pm-ai-att__img" />
                        <button
                          type="button"
                          className="pm-ai-att__del"
                          onClick={() => onRemoveAttachment(att.id)}
                          title="Xoá ảnh"
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="pm-ai-att__icon">
                          {att.type === 'file' && <FileCode2 size={11} />}
                          {att.type === 'folder' && <Folder size={11} />}
                          {att.type === 'element' && <Pencil size={11} style={{ color: '#a78bfa' }} />}
                          {att.type === 'area' && <BoxSelect size={11} style={{ color: '#38bdf8' }} />}
                        </span>
                        <span className="pm-ai-att__name">{att.name}</span>
                        <button
                          type="button"
                          className="pm-ai-att__del"
                          onClick={() => onRemoveAttachment(att.id)}
                          title="Xoá đính kèm"
                        >
                          <X size={10} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
              <div className="pm-ai-composer__box-divider" />
            </>
          )}

          <textarea
            ref={composerInputRef}
            className="pm-ai-composer__input"
            placeholder={placeholder}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSend()
              }
            }}
            rows={2}
          />
        </div>

        <div className="pm-ai-composer__ft">
          <div ref={addWrapRef} className="pm-ai-add-wrap">
            <button
              type="button"
              className={`pm-ai-add-btn ${addMenuOpen ? 'is-active' : ''}`}
              onClick={() => {
                setAddMenuOpen((v) => !v)
                setCtxPopoverOpen(false)
                setSkillPickerOpen(false)
              }}
              title="Đính kèm Tệp, Thư mục, Ảnh hoặc Chọn phần tử trên Canvas"
            >
              <Plus size={13} />
            </button>

            {addMenuOpen && (
              <div className="pm-ai-add-menu">
                <div className="pm-ai-add-menu__hd">Đính kèm vào yêu cầu</div>
                <button
                  type="button"
                  className="pm-ai-add-menu__item"
                  onClick={() => {
                    fileInputRef.current?.click()
                    setAddMenuOpen(false)
                  }}
                >
                  <FileCode2 size={13} style={{ color: 'var(--accent)' }} />
                  <div className="pm-ai-add-menu__item-text">
                    <b>Chọn tệp</b>
                    <span>Đính kèm mã nguồn hoặc tài liệu</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="pm-ai-add-menu__item"
                  onClick={() => {
                    folderInputRef.current?.click()
                    setAddMenuOpen(false)
                  }}
                >
                  <Folder size={13} style={{ color: '#eab308' }} />
                  <div className="pm-ai-add-menu__item-text">
                    <b>Chọn thư mục</b>
                    <span>Đính kèm ngữ cảnh thư mục</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="pm-ai-add-menu__item"
                  onClick={() => {
                    imageInputRef.current?.click()
                    setAddMenuOpen(false)
                  }}
                >
                  <ImageIcon size={13} style={{ color: '#22c55e' }} />
                  <div className="pm-ai-add-menu__item-text">
                    <b>Chọn ảnh</b>
                    <span>Tải ảnh mockup hoặc ảnh chụp lỗi</span>
                  </div>
                </button>
                <div className="pm-ai-add-menu__div" />
                <button
                  type="button"
                  className="pm-ai-add-menu__item"
                  onClick={() => {
                    setAddMenuOpen(false)
                    onPickElement()
                  }}
                >
                  <Pencil size={13} style={{ color: '#a78bfa' }} />
                  <div className="pm-ai-add-menu__item-text">
                    <b>Chọn 1 phần tử trên Canvas</b>
                    <span>Nhấp chính xác 1 thẻ giao diện</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="pm-ai-add-menu__item"
                  onClick={() => {
                    setAddMenuOpen(false)
                    onPickArea()
                  }}
                >
                  <BoxSelect size={13} style={{ color: '#38bdf8' }} />
                  <div className="pm-ai-add-menu__item-text">
                    <b>Khoanh vùng trên Canvas</b>
                    <span>Kéo chuột chọn nhiều phần tử</span>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            ref={skillBtnRef}
            type="button"
            className={`pm-ai-pill-btn ${skillPickerOpen || activeSkillNames.length > 0 ? 'is-on' : ''}`}
            onClick={() => {
              setSkillPickerOpen((v) => !v)
              setCtxPopoverOpen(false)
              setAddMenuOpen(false)
            }}
            title="Chọn nhanh Skill (@skill) cho lượt hỏi này"
          >
            <Sparkles size={11} />
            <span>{activeSkillNames.length > 0 ? `${activeSkillNames.length} skill` : '@Skill'}</span>
          </button>

          <button
            ref={ctxBtnRef}
            type="button"
            className={`pm-ai-pill-btn ${ctxPopoverOpen ? 'is-on' : ''}`}
            onClick={() => {
              setCtxPopoverOpen((v) => !v)
              setSkillPickerOpen(false)
              setAddMenuOpen(false)
            }}
            title="Tuỳ chỉnh ngữ cảnh gửi kèm AI"
          >
            <Layers size={11} />
            <span>
              {selected ? `<${selected.tag}${selected.id ? `#${selected.id}` : ''}>` : `Ngữ cảnh (${checkedCtxCount})`}
            </span>
          </button>

          <span style={{ flex: 1 }} />

          {retryText && !thinking && (
            <button type="button" className="btn sm" onClick={onRetry} title="Gửi lại yêu cầu vừa lỗi">
              <RefreshCw size={11} /> Thử lại
            </button>
          )}
          {thinking ? (
            <button type="button" className="btn sm" onClick={onStop}>
              <Square size={10} fill="currentColor" /> Dừng
            </button>
          ) : (
            <button
              type="button"
              className="btn sm primary"
              onClick={onSend}
              disabled={!draft.trim() && attachments.length === 0}
            >
              <Send size={11} /> Gửi
            </button>
          )}
        </div>
      </div>
    </>
  )
}
