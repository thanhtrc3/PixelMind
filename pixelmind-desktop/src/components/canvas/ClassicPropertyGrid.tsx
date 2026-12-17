import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ChevronRight,
  Pipette,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { PSEUDO_STATES, type PseudoStateKey } from '../../lib/pseudoStates'
import {
  buildContentAlignStyles,
  buildTextAlignStyles,
  readCurrentContentAlign,
  type ContentAlignH,
  type ContentAlignV,
  type TextAlignMode,
} from '../../lib/elementAlignment'
import {
  formatBoxSideDisplay,
  isNumericCssProperty,
  parseFourSideShorthand,
  stepCssNumericValue,
  updateFourSideShorthand,
  type BoxSide,
  type FourSides,
} from '../../lib/canvasQol'
import type { RealElementInfo } from '../CanvasArea'

export interface ClassicPropertyGridProps {
  selectedEl: RealElementInfo
  modifiedStyles: Record<string, string>
  originalStyles?: Record<string, string> | null
  activePseudoState: PseudoStateKey
  sourceFileLabel?: string | null
  isLocatingSource?: boolean
  focusKey?: { seq: number; key: string } | null
  onApplyStyle: (styles: Record<string, string>, description?: string) => void
  onApplyContentAlign?: (target: { horizontal?: ContentAlignH; vertical?: ContentAlignV }) => void
  onApplyTextAlign?: (align: TextAlignMode) => void
  onApplyText: (text: string) => void
  onChangePseudoState: (state: PseudoStateKey) => void
  onPickColor?: (prop: 'color' | 'backgroundColor' | 'borderColor') => void
  onOpenAttrsTab: () => void
  onOpenCodeTab: () => void
}

type FieldKind =
  | 'text'
  | 'color'
  | 'select'
  | 'readonly-action'
  | 'pseudo'
  | 'element-text'
  | 'text-align'
  | 'content-align'
  | 'box-model'

interface PropertyRowDef {
  key: string
  label: string
  cssName: string
  description: string
  kind: FieldKind
  options?: string[]
  placeholder?: string
  colorProp?: 'color' | 'backgroundColor' | 'borderColor'
}

interface PropertyGroupDef {
  id: string
  title: string
  defaultOpen?: boolean
  rows: PropertyRowDef[]
}

const PROPERTY_GROUPS: PropertyGroupDef[] = [
  {
    id: 'identity',
    title: 'Nội dung & Nhận diện',
    defaultOpen: true,
    rows: [
      {
        key: 'textContent',
        label: 'text',
        cssName: 'textContent',
        description: 'Văn bản hiển thị bên trong phần tử (nhập trực tiếp để cập nhật trên Canvas).',
        kind: 'element-text',
        placeholder: '(không có văn bản trực tiếp)',
      },
      {
        key: 'id',
        label: 'id',
        cssName: 'HTML id',
        description: 'Định danh duy nhất của thẻ HTML — nhấn … để sửa và ghi diff vào mã nguồn.',
        kind: 'readonly-action',
      },
      {
        key: 'className',
        label: 'class',
        cssName: 'HTML class',
        description: 'Danh sách lớp CSS / Tailwind của thẻ — nhấn … để chỉnh sửa trong tab Thẻ.',
        kind: 'readonly-action',
      },
      {
        key: 'pseudoState',
        label: 'state',
        cssName: 'Pseudo-class',
        description: 'Giả lập trạng thái tương tác (:hover, :focus, :active, :disabled) trực tiếp trên Canvas.',
        kind: 'pseudo',
      },
    ],
  },
  {
    id: 'appearance',
    title: 'Màu sắc & Nền',
    defaultOpen: true,
    rows: [
      {
        key: 'backgroundColor',
        label: 'background',
        cssName: 'background-color',
        description: 'Màu nền của phần tử (hỗ trợ hex, rgb, rgba hoặc transparent).',
        kind: 'color',
        colorProp: 'backgroundColor',
      },
      {
        key: 'color',
        label: 'color',
        cssName: 'color',
        description: 'Màu chữ chính của phần tử.',
        kind: 'color',
        colorProp: 'color',
      },
      {
        key: 'opacity',
        label: 'opacity',
        cssName: 'opacity',
        description: 'Độ mờ đục từ 0 (ẩn hoàn toàn) đến 1 (rõ hoàn toàn).',
        kind: 'text',
        placeholder: '1',
      },
    ],
  },
  {
    id: 'typography',
    title: 'Chữ & Kiểu chữ',
    defaultOpen: true,
    rows: [
      {
        key: 'fontFamily',
        label: 'fontFamily',
        cssName: 'font-family',
        description: 'Họ phông chữ dùng cho văn bản trong phần tử.',
        kind: 'text',
        placeholder: 'Inter, Segoe UI, sans-serif',
      },
      {
        key: 'fontSize',
        label: 'fontSize',
        cssName: 'font-size',
        description: 'Cỡ chữ (vd: 14px, 1rem, 24px).',
        kind: 'text',
        placeholder: '14px',
      },
      {
        key: 'fontWeight',
        label: 'fontWeight',
        cssName: 'font-weight',
        description: 'Độ đậm nét chữ từ 300 (mảnh) tới 800 (rất đậm).',
        kind: 'select',
        options: ['300', '400', '500', '600', '700', '800'],
      },
      {
        key: 'textAlign',
        label: 'textAlign',
        cssName: 'text-align',
        description: 'Căn ngang văn bản bên trong phần tử (Trái / Giữa / Phải / Đều).',
        kind: 'text-align',
      },
      {
        key: 'lineHeight',
        label: 'lineHeight',
        cssName: 'line-height',
        description: 'Chiều cao dòng văn bản (vd: 1.5 hoặc 24px).',
        kind: 'text',
        placeholder: 'normal',
      },
      {
        key: 'letterSpacing',
        label: 'letterSpacing',
        cssName: 'letter-spacing',
        description: 'Khoảng cách giữa các ký tự (vd: 0px, 0.02em).',
        kind: 'text',
        placeholder: 'normal',
      },
      {
        key: 'textTransform',
        label: 'textTransform',
        cssName: 'text-transform',
        description: 'Kiểu viết hoa/thường tự động của văn bản.',
        kind: 'select',
        options: ['none', 'uppercase', 'lowercase', 'capitalize'],
      },
    ],
  },
  {
    id: 'box',
    title: 'Kích thước & Khoảng cách',
    defaultOpen: true,
    rows: [
      {
        key: 'boxModel',
        label: 'boxModel',
        cssName: 'margin / border / padding (box model)',
        description: 'Sơ đồ hộp trực quan (chuẩn DevTools) — bấm vào từng số để sửa, dùng ↑/↓ (Shift ×10, Alt ×0.1).',
        kind: 'box-model',
      },
      {
        key: 'width',
        label: 'width',
        cssName: 'width',
        description: 'Chiều rộng phần tử (vd: auto, 100%, 240px).',
        kind: 'text',
        placeholder: 'auto',
      },
      {
        key: 'height',
        label: 'height',
        cssName: 'height',
        description: 'Chiều cao phần tử (vd: auto, 40px, 100%).',
        kind: 'text',
        placeholder: 'auto',
      },
      {
        key: 'padding',
        label: 'padding',
        cssName: 'padding',
        description: 'Khoảng đệm bên trong phần tử (vd: 8px 16px).',
        kind: 'text',
        placeholder: '0px',
      },
      {
        key: 'margin',
        label: 'margin',
        cssName: 'margin',
        description: 'Khoảng lề bên ngoài phần tử (vd: 0 auto, 12px 0).',
        kind: 'text',
        placeholder: '0px',
      },
    ],
  },
  {
    id: 'layout',
    title: 'Bố cục & Căn nội dung',
    defaultOpen: true,
    rows: [
      {
        key: 'contentAlign',
        label: 'căn nội dung',
        cssName: 'align-items / justify-content / text-align',
        description: 'Căn chữ và phần tử con bên trong theo lưới 9 vị trí (chuẩn Figma & NetBeans).',
        kind: 'content-align',
      },
      {
        key: 'display',
        label: 'display',
        cssName: 'display',
        description: 'Cách hiển thị hộp phần tử (block, flex, grid, inline-flex, none…).',
        kind: 'select',
        options: ['block', 'flex', 'inline-flex', 'grid', 'inline-block', 'inline', 'none'],
      },
      {
        key: 'flexDirection',
        label: 'flexDirection',
        cssName: 'flex-direction',
        description: 'Hướng sắp xếp các phần tử con trong Flexbox.',
        kind: 'select',
        options: ['row', 'column', 'row-reverse', 'column-reverse'],
      },
      {
        key: 'justifyContent',
        label: 'justifyContent',
        cssName: 'justify-content',
        description: 'Căn chỉnh dọc trục chính trong Flexbox / Grid.',
        kind: 'select',
        options: ['normal', 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
      },
      {
        key: 'alignItems',
        label: 'alignItems',
        cssName: 'align-items',
        description: 'Căn chỉnh theo trục vuông góc trong Flexbox / Grid.',
        kind: 'select',
        options: ['normal', 'stretch', 'flex-start', 'center', 'flex-end', 'baseline'],
      },
      {
        key: 'justifyItems',
        label: 'justifyItems',
        cssName: 'justify-items',
        description: 'Căn ngang các phần tử con trong ô CSS Grid.',
        kind: 'select',
        options: ['stretch', 'start', 'center', 'end'],
      },
      {
        key: 'gap',
        label: 'gap',
        cssName: 'gap',
        description: 'Khoảng cách giữa các phần tử con trong Flex / Grid.',
        kind: 'text',
        placeholder: '0px',
      },
      {
        key: 'position',
        label: 'position',
        cssName: 'position',
        description: 'Cơ chế định vị CSS (static, relative, absolute, fixed, sticky).',
        kind: 'select',
        options: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
      },
      {
        key: 'left',
        label: 'left (X)',
        cssName: 'left',
        description: 'Toạ độ ngang X khi phần tử ở chế độ relative/absolute/fixed.',
        kind: 'text',
        placeholder: '0px',
      },
      {
        key: 'top',
        label: 'top (Y)',
        cssName: 'top',
        description: 'Toạ độ dọc Y khi phần tử ở chế độ relative/absolute/fixed.',
        kind: 'text',
        placeholder: '0px',
      },
    ],
  },
  {
    id: 'border',
    title: 'Viền & Đổ bóng',
    defaultOpen: false,
    rows: [
      {
        key: 'borderWidth',
        label: 'borderWidth',
        cssName: 'border-width',
        description: 'Độ dày đường viền (vd: 1px, 2px).',
        kind: 'text',
        placeholder: '0px',
      },
      {
        key: 'borderStyle',
        label: 'borderStyle',
        cssName: 'border-style',
        description: 'Kiểu nét viền (none, solid, dashed, dotted).',
        kind: 'select',
        options: ['none', 'solid', 'dashed', 'dotted', 'double'],
      },
      {
        key: 'borderColor',
        label: 'borderColor',
        cssName: 'border-color',
        description: 'Màu đường viền của phần tử.',
        kind: 'color',
        colorProp: 'borderColor',
      },
      {
        key: 'borderRadius',
        label: 'borderRadius',
        cssName: 'border-radius',
        description: 'Độ bo tròn các góc (vd: 4px, 8px, 999px).',
        kind: 'text',
        placeholder: '0px',
      },
      {
        key: 'boxShadow',
        label: 'boxShadow',
        cssName: 'box-shadow',
        description: 'Hiệu ứng đổ bóng hộp (vd: 0 2px 8px rgba(0,0,0,0.15)).',
        kind: 'text',
        placeholder: 'none',
      },
    ],
  },
]

/** Chuyển màu rgb(...) / #hex sang định dạng #rrggbb hợp lệ cho <input type="color">. */
function toSafeColorHex(raw: string | undefined): string {
  if (!raw) return '#000000'
  const trimmed = raw.trim()
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase()
  }
  const m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  if (m) {
    const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')
    return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`
  }
  return '#000000'
}

const ClassicPropertyGrid = ({
  selectedEl,
  modifiedStyles,
  originalStyles,
  activePseudoState,
  sourceFileLabel,
  isLocatingSource = false,
  focusKey,
  onApplyStyle,
  onApplyContentAlign,
  onApplyTextAlign,
  onApplyText,
  onChangePseudoState,
  onPickColor,
  onOpenAttrsTab,
  onOpenCodeTab,
}: ClassicPropertyGridProps) => {
  const [filterText, setFilterText] = useState('')
  const [selectedRowKey, setSelectedRowKey] = useState<string>('textContent')
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const g of PROPERTY_GROUPS) init[g.id] = g.defaultOpen !== false
    return init
  })
  const [textDraft, setTextDraft] = useState(selectedEl.textSnippet || '')
  const [styleDrafts, setStyleDrafts] = useState<Record<string, string>>({})
  const [boxDraft, setBoxDraft] = useState<{
    prop: 'margin' | 'borderWidth' | 'padding'
    side: BoxSide
    value: string
  } | null>(null)
  const boxDraftRef = useRef(boxDraft)
  boxDraftRef.current = boxDraft
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const lastFocusSeqRef = useRef(0)
  const scrubCleanupRef = useRef<(() => void) | null>(null)
  const onApplyStyleRef = useRef(onApplyStyle)
  onApplyStyleRef.current = onApplyStyle

  // Đồng bộ giá trị hiển thị khi đổi phần tử đang chọn
  useEffect(() => {
    setTextDraft(selectedEl.textSnippet || '')
    setStyleDrafts({})
    setBoxDraft(null)
    scrubCleanupRef.current?.()
  }, [selectedEl.uid])

  useEffect(() => () => scrubCleanupRef.current?.(), [])

  useEffect(() => {
    setTextDraft(selectedEl.textSnippet || '')
  }, [selectedEl.textSnippet])

  // Hỗ trợ menu chuột phải "Sửa nội dung chữ…" nhảy thẳng con trỏ vào ô text
  useEffect(() => {
    if (!focusKey || focusKey.seq <= lastFocusSeqRef.current) return
    lastFocusSeqRef.current = focusKey.seq
    if (focusKey.key === 'textContent') {
      setOpenGroups((prev) => ({ ...prev, identity: true }))
      setSelectedRowKey('textContent')
      window.setTimeout(() => {
        textInputRef.current?.focus()
        textInputRef.current?.select()
      }, 20)
    }
  }, [focusKey])

  const query = filterText.trim().toLowerCase()

  const isLeafElement = selectedEl.isLeaf === true || selectedEl.childrenCount === 0
  const currentDisplay = (modifiedStyles.display ?? selectedEl.computedStyles?.display ?? '').toLowerCase()
  const currentFlexDirection = (modifiedStyles.flexDirection ?? selectedEl.computedStyles?.flexDirection ?? 'row').toLowerCase()
  const currentPosition = (modifiedStyles.position ?? selectedEl.computedStyles?.position ?? 'static').toLowerCase()
  const isFlex = currentDisplay === 'flex' || currentDisplay === 'inline-flex'
  const isGrid = currentDisplay === 'grid' || currentDisplay === 'inline-grid'
  const isFlexOrGrid = isFlex || isGrid
  const isPositioned = currentPosition !== '' && currentPosition !== 'static'

  const contentAlignState = useMemo(
    () =>
      readCurrentContentAlign({
        display: currentDisplay,
        flexDirection: currentFlexDirection,
        textAlign: modifiedStyles.textAlign ?? selectedEl.computedStyles?.textAlign,
        justifyContent: modifiedStyles.justifyContent ?? selectedEl.computedStyles?.justifyContent,
        alignItems: modifiedStyles.alignItems ?? selectedEl.computedStyles?.alignItems,
        justifyItems: modifiedStyles.justifyItems ?? selectedEl.computedStyles?.justifyItems,
      }),
    [currentDisplay, currentFlexDirection, modifiedStyles, selectedEl.computedStyles],
  )

  const filteredGroups = useMemo(() => {
    const visibleByContext = (row: PropertyRowDef) => {
      // Chỉ hiện ô sửa chữ cho phần tử lá (không có thẻ con) để tránh ô nhập vô tác dụng
      if (row.key === 'textContent' && !isLeafElement) return false
      // Chỉ hiện thuộc tính Flex/Grid khi display thực sự là flex/grid (tránh nút bấm "cho có")
      if (!query && !isFlex && row.key === 'flexDirection') return false
      if (!query && !isGrid && row.key === 'justifyItems') return false
      if (
        !query &&
        !isFlexOrGrid &&
        (row.key === 'justifyContent' || row.key === 'alignItems' || row.key === 'gap')
      ) {
        return false
      }
      if (!query && !isPositioned && (row.key === 'left' || row.key === 'top')) {
        return false
      }
      return true
    }

    return PROPERTY_GROUPS.map((g) => ({
      ...g,
      rows: g.rows.filter(
        (r) =>
          visibleByContext(r) &&
          (!query ||
            r.label.toLowerCase().includes(query) ||
            r.cssName.toLowerCase().includes(query) ||
            r.description.toLowerCase().includes(query)),
      ),
    })).filter((g) => g.rows.length > 0)
  }, [query, isLeafElement, isFlex, isGrid, isFlexOrGrid, isPositioned])

  const activeRowDef = useMemo(() => {
    for (const g of PROPERTY_GROUPS) {
      const hit = g.rows.find((r) => r.key === selectedRowKey)
      if (hit) return hit
    }
    return PROPERTY_GROUPS[0].rows[0]
  }, [selectedRowKey])

  const getStyleValue = (key: string): string => {
    if (Object.prototype.hasOwnProperty.call(styleDrafts, key)) return styleDrafts[key]
    if (Object.prototype.hasOwnProperty.call(modifiedStyles, key)) return modifiedStyles[key]
    return selectedEl.computedStyles?.[key] ?? ''
  }

  const getCommittedStyleValue = (key: string): string => {
    if (Object.prototype.hasOwnProperty.call(modifiedStyles, key)) return modifiedStyles[key]
    return selectedEl.computedStyles?.[key] ?? ''
  }

  const buildStylePatch = (key: string, value: string): Record<string, string> => {
    const patch: Record<string, string> = { [key]: value }
    const curBorderStyle = (modifiedStyles.borderStyle ?? selectedEl.computedStyles?.borderStyle ?? 'none').toLowerCase()
    const curBorderWidth = (modifiedStyles.borderWidth ?? selectedEl.computedStyles?.borderWidth ?? '0px').trim()
    // Nếu đặt độ dày/màu viền khi border-style đang là none → tự bật solid để thấy hiệu quả ngay
    if (key === 'borderWidth' && value && value !== '0' && value !== '0px' && curBorderStyle === 'none') {
      patch.borderStyle = 'solid'
    }
    if (key === 'borderColor' && value) {
      if (curBorderStyle === 'none') patch.borderStyle = 'solid'
      if (!curBorderWidth || curBorderWidth === '0' || curBorderWidth === '0px') patch.borderWidth = '1px'
    }
    return patch
  }

  const commitStyleField = (key: string, label: string, rawValue: string) => {
    const trimmed = rawValue.trim()
    setStyleDrafts((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    const current = modifiedStyles[key] ?? selectedEl.computedStyles?.[key] ?? ''
    if (trimmed === current) return
    onApplyStyle(buildStylePatch(key, trimmed), `Đổi ${label} thành ${trimmed || '(mặc định)'}`)
  }

  const resetSingleProperty = (key: string, label: string) => {
    const fallback = originalStyles?.[key] ?? ''
    setStyleDrafts((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    onApplyStyle({ [key]: fallback }, `Khôi phục ${label}`)
  }

  const buildStylePatchRef = useRef(buildStylePatch)
  buildStylePatchRef.current = buildStylePatch

  const startLabelScrub = (
    e: React.MouseEvent<HTMLDivElement>,
    row: PropertyRowDef,
  ) => {
    if (e.button !== 0 || row.kind !== 'text' || !isNumericCssProperty(row.key)) return
    if ((e.target as HTMLElement | null)?.closest('button')) return
    const startRaw = getStyleValue(row.key)
    if (stepCssNumericValue(startRaw, 1, row.key) === null) return

    scrubCleanupRef.current?.()
    const startX = e.clientX
    let started = false
    let lastApplied = startRaw

    const handleMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX
      if (!started) {
        if (Math.abs(dx) < 3) return
        started = true
        document.body.style.cursor = 'ew-resize'
        document.body.style.userSelect = 'none'
      }
      const steps = Math.trunc(dx / 4)
      const nextVal =
        steps === 0
          ? startRaw
          : stepCssNumericValue(startRaw, steps, row.key, {
              shift: ev.shiftKey,
              alt: ev.altKey,
            })
      if (nextVal !== null && nextVal !== lastApplied) {
        lastApplied = nextVal
        setStyleDrafts((prev) => ({ ...prev, [row.key]: nextVal }))
        onApplyStyleRef.current(
          buildStylePatchRef.current(row.key, nextVal),
          `Đổi ${row.label} thành ${nextVal}`,
        )
      }
    }

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', cleanup)
      window.removeEventListener('blur', cleanup)
      if (started) {
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
        setStyleDrafts((prev) => {
          const next = { ...prev }
          delete next[row.key]
          return next
        })
      }
      if (scrubCleanupRef.current === cleanup) {
        scrubCleanupRef.current = null
      }
    }

    scrubCleanupRef.current = cleanup
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', cleanup)
    window.addEventListener('blur', cleanup)
  }

  const cs = selectedEl.computedStyles
  const boxSidesByProp: Record<'margin' | 'borderWidth' | 'padding', FourSides> = {
    margin: parseFourSideShorthand(getCommittedStyleValue('margin'), {
      top: cs?.marginTop,
      right: cs?.marginRight,
      bottom: cs?.marginBottom,
      left: cs?.marginLeft,
    }),
    borderWidth: parseFourSideShorthand(getCommittedStyleValue('borderWidth'), {
      top: cs?.borderTopWidth,
      right: cs?.borderRightWidth,
      bottom: cs?.borderBottomWidth,
      left: cs?.borderLeftWidth,
    }),
    padding: parseFourSideShorthand(getCommittedStyleValue('padding'), {
      top: cs?.paddingTop,
      right: cs?.paddingRight,
      bottom: cs?.paddingBottom,
      left: cs?.paddingLeft,
    }),
  }

  const applyBoxSideValue = (
    prop: 'margin' | 'borderWidth' | 'padding',
    side: BoxSide,
    rawVal: string,
  ) => {
    const curSides = boxSidesByProp[prop]
    const nextShorthand = updateFourSideShorthand(curSides, side, rawVal)
    const label = prop === 'borderWidth' ? 'border-width' : prop
    setStyleDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, prop)) return prev
      const next = { ...prev }
      delete next[prop]
      return next
    })
    if (nextShorthand === getCommittedStyleValue(prop)) return
    onApplyStyle(buildStylePatch(prop, nextShorthand), `Đổi ${label} (${side}) thành ${nextShorthand}`)
  }

  const renderBoxSideInput = (
    prop: 'margin' | 'borderWidth' | 'padding',
    side: BoxSide,
  ) => {
    const rawSide = boxSidesByProp[prop][side]
    const isEditing = boxDraft?.prop === prop && boxDraft?.side === side
    const displayVal = isEditing ? boxDraft.value : formatBoxSideDisplay(rawSide)
    const propLabel = prop === 'borderWidth' ? 'border' : prop
    return (
      <input
        type="text"
        className={`pm-boxmodel__input is-${side}`}
        aria-label={`${propLabel} ${side}`}
        data-testid={`boxmodel-${propLabel}-${side}`}
        title={`${propLabel}-${side}: ${rawSide} (nhập số hoặc dùng ↑/↓, Shift ×10, Alt ×0.1)`}
        value={displayVal}
        onFocus={(e) => {
          setSelectedRowKey('boxModel')
          const init = rawSide === '0px' ? '0' : formatBoxSideDisplay(rawSide)
          setBoxDraft({ prop, side, value: init })
          e.currentTarget.select()
        }}
        onChange={(e) => {
          setBoxDraft({ prop, side, value: e.target.value })
        }}
        onBlur={(e) => {
          if (boxDraftRef.current?.prop === prop && boxDraftRef.current?.side === side) {
            const val = e.currentTarget.value
            setBoxDraft(null)
            applyBoxSideValue(prop, side, val)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const val = e.currentTarget.value
            setBoxDraft(null)
            applyBoxSideValue(prop, side, val)
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            setBoxDraft(null)
            e.currentTarget.blur()
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            const seed = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(e.currentTarget.value.trim())
              ? `${e.currentTarget.value.trim()}px`
              : e.currentTarget.value.trim() || rawSide
            const stepped = stepCssNumericValue(
              seed,
              e.key === 'ArrowUp' ? 1 : -1,
              prop,
              { shift: e.shiftKey, alt: e.altKey },
            )
            if (stepped !== null) {
              e.preventDefault()
              setBoxDraft({ prop, side, value: formatBoxSideDisplay(stepped) })
              applyBoxSideValue(prop, side, stepped)
            }
          }
        }}
      />
    )
  }

  const modifiedCount = Object.keys(modifiedStyles).length

  return (
    <div className="pm-propgrid">
      {/* Thanh lọc thuộc tính gọn kiểu Classic IDE */}
      <div className="pm-propgrid__toolbar">
        <div className="pm-propgrid__search">
          <Search size={11} className="pm-propgrid__search-ico" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Lọc thuộc tính (vd: color, padding, font…)"
            aria-label="Lọc thuộc tính"
          />
          {filterText && (
            <button
              type="button"
              className="pm-propgrid__search-clr"
              onClick={() => setFilterText('')}
              title="Xoá bộ lọc"
            >
              <X size={11} />
            </button>
          )}
        </div>
        {modifiedCount > 0 && (
          <span className="pm-propgrid__mod-count" title="Số thuộc tính đã sửa so với gốc">
            {modifiedCount} sửa
          </span>
        )}
      </div>

      {/* Tiêu đề 2 cột cố định */}
      <div className="pm-propgrid__head" role="row">
        <div className="pm-propgrid__head-cell pm-propgrid__col-key">Thuộc tính</div>
        <div className="pm-propgrid__head-cell pm-propgrid__col-val">Giá trị</div>
      </div>

      {/* Thân bảng lưới thuộc tính cuộn độc lập */}
      <div className="pm-propgrid__body">
        {filteredGroups.length === 0 ? (
          <div className="pm-propgrid__empty">Không có thuộc tính khớp “{filterText}”.</div>
        ) : (
          filteredGroups.map((group) => {
            const isOpen = query ? true : openGroups[group.id] !== false
            return (
              <div key={group.id} className="pm-propgrid__group">
                <button
                  type="button"
                  className="pm-propgrid__group-hd"
                  onClick={() =>
                    setOpenGroups((prev) => ({ ...prev, [group.id]: !(prev[group.id] !== false) }))
                  }
                >
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>{group.title}</span>
                </button>

                {isOpen &&
                  group.rows.map((row) => {
                    const isSelected = selectedRowKey === row.key
                    const isModified = Object.prototype.hasOwnProperty.call(modifiedStyles, row.key)
                    if (row.kind === 'box-model') {
                      const boxW = Math.round(selectedEl.rect?.width || 0)
                      const boxH = Math.round(selectedEl.rect?.height || 0)
                      return (
                        <div
                          key={row.key}
                          className={`pm-propgrid__row pm-propgrid__row--full ${isSelected ? 'is-selected' : ''}`}
                          onMouseDown={() => setSelectedRowKey(row.key)}
                        >
                          <div className="pm-boxmodel" data-testid="pm-boxmodel">
                            <div className="pm-boxmodel__layer is-margin">
                              <span className="pm-boxmodel__tag">margin</span>
                              {renderBoxSideInput('margin', 'top')}
                              {renderBoxSideInput('margin', 'right')}
                              {renderBoxSideInput('margin', 'bottom')}
                              {renderBoxSideInput('margin', 'left')}
                              <div className="pm-boxmodel__layer is-border">
                                <span className="pm-boxmodel__tag">border</span>
                                {renderBoxSideInput('borderWidth', 'top')}
                                {renderBoxSideInput('borderWidth', 'right')}
                                {renderBoxSideInput('borderWidth', 'bottom')}
                                {renderBoxSideInput('borderWidth', 'left')}
                                <div className="pm-boxmodel__layer is-padding">
                                  <span className="pm-boxmodel__tag">padding</span>
                                  {renderBoxSideInput('padding', 'top')}
                                  {renderBoxSideInput('padding', 'right')}
                                  {renderBoxSideInput('padding', 'bottom')}
                                  {renderBoxSideInput('padding', 'left')}
                                  <div className="pm-boxmodel__content" title="Kích thước hiển thị hiện tại (Rộng × Cao)">
                                    {boxW} × {boxH}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    }
                    const isNumericRow = row.kind === 'text' && isNumericCssProperty(row.key)
                    return (
                      <div
                        key={row.key}
                        className={`pm-propgrid__row ${isSelected ? 'is-selected' : ''} ${isModified ? 'is-modified' : ''}`}
                        onMouseDown={() => setSelectedRowKey(row.key)}
                      >
                        <div
                          className={`pm-propgrid__col-key ${isNumericRow ? 'is-scrubbable' : ''}`}
                          data-testid={`prop-key-${row.key}`}
                          title={
                            isNumericRow
                              ? `${row.cssName} — kéo trái/phải để tăng giảm nhanh (Shift ×10, Alt ×0.1)`
                              : row.cssName
                          }
                          onMouseDown={isNumericRow ? (e) => startLabelScrub(e, row) : undefined}
                        >
                          <span className="pm-propgrid__key-label">{row.label}</span>
                          {isModified && (
                            <button
                              type="button"
                              className="pm-propgrid__row-reset"
                              title={`Khôi phục ${row.label}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                resetSingleProperty(row.key, row.label)
                              }}
                            >
                              <RotateCcw size={10} />
                            </button>
                          )}
                        </div>

                        <div className="pm-propgrid__col-val">
                          {row.kind === 'element-text' && (
                            <input
                              ref={textInputRef}
                              type="text"
                              className="pm-propgrid__input"
                              value={textDraft}
                              placeholder={row.placeholder}
                              onFocus={() => setSelectedRowKey(row.key)}
                              onChange={(e) => {
                                const val = e.target.value
                                setTextDraft(val)
                                onApplyText(val)
                              }}
                            />
                          )}

                          {row.kind === 'readonly-action' && (
                            <div className="pm-propgrid__action-cell">
                              <span
                                className="pm-propgrid__readonly-val"
                                title={
                                  row.key === 'id'
                                    ? selectedEl.id || '(chưa đặt)'
                                    : selectedEl.className || '(trống)'
                                }
                              >
                                {row.key === 'id'
                                  ? selectedEl.id || '<trống>'
                                  : selectedEl.className || '<trống>'}
                              </span>
                              <button
                                type="button"
                                className="pm-propgrid__ellipsis"
                                onClick={onOpenAttrsTab}
                                title="Mở tab Thẻ & Bố cục để sửa vào mã nguồn"
                              >
                                …
                              </button>
                            </div>
                          )}

                          {row.kind === 'pseudo' && (
                            <select
                              className="pm-propgrid__select"
                              value={activePseudoState}
                              onFocus={() => setSelectedRowKey(row.key)}
                              onChange={(e) => onChangePseudoState(e.target.value as PseudoStateKey)}
                            >
                              {PSEUDO_STATES.map((s) => (
                                <option key={s.key} value={s.key}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          )}

                          {row.kind === 'text-align' && (
                            <div className="pm-align-textbar" role="group" aria-label="Căn ngang chữ">
                              {(
                                [
                                  { val: 'left' as const, label: 'Căn trái', Icon: AlignLeft },
                                  { val: 'center' as const, label: 'Căn giữa', Icon: AlignCenter },
                                  { val: 'right' as const, label: 'Căn phải', Icon: AlignRight },
                                  { val: 'justify' as const, label: 'Căn đều 2 bên', Icon: AlignJustify },
                                ]
                              ).map(({ val, label, Icon }) => (
                                <button
                                  key={val}
                                  type="button"
                                  className={`pm-align-textbar__btn ${contentAlignState.textAlign === val ? 'active' : ''}`}
                                  title={label}
                                  onClick={() => {
                                    setSelectedRowKey(row.key)
                                    if (onApplyTextAlign) {
                                      onApplyTextAlign(val)
                                    } else {
                                      onApplyStyle(
                                        buildTextAlignStyles(
                                          { display: currentDisplay, flexDirection: currentFlexDirection },
                                          val,
                                        ),
                                        `Căn chữ ${label.toLowerCase()}`,
                                      )
                                    }
                                  }}
                                >
                                  <Icon size={12} />
                                </button>
                              ))}
                            </div>
                          )}

                          {row.kind === 'content-align' && (
                            <div className="pm-align-inline-wrap">
                              <div className="pm-align-matrix" role="grid" aria-label="Lưới căn nội dung 9 vị trí">
                                {(['top', 'middle', 'bottom'] as const).map((v) =>
                                  (['left', 'center', 'right'] as const).map((h) => {
                                    const active =
                                      contentAlignState.horizontal === h && contentAlignState.vertical === v
                                    const vLabel = v === 'top' ? 'Trên' : v === 'middle' ? 'Giữa dọc' : 'Dưới'
                                    const hLabel = h === 'left' ? 'Trái' : h === 'center' ? 'Giữa ngang' : 'Phải'
                                    return (
                                      <button
                                        key={`${v}-${h}`}
                                        type="button"
                                        className={`pm-align-matrix__cell ${active ? 'active' : ''}`}
                                        title={`Căn nội dung: ${vLabel} – ${hLabel}`}
                                        onClick={() => {
                                          setSelectedRowKey(row.key)
                                          if (onApplyContentAlign) {
                                            onApplyContentAlign({ horizontal: h, vertical: v })
                                          } else {
                                            onApplyStyle(
                                              buildContentAlignStyles(
                                                { display: currentDisplay, flexDirection: currentFlexDirection },
                                                { horizontal: h, vertical: v },
                                                { forceFlexForBlock: true },
                                              ),
                                              `Căn nội dung ${vLabel} – ${hLabel}`,
                                            )
                                          }
                                        }}
                                      >
                                        <span className="pm-align-matrix__dot" />
                                      </button>
                                    )
                                  }),
                                )}
                              </div>
                              <span className="pm-align-readout">
                                {contentAlignState.vertical || contentAlignState.horizontal
                                  ? `${contentAlignState.vertical === 'top' ? 'Trên' : contentAlignState.vertical === 'middle' ? 'Giữa' : contentAlignState.vertical === 'bottom' ? 'Dưới' : '—'} · ${contentAlignState.horizontal === 'left' ? 'Trái' : contentAlignState.horizontal === 'center' ? 'Giữa' : contentAlignState.horizontal === 'right' ? 'Phải' : '—'}`
                                  : 'Mặc định'}
                              </span>
                            </div>
                          )}

                          {row.kind === 'select' && (
                            <select
                              className="pm-propgrid__select"
                              value={
                                row.options?.includes(getStyleValue(row.key))
                                  ? getStyleValue(row.key)
                                  : ''
                              }
                              onFocus={() => setSelectedRowKey(row.key)}
                              onChange={(e) => {
                                if (!e.target.value) return
                                onApplyStyle({ [row.key]: e.target.value }, `Đổi ${row.label}`)
                              }}
                            >
                              {!row.options?.includes(getStyleValue(row.key)) && (
                                <option value="">{getStyleValue(row.key) || '<mặc định>'}</option>
                              )}
                              {row.options?.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          )}

                          {row.kind === 'color' && (
                            <div className="pm-propgrid__color-cell">
                              <input
                                type="color"
                                className="pm-propgrid__swatch"
                                value={toSafeColorHex(getStyleValue(row.key))}
                                onFocus={() => setSelectedRowKey(row.key)}
                                onChange={(e) => {
                                  const val = e.target.value
                                  onApplyStyle(buildStylePatch(row.key, val), `Đổi ${row.label}`)
                                }}
                                title={`Chọn màu ${row.label}`}
                              />
                              <input
                                type="text"
                                className="pm-propgrid__input"
                                value={getStyleValue(row.key)}
                                onFocus={() => setSelectedRowKey(row.key)}
                                onChange={(e) =>
                                  setStyleDrafts((prev) => ({ ...prev, [row.key]: e.target.value }))
                                }
                                onBlur={(e) => commitStyleField(row.key, row.label, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    commitStyleField(row.key, row.label, e.currentTarget.value)
                                    e.currentTarget.blur()
                                  }
                                }}
                              />
                              {onPickColor && row.colorProp && (
                                <button
                                  type="button"
                                  className="pm-propgrid__ellipsis"
                                  onClick={() => onPickColor(row.colorProp!)}
                                  title="Hút màu trực tiếp từ Canvas"
                                >
                                  <Pipette size={11} />
                                </button>
                              )}
                            </div>
                          )}

                          {row.kind === 'text' && (
                            <input
                              type="text"
                              className="pm-propgrid__input"
                              data-testid={`prop-input-${row.key}`}
                              value={getStyleValue(row.key)}
                              placeholder={row.placeholder}
                              onFocus={() => setSelectedRowKey(row.key)}
                              onChange={(e) =>
                                setStyleDrafts((prev) => ({ ...prev, [row.key]: e.target.value }))
                              }
                              onBlur={(e) => commitStyleField(row.key, row.label, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  commitStyleField(row.key, row.label, e.currentTarget.value)
                                  e.currentTarget.blur()
                                } else if (e.key === 'Escape') {
                                  setStyleDrafts((prev) => {
                                    const next = { ...prev }
                                    delete next[row.key]
                                    return next
                                  })
                                  e.currentTarget.blur()
                                } else if (
                                  isNumericRow &&
                                  (e.key === 'ArrowUp' || e.key === 'ArrowDown')
                                ) {
                                  const stepped = stepCssNumericValue(
                                    e.currentTarget.value,
                                    e.key === 'ArrowUp' ? 1 : -1,
                                    row.key,
                                    { shift: e.shiftKey, alt: e.altKey },
                                  )
                                  if (stepped !== null) {
                                    e.preventDefault()
                                    setStyleDrafts((prev) => ({ ...prev, [row.key]: stepped }))
                                    onApplyStyle(
                                      buildStylePatch(row.key, stepped),
                                      `Đổi ${row.label} thành ${stepped}`,
                                    )
                                  }
                                }
                              }}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })}
              </div>
            )
          })
        )}
      </div>

      {/* Khung mô tả thuộc tính 2 dòng chuẩn Classic Desktop IDE */}
      <div className="pm-propgrid__desc">
        <div className="pm-propgrid__desc-top">
          <b>{activeRowDef.cssName}</b>
          {isLocatingSource ? (
            <span className="pm-propgrid__source muted">Đang dò tệp nguồn…</span>
          ) : sourceFileLabel ? (
            <button
              type="button"
              className="pm-propgrid__source"
              onClick={onOpenCodeTab}
              title="Mở tab Mã nguồn thật"
            >
              {sourceFileLabel}
            </button>
          ) : null}
        </div>
        <p>{activeRowDef.description}</p>
      </div>
    </div>
  )
}

export default ClassicPropertyGrid
