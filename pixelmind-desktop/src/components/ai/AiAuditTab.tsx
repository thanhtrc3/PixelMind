import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  History,
  Octagon,
  Redo2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Undo2,
  Wrench,
} from 'lucide-react'
import type { AiAuditEntry, AiChange, AiCostStats, AiToolLogEntry } from '@shared/ai'
import { formatRelativeFileLabel } from '../../lib/workspaceQol'

interface AiAuditTabProps {
  projectId?: string
  changes: AiChange[]
  auditLogs: AiAuditEntry[]
  toolLogs: AiToolLogEntry[]
  costStats: AiCostStats | null
  busyChangeId: string | null
  onUndoChange: (changeId: string, force?: boolean) => Promise<{ conflict?: boolean; conflictMessage?: string }>
  onRedoChange: (changeId: string, force?: boolean) => Promise<{ conflict?: boolean; conflictMessage?: string }>
  onOpenChangedFile?: (chg: AiChange) => void
  onRefresh: () => void
  onClearAudit: () => void
  onKillSwitch: () => void
  onUpdateBudget: (tokens: number) => Promise<void>
  onResetCost: () => Promise<void>
}

type AuditFilter = 'changes' | 'all' | 'tools' | 'system'

const SOURCE_LABELS: Record<string, string> = {
  api: 'API',
  ollama: 'Ollama',
  cli: 'CLI',
  design: 'Design',
  autofix: 'Auto-Fix',
}

export const AiAuditTab = ({
  projectId,
  changes,
  auditLogs,
  toolLogs,
  costStats,
  busyChangeId,
  onUndoChange,
  onRedoChange,
  onOpenChangedFile,
  onRefresh,
  onClearAudit,
  onKillSwitch,
  onUpdateBudget,
  onResetCost,
}: AiAuditTabProps) => {
  const [filter, setFilter] = useState<AuditFilter>('changes')
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({})
  const [conflictPrompt, setConflictPrompt] = useState<{
    changeId: string
    action: 'undo' | 'redo'
    message: string
  } | null>(null)
  const [editingBudget, setEditingBudget] = useState(false)
  const [budgetDraft, setBudgetDraft] = useState(String(costStats?.budgetTokens ?? 1_000_000))
  const [budgetError, setBudgetError] = useState<string | null>(null)

  const submitBudget = () => {
    const n = Number(budgetDraft)
    if (!Number.isFinite(n) || n < 1000) {
      setBudgetError('Hạn mức tối thiểu là 1.000 token.')
      return
    }
    setBudgetError(null)
    void onUpdateBudget(Math.round(n))
      .then(() => setEditingBudget(false))
      .catch(() => setBudgetError('Không thể cập nhật hạn mức token.'))
  }

  const toggleDiff = (id: string) => {
    setExpandedDiffs((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const runAction = async (changeId: string, action: 'undo' | 'redo', force = false) => {
    setConflictPrompt(null)
    const res =
      action === 'undo'
        ? await onUndoChange(changeId, force)
        : await onRedoChange(changeId, force)
    if (res.conflict && res.conflictMessage) {
      setConflictPrompt({ changeId, action, message: res.conflictMessage })
    }
  }

  const appliedCount = useMemo(
    () => changes.filter((c) => c.status === 'applied').length,
    [changes],
  )
  const revertedCount = useMemo(
    () => changes.filter((c) => c.status === 'reverted').length,
    [changes],
  )

  const systemAudit = useMemo(
    () => auditLogs.filter((e) => e.type !== 'tool_call'),
    [auditLogs],
  )

  return (
    <div className="pm-ai-list">
      <div className="pm-ai-list__hd">
        <span>Audit &amp; Hoàn tác 2 chiều</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="btn xs is-danger-soft"
            onClick={onKillSwitch}
            title="Dừng khẩn cấp toàn bộ tiến trình AI đang chạy"
          >
            <Octagon size={10} /> Dừng AI
          </button>
          <button type="button" className="btn xs ghost" onClick={onRefresh} title="Làm mới Audit">
            <RefreshCw size={11} />
          </button>
        </div>
      </div>

      {/* Thanh ngân sách Token gọn */}
      <div className="pm-ai-budget-strip">
        <div className="pm-ai-budget-strip__top">
          <span>
            Token dự án: <b>{(costStats?.totalTokens ?? 0).toLocaleString()}</b> /{' '}
            {(costStats?.budgetTokens ?? 1_000_000).toLocaleString()} ({costStats?.percentageUsed ?? 0}%)
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {!editingBudget ? (
              <button
                type="button"
                className="btn xs ghost"
                onClick={() => {
                  setBudgetDraft(String(costStats?.budgetTokens ?? 1_000_000))
                  setBudgetError(null)
                  setEditingBudget(true)
                }}
              >
                Hạn mức
              </button>
            ) : (
              <>
                <input
                  type="number"
                  min={1000}
                  step={1000}
                  className="pm-ai-mini-input"
                  value={budgetDraft}
                  onChange={(e) => {
                    setBudgetDraft(e.target.value)
                    if (budgetError) setBudgetError(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      submitBudget()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setBudgetError(null)
                      setEditingBudget(false)
                    }
                  }}
                />
                <button type="button" className="btn xs primary" onClick={submitBudget}>
                  Lưu
                </button>
                <button
                  type="button"
                  className="btn xs ghost"
                  onClick={() => {
                    setBudgetError(null)
                    setEditingBudget(false)
                  }}
                >
                  Huỷ
                </button>
              </>
            )}
            <button
              type="button"
              className="btn xs ghost"
              onClick={() => void onResetCost()}
              title="Đặt lại bộ đếm token"
            >
              <RotateCcw size={10} />
            </button>
          </div>
        </div>
        {editingBudget && budgetError && (
          <div style={{ fontSize: 10, color: 'var(--color-error-text)' }} role="alert">
            {budgetError}
          </div>
        )}
        <div className="pm-ai-progress">
          <span
            style={{
              width: `${Math.min(100, costStats?.percentageUsed ?? 0)}%`,
              background:
                (costStats?.percentageUsed ?? 0) > 90
                  ? '#ef4444'
                  : (costStats?.percentageUsed ?? 0) > 75
                    ? '#f59e0b'
                    : undefined,
            }}
          />
        </div>
      </div>

      {/* Cảnh báo xung đột khi tệp đã bị sửa tay trước khi Hoàn tác / Khôi phục */}
      {conflictPrompt && (
        <div className="pm-ai-conflict-box">
          <div className="pm-ai-conflict-box__hd">
            <AlertTriangle size={13} />
            <b>Phát hiện chỉnh sửa thủ công</b>
          </div>
          <p>{conflictPrompt.message}</p>
          <div className="pm-ai-conflict-box__ft">
            <button type="button" className="btn xs" onClick={() => setConflictPrompt(null)}>
              Huỷ bỏ
            </button>
            <button
              type="button"
              className="btn xs primary"
              onClick={() => void runAction(conflictPrompt.changeId, conflictPrompt.action, true)}
            >
              Vẫn ghi đè ({conflictPrompt.action === 'undo' ? 'Hoàn tác' : 'Khôi phục'})
            </button>
          </div>
        </div>
      )}

      {/* Bộ lọc Audit */}
      <div className="pm-ai-filter-row" style={{ justifyContent: 'space-between' }}>
        <div className="pm-ai-seg">
          <button
            type="button"
            className={filter === 'changes' ? 'is-active' : ''}
            onClick={() => setFilter('changes')}
          >
            Tệp sửa ({changes.length})
          </button>
          <button
            type="button"
            className={filter === 'tools' ? 'is-active' : ''}
            onClick={() => setFilter('tools')}
          >
            Công cụ ({toolLogs.length})
          </button>
          <button
            type="button"
            className={filter === 'system' ? 'is-active' : ''}
            onClick={() => setFilter('system')}
          >
            Nhật ký ({systemAudit.length})
          </button>
          <button
            type="button"
            className={filter === 'all' ? 'is-active' : ''}
            onClick={() => setFilter('all')}
          >
            Tất cả
          </button>
        </div>
        {(filter === 'system' || filter === 'all') && auditLogs.length > 0 && (
          <button
            type="button"
            className="btn xs ghost"
            onClick={onClearAudit}
            title="Xoá nhật ký sự kiện (không xoá snapshot thay đổi tệp)"
          >
            <Trash2 size={10} />
          </button>
        )}
      </div>

      {/* 1. Danh sách Checkpoint Thay đổi tệp có Hoàn tác ↔ Khôi phục */}
      {(filter === 'changes' || filter === 'all') && (
        <>
          {changes.length > 0 && (
            <div className="pm-ai-audit-summary-line">
              <span>{appliedCount} đang áp dụng</span>
              <i>·</i>
              <span>{revertedCount} đã hoàn tác (có thể khôi phục lại)</span>
            </div>
          )}

          {changes.length === 0 ? (
            filter === 'changes' && (
              <div className="pm-ai-empty">
                <History size={22} />
                <b>Chưa có chỉnh sửa tệp nào từ AI</b>
                <span>
                  Mỗi khi AI sửa, tạo hoặc xoá tệp (kể cả qua CLI Agent), bản ghi kèm Diff và nút{' '}
                  <b>Hoàn tác ↔ Khôi phục bản sửa</b> sẽ lưu tại đây.
                </span>
              </div>
            )
          ) : (
            changes.map((chg) => {
              const isExpanded = Boolean(expandedDiffs[chg.id])
              const isBusy = busyChangeId === chg.id
              const isApplied = chg.status === 'applied'
              const { name: fileName, parentDir } = formatRelativeFileLabel(chg.file)
              return (
                <div
                  key={chg.id}
                  className={`pm-ai-audit-change is-${chg.status}`}
                  data-change-id={chg.id}
                >
                  <div className="pm-ai-audit-change__hd">
                    <button
                      type="button"
                      className="pm-ai-audit-change__toggle"
                      onClick={() => toggleDiff(chg.id)}
                      title={`${chg.file} — bấm để xem Diff`}
                    >
                      {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <FileCode2 size={12} />
                      <span className="pm-ai-audit-change__file">{fileName}</span>
                      {parentDir && <span className="pm-ai-audit-change__dir">{parentDir}</span>}
                    </button>

                    <span className="pm-ai-diff__stat">
                      <b className="is-add">+{chg.added}</b>
                      <b className="is-del">−{chg.removed}</b>
                    </span>

                    {chg.source && (
                      <span className="pm-ai-scope-pill is-builtin">
                        {SOURCE_LABELS[chg.source] || chg.source}
                      </span>
                    )}

                    <span className={`pm-ai-status is-${isApplied ? 'accepted' : 'undone'}`}>
                      {isApplied ? 'Đã áp dụng' : 'Đã hoàn tác'}
                    </span>
                  </div>

                  <div className="pm-ai-audit-change__sub">
                    <span className="pm-ai-audit-change__summary" title={chg.summary || chg.file}>
                      {chg.summary}
                    </span>
                    <span className="pm-ai-muted">
                      {new Date(chg.revertedAt && !isApplied ? chg.revertedAt : chg.appliedAt || chg.createdAt).toLocaleTimeString('vi-VN')}
                    </span>
                  </div>

                  {isExpanded && (
                    <div className="pm-ai-diff__body" style={{ marginTop: 6 }}>
                      <div className="pm-ai-diff__path">{chg.file}</div>
                      {chg.diff.map((line, index) => (
                        <div key={index} className={`pm-ai-diff__line is-${line.kind}`}>
                          <span className="pm-ai-diff__sign">
                            {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
                          </span>
                          <code>{line.text || ' '}</code>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pm-ai-audit-change__ft">
                    <button
                      type="button"
                      className="btn xs ghost"
                      onClick={() => toggleDiff(chg.id)}
                    >
                      {isExpanded ? 'Ẩn Diff' : 'Xem Diff'}
                    </button>
                    {onOpenChangedFile && (
                      <button
                        type="button"
                        className="btn xs ghost"
                        onClick={() => onOpenChangedFile(chg)}
                        title="Mở tệp trong trình soạn thảo & tô sáng dòng đã sửa"
                      >
                        <ExternalLink size={10} /> Mở code
                      </button>
                    )}

                    {isApplied ? (
                      <button
                        type="button"
                        className="btn xs pm-ai-btn-undo"
                        disabled={isBusy || !projectId}
                        onClick={() => void runAction(chg.id, 'undo')}
                        title="Hoàn tác thay đổi này về trạng thái trước khi AI sửa"
                      >
                        <Undo2 size={11} /> {isBusy ? 'Đang hoàn tác…' : 'Hoàn tác'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn xs primary pm-ai-btn-redo"
                        disabled={isBusy || !projectId}
                        onClick={() => void runAction(chg.id, 'redo')}
                        title="Hoàn tác lại việc hoàn tác — áp dụng lại bản sửa trước đó của AI"
                      >
                        <Redo2 size={11} /> {isBusy ? 'Đang khôi phục…' : 'Khôi phục bản sửa'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </>
      )}

      {/* 2. Tool Call Logs */}
      {(filter === 'tools' || filter === 'all') && (
        <>
          {filter === 'all' && toolLogs.length > 0 && (
            <div className="pm-ai-section-label">
              <Wrench size={11} /> Công cụ AI đã gọi ({toolLogs.length})
            </div>
          )}
          {toolLogs.length === 0 && filter === 'tools' ? (
            <div className="pm-ai-empty">
              <Wrench size={22} />
              <b>Chưa có lượt gọi công cụ nào</b>
              <span>Lịch sử các tool AI gọi (read_file, search_project, edit_file, run_build…) sẽ ghi tại đây.</span>
            </div>
          ) : (
            toolLogs.slice(0, filter === 'all' ? 15 : 80).map((entry) => (
              <div key={entry.id} className={`pm-ai-task is-${entry.ok ? 'done' : 'failed'}`}>
                <div className="pm-ai-task__hd">
                  <span className="pm-ai-task__title">
                    <b>{entry.tool}</b> · {entry.summary}
                  </span>
                  <span className={`pm-ai-status is-${entry.ok ? 'done' : 'failed'}`}>
                    {entry.ok ? 'OK' : 'Lỗi'}
                  </span>
                </div>
                {entry.args && (
                  <p className="pm-ai-task__detail" style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5 }}>
                    {entry.args}
                  </p>
                )}
                <div className="pm-ai-task__ft">
                  <span className="pm-ai-muted">
                    {new Date(entry.at).toLocaleTimeString('vi-VN')} ({entry.durationMs}ms)
                  </span>
                </div>
              </div>
            ))
          )}
        </>
      )}

      {/* 3. System Audit Events */}
      {(filter === 'system' || filter === 'all') && (
        <>
          {filter === 'all' && systemAudit.length > 0 && (
            <div className="pm-ai-section-label">
              <ShieldCheck size={11} /> Sự kiện hệ thống &amp; Bảo mật ({systemAudit.length})
            </div>
          )}
          {systemAudit.length === 0 && filter === 'system' ? (
            <div className="pm-ai-empty">
              <ShieldCheck size={22} />
              <b>Chưa có sự kiện hệ thống nào</b>
              <span>Các sự kiện đổi cầu nối, lưu skill, Guardrail chặn thao tác hay Hoàn tác/Khôi phục sẽ ghi tại đây.</span>
            </div>
          ) : (
            systemAudit.slice(0, filter === 'all' ? 25 : 100).map((entry) => (
              <div key={entry.id} className={`pm-ai-task is-${entry.ok ? 'done' : 'failed'}`}>
                <div className="pm-ai-task__hd">
                  <span className="pm-ai-task__title">
                    <b className={`pm-ai-audit-tag is-${entry.type}`}>[{entry.type.toUpperCase()}]</b>{' '}
                    {entry.summary}
                  </span>
                  <span className={`pm-ai-status is-${entry.ok ? 'done' : 'failed'}`}>
                    {entry.ok ? 'OK' : 'Chặn/Lỗi'}
                  </span>
                </div>
                {entry.detail && <p className="pm-ai-task__detail">{entry.detail}</p>}
                <div className="pm-ai-task__ft">
                  <span className="pm-ai-muted">
                    {new Date(entry.at).toLocaleTimeString('vi-VN')}
                    {entry.durationMs ? ` · ${entry.durationMs}ms` : ''}
                  </span>
                </div>
              </div>
            ))
          )}
        </>
      )}
    </div>
  )
}
