import { useMemo, useState } from 'react'
import {
  BookOpen,
  Check,
  Edit3,
  Folder,
  FolderOpen,
  Globe,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { AiSkill, AiSkillSaveRequest } from '@shared/ai'
import { api } from '../../lib/bridge'

interface AiSkillsTabProps {
  projectPath?: string
  skills: AiSkill[]
  loading: boolean
  discoverExternal: boolean
  onRefresh: () => void
  onSkillsUpdated: (next: AiSkill[]) => void
  onToggleDiscoverExternal: (enabled: boolean) => void
  onInsertMention: (skillName: string) => void
  onNotify: (kind: 'ok' | 'info' | 'err', text: string) => void
}

type ScopeFilter = 'all' | 'project' | 'global' | 'other'

interface SkillDraft {
  scope: 'project' | 'global'
  originalName?: string
  name: string
  description: string
  content: string
}

const EMPTY_TEMPLATE = `# Quy trình làm việc

## Khi nào áp dụng
- Mô tả rõ tình huống AI cần kích hoạt skill này.

## Các bước thực hiện
1. Đọc tệp liên quan bằng \`read_file\`.
2. Áp dụng thay đổi gọn, đúng chuẩn dự án.
3. Kiểm chứng lại bằng \`run_build\` nếu có.`

const SCOPE_LABELS: Record<AiSkill['scope'], string> = {
  project: 'Dự án',
  global: 'Toàn cục',
  external: 'Antigravity',
  builtin: 'Có sẵn',
}

export const AiSkillsTab = ({
  projectPath,
  skills,
  loading,
  discoverExternal,
  onRefresh,
  onSkillsUpdated,
  onToggleDiscoverExternal,
  onInsertMention,
  onNotify,
}: AiSkillsTabProps) => {
  const [filter, setFilter] = useState<ScopeFilter>('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<SkillDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const counts = useMemo(
    () => ({
      all: skills.length,
      project: skills.filter((s) => s.scope === 'project').length,
      global: skills.filter((s) => s.scope === 'global').length,
      other: skills.filter((s) => s.scope === 'external' || s.scope === 'builtin').length,
      enabled: skills.filter((s) => s.enabled && !s.overriddenBy).length,
    }),
    [skills],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return skills.filter((s) => {
      if (filter === 'project' && s.scope !== 'project') return false
      if (filter === 'global' && s.scope !== 'global') return false
      if (filter === 'other' && s.scope !== 'external' && s.scope !== 'builtin') return false
      if (q) {
        return (
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.sourceLabel.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [skills, filter, query])

  const openNewEditor = (scope: 'project' | 'global') => {
    if (scope === 'project' && !projectPath) {
      onNotify('err', 'Hãy mở một dự án trước khi tạo Project Skill.')
      return
    }
    setEditing({
      scope,
      name: '',
      description: '',
      content: EMPTY_TEMPLATE,
    })
  }

  const openEdit = (skill: AiSkill) => {
    if (!skill.editable || (skill.scope !== 'project' && skill.scope !== 'global')) return
    setEditing({
      scope: skill.scope,
      originalName: skill.name,
      name: skill.name,
      description: skill.description,
      content: skill.content,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!editing.name.trim()) {
      onNotify('err', 'Vui lòng nhập tên skill (vd: ui-polish).')
      return
    }
    if (!editing.description.trim()) {
      onNotify('err', 'Vui lòng nhập mô tả để AI biết khi nào cần kích hoạt skill.')
      return
    }
    setSaving(true)
    try {
      const req: AiSkillSaveRequest = {
        scope: editing.scope,
        projectPath: editing.scope === 'project' ? projectPath : undefined,
        originalName: editing.originalName,
        name: editing.name.trim(),
        description: editing.description.trim(),
        content: editing.content,
        enabled: true,
      }
      const next = await api.ai.skills.save(req)
      onSkillsUpdated(next)
      setEditing(null)
      onNotify(
        'ok',
        `Đã lưu skill "${req.name}" (${req.scope === 'project' ? 'Dự án' : 'Toàn cục'}).`,
      )
    } catch (err) {
      onNotify('err', `Lỗi lưu skill: ${(err as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (skill: AiSkill) => {
    try {
      const next = await api.ai.skills.toggle(skill.id, !skill.enabled, projectPath)
      onSkillsUpdated(next)
    } catch (err) {
      onNotify('err', `Không thể đổi trạng thái skill: ${(err as Error).message}`)
    }
  }

  const handleDelete = async (skill: AiSkill) => {
    if (!skill.editable || (skill.scope !== 'project' && skill.scope !== 'global')) return
    if (!window.confirm(`Xoá skill "${skill.name}" (${SCOPE_LABELS[skill.scope]})?`)) return
    try {
      const next = await api.ai.skills.remove(skill.scope, skill.name, projectPath)
      onSkillsUpdated(next)
      onNotify('ok', `Đã xoá skill "${skill.name}".`)
    } catch (err) {
      onNotify('err', `Không thể xoá skill: ${(err as Error).message}`)
    }
  }

  const handleImport = async (scope: 'project' | 'global') => {
    if (scope === 'project' && !projectPath) {
      onNotify('err', 'Hãy mở một dự án để nhập Project Skill.')
      return
    }
    try {
      const res = await api.ai.skills.importFile(scope, projectPath)
      if (res.canceled) return
      if (res.error) {
        onNotify('err', res.error)
        return
      }
      if (res.skills) {
        onSkillsUpdated(res.skills)
        onNotify('ok', `Đã nhập skill "${res.importedName}" thành công!`)
      }
    } catch (err) {
      onNotify('err', `Lỗi nhập skill: ${(err as Error).message}`)
    }
  }

  if (editing) {
    return (
      <div className="pm-ai-list pm-ai-skill-editor">
        <div className="pm-ai-list__hd">
          <span>{editing.originalName ? `Sửa Skill: ${editing.originalName}` : 'Tạo Skill mới'}</span>
          <button
            type="button"
            className="pm-ibtn"
            onClick={() => setEditing(null)}
            title="Quay lại danh sách"
          >
            <X size={13} />
          </button>
        </div>

        <div className="pm-ai-form-row">
          <label>Phạm vi áp dụng</label>
          <div className="pm-ai-seg" style={{ width: '100%' }}>
            <button
              type="button"
              className={editing.scope === 'project' ? 'is-active' : ''}
              disabled={!projectPath || Boolean(editing.originalName)}
              onClick={() => setEditing({ ...editing, scope: 'project' })}
              style={{ flex: 1 }}
            >
              <Folder size={11} /> Dự án cá nhân
            </button>
            <button
              type="button"
              className={editing.scope === 'global' ? 'is-active' : ''}
              disabled={Boolean(editing.originalName)}
              onClick={() => setEditing({ ...editing, scope: 'global' })}
              style={{ flex: 1 }}
            >
              <Globe size={11} /> Toàn cục (Global)
            </button>
          </div>
          <span className="pm-ai-hint">
            {editing.scope === 'project'
              ? 'Lưu tại .pixelmind/skills/<tên>/SKILL.md trong dự án này (ưu tiên cao nhất).'
              : 'Lưu tại thư mục dữ liệu ứng dụng — áp dụng cho mọi dự án trên máy.'}
          </span>
        </div>

        <div className="pm-ai-form-row">
          <label>Tên định danh (slug)</label>
          <input
            type="text"
            className="pm-ai-field"
            placeholder="vd: razor-ui-audit, tailwind-polish..."
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
        </div>

        <div className="pm-ai-form-row">
          <label>Mô tả kích hoạt (Progressive Disclosure)</label>
          <input
            type="text"
            className="pm-ai-field"
            placeholder="vd: Dùng khi cần tối ưu CSS responsive hoặc kiểm tra tương phản màu..."
            value={editing.description}
            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
          />
          <span className="pm-ai-hint">
            AI chỉ đọc tên + mô tả này trước để tiết kiệm token, sau đó tự gọi <code>read_skill</code> khi khớp yêu cầu.
          </span>
        </div>

        <div className="pm-ai-form-row" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          <label>Nội dung hướng dẫn (Markdown)</label>
          <textarea
            className="pm-ai-field pm-ai-field--mono"
            rows={11}
            value={editing.content}
            onChange={(e) => setEditing({ ...editing, content: e.target.value })}
            placeholder="# Hướng dẫn chi tiết từng bước cho AI..."
          />
        </div>

        <div className="pm-ai-editor-ft">
          <button type="button" className="btn sm" onClick={() => setEditing(null)} disabled={saving}>
            Huỷ
          </button>
          <button
            type="button"
            className="btn sm primary"
            onClick={() => void handleSave()}
            disabled={saving || !editing.name.trim() || !editing.description.trim()}
          >
            <Check size={12} /> {saving ? 'Đang lưu…' : 'Lưu Skill'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="pm-ai-list">
      <div className="pm-ai-list__hd">
        <span>Skills AI ({counts.enabled} đang bật)</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="btn xs primary"
            onClick={() => openNewEditor(projectPath ? 'project' : 'global')}
            title="Tạo Skill mới cho Dự án hoặc Toàn cục"
          >
            <Plus size={11} /> Tạo Skill
          </button>
          <button
            type="button"
            className="btn xs"
            onClick={() => void handleImport(filter === 'global' ? 'global' : projectPath ? 'project' : 'global')}
            title="Nhập tệp SKILL.md có sẵn"
          >
            <Upload size={11} /> Nhập .md
          </button>
          <button type="button" className="btn xs ghost" onClick={onRefresh} title="Quét lại Skills">
            <RefreshCw size={11} className={loading ? 'pm-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Bộ lọc phạm vi */}
      <div className="pm-ai-filter-row">
        <div className="pm-ai-seg">
          <button
            type="button"
            className={filter === 'all' ? 'is-active' : ''}
            onClick={() => setFilter('all')}
          >
            Tất cả ({counts.all})
          </button>
          <button
            type="button"
            className={filter === 'project' ? 'is-active' : ''}
            onClick={() => setFilter('project')}
          >
            Dự án ({counts.project})
          </button>
          <button
            type="button"
            className={filter === 'global' ? 'is-active' : ''}
            onClick={() => setFilter('global')}
          >
            Toàn cục ({counts.global})
          </button>
          <button
            type="button"
            className={filter === 'other' ? 'is-active' : ''}
            onClick={() => setFilter('other')}
          >
            Có sẵn ({counts.other})
          </button>
        </div>
      </div>

      {/* Tìm kiếm + nút nhanh tạo theo phạm vi */}
      <div className="pm-ai-search-row">
        <Search size={12} />
        <input
          type="text"
          placeholder="Tìm theo tên hoặc mô tả skill..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" className="pm-ibtn" onClick={() => setQuery('')}>
            <X size={11} />
          </button>
        )}
      </div>

      {/* Thanh hành động phạm vi Global / Project + tuỳ chọn đọc từ Antigravity */}
      <div className="pm-ai-skill-quickbar">
        <button
          type="button"
          className="btn xs"
          disabled={!projectPath}
          onClick={() => openNewEditor('project')}
        >
          <Folder size={10} /> + Dự án
        </button>
        <button type="button" className="btn xs" onClick={() => openNewEditor('global')}>
          <Globe size={10} /> + Toàn cục
        </button>
        <button
          type="button"
          className="btn xs ghost"
          onClick={() => void api.ai.skills.openFolder(projectPath && filter === 'project' ? 'project' : 'global', projectPath)}
          title="Mở thư mục chứa Skills trong Explorer"
        >
          <FolderOpen size={10} /> Thư mục
        </button>
      </div>

      <label className="pm-ai-toggle-bar">
        <input
          type="checkbox"
          checked={discoverExternal}
          onChange={(e) => onToggleDiscoverExternal(e.target.checked)}
        />
        <span>Tự động nạp Skills từ Antigravity (<code>~/.gemini/config/skills</code>)</span>
      </label>

      {filtered.length === 0 ? (
        <div className="pm-ai-empty">
          <BookOpen size={22} />
          <b>Chưa có Skill nào trong mục này</b>
          <span>
            Tạo Skill Dự án hoặc Toàn cục chuẩn <code>SKILL.md</code> để dạy AI quy trình, chuẩn code và phong cách riêng của bạn.
          </span>
        </div>
      ) : (
        <div className="pm-ai-skill-list">
          {filtered.map((skill) => {
            const expanded = expandedId === skill.id
            return (
              <div
                key={skill.id}
                className={`pm-ai-skill-card ${skill.enabled ? '' : 'is-disabled'}`}
              >
                <div className="pm-ai-skill-card__hd">
                  <button
                    type="button"
                    className="pm-ai-skill-card__name"
                    onClick={() => setExpandedId(expanded ? null : skill.id)}
                    title="Nhấp để xem nội dung SKILL.md"
                  >
                    <Sparkles size={11} />
                    <b>@{skill.name}</b>
                  </button>
                  <span className={`pm-ai-scope-pill is-${skill.scope}`}>
                    {SCOPE_LABELS[skill.scope]}
                  </span>
                  {skill.overriddenBy && (
                    <span
                      className="pm-ai-scope-pill is-warn"
                      title={`Bị ghi đè bởi bản ${SCOPE_LABELS[skill.overriddenBy]} đang bật`}
                    >
                      Bị ghi đè
                    </span>
                  )}
                  <label className="pm-ai-mini-switch" title={skill.enabled ? 'Đang bật' : 'Đang tắt'}>
                    <input
                      type="checkbox"
                      checked={skill.enabled}
                      onChange={() => void handleToggle(skill)}
                    />
                    <span />
                  </label>
                </div>

                <p className="pm-ai-skill-card__desc">{skill.description}</p>

                {expanded && (
                  <pre className="pm-ai-skill-card__body">{skill.content || '(Trống)'}</pre>
                )}

                <div className="pm-ai-skill-card__ft">
                  <span className="pm-ai-muted" title={skill.filePath || skill.sourceLabel}>
                    {skill.sourceLabel}
                  </span>
                  <div className="pm-ai-skill-card__actions">
                    {skill.enabled && (
                      <button
                        type="button"
                        className="btn xs ghost"
                        onClick={() => onInsertMention(skill.name)}
                        title="Đính kèm @skill này vào khung Chat ngay"
                      >
                        Dùng ngay
                      </button>
                    )}
                    {skill.editable && (
                      <>
                        <button
                          type="button"
                          className="btn xs ghost"
                          onClick={() => openEdit(skill)}
                          title="Chỉnh sửa Skill"
                        >
                          <Edit3 size={10} /> Sửa
                        </button>
                        <button
                          type="button"
                          className="btn xs ghost is-danger"
                          onClick={() => void handleDelete(skill)}
                          title="Xoá Skill"
                        >
                          <Trash2 size={10} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
