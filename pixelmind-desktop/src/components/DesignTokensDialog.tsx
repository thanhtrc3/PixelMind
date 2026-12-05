import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  Eye,
  FileCode2,
  Laptop,
  Monitor,
  Palette,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  SlidersHorizontal,
  Smartphone,
  Square,
  Tablet,
  Trash2,
  Tv,
  Type,
} from 'lucide-react'
import type {
  BreakpointToken,
  ColorToken,
  CustomCssVarToken,
  DesignTokens,
  RadiusToken,
  SpacingToken,
  TypographyToken,
} from '@shared/types'
import {
  DEFAULT_DESIGN_TOKENS,
  generateTailwindTokensConfig,
  generateVariablesCss,
  tokenToCssVarName,
} from '../lib/designTokens'
import { api } from '../lib/bridge'
import Modal from './Modal'

interface DesignTokensDialogProps {
  projectPath?: string
  projectName?: string
  onClose: () => void
  showToast: (msg: string) => void
  onTokensUpdated?: (tokens: DesignTokens) => void
}

type TokenTab = 'colors' | 'typography' | 'spacing' | 'radius' | 'breakpoints' | 'custom' | 'sync'
type ColorCategoryFilter = 'all' | 'brand' | 'background' | 'status' | 'neutral'
type CustomCategoryFilter = 'all' | 'layout' | 'effect' | 'z-index' | 'color' | 'other'

const COLOR_CATEGORIES: Array<{ key: ColorCategoryFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'brand', label: 'Thương hiệu' },
  { key: 'background', label: 'Nền & Khung' },
  { key: 'status', label: 'Trạng thái' },
  { key: 'neutral', label: 'Chữ & Trung tính' },
]

const CUSTOM_CATEGORIES: Array<{ key: CustomCategoryFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'layout', label: 'Bố cục' },
  { key: 'effect', label: 'Hiệu ứng' },
  { key: 'z-index', label: 'Z-Index' },
  { key: 'other', label: 'Khác' },
]

const renderDeviceIcon = (icon?: string) => {
  const style = { color: 'var(--text-2)', flexShrink: 0 }
  switch (icon) {
    case 'mobile':
      return <Smartphone size={14} style={style} />
    case 'tablet':
      return <Tablet size={14} style={style} />
    case 'desktop':
      return <Laptop size={14} style={style} />
    case 'wide':
      return <Tv size={14} style={style} />
    default:
      return <Monitor size={14} style={style} />
  }
}

const DesignTokensDialog = ({
  projectPath,
  projectName,
  onClose,
  showToast,
  onTokensUpdated,
}: DesignTokensDialogProps) => {
  const [tab, setTab] = useState<TokenTab>('colors')
  const [tokens, setTokens] = useState<DesignTokens>({ ...DEFAULT_DESIGN_TOKENS })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [activeCategory, setActiveCategory] = useState<ColorCategoryFilter>('all')
  const [activeCustomCategory, setActiveCustomCategory] = useState<CustomCategoryFilter>('all')
  const [syncTarget, setSyncTarget] = useState<'css' | 'tailwind'>('css')
  const [copied, setCopied] = useState(false)

  // Tải tokens hiện tại của dự án
  useEffect(() => {
    let isMounted = true
    if (!projectPath) {
      setLoading(false)
      return
    }

    api.tokens
      .get(projectPath)
      .then((data) => {
        if (isMounted) {
          setTokens({
            ...DEFAULT_DESIGN_TOKENS,
            ...(data || {}),
            breakpoints: data?.breakpoints?.length ? data.breakpoints : DEFAULT_DESIGN_TOKENS.breakpoints,
            customVars: data?.customVars?.length ? data.customVars : DEFAULT_DESIGN_TOKENS.customVars,
          })
          setLoading(false)
        }
      })
      .catch(() => {
        if (isMounted) setLoading(false)
      })

    return () => {
      isMounted = false
    }
  }, [projectPath])

  // Lưu và đồng bộ tokens vào file mã nguồn thật
  const handleSaveAndSync = async (target: 'css' | 'tailwind' | 'both' = 'both') => {
    if (!projectPath) {
      showToast('Vui lòng mở dự án để đồng bộ!')
      return
    }

    setSaving(true)
    try {
      const res = await api.tokens.save({
        projectPath,
        tokens,
        syncTarget: target,
      })

      if (res?.success) {
        showToast(`Đã đồng bộ Design Tokens vào ${res.filePath || 'dự án'}.`)
        onTokensUpdated?.(tokens)
        window.dispatchEvent(new CustomEvent('pm:tokens-updated', { detail: tokens }))
      } else {
        showToast(`Lỗi khi đồng bộ: ${res?.error || 'Không xác định'}`)
      }
    } catch {
      showToast('Không thể đồng bộ tokens vào dự án!')
    } finally {
      setSaving(false)
    }
  }

  // Khôi phục mặc định
  const handleResetDefault = () => {
    setTokens({
      ...DEFAULT_DESIGN_TOKENS,
      colors: [...DEFAULT_DESIGN_TOKENS.colors],
      typography: [...DEFAULT_DESIGN_TOKENS.typography],
      spacing: [...DEFAULT_DESIGN_TOKENS.spacing],
      radius: [...DEFAULT_DESIGN_TOKENS.radius],
      breakpoints: [...(DEFAULT_DESIGN_TOKENS.breakpoints || [])],
      customVars: [...(DEFAULT_DESIGN_TOKENS.customVars || [])],
    })
    showToast('Đã khôi phục bộ Design Tokens chuẩn')
  }

  // Sao chép mã xuất
  const handleCopyCode = async () => {
    const code = syncTarget === 'css' ? generateVariablesCss(tokens) : generateTailwindTokensConfig(tokens)
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      showToast('Đã sao chép mã cấu hình vào bộ nhớ tạm')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      showToast('Không thể sao chép')
    }
  }

  // Chỉnh sửa màu
  const handleUpdateColor = (id: string, patch: Partial<ColorToken>) => {
    setTokens((prev) => ({
      ...prev,
      colors: prev.colors.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }))
  }

  // Thêm màu mới
  const handleAddColor = () => {
    const newId = `c_custom_${Date.now().toString(36).slice(-4)}`
    const newColor: ColorToken = {
      id: newId,
      name: 'Màu mới',
      value: '#2b7cd3',
      category: activeCategory === 'all' ? 'brand' : activeCategory,
    }
    setTokens((prev) => ({
      ...prev,
      colors: [...prev.colors, newColor],
    }))
  }

  // Xóa màu
  const handleDeleteColor = (id: string) => {
    setTokens((prev) => ({
      ...prev,
      colors: prev.colors.filter((c) => c.id !== id),
    }))
  }

  // Chỉnh sửa Typography
  const handleUpdateTypo = (id: string, patch: Partial<TypographyToken>) => {
    setTokens((prev) => ({
      ...prev,
      typography: prev.typography.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }))
  }

  // Chỉnh sửa Spacing
  const handleUpdateSpacing = (id: string, patch: Partial<SpacingToken>) => {
    setTokens((prev) => ({
      ...prev,
      spacing: prev.spacing.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }))
  }

  // Chỉnh sửa Radius
  const handleUpdateRadius = (id: string, patch: Partial<RadiusToken>) => {
    setTokens((prev) => ({
      ...prev,
      radius: prev.radius.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }))
  }

  // Chỉnh sửa Breakpoint
  const handleUpdateBreakpoint = (id: string, patch: Partial<BreakpointToken>) => {
    setTokens((prev) => ({
      ...prev,
      breakpoints: (prev.breakpoints || []).map((b) => (b.id === id ? { ...b, ...patch } : b)),
    }))
  }

  const handleAddBreakpoint = () => {
    const newId = `bp_custom_${Date.now().toString(36).slice(-4)}`
    const newBp: BreakpointToken = {
      id: newId,
      name: 'Custom',
      minWidth: 900,
      icon: 'desktop',
      description: 'Mốc responsive tùy biến',
    }
    setTokens((prev) => ({
      ...prev,
      breakpoints: [...(prev.breakpoints || []), newBp].sort((a, b) => a.minWidth - b.minWidth),
    }))
  }

  const handleDeleteBreakpoint = (id: string) => {
    setTokens((prev) => ({
      ...prev,
      breakpoints: (prev.breakpoints || []).filter((b) => b.id !== id),
    }))
  }

  const handleTestViewport = (width: number) => {
    window.dispatchEvent(new CustomEvent('pm:set-viewport-width', { detail: width }))
    showToast(`Đã chuyển thử kích thước khung hình sang ${width}px`)
  }

  // Chỉnh sửa Custom CSS Variables
  const handleUpdateCustomVar = (id: string, patch: Partial<CustomCssVarToken>) => {
    setTokens((prev) => ({
      ...prev,
      customVars: (prev.customVars || []).map((v) => (v.id === id ? { ...v, ...patch } : v)),
    }))
  }

  const handleAddCustomVar = () => {
    const newId = `v_custom_${Date.now().toString(36).slice(-4)}`
    const newVar: CustomCssVarToken = {
      id: newId,
      name: `--custom-${Date.now().toString(36).slice(-3)}`,
      value: '16px',
      category: activeCustomCategory === 'all' ? 'layout' : activeCustomCategory,
      scope: ':root',
      description: 'Biến CSS tùy biến',
    }
    setTokens((prev) => ({
      ...prev,
      customVars: [...(prev.customVars || []), newVar],
    }))
  }

  const handleDeleteCustomVar = (id: string) => {
    setTokens((prev) => ({
      ...prev,
      customVars: (prev.customVars || []).filter((v) => v.id !== id),
    }))
  }

  const filteredColors =
    activeCategory === 'all' ? tokens.colors : tokens.colors.filter((c) => c.category === activeCategory)

  const filteredCustomVars = (tokens.customVars || []).filter(
    (v) => activeCustomCategory === 'all' || v.category === activeCustomCategory,
  )

  const navItems: Array<{ id: TokenTab; label: string; icon: typeof Palette; count: number | null }> = [
    { id: 'colors', label: 'Màu sắc', icon: Palette, count: tokens.colors.length },
    { id: 'typography', label: 'Kiểu chữ', icon: Type, count: tokens.typography.length },
    { id: 'spacing', label: 'Khoảng cách', icon: Ruler, count: tokens.spacing.length },
    { id: 'radius', label: 'Bo góc', icon: Square, count: tokens.radius.length },
    { id: 'breakpoints', label: 'Điểm ngắt', icon: Monitor, count: (tokens.breakpoints || []).length },
    { id: 'custom', label: 'Biến tùy biến', icon: SlidersHorizontal, count: (tokens.customVars || []).length },
    { id: 'sync', label: 'Xuất & Đồng bộ', icon: FileCode2, count: null },
  ]

  return (
    <Modal
      title="Hệ thống thiết kế — Design Tokens"
      subtitle={`Quy chuẩn màu sắc, phông chữ, khoảng cách, bo góc, breakpoint và biến CSS · ${projectName || 'Dự án hiện tại'}`}
      icon={<Palette size={15} />}
      width={900}
      height={580}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn secondary" onClick={handleResetDefault}>
            <RotateCcw size={12} /> Khôi phục mặc định
          </button>
          <span className="grow" />
          <button type="button" className="btn secondary" onClick={onClose}>
            Đóng
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => handleSaveAndSync('both')}
            disabled={saving}
          >
            <Save size={12} />
            {saving ? 'Đang đồng bộ…' : 'Lưu & Đồng bộ vào dự án'}
          </button>
        </>
      }
    >
      <div className="pm-dt">
        {/* Cột danh mục bên trái cố định giống hộp thoại Options IDE */}
        <nav className="pm-dt__nav" aria-label="Nhóm Design Tokens">
          {navItems.map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              className={`pm-dt__nav-item ${tab === id ? 'on' : ''}`}
              onClick={() => setTab(id)}
            >
              <Icon size={13} />
              <span>{label}</span>
              {count !== null && <span className="pm-dt__nav-count">{count}</span>}
            </button>
          ))}
        </nav>

        {/* Vùng nội dung chính bên phải cố định chiều cao, cuộn bên trong */}
        <div className="pm-dt__main">
          {loading ? (
            <div className="pm-dt__empty">Đang tải dữ liệu Design Tokens…</div>
          ) : (
            <>
              {/* ── TAB 1: MÀU SẮC ── */}
              {tab === 'colors' && (
                <>
                  <div className="pm-dt__toolbar">
                    <div className="pm-dt__filters">
                      {COLOR_CATEGORIES.map((cat) => (
                        <button
                          key={cat.key}
                          type="button"
                          className={`pm-dt__filter ${activeCategory === cat.key ? 'on' : ''}`}
                          onClick={() => setActiveCategory(cat.key)}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="btn primary" onClick={handleAddColor}>
                      <Plus size={12} /> Thêm màu
                    </button>
                  </div>

                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-color">
                      <span>Màu</span>
                      <span>Tên token</span>
                      <span>Biến CSS</span>
                      <span>Giá trị</span>
                      <span>Phân nhóm</span>
                      <span />
                    </div>
                    {filteredColors.length === 0 ? (
                      <div className="pm-dt__empty">
                        Không có token màu nào trong nhóm này. Bấm &ldquo;Thêm màu&rdquo; để tạo mới.
                      </div>
                    ) : (
                      filteredColors.map((color) => {
                        const cssVar = tokenToCssVarName('color', color.id)
                        return (
                          <div key={color.id} className="pm-dt__row pm-dt__cols-color">
                            <div className="pm-dt__swatch" style={{ background: color.value }}>
                              <input
                                type="color"
                                value={color.value.startsWith('#') ? color.value : '#2b7cd3'}
                                onChange={(e) => handleUpdateColor(color.id, { value: e.target.value })}
                                aria-label={`Chọn màu cho ${color.name}`}
                              />
                            </div>
                            <input
                              type="text"
                              className="pm-dt__input pm-dt__input--inline"
                              value={color.name}
                              onChange={(e) => handleUpdateColor(color.id, { name: e.target.value })}
                            />
                            <span className="pm-dt__var" title={cssVar}>
                              {cssVar}
                            </span>
                            <input
                              type="text"
                              className="pm-dt__input pm-dt__input--mono"
                              value={color.value}
                              onChange={(e) => handleUpdateColor(color.id, { value: e.target.value })}
                            />
                            <select
                              className="pm-dt__select"
                              value={color.category || 'brand'}
                              onChange={(e) =>
                                handleUpdateColor(color.id, { category: e.target.value as ColorToken['category'] })
                              }
                              title="Phân loại nhóm màu"
                            >
                              <option value="brand">Thương hiệu</option>
                              <option value="background">Nền &amp; Khung</option>
                              <option value="neutral">Chữ &amp; Trung tính</option>
                              <option value="status">Trạng thái</option>
                            </select>
                            <div className="pm-dt__actions">
                              <button
                                type="button"
                                className="pm-dt__iconbtn danger"
                                onClick={() => handleDeleteColor(color.id)}
                                title="Xóa token màu này"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </>
              )}

              {/* ── TAB 2: KIỂU CHỮ ── */}
              {tab === 'typography' && (
                <>
                  <div className="pm-dt__toolbar">
                    <span className="pm-dt__toolbar-title">
                      Tỷ lệ phông chữ
                      <span className="pm-dt__toolbar-sub">Cỡ chữ và chiều cao dòng chuẩn toàn dự án</span>
                    </span>
                  </div>
                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-typo">
                      <span>Tên &amp; Biến CSS</span>
                      <span>Cỡ chữ</span>
                      <span>Dòng</span>
                      <span>Xem trước</span>
                    </div>
                    {tokens.typography.map((typo) => {
                      const cssVar = tokenToCssVarName('font', typo.id)
                      return (
                        <div key={typo.id} className="pm-dt__row pm-dt__cols-typo">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 550, color: 'var(--text)' }}>{typo.name}</div>
                            <div className="pm-dt__var">{cssVar}</div>
                          </div>
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--mono"
                            value={typo.fontSize}
                            onChange={(e) => handleUpdateTypo(typo.id, { fontSize: e.target.value })}
                          />
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--mono"
                            value={typo.lineHeight}
                            onChange={(e) => handleUpdateTypo(typo.id, { lineHeight: e.target.value })}
                          />
                          <div
                            style={{
                              fontSize: typo.fontSize,
                              lineHeight: typo.lineHeight,
                              fontWeight: typo.fontWeight || '400',
                              color: 'var(--text)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            PixelMind Design Typography
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {/* ── TAB 3: KHOẢNG CÁCH ── */}
              {tab === 'spacing' && (
                <>
                  <div className="pm-dt__toolbar">
                    <span className="pm-dt__toolbar-title">
                      Thang khoảng cách
                      <span className="pm-dt__toolbar-sub">Margin, padding và gap thống nhất</span>
                    </span>
                  </div>
                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-spacing">
                      <span>Tên &amp; Biến CSS</span>
                      <span>Giá trị</span>
                      <span>Thước đo trực quan</span>
                    </div>
                    {tokens.spacing.map((sp) => {
                      const cssVar = tokenToCssVarName('spacing', sp.id)
                      const pxVal = parseInt(sp.value, 10) || 0
                      return (
                        <div key={sp.id} className="pm-dt__row pm-dt__cols-spacing">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 550, color: 'var(--text)' }}>{sp.name}</div>
                            <div className="pm-dt__var">{cssVar}</div>
                          </div>
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--mono"
                            value={sp.value}
                            onChange={(e) => handleUpdateSpacing(sp.id, { value: e.target.value })}
                          />
                          <div className="pm-dt__bar-wrap">
                            <div
                              className="pm-dt__bar"
                              style={{ width: Math.max(2, Math.min(pxVal * 3, 280)) }}
                            />
                            <span className="pm-dt__var">{sp.value}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {/* ── TAB 4: BO GÓC ── */}
              {tab === 'radius' && (
                <>
                  <div className="pm-dt__toolbar">
                    <span className="pm-dt__toolbar-title">
                      Bán kính bo góc
                      <span className="pm-dt__toolbar-sub">Áp dụng cho nút bấm, khung nhập, bảng và hộp thoại</span>
                    </span>
                  </div>
                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-radius">
                      <span>Tên &amp; Biến CSS</span>
                      <span>Giá trị</span>
                      <span>Mẫu</span>
                      <span>Ghi chú</span>
                    </div>
                    {tokens.radius.map((rad) => {
                      const cssVar = tokenToCssVarName('radius', rad.id)
                      return (
                        <div key={rad.id} className="pm-dt__row pm-dt__cols-radius">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 550, color: 'var(--text)' }}>{rad.name}</div>
                            <div className="pm-dt__var">{cssVar}</div>
                          </div>
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--mono"
                            value={rad.value}
                            onChange={(e) => handleUpdateRadius(rad.id, { value: e.target.value })}
                          />
                          <div className="pm-dt__rad-preview" style={{ borderRadius: rad.value }}>
                            Mẫu
                          </div>
                          <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                            Nút bấm, khung thẻ, hộp thoại
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {/* ── TAB 5: ĐIỂM NGẮT RESPONSIVE ── */}
              {tab === 'breakpoints' && (
                <>
                  <div className="pm-dt__toolbar">
                    <span className="pm-dt__toolbar-title">
                      Điểm ngắt Responsive
                      <span className="pm-dt__toolbar-sub">Sinh mã W3C Media Queries &amp; Tailwind Screens</span>
                    </span>
                    <button type="button" className="btn primary" onClick={handleAddBreakpoint}>
                      <Plus size={12} /> Thêm mốc
                    </button>
                  </div>

                  <div className="pm-dt__ruler">
                    <div className="pm-dt__ruler-scale">
                      <span>0px</span>
                      <span>640px (sm)</span>
                      <span>768px (md)</span>
                      <span>1024px (lg)</span>
                      <span>1280px (xl)</span>
                      <span>1536px+ (2xl)</span>
                    </div>
                    <div className="pm-dt__ruler-track">
                      {(tokens.breakpoints || []).map((bp) => (
                        <button
                          key={bp.id}
                          type="button"
                          className="pm-dt__ruler-seg"
                          title={`Mốc ${bp.name}: từ ${bp.minWidth}px${bp.maxWidth ? ` đến ${bp.maxWidth}px` : ''} — Nhấp để xem thử trên Canvas`}
                          onClick={() => handleTestViewport(bp.minWidth)}
                        >
                          {bp.name.split(' ')[0]} · {bp.minWidth}px
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-bp">
                      <span />
                      <span>Tên mốc</span>
                      <span>Biến CSS</span>
                      <span>Chiều rộng (px)</span>
                      <span />
                    </div>
                    {(tokens.breakpoints || []).map((bp) => {
                      const cssVar = tokenToCssVarName('breakpoint', bp.id)
                      return (
                        <div key={bp.id} className="pm-dt__row pm-dt__cols-bp">
                          {renderDeviceIcon(bp.icon)}
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--inline"
                            value={bp.name}
                            onChange={(e) => handleUpdateBreakpoint(bp.id, { name: e.target.value })}
                          />
                          <span className="pm-dt__var" title={cssVar}>
                            {cssVar}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>≥</span>
                            <input
                              type="number"
                              className="pm-dt__input pm-dt__input--mono"
                              value={bp.minWidth}
                              onChange={(e) =>
                                handleUpdateBreakpoint(bp.id, { minWidth: parseInt(e.target.value, 10) || 0 })
                              }
                            />
                            <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>px</span>
                          </div>
                          <div className="pm-dt__actions">
                            <button
                              type="button"
                              className="pm-dt__iconbtn"
                              onClick={() => handleTestViewport(bp.minWidth)}
                              title={`Xem thử ${bp.minWidth}px trên Canvas`}
                            >
                              <Eye size={12} />
                            </button>
                            <button
                              type="button"
                              className="pm-dt__iconbtn danger"
                              onClick={() => handleDeleteBreakpoint(bp.id)}
                              title="Xóa breakpoint này"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {/* ── TAB 6: BIẾN CSS TÙY BIẾN ── */}
              {tab === 'custom' && (
                <>
                  <div className="pm-dt__toolbar">
                    <div className="pm-dt__filters">
                      {CUSTOM_CATEGORIES.map((cat) => (
                        <button
                          key={cat.key}
                          type="button"
                          className={`pm-dt__filter ${activeCustomCategory === cat.key ? 'on' : ''}`}
                          onClick={() => setActiveCustomCategory(cat.key)}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="btn primary" onClick={handleAddCustomVar}>
                      <Plus size={12} /> Thêm biến
                    </button>
                  </div>

                  <div className="pm-dt__body">
                    <div className="pm-dt__thead pm-dt__cols-custom">
                      <span>Tên biến</span>
                      <span>Giá trị CSS</span>
                      <span>Phân nhóm</span>
                      <span />
                    </div>
                    {filteredCustomVars.length === 0 ? (
                      <div className="pm-dt__empty">
                        Chưa có biến tùy biến nào trong nhóm này. Bấm &ldquo;Thêm biến&rdquo; để tạo mới.
                      </div>
                    ) : (
                      filteredCustomVars.map((v) => (
                        <div key={v.id} className="pm-dt__row pm-dt__cols-custom">
                          <div style={{ minWidth: 0 }}>
                            <input
                              type="text"
                              className="pm-dt__input pm-dt__input--inline pm-dt__input--mono"
                              value={v.name}
                              onChange={(e) => {
                                let val = e.target.value
                                if (!val.startsWith('--') && val.length > 0) val = `--${val}`
                                handleUpdateCustomVar(v.id, { name: val })
                              }}
                            />
                            <div
                              style={{
                                fontSize: 10,
                                color: 'var(--text-3)',
                                paddingLeft: 4,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {v.description || 'Biến CSS tùy biến'}
                            </div>
                          </div>
                          <input
                            type="text"
                            className="pm-dt__input pm-dt__input--mono"
                            value={v.value}
                            onChange={(e) => handleUpdateCustomVar(v.id, { value: e.target.value })}
                            placeholder="Giá trị CSS (vd: 64px, 0 4px 6px …)"
                          />
                          <select
                            className="pm-dt__select"
                            value={v.category || 'other'}
                            onChange={(e) =>
                              handleUpdateCustomVar(v.id, {
                                category: e.target.value as CustomCssVarToken['category'],
                              })
                            }
                          >
                            <option value="layout">Bố cục</option>
                            <option value="effect">Hiệu ứng</option>
                            <option value="z-index">Z-Index</option>
                            <option value="other">Khác</option>
                          </select>
                          <div className="pm-dt__actions">
                            <button
                              type="button"
                              className="pm-dt__iconbtn"
                              onClick={() => {
                                const code = `var(${v.name.startsWith('--') ? v.name : `--${v.name}`})`
                                navigator.clipboard.writeText(code)
                                showToast(`Đã sao chép ${code}`)
                              }}
                              title="Sao chép cú pháp var(…)"
                            >
                              <Copy size={12} />
                            </button>
                            <button
                              type="button"
                              className="pm-dt__iconbtn danger"
                              onClick={() => handleDeleteCustomVar(v.id)}
                              title="Xóa biến này"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {/* ── TAB 7: XUẤT MÃ & ĐỒNG BỘ ── */}
              {tab === 'sync' && (
                <>
                  <div className="pm-dt__toolbar">
                    <div className="pm-dt__filters">
                      <button
                        type="button"
                        className={`pm-dt__filter ${syncTarget === 'css' ? 'on' : ''}`}
                        onClick={() => setSyncTarget('css')}
                      >
                        <FileCode2 size={12} /> variables.css (W3C)
                      </button>
                      <button
                        type="button"
                        className={`pm-dt__filter ${syncTarget === 'tailwind' ? 'on' : ''}`}
                        onClick={() => setSyncTarget('tailwind')}
                      >
                        <SlidersHorizontal size={12} /> tailwind.tokens.js
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn secondary" onClick={handleCopyCode}>
                        {copied ? <Check size={12} /> : <Copy size={12} />}
                        {copied ? 'Đã sao chép' : 'Sao chép mã'}
                      </button>
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => handleSaveAndSync(syncTarget)}
                        disabled={saving}
                      >
                        {saving
                          ? 'Đang ghi…'
                          : `Ghi ${syncTarget === 'css' ? 'variables.css' : 'tailwind.tokens.js'}`}
                      </button>
                    </div>
                  </div>
                  <pre className="pm-dt__code">
                    {syncTarget === 'css' ? generateVariablesCss(tokens) : generateTailwindTokensConfig(tokens)}
                  </pre>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

export default DesignTokensDialog
