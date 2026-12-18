import { api } from '../lib/bridge'
import { requestFromIframe, sendToIframe } from '../lib/iframeBridge'
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  clampFloatingRect,
  positionFloatingAvoidingTarget,
  PROP_WINDOW_LIMITS,
  type FloatingRect,
} from '../lib/layoutPrefs'
import {
  AlertCircle,
  AlertTriangle,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  ArrowUp,
  Check,
  CheckCircle2,
  BoxSelect,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Code2,
  Columns3,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Grid2x2,
  GripVertical,
  Hand,
  Hash,
  Image as ImageIcon,
  Info,
  Layers,
  Maximize2,
  MessageSquare,
  Monitor,
  MonitorUp,
  MousePointer2,
  Move,
  Network,
  PackagePlus,
  Paintbrush,
  Play,
  RefreshCw,
  RotateCcw,
  Ruler,
  Scan,
  Smartphone,
  Sparkles,
  SlidersHorizontal,
  Sliders,
  Square,
  SquareDashed,
  Tablet,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
  Pipette,
  Camera,
  FileText,
} from 'lucide-react'
import { ExportPngModal } from './canvas/ExportPngModal'
import { ExportPdfModal } from './canvas/ExportPdfModal'
import { PrototypeInspectorCard } from './canvas/PrototypeInspectorCard'
import {
  type PrototypeInteraction,
  validateInteraction,
  getInteractionsForElement,
} from '../../shared/prototype'
import { calculateCaptureRect, type CaptureScope } from '../../shared/capture'
import type { PdfMarginType, PdfPageSize, PdfExportResult } from '../../shared/pdf'
import type { ParsedError } from '../lib/errorParser'
import type { CanvasSettings } from '../lib/canvasSettings'
import { formatBytes } from '../lib/format'
import VisualErrorCard from './VisualErrorCard'
import DesignTokensDialog from './DesignTokensDialog'
import MutationDiffDialog from './MutationDiffDialog'
import CanvasSplitSlider from './canvas/CanvasSplitSlider'
import { MultiViewportStage } from './canvas/MultiViewportStage'
import { SmartGuidesOverlay } from './canvas/SmartGuidesOverlay'
import EyedropperResultModal from './canvas/EyedropperResultModal'
import {
  pickColorWithEyeDropper,
  normalizeCssValueForCompare,
  normalizeHex,
  hexToRgba,
  type ColorPickResult,
} from '../lib/colorUtils'
import {
  collectCandidateRects,
  calculateMoveSnap,
  calculateResizeSnap,
  type RectBox,
  type SmartGuideLine,
} from '../lib/smartSnapping'
import {
  buildContentAlignStyles,
  buildTextAlignStyles,
  computeSingleElementAlignStyles,
  readCurrentContentAlign,
  type ContentAlignH,
  type ContentAlignV,
  type ElementAlignMetric,
  type ElementAlignType,
  type TextAlignMode,
} from '../lib/elementAlignment'
import {
  type PseudoStateKey,
} from '../lib/pseudoStates'
import AISidecar from './AISidecar'
import SavePartModal from './ide/SavePartModal'
import CssVariablesCard from './canvas/CssVariablesCard'
import ClassicPropertyGrid from './canvas/ClassicPropertyGrid'
import type { ElementCssVar } from '../lib/cssVariables'
import type { DesignTokens, ProjectPage, ColorToken, RelatedSourceFile } from '@shared/types'
import {
  isNavigationScript,
  stripPartExternalLinks,
  type ElementMutationTarget,
  type InsertPlacement,
  type MutationPreview,
  type ToolboxMutationPayload,
} from '@shared/toolbox'
import { editorBuffer, type ActionType, type DomMutationRecord, type ElementSnapshot } from '../lib/editorBuffer'
import { elementClipboard, styleClipboard } from '../lib/elementClipboard'
import {
  computeNudgeUpdate,
  extractCopyableStyles,
  formatAncestorLabel,
  formatElementCssBlock,
  type CanvasAncestorInfo,
  type CanvasElementLocateHint,
} from '../lib/canvasQol'
import { onToolboxInsert, takePendingToolboxInsert, toolboxDrag, pageFileForRoute, isSharedLayoutFile } from '../lib/toolboxBridge'
import { buildSelectorMatcher, extractMatchedRules } from '../lib/partCapture'
import type { ToolboxDragItem } from '../lib/toolboxBridge'
import { PencilFillIcon } from './PanelIcons'
import MultiPageCanvas from './MultiPageCanvas'
import type { ReferenceAsset } from './WorkspaceSidebar'
import type { AiSelectedElement } from '../lib/aiMock'

export type CanvasMode = 'reference' | 'live' | 'compare' | 'overlay' | 'diff'
export type ViewportKey = 'responsive' | 'mobile' | 'tablet' | 'desktop' | 'wide' | 'multi'
export type ToolKey = 'select' | 'pan' | 'rect' | 'text' | 'comment' | 'measure'
export type HandleDirection = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

interface ResizingState {
  handle: HandleDirection
  startX: number
  startY: number
  startWidth: number
  startHeight: number
  startTop: number
  startLeft: number
}

const RESIZE_HANDLES: { key: HandleDirection; label: string }[] = [
  { key: 'nw', label: 'Góc trên-trái' },
  { key: 'n', label: 'Cạnh trên' },
  { key: 'ne', label: 'Góc trên-phải' },
  { key: 'e', label: 'Cạnh phải' },
  { key: 'se', label: 'Góc dưới-phải' },
  { key: 's', label: 'Cạnh dưới' },
  { key: 'sw', label: 'Góc dưới-trái' },
  { key: 'w', label: 'Cạnh trái' },
]

interface ViewportConfig {
  key: ViewportKey
  label: string
  icon: typeof Smartphone
  w: number
  h: number
}

const VIEWPORTS: ViewportConfig[] = [
  { key: 'responsive', label: 'Toàn khung', icon: Maximize2, w: 0, h: 0 },
  { key: 'mobile', label: 'Mobile', icon: Smartphone, w: 375, h: 812 },
  { key: 'tablet', label: 'Tablet', icon: Tablet, w: 768, h: 1024 },
  { key: 'desktop', label: 'Desktop', icon: Monitor, w: 1440, h: 900 },
  { key: 'wide', label: 'Rộng', icon: MonitorUp, w: 1920, h: 1080 },
  { key: 'multi', label: 'Song song', icon: Columns3, w: 2650, h: 1050 },
]




interface ToolConfig {
  key: ToolKey
  label: string
  icon: typeof MousePointer2
  shortcut: string
}

const TOOLS: ToolConfig[] = [
  { key: 'select', label: 'Chọn (V)', icon: MousePointer2, shortcut: 'V' },
  { key: 'pan', label: 'Kéo (H)', icon: Hand, shortcut: 'H' },
  { key: 'rect', label: 'Khung chữ nhật (R)', icon: Square, shortcut: 'R' },
  { key: 'text', label: 'Văn bản (T)', icon: Type, shortcut: 'T' },
  { key: 'comment', label: 'Ghi chú (C)', icon: MessageSquare, shortcut: 'C' },
  { key: 'measure', label: 'Thước đo (M)', icon: Ruler, shortcut: 'M' },
]

export interface HoverElementInfo {
  uid?: string
  tagName: string
  className: string
  rect: {
    top: number
    left: number
    width: number
    height: number
  }
}

export interface RealElementInfo {
  uid?: string
  selector?: string
  occurrenceIndex?: number
  tagName: string
  id: string
  className: string
  outerHTML?: string
  isLeaf?: boolean
  childrenCount?: number
  currentPath?: string
  currentUrl?: string
  pageTitle?: string
  parent?: {
    uid: string
    tagName: string
    id: string
    className: string
    tag: string
    rect: {
      top: number
      left: number
      width: number
      height: number
    }
  } | null
  rect: {
    top: number
    left: number
    width: number
    height: number
  }
  computedStyles: {
    display: string
    flexDirection: string
    alignItems: string
    justifyContent: string
    gap: string
    rowGap: string
    columnGap: string
    flexWrap: string
    gridTemplateColumns: string
    gridTemplateRows: string
    gridAutoFlow: string
    color: string
    backgroundColor: string
    backgroundImage: string
    fontSize: string
    fontWeight: string
    fontFamily: string
    lineHeight: string
    letterSpacing: string
    textAlign: string
    textDecoration: string
    textTransform: string
    padding: string
    paddingTop: string
    paddingRight: string
    paddingBottom: string
    paddingLeft: string
    margin: string
    marginTop: string
    marginRight: string
    marginBottom: string
    marginLeft: string
    borderRadius: string
    borderWidth: string
    borderStyle: string
    borderColor: string
    boxShadow: string
    opacity: string
    position: string
    top: string
    left: string
    width: string
    height: string
    [key: string]: string
  }
  domPath: string
  ancestors?: CanvasAncestorInfo[]
  textSnippet: string
  siblingContainers?: Array<{ top: number; left: number; width: number; height: number }>
}

/** Khóa định danh ổn định của phần tử: uid → domPath → selector → tag#id. */
function elementStateKey(el: {
  uid?: string
  domPath?: string
  selector?: string
  tagName?: string
  id?: string
}): string {
  return el.uid || el.domPath || el.selector || `${el.tagName || ''}#${el.id || ''}`
}

interface CanvasAreaProps {
  url: string | null
  running: boolean
  canvasSettings: CanvasSettings
  projectName: string
  projectId?: string
  projectPath?: string
  error?: ParsedError | null
  installing?: boolean
  updatingDb?: boolean
  onRun?: () => void
  onStop?: () => void
  onOpenExternal?: (url: string) => void
  onInstall?: () => void
  onDatabaseUpdate?: () => void
  onCreateIndexHtml?: () => void
  onAddDevScript?: () => void
  onUrlChange?: (url: string, pathname: string) => void
  pages?: ProjectPage[]
  currentRoute?: string | null
  onOpenPage?: (route: string) => void
  /** Mở bảng Trợ lý AI đầy đủ từ sidecar. */
  onOpenAIPanel?: () => void
  /** Báo phần tử đang chọn ra ngoài (để panel AI dùng làm ngữ cảnh). */
  onSelectionChange?: (selection: AiSelectedElement | null) => void
  /** Lệnh mở/thu gọn cửa sổ Thuộc tính nổi từ dải icon phải. */
  inspectorCommand?: { seq: number; action: 'open' | 'toggle' }
  /** Đồng bộ trạng thái Soi / cửa sổ Thuộc tính ra dải icon phải của WorkspaceView. */
  onInspectUiChange?: (state: { inspectMode: boolean; inspectorOpen: boolean; hasSelection: boolean }) => void
  /** Tăng giá trị này để buộc iframe tải lại sau khi AI áp dụng thay đổi. */
  reloadToken?: number
  /** Ảnh mẫu đang chọn từ tab Assets (để xem trong chế độ Ảnh mẫu). */
  referenceAsset?: ReferenceAsset | null
  /** Bỏ ảnh mẫu đang chọn. */
  onClearReference?: () => void
  /** Mở tab Assets khi chưa có ảnh mẫu nào được chọn. */
  onOpenAssets?: () => void
  /** Kích hoạt mở DesignTokensDialog từ thanh công cụ bên ngoài */
  openTokensToken?: number
  /** Chế độ xem ảnh mẫu toàn màn hình */
  showReference?: boolean
  onToggleReference?: (show: boolean) => void
  /** Ảnh overlay thiết kế */
  overlayImage?: string | null
  overlayVisible?: boolean
  overlayOpacity?: number
  onToggleOverlay?: (visible: boolean) => void
  onOverlayOpacityChange?: (opacity: number) => void
  /** Chế độ Split Slider so sánh Before / After (D2-01) */
  isSplitCompare?: boolean
  splitPosition?: number
  onToggleSplitCompare?: (enabled: boolean) => void
  onSplitPositionChange?: (pos: number) => void
  /** D2-04 — Bật/tắt viền xanh bao quanh phần tử khi rê chuột (Hover Outline) */
  hoverOutline?: boolean
  /** D2-05 — Đồng bộ lựa chọn Canvas với cây Layers */
  syncCanvasToTree?: boolean
  /** D2-06 — Bật/tắt lưới chấm nền trên vùng Canvas */
  canvasGrid?: boolean
  /** Mở một hoặc nhiều tab mã nguồn liên quan tới phần tử và tô màu các dòng khớp. */
  onOpenRelatedSources?: (targets: RelatedSourceFile[]) => void
  /** Yêu cầu soi ngược một phần tử từ trình soạn thảo code sang Canvas. */
  pendingLocateInCanvas?: { seq: number; hint: CanvasElementLocateHint } | null
  /** Báo cho WorkspaceView biết yêu cầu soi ngược đã được xử lý xong. */
  onLocateInCanvasHandled?: () => void
  /** Canvas có đang ở tab hoạt động hay không (mặc định true). */
  active?: boolean
}

const CanvasArea = ({
  url,
  running,
  canvasSettings,
  projectName,
  projectId,
  projectPath,
  error,
  installing = false,
  updatingDb = false,
  onRun,
  onStop: _onStop,
  onOpenExternal,
  onInstall,
  onDatabaseUpdate,
  onCreateIndexHtml: _onCreateIndexHtml,
  onAddDevScript: _onAddDevScript,
  onUrlChange,
  pages = [],
  currentRoute,
  onOpenPage,
  onOpenAIPanel,
  onSelectionChange,
  inspectorCommand,
  onInspectUiChange,
  reloadToken = 0,
  referenceAsset = null,
  onClearReference,
  onOpenAssets: _onOpenAssets,
  openTokensToken = 0,
  showReference: propShowReference,
  onToggleReference: propOnToggleReference,
  overlayImage: propOverlayImage,
  overlayVisible: propOverlayVisible,
  overlayOpacity: propOverlayOpacity,
  onToggleOverlay: _propOnToggleOverlay,
  onOverlayOpacityChange: _propOnOverlayOpacityChange,
  isSplitCompare: propIsSplitCompare,
  splitPosition: propSplitPosition,
  onToggleSplitCompare: propOnToggleSplitCompare,
  onSplitPositionChange: propOnSplitPositionChange,
  hoverOutline = true,
  syncCanvasToTree: _syncCanvasToTree = true,
  canvasGrid = true,
  onOpenRelatedSources,
  pendingLocateInCanvas = null,
  onLocateInCanvasHandled,
  active = true,
}: CanvasAreaProps) => {

  const activeRef = useRef(active)
  activeRef.current = active

  const [currentLiveUrl, setCurrentLiveUrl] = useState<string | null>(url ?? null)

  useEffect(() => {
    if (url) {
      setCurrentLiveUrl(url)
    }
  }, [url])

  const [viewport, setViewport] = useState<ViewportKey>('responsive')
  const [multiActiveFrame, setMultiActiveFrame] = useState<'mobile' | 'tablet' | 'desktop'>('desktop')
  const [tool, setTool] = useState<ToolKey>('select')
  const [zoom, setZoom] = useState(100)
  const [zoomEditing, setZoomEditing] = useState(false)
  const [zoomDraft, setZoomDraft] = useState('')
  const zoomInputRef = useRef<HTMLInputElement>(null)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const [isSpacePanning, setIsSpacePanning] = useState(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const spacePressedRef = useRef(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const frameContentRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [iframeKey, setIframeKey] = useState(0)
  // Nhận diện tài liệu của iframe. Mỗi lần trang được tải lại (điều hướng hoặc
  // hot-reload), script inspector sinh docId mới → tăng epoch. Epoch được lưu
  // cùng mỗi HistoryAction để biết có còn được phép sửa DOM thủ công hay không.
  const docIdRef = useRef<string | null>(null)
  const docEpochRef = useRef(0)
  // Lần load đầu tiên của iframe không phải là reload. Các lần sau (hot-reload,
  // bấm Thử lại, điều hướng cứng) đều làm uid cũ mất hiệu lực.
  const iframeLoadedOnceRef = useRef(false)

  // Buộc iframe tải lại khi AI vừa áp dụng thay đổi mã nguồn.
  const reloadSeenRef = useRef(reloadToken)
  useEffect(() => {
    if (reloadSeenRef.current === reloadToken) return
    reloadSeenRef.current = reloadToken
    setIframeKey((key) => key + 1)
  }, [reloadToken])

  // Mở hộp thoại Design Tokens khi nhận trigger từ thanh công cụ bên ngoài
  const tokensSeenRef = useRef(openTokensToken)
  useEffect(() => {
    if (openTokensToken && tokensSeenRef.current !== openTokensToken) {
      tokensSeenRef.current = openTokensToken
      setIsTokensDialogOpen(true)
    }
  }, [openTokensToken])

  // Lắng nghe yêu cầu đổi viewport từ Breakpoint Manager trong Design Tokens
  useEffect(() => {
    const handleSetVpWidth = (e: Event) => {
      const custom = e as CustomEvent<number>
      const w = custom.detail
      if (typeof w === 'number') {
        if (w <= 640) setViewport('mobile')
        else if (w <= 1024) setViewport('tablet')
        else if (w <= 1440) setViewport('desktop')
        else setViewport('wide')
      }
    }
    window.addEventListener('pm:set-viewport-width', handleSetVpWidth)
    return () => window.removeEventListener('pm:set-viewport-width', handleSetVpWidth)
  }, [])

  // Chặng 7 — Design Overlay so sánh (Ảnh thiết kế chồng lên canvas iframe với thanh trượt opacity)
  const [internalOverlayImage, setInternalOverlayImage] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('pm.canvasOverlay')
    } catch {
      return null
    }
  })
  const [internalOverlayVisible, setInternalOverlayVisible] = useState(true)
  const [internalOverlayOpacity] = useState(50)

  const effectiveOverlayImage = propOverlayImage !== undefined ? propOverlayImage : internalOverlayImage
  const effectiveOverlayVisible = propOverlayVisible !== undefined ? propOverlayVisible : internalOverlayVisible
  const effectiveOverlayOpacity = propOverlayOpacity !== undefined ? propOverlayOpacity : internalOverlayOpacity

  useEffect(() => {
    const handleOverlayUpdated = () => {
      try {
        const img = window.localStorage.getItem('pm.canvasOverlay')
        setInternalOverlayImage(img)
        if (img) setInternalOverlayVisible(true)
      } catch {}
    }
    window.addEventListener('pm:overlay-updated', handleOverlayUpdated)
    return () => window.removeEventListener('pm:overlay-updated', handleOverlayUpdated)
  }, [])

  // D2-01 — Split slider so sánh Live với ảnh mẫu (Before / After)
  const [internalSplitCompare, setInternalSplitCompare] = useState(false)
  const [internalSplitPosition, setInternalSplitPosition] = useState(50)

  const effectiveIsSplitCompare = propIsSplitCompare !== undefined ? propIsSplitCompare : internalSplitCompare
  const effectiveSplitPosition = propSplitPosition !== undefined ? propSplitPosition : internalSplitPosition

  const setSplitCompareState = (enabled: boolean) => {
    if (propOnToggleSplitCompare) {
      propOnToggleSplitCompare(enabled)
    } else {
      setInternalSplitCompare(enabled)
    }
  }

  const updateSplitPosition = (pos: number) => {
    if (propOnSplitPositionChange) {
      propOnSplitPositionChange(pos)
    } else {
      setInternalSplitPosition(pos)
    }
  }

  // ─── STATE SOI PHẦN TỬ THẬT (VISUAL INSPECTOR) ───
  const [isInspectMode, setIsInspectMode] = useState(() => Boolean(pendingLocateInCanvas))
  const [isXrayMode, setIsXrayMode] = useState(false)
  const isXrayModeRef = useRef(false)
  isXrayModeRef.current = isXrayMode
  const [hiddenElements, setHiddenElements] = useState<Array<{ uid: string; label: string }>>([])
  const [, setStyleClipTick] = useState(0)
  const pendingLocateRef = useRef<{ seq: number; hint: CanvasElementLocateHint } | null>(pendingLocateInCanvas)
  const lastHandledLocateSeqRef = useRef(0)
  const locateTimersRef = useRef<number[]>([])
  const onLocateInCanvasHandledRef = useRef(onLocateInCanvasHandled)
  onLocateInCanvasHandledRef.current = onLocateInCanvasHandled
  const runningRef = useRef(running)
  runningRef.current = running
  const urlRef = useRef(url)
  urlRef.current = url
  const clearLocateTimers = useCallback(() => {
    for (const id of locateTimersRef.current) window.clearTimeout(id)
    locateTimersRef.current = []
  }, [])
  const [hoverEl, setHoverEl] = useState<HoverElementInfo | null>(null)
  const [selectedEl, setSelectedEl] = useState<RealElementInfo | null>(null)
  // D2-03 — Gắn AI Sidecar vào phần tử đang chọn
  const [isSidecarOpen, setIsSidecarOpen] = useState(false)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const preAiStylesRef = useRef<{
    styles: Record<string, string>
    textSnippet?: string
  } | null>(null)

  // Tự động đóng AI Sidecar khi bỏ chọn phần tử
  useEffect(() => {
    if (!selectedEl) {
      setIsSidecarOpen(false)
      preAiStylesRef.current = null
    }
  }, [selectedEl])

  // D2-04 — Tự động xóa khung viền hover ngay khi setting hoverOutline bị tắt
  useEffect(() => {
    if (!hoverOutline) {
      setHoverEl(null)
    }
  }, [hoverOutline])

  // Tính toán vị trí hiển thị nổi của AI Sidecar bám sát phần tử đang chọn
  const sidecarPos = useMemo(() => {
    if (!selectedEl) return { x: 100, y: 100 }
    const rect = selectedEl.rect
    let x = rect.left
    let y = rect.top + rect.height + 8
    const vpCfg =
      viewport === 'multi'
        ? VIEWPORTS.find((v) => v.key === multiActiveFrame)
        : VIEWPORTS.find((v) => v.key === viewport)
    const stageW =
      viewport !== 'responsive' && vpCfg && vpCfg.w > 0
        ? vpCfg.w
        : frameContentRef.current?.clientWidth || stageRef.current?.clientWidth || 1200
    const stageH =
      viewport !== 'responsive' && vpCfg && vpCfg.h > 0
        ? vpCfg.h
        : frameContentRef.current?.clientHeight || stageRef.current?.clientHeight || 800

    if (x + 310 > stageW) {
      x = Math.max(12, stageW - 320)
    }
    if (y + 320 > stageH) {
      y = Math.max(12, rect.top - 320)
    }
    return { x: Math.max(12, x), y: Math.max(12, y) }
  }, [selectedEl, viewport, multiActiveFrame])
  // Nhiều phần tử được chọn cùng lúc (Shift + Click hoặc kéo vùng chọn trên canvas)
  const [multiSelection, setMultiSelection] = useState<RealElementInfo[]>([])
  const multiSelectionRef = useRef<RealElementInfo[]>([])
  multiSelectionRef.current = multiSelection
  // Cầu nối để các listener (bàn phím / postMessage) luôn gọi được handler mới nhất
  const canvasActionsRef = useRef<{
    copy: () => void
    paste: () => void
    copyStyle: () => void
    pasteStyle: () => void
    nudge: (dx: number, dy: number) => void
    jumpToSource: (info: RealElementInfo) => void
    dispatchPendingLocate: () => void
    deleteSelection: () => void
  }>({
    copy: () => { },
    paste: () => { },
    copyStyle: () => { },
    pasteStyle: () => { },
    nudge: () => { },
    jumpToSource: () => { },
    dispatchPendingLocate: () => { },
    deleteSelection: () => { },
  })
  const [resizingEl, setResizingEl] = useState<ResizingState | null>(null)
  // Cửa sổ Thuộc tính nổi phong cách Classic Desktop IDE (kéo thả & co giãn tự do, không đẩy Canvas)
  const [isPropWinOpen, setIsPropWinOpen] = useState(false)
  const [propWinRect, setPropWinRect] = useState<FloatingRect>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    return clampFloatingRect(
      {
        x: vw - PROP_WINDOW_LIMITS.defaultWidth - 52,
        y: 96,
        width: PROP_WINDOW_LIMITS.defaultWidth,
        height: PROP_WINDOW_LIMITS.defaultHeight,
      },
      vw,
      vh,
    )
  })
  const [propFocusKey, setPropFocusKey] = useState<{ seq: number; key: string } | null>(null)
  const [propWinDragMode, setPropWinDragMode] = useState<'move' | 'resize' | null>(null)
  const propWinDragRef = useRef<{ startX: number; startY: number; startRect: FloatingRect }>({
    startX: 0,
    startY: 0,
    startRect: {
      x: 840,
      y: 96,
      width: PROP_WINDOW_LIMITS.defaultWidth,
      height: PROP_WINDOW_LIMITS.defaultHeight,
    },
  })
  const lastInspectorCommandSeqRef = useRef(0)
  const onInspectUiChangeRef = useRef(onInspectUiChange)
  onInspectUiChangeRef.current = onInspectUiChange

  useEffect(() => {
    onInspectUiChangeRef.current?.({
      inspectMode: isInspectMode,
      inspectorOpen: isPropWinOpen,
      hasSelection: Boolean(selectedEl),
    })
  }, [isInspectMode, isPropWinOpen, selectedEl])

  useEffect(() => {
    if (!inspectorCommand || inspectorCommand.seq <= lastInspectorCommandSeqRef.current) return
    lastInspectorCommandSeqRef.current = inspectorCommand.seq
    if (inspectorCommand.action === 'open') {
      setIsPropWinOpen(true)
      return
    }
    setIsPropWinOpen((open) => !open)
  }, [inspectorCommand])

  // Giữ cửa sổ nổi nằm trong màn hình khi đổi kích thước cửa sổ ứng dụng
  useEffect(() => {
    const handleWinResize = () => {
      setPropWinRect((prev) => clampFloatingRect(prev, window.innerWidth, window.innerHeight))
    }
    window.addEventListener('resize', handleWinResize)
    return () => window.removeEventListener('resize', handleWinResize)
  }, [])

  // Tự động né phần tử đang chọn khi mở cửa sổ Thuộc tính hoặc đổi sang phần tử bị che
  const getElementScreenBox = useCallback((el: RealElementInfo | null) => {
    if (!el?.rect) return null
    const iframeEl = iframeRef.current
    const iframeRect = iframeEl?.getBoundingClientRect()
    if (!iframeEl || !iframeRect) return null
    const scale = iframeEl.offsetWidth > 0 ? iframeRect.width / iframeEl.offsetWidth : 1
    return {
      left: iframeRect.left + el.rect.left * scale,
      top: iframeRect.top + el.rect.top * scale,
      right: iframeRect.left + (el.rect.left + el.rect.width) * scale,
      bottom: iframeRect.top + (el.rect.top + el.rect.height) * scale,
    }
  }, [])

  useEffect(() => {
    if (!isPropWinOpen || !selectedEl) return
    const targetBox = getElementScreenBox(selectedEl)
    if (!targetBox) return
    setPropWinRect((prev) =>
      positionFloatingAvoidingTarget(prev, targetBox, window.innerWidth, window.innerHeight),
    )
  }, [isPropWinOpen, selectedEl?.uid, getElementScreenBox])

  // Phân hệ 2: Tabs & Two-Way Code Sync & Modified Styles
  const [inspectorTab, setInspectorTab] = useState<'design' | 'code' | 'attrs' | 'proto'>('design')
  const [modifiedStyles, setModifiedStyles] = useState<Record<string, string>>({})
  const [isMovingEl, setIsMovingEl] = useState(false)
  // D2-07 — Smart guides & snapping khi kéo Move / Resize
  const [smartGuides, setSmartGuides] = useState<SmartGuideLine[]>([])
  const candidateRectsRef = useRef<RectBox[]>([])
  // D2-11 — State Switcher (Giả lập trạng thái :hover, :focus, :active, :disabled)
  const [activePseudoState, setActivePseudoState] = useState<PseudoStateKey>('default')
  const pseudoSnapshotRef = useRef<{ uid?: string; selector?: string; originalStyles: RealElementInfo['computedStyles'] } | null>(null)
  const lastSelectedUidRef = useRef<string | undefined>(undefined)
  // D2-12 — Eyedropper (Ống hút màu trên Canvas)
  const [eyedropperResult, setEyedropperResult] = useState<ColorPickResult | null>(null)
  const [eyedropperError, setEyedropperError] = useState<string | null>(null)
  const [isPickingColor, setIsPickingColor] = useState(false)
  const handlePickColorRef = useRef<(targetProperty?: 'color' | 'backgroundColor' | 'borderColor') => Promise<void>>(() => Promise.resolve())

  const [dropTargetHover, setDropTargetHover] = useState<{
    uid: string
    tagName: string
    tag: string
    rect: { top: number; left: number; width: number; height: number }
  } | null>(null)

  // ─── HỘP CÔNG CỤ: kéo-thả, diff & thuộc tính ───
  const [toolboxDropHover, setToolboxDropHover] = useState<{
    uid: string
    tagName: string
    tag: string
    placement: InsertPlacement
    rect: { top: number; left: number; width: number; height: number }
  } | null>(null)
  const [canvasContextMenu, setCanvasContextMenu] = useState<{
    x: number
    y: number
    info: RealElementInfo
  } | null>(null)
  const [contextRelatedSources, setContextRelatedSources] = useState<{
    loading: boolean
    items: RelatedSourceFile[]
  }>({ loading: false, items: [] })
  const hasOpenContextMenuRef = useRef(false)
  const contextMenuOpenedAtRef = useRef(0)
  const lastIframeScrollRef = useRef({ x: 0, y: 0 })
  const [pendingMutation, setPendingMutation] = useState<{
    payload: ToolboxMutationPayload
    preview: MutationPreview
    title: string
    subtitle?: string
    mode: 'insert' | 'delete' | 'duplicate' | 'attributes' | 'wrap'
    domHtml?: string
    targetUid?: string
    placement?: InsertPlacement
    attrsBefore?: Record<string, string | null>
    attrsAfter?: Record<string, string | null>
    textBefore?: string
    textAfter?: string
  } | null>(null)
  const [savePartModalOpen, setSavePartModalOpen] = useState(false)
  const [savePartHtml, setSavePartHtml] = useState('')
  const [savePartCss, setSavePartCss] = useState('')
  const [savePartJs, setSavePartJs] = useState('')
  const [savePartStylesheets, setSavePartStylesheets] = useState<string[]>([])
  const [savePartPreviewImage, setSavePartPreviewImage] = useState<string>('')
  const [isSelectingForPart, setIsSelectingForPart] = useState(false)
  const isSelectingForPartRef = useRef(false)
  isSelectingForPartRef.current = isSelectingForPart
  const [mutationBusy, setMutationBusy] = useState(false)
  const [attrsDraft, setAttrsDraft] = useState({ id: '', className: '', text: '' })
  const toolboxRequestsRef = useRef<Map<string, (data: any) => void>>(new Map())
  const beginToolboxInsertRef = useRef<
    (item: ToolboxDragItem, target?: { targetUid?: string; placement?: InsertPlacement }) => Promise<void>
  >(async () => {})
  const sourceLocEpochRef = useRef(0)
  const isInsertingRef = useRef(false)
  const lastInsertTimeRef = useRef(0)
  const [isDirtyBuffer, setIsDirtyBuffer] = useState(editorBuffer.isDirty())
  const currentRouteRef = useRef<string>('/')
  const [, setLivePathname] = useState<string>(currentRoute || '/')

  useEffect(() => {
    if (currentRoute) {
      setLivePathname(currentRoute)
      currentRouteRef.current = currentRoute
    }
  }, [currentRoute])

  const [isTokensDialogOpen, setIsTokensDialogOpen] = useState(false)
  const [isPageFlowOpen, setIsPageFlowOpen] = useState(false)
  const [projectTokens, setProjectTokens] = useState<DesignTokens | null>(null)
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState(false)

  // ─── CHẾ ĐỘ XEM ẢNH MẪU (REFERENCE VIEW) ───
  const [internalShowReference, setInternalShowReference] = useState(false)
  const effectiveShowReference = propShowReference !== undefined ? propShowReference : internalShowReference

  const toggleReference = (open: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof open === 'function' ? open(effectiveShowReference) : open
    if (propOnToggleReference) {
      propOnToggleReference(next)
    } else {
      setInternalShowReference(next)
    }
  }

  const [referenceZoom, setReferenceZoom] = useState(100)
  const [referencePan, setReferencePan] = useState({ x: 0, y: 0 })
  const [referenceSize, setReferenceSize] = useState<{ w: number; h: number } | null>(null)
  const [isReferenceDragging, setIsReferenceDragging] = useState(false)
  const referenceCanvasRef = useRef<HTMLDivElement>(null)
  const referenceDragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  useEffect(() => {
    if (!referenceAsset) {
      toggleReference(false)
      return
    }
    toggleReference(true)
    setReferenceSize(null)
    setReferenceZoom(100)
    setReferencePan({ x: 0, y: 0 })
  }, [referenceAsset])

  useEffect(() => {
    if (!effectiveShowReference) return
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggleReference(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [effectiveShowReference])

  const fitReference = (size = referenceSize) => {
    const container = referenceCanvasRef.current
    if (!size || !container) {
      setReferenceZoom(100)
      setReferencePan({ x: 0, y: 0 })
      return
    }
    const padding = 48
    const scale = Math.min(
      (container.clientWidth - padding) / size.w,
      (container.clientHeight - padding) / size.h,
      1,
    )
    setReferenceZoom(Math.max(10, Math.round(scale * 100)))
    setReferencePan({ x: 0, y: 0 })
  }

  const handleReferenceWheel = (e: React.WheelEvent) => {
    e.stopPropagation()
    setReferenceZoom((z) => Math.min(400, Math.max(10, z + (e.deltaY < 0 ? 10 : -10))))
  }

  const handleReferenceMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    referenceDragRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: referencePan.x,
      panY: referencePan.y,
    }
    setIsReferenceDragging(true)
  }

  const handleReferenceMouseMove = (e: React.MouseEvent) => {
    const start = referenceDragRef.current
    if (!start) return
    setReferencePan({
      x: start.panX + (e.clientX - start.x),
      y: start.panY + (e.clientY - start.y),
    })
  }

  const endReferenceDrag = () => {
    referenceDragRef.current = null
    setIsReferenceDragging(false)
  }

  const safeCanvasUrl = useMemo(() => {
    if (!url) return ''
    try {
      const sanitized = url.replace(/\[/g, '%5B').replace(/\]/g, '%5D').replace(/\{/g, '%7B').replace(/\}/g, '%7D')
      const parsed = new URL(sanitized)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return sanitized
      return ''
    } catch {
      return ''
    }
  }, [url])

  // ─── TỰ ĐỘNG THỬ LẠI KẾT NỐI MÁY CHỦ (HEALTH CHECK & AUTO-RETRY) ───
  const [isServerReady, setIsServerReady] = useState(false)
  const [connectRetryCount, setConnectRetryCount] = useState(0)
  const [connectTimeout, setConnectTimeout] = useState(false)

  useEffect(() => {
    if (!running || !url) {
      setIsServerReady(false)
      setConnectRetryCount(0)
      setConnectTimeout(false)
      return
    }

    let isMounted = true
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const checkServer = async () => {
      try {
        // Gửi GET probe tới địa chỉ xem trước; dùng cache 'no-store' và 'no-cors'
        await fetch(url, { method: 'GET', cache: 'no-store', mode: 'no-cors' })
        if (isMounted) {
          setIsServerReady(true)
          setConnectTimeout(false)
        }
      } catch {
        if (!isMounted) return
        attempts++
        setConnectRetryCount(attempts)
        if (attempts >= 30) {
          // Sau khoảng 15 giây thử liên tục mà máy chủ vẫn từ chối
          setConnectTimeout(true)
        }
        // Thử lại sau mỗi 450ms
        timer = setTimeout(checkServer, 450)
      }
    }

    setIsServerReady(false)
    setConnectRetryCount(0)
    setConnectTimeout(false)
    void checkServer()

    return () => {
      isMounted = false
      if (timer) clearTimeout(timer)
    }
  }, [url, running, iframeKey])

  // Tải Design Tokens của dự án để dùng làm mẫu chọn màu & tỷ lệ
  useEffect(() => {
    let isMounted = true
    if (projectPath && api?.tokens?.get) {
      api.tokens
        .get(projectPath)
        .then((t) => {
          if (isMounted) setProjectTokens(t)
        })
        .catch(() => { })
    }
    return () => {
      isMounted = false
    }
  }, [projectPath])
  const moveStartRef = useRef<{
    startX: number
    startY: number
    initialLeft: number
    initialTop: number
    beforeStyles: Record<string, string>
    beforeRect?: { top: number; left: number; width: number; height: number }
    parentRect?: { top: number; left: number; width: number; height: number } | null
    siblingContainerRects?: Array<{ top: number; left: number; width: number; height: number }>
    beforeText?: string
    oldParentUid?: string
    oldIndex?: number
  }>({ startX: 0, startY: 0, initialLeft: 0, initialTop: 0, beforeStyles: {} })

  const resizeStartRef = useRef<{
    startX: number
    startY: number
    startWidth: number
    startHeight: number
    beforeStyles: Record<string, string>
    beforeRect?: { top: number; left: number; width: number; height: number }
    beforeText?: string
  }>({ startX: 0, startY: 0, startWidth: 0, startHeight: 0, beforeStyles: {} })

  const [sourceLoc, setSourceLoc] = useState<{
    filePath: string
    fullPath: string
    lineNumber: number
    lineContent: string
  } | null>(null)
  const [isLocatingSource, setIsLocatingSource] = useState(false)
  const [isSyncingCode, setIsSyncingCode] = useState(false)

  // Lưu thuộc tính gốc ban đầu để phục vụ nút Khôi phục gốc (cache theo khóa phần tử cho tới khi reload/lưu)
  const [originalStyles, setOriginalStyles] = useState<{
    text: string
    styles: Record<string, string>
  } | null>(null)
  const originalStylesRef = useRef(originalStyles)
  originalStylesRef.current = originalStyles
  const selectedElRef = useRef<RealElementInfo | null>(null)
  selectedElRef.current = selectedEl
  const selectedElKey = selectedEl ? elementStateKey(selectedEl) : null
  const selectedElKeyRef = useRef<string | null>(null)
  selectedElKeyRef.current = selectedElKey
  const baselineByKeyRef = useRef(new Map<string, { text: string; styles: Record<string, string> }>())
  const modifiedByKeyRef = useRef(new Map<string, Record<string, string>>())
  const sourceLocByKeyRef = useRef(
    new Map<string, { filePath: string; fullPath: string; lineNumber: number; lineContent: string }>()
  )
  const sourceLocInFlightRef = useRef(
    new Map<string, Promise<{ filePath: string; fullPath: string; lineNumber: number; lineContent: string } | null>>()
  )

  useEffect(() => {
    baselineByKeyRef.current.clear()
    modifiedByKeyRef.current.clear()
    sourceLocByKeyRef.current.clear()
    sourceLocInFlightRef.current.clear()
  }, [projectPath, url, reloadToken])

  const resolveElementSourceLoc = useCallback(
    async (
      item: Pick<
        RealElementInfo,
        'uid' | 'selector' | 'occurrenceIndex' | 'tagName' | 'id' | 'className' | 'domPath' | 'textSnippet' | 'currentPath'
      >,
    ): Promise<{ filePath: string; fullPath: string; lineNumber: number; lineContent: string } | null> => {
      if (!projectPath || !api?.inspect?.locateSource) return null
      const key = elementStateKey(item)
      const cached = sourceLocByKeyRef.current.get(key)
      if (cached) return cached
      const inFlight = sourceLocInFlightRef.current.get(key)
      if (inFlight) return inFlight

      const promise = api.inspect
        .locateSource({
          projectPath,
          textSnippet: item.textSnippet,
          tagName: item.tagName,
          className: item.className,
          currentPath: item.currentPath || currentRouteRef.current,
          id: item.id,
          selector: item.selector,
          domPath: item.domPath,
          occurrenceIndex: item.occurrenceIndex,
        })
        .then((loc) => {
          if (loc) sourceLocByKeyRef.current.set(key, loc)
          return loc ?? null
        })
        .catch(() => null)
        .finally(() => {
          sourceLocInFlightRef.current.delete(key)
        })

      sourceLocInFlightRef.current.set(key, promise)
      return promise
    },
    [projectPath],
  )

  const saveAllDirtyWithPendingLocates = useCallback(
    async (notify?: (msg: string) => void) => {
      if (sourceLocInFlightRef.current.size > 0) {
        await Promise.allSettled(Array.from(sourceLocInFlightRef.current.values()))
        await new Promise((r) => window.setTimeout(r, 0))
      }
      return editorBuffer.saveAllDirtyFiles(notify)
    },
    [],
  )

  const mergeModifiedStyles = useCallback(
    (prev: Record<string, string>, patch: Record<string, string>, compareBaseline = true) => {
      const next = { ...prev }
      const orig = originalStylesRef.current?.styles
      for (const [k, v] of Object.entries(patch)) {
        const origVal = orig?.[k] ?? ''
        if (compareBaseline && normalizeCssValueForCompare(v) === normalizeCssValueForCompare(origVal)) {
          delete next[k]
        } else {
          next[k] = v
        }
      }
      const key = selectedElKeyRef.current
      if (key) {
        if (Object.keys(next).length > 0) modifiedByKeyRef.current.set(key, next)
        else modifiedByKeyRef.current.delete(key)
      }
      return next
    },
    [],
  )

  // Toast thông báo nổi HUD cao cấp (Figma / Webflow style)
  interface CanvasToast {
    text: string
    kind?: 'ok' | 'info' | 'warn' | 'err'
    shortcut?: string
  }
  const [toast, setToast] = useState<CanvasToast | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback(
    (msg: string | CanvasToast, kind: 'ok' | 'info' | 'warn' | 'err' = 'ok', shortcut?: string) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      if (typeof msg === 'string') {
        setToast({ text: msg, kind, shortcut })
      } else {
        setToast(msg)
      }
      toastTimerRef.current = setTimeout(() => {
        setToast(null)
      }, 2400)
    },
    [],
  )

  // ─── D2-16: XUẤT ẢNH PNG (CAPTURE PNG) ───
  const [isExportPngModalOpen, setIsExportPngModalOpen] = useState(false)

  const handleCapturePng = useCallback(
    async (scope: CaptureScope): Promise<string | null> => {
      const iframeEl = iframeRef.current
      if (!iframeEl) return null

      const metrics = await requestFromIframe<{ href?: string; scrollWidth?: number; scrollHeight?: number }>(
        iframeEl,
        'getDocMetrics',
        undefined,
        600,
      )
      const liveUrl = metrics?.href || currentLiveUrl || safeCanvasUrl
      const activeVp = VIEWPORTS.find((v) => v.key === viewport) ?? VIEWPORTS[0]
      const vpW = iframeEl.clientWidth || activeVp.w || 1440
      const vpH = iframeEl.clientHeight || activeVp.h || 900

      // Ưu tiên 1: Chụp độc lập qua offscreen window (chuẩn D2-16 sạch tuyệt đối, không dính UI PixelMind hay modal)
      if (api.capture?.screenshot && liveUrl && /^https?:\/\//i.test(liveUrl)) {
        try {
          const shot = await api.capture.screenshot({
            url: liveUrl,
            scope,
            viewport: { width: vpW, height: vpH },
            elementRect: selectedEl?.rect,
          })
          if (shot) return shot
        } catch (err) {
          console.warn('[handleCapturePng] offscreen capture failed, falling back:', err)
        }
      }

      // Ưu tiên 2: Fallback bằng captureRect nhưng tạm ẩn modal trong tích tắc để không bị đè vào ảnh
      if (!api.window?.captureRect) return null

      const floatingEls = Array.from(
        document.querySelectorAll<HTMLElement>('.pm-modal-backdrop, .pm-propwin'),
      )
      for (const el of floatingEls) {
        el.style.visibility = 'hidden'
      }

      // Đợi repaint để khung popup biến mất khỏi màn hình trước khi chụp
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)))

      try {
        const iframeBounds = iframeEl.getBoundingClientRect()

        let fullPageSize: { width: number; height: number } | undefined
        if (scope === 'fullPage' && metrics?.scrollWidth && metrics?.scrollHeight) {
          fullPageSize = {
            width: Math.max(metrics.scrollWidth, iframeEl.clientWidth),
            height: Math.max(metrics.scrollHeight, iframeEl.clientHeight),
          }
        }

        const targetRect = calculateCaptureRect({
          scope,
          iframeBounds,
          elementRect: selectedEl?.rect,
          iframeClientSize: {
            width: iframeEl.clientWidth || iframeEl.offsetWidth,
            height: iframeEl.clientHeight || iframeEl.offsetHeight,
          },
          fullPageSize,
        })

        return await api.window.captureRect(targetRect)
      } finally {
        for (const el of floatingEls) {
          el.style.visibility = ''
        }
      }
    },
    [selectedEl, safeCanvasUrl, currentLiveUrl, viewport]
  )

  const handleSaveCapturedPng = useCallback(
    async (dataUrl: string, filename: string) => {
      if (api.capture?.savePng) {
        return await api.capture.savePng(dataUrl, filename)
      }
      return { canceled: true, error: 'Chức năng lưu file không khả dụng' }
    },
    []
  )

  const handleCopyCapturedPng = useCallback(
    async (dataUrl: string) => {
      if (api.capture?.copyPng) {
        return await api.capture.copyPng(dataUrl)
      }
      return { success: false, error: 'Chức năng chép ảnh không khả dụng' }
    },
    []
  )

  // ─── D2-17: XUẤT TRANG RA PDF (EXPORT PDF) ───
  const [isExportPdfModalOpen, setIsExportPdfModalOpen] = useState(false)

  const handleExportPdf = useCallback(
    async (options: {
      pageSize: PdfPageSize
      landscape: boolean
      printBackground: boolean
      marginType: PdfMarginType
    }): Promise<PdfExportResult> => {
      if (!api.pdf?.exportPdf) {
        return { canceled: false, error: 'Chức năng xuất PDF không khả dụng' }
      }

      const snapshot = await requestFromIframe<{ outerHTML?: string; href?: string }>(
        iframeRef.current,
        'getOuterHtml',
        undefined,
        800,
      )

      return await api.pdf.exportPdf({
        url: snapshot?.href || currentLiveUrl || url || undefined,
        html: snapshot?.outerHTML || undefined,
        projectName,
        route: currentRoute || '/',
        options,
      })
    },
    [currentLiveUrl, url, projectName, currentRoute]
  )

  // ─── D2-20: PROTOTYPE INTERACTION STATE MACHINE ───
  const [prototypeInteractions, setPrototypeInteractions] = useState<PrototypeInteraction[]>([])
  const [isPrototypeMode, setIsPrototypeMode] = useState(false)
  const isPrototypeModeRef = useRef(false)
  isPrototypeModeRef.current = isPrototypeMode
  const prototypeInteractionsRef = useRef<PrototypeInteraction[]>([])
  prototypeInteractionsRef.current = prototypeInteractions
  const initialRouteRef = useRef<string>('/')

  // Tải danh sách tương tác Prototype khi đổi dự án
  useEffect(() => {
    if (!projectPath || !api.prototype?.list) {
      setPrototypeInteractions([])
      return
    }
    let active = true
    api.prototype
      .list(projectPath)
      .then((res) => {
        if (active && Array.isArray(res)) {
          setPrototypeInteractions(res)
        }
      })
      .catch((err) => {
        console.warn('Lỗi tải danh sách prototype:', err)
      })
    return () => {
      active = false
    }
  }, [projectPath])

  // Lưu tương tác Prototype
  const handleSavePrototypeInteractions = useCallback(
    (nextInteractions: PrototypeInteraction[]) => {
      setPrototypeInteractions(nextInteractions)
      if (projectPath && api.prototype?.save) {
        api.prototype
          .save(projectPath, nextInteractions)
          .then((res) => {
            if (res && !res.ok) {
              showToast(res.error || 'Lỗi lưu tương tác Prototype', 'err')
            }
          })
          .catch((err) => {
            showToast(`Lỗi lưu tương tác Prototype: ${err?.message || err}`, 'err')
          })
      }
    },
    [projectPath, showToast]
  )

  // Thực thi tương tác Prototype
  const executeInteraction = useCallback(
    (interaction: PrototypeInteraction) => {
      const availableRoutes = pages?.map((p) => p.route).filter(Boolean) || []
      if (!availableRoutes.includes('/')) availableRoutes.unshift('/')

      const val = validateInteraction(interaction, availableRoutes)
      if (!val.isValid && val.error) {
        showToast(`Target lỗi: ${val.error.message}`, 'err')
        return
      }

      switch (interaction.action) {
        case 'route': {
          if (interaction.target) {
            showToast(`Prototype: Điều hướng sang route "${interaction.target}"`, 'info')
            onOpenPage?.(interaction.target)
          }
          break
        }
        case 'modal': {
          if (!interaction.target) break
          void requestFromIframe<{ ok?: boolean; error?: string }>(
            iframeRef.current,
            'prototypeAction',
            { action: 'modal', target: interaction.target },
            800,
          ).then((res) => {
            if (!res) {
              showToast('Không thể truy cập tài liệu Canvas để hiển thị Modal', 'err')
              return
            }
            if (!res.ok) {
              showToast(res.error || `Target lỗi: Không tìm thấy selector "${interaction.target}" trên DOM`, 'err')
              return
            }
            showToast(`Prototype: Đã mở Modal "${interaction.target}"`, 'ok')
          })
          break
        }
        case 'toggle_state': {
          if (!interaction.target) break
          const stateClass = interaction.stateClass || 'is-active'
          void requestFromIframe<{ ok?: boolean; error?: string }>(
            iframeRef.current,
            'prototypeAction',
            { action: 'toggle_state', target: interaction.target, stateClass },
            800,
          ).then((res) => {
            if (!res) return
            if (!res.ok) {
              showToast(res.error || `Target lỗi: Không tìm thấy selector "${interaction.target}" trên DOM`, 'err')
              return
            }
            showToast(`Prototype: Đã toggle class "${stateClass}" trên "${interaction.target}"`, 'ok')
          })
          break
        }
        case 'toast': {
          showToast(interaction.toastText || 'Prototype: Đã kích hoạt phản hồi tương tác!', 'ok')
          break
        }
        case 'back': {
          if (initialRouteRef.current && currentRouteRef.current !== initialRouteRef.current) {
            onOpenPage?.(initialRouteRef.current)
            showToast(`Prototype: Quay lại trang ban đầu (${initialRouteRef.current})`, 'info')
          } else {
            showToast('Prototype: Đang ở trang gốc', 'info')
          }
          break
        }
      }
    },
    [pages, showToast, onOpenPage]
  )

  // Reset trạng thái Prototype
  const handleResetPrototypeState = useCallback(() => {
    // 1. Khôi phục các phần tử DOM đã bị thay đổi trong iframe qua cầu nối RPC
    void requestFromIframe(iframeRef.current, 'prototypeAction', { action: 'resetAll' }, 800)

    // 2. Quay về route ban đầu
    if (initialRouteRef.current && onOpenPage && currentRouteRef.current !== initialRouteRef.current) {
      onOpenPage(initialRouteRef.current)
    }

    showToast('Đã reset trạng thái mô phỏng Prototype về ban đầu', 'ok')
  }, [onOpenPage, showToast])

  // Bật/tắt chế độ mô phỏng Prototype
  const togglePrototypeMode = useCallback(() => {
    setIsPrototypeMode((prev) => {
      const next = !prev
      if (next) {
        initialRouteRef.current = currentRoute || '/'
        showToast('Đã BẬT chế độ Mô phỏng Prototype (Click vào phần tử để chạy tương tác)', 'info')
      } else {
        showToast('Đã TẮT chế độ Mô phỏng Prototype', 'info')
      }
      return next
    })
  }, [currentRoute, showToast])

  // D2-20: Tọa độ thanh chỉ báo Prototype nổi (người dùng có thể kéo thả linh hoạt toàn màn hình)
  const [protoIndicatorPos, setProtoIndicatorPos] = useState<{ x: number; y: number } | null>(null)
  const [isProtoDragging, setIsProtoDragging] = useState(false)
  const protoIndicatorRef = useRef<HTMLDivElement | null>(null)

  const handleProtoIndicatorMouseDown = useCallback((e: React.MouseEvent) => {
    // Không kích hoạt kéo thả nếu người dùng bấm vào các nút bên trong (như nút Reset)
    if ((e.target as HTMLElement).closest('button')) {
      return
    }
    e.preventDefault()
    e.stopPropagation()

    const el = protoIndicatorRef.current
    if (!el) return

    const elRect = el.getBoundingClientRect()
    const offsetX = e.clientX - elRect.left
    const offsetY = e.clientY - elRect.top

    setIsProtoDragging(true)

    let currentX = elRect.left
    let currentY = elRect.top
    let rafId: number | null = null

    const onMouseMove = (ev: MouseEvent) => {
      // Kéo thả toàn màn hình, không bị giới hạn trong khung canvas hay dự án thiết kế
      const minVisible = 40
      const maxX = window.innerWidth - minVisible
      const maxY = window.innerHeight - 30

      currentX = Math.max(-elRect.width + minVisible, Math.min(maxX, ev.clientX - offsetX))
      currentY = Math.max(0, Math.min(maxY, ev.clientY - offsetY))

      // Sử dụng requestAnimationFrame và cập nhật trực tiếp DOM để đạt 144 FPS mượt mà tuyệt đối
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          if (protoIndicatorRef.current) {
            protoIndicatorRef.current.style.left = `${currentX}px`
            protoIndicatorRef.current.style.top = `${currentY}px`
            protoIndicatorRef.current.style.bottom = 'auto'
            protoIndicatorRef.current.style.transform = 'none'
          }
        })
      }
    }

    const onMouseUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      setIsProtoDragging(false)
      setProtoIndicatorPos({ x: currentX, y: currentY })
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }, [])

  const handleStartPartLasso = useCallback(() => {
    setIsSelectingForPart(true)
    setIsInspectMode(true)
    setSavePartModalOpen(false)
    showToast('⬚ Cây bút lưu Part: Hãy kéo chuột khoanh một vùng trên Canvas để chọn các phần tử cần lưu.', 'info')
  }, [showToast])

  useEffect(() => {
    const handleLasso = () => handleStartPartLasso()
    window.addEventListener('pixelmind:start-part-lasso', handleLasso)
    return () => window.removeEventListener('pixelmind:start-part-lasso', handleLasso)
  }, [handleStartPartLasso])

  const handleOpenSavePart = useCallback(async (html?: string, css?: string, customItems?: RealElementInfo[]) => {
    const targetItems = customItems && customItems.length > 0
      ? customItems
      : (multiSelection.length > 1 ? multiSelection : (selectedEl ? [selectedEl] : []))

    const single = selectedEl || targetItems[0]
    const partCaptureData = await requestFromIframe<{
      enclosingHtml?: string
      singleOuterHtml?: string
      stylesheets?: string[]
      inlineStyles?: string[]
      inlineScripts?: string[]
      sheetRules?: Array<{ selectorText: string; cssText: string }>
    }>(
      iframeRef.current,
      'capturePartData',
      {
        uids: targetItems.length > 1 ? targetItems.map((it) => it.uid).filter(Boolean) : [],
        singleUid: targetItems.length <= 1 ? single?.uid : undefined,
        singleSelector: targetItems.length <= 1 ? single?.selector : undefined,
      },
      1200,
    )

    let targetHtml = html || ''
    if (!targetHtml) {
      if (targetItems.length > 1 && partCaptureData?.enclosingHtml) {
        // Giữ tổ tiên chung để CSS phụ thuộc ancestor (vd `.auth-card input`) không bị mất.
        targetHtml = partCaptureData.enclosingHtml
      }
      if (!targetHtml) {
        if (targetItems.length > 1) {
          targetHtml = targetItems
            .map((el) => el.outerHTML || '')
            .filter(Boolean)
            .join('\n')
        } else {
          targetHtml =
            single?.outerHTML ||
            partCaptureData?.singleOuterHtml ||
            (single
              ? `<${single.tagName.toLowerCase()}${single.id ? ` id="${single.id}"` : ''}${single.className ? ` class="${single.className}"` : ''}>${single.textSnippet || ''}</${single.tagName.toLowerCase()}>`
              : '')
        }
      }
    }
    const cleanTarget = targetHtml.replace(/\sdata-pm-(?:uid|multi)(?:="[^"]*")?/g, '').trim()
    if (!cleanTarget) {
      showToast('Hãy chọn ít nhất một phần tử trên trang để lưu thành Part.', 'info')
      return
    }

    // Đảm bảo đóng context menu nếu đang mở và đợi một nhịp để giao diện gỡ bỏ menu hoàn toàn
    setCanvasContextMenu(null)
    await new Promise((resolve) => setTimeout(resolve, 80))

    // Tính toán Bounding Box bao trọn tất cả các phần tử được chọn
    let combinedRect: { left: number; top: number; width: number; height: number } | null = null
    if (targetItems.length > 0) {
      let minLeft = Infinity
      let minTop = Infinity
      let maxRight = -Infinity
      let maxBottom = -Infinity
      for (const item of targetItems) {
        if (item.rect && item.rect.width > 0 && item.rect.height > 0) {
          minLeft = Math.min(minLeft, item.rect.left)
          minTop = Math.min(minTop, item.rect.top)
          maxRight = Math.max(maxRight, item.rect.left + item.rect.width)
          maxBottom = Math.max(maxBottom, item.rect.top + item.rect.height)
        }
      }
      if (minLeft < Infinity && maxRight > -Infinity) {
        combinedRect = {
          left: minLeft,
          top: minTop,
          width: maxRight - minLeft,
          height: maxBottom - minTop,
        }
      }
    }

    // Chụp ảnh màn hình thực tế (pixel-perfect) của phần tử / nhóm phần tử đang chọn trên Canvas
    let realScreenshot = ''
    if (api.window?.captureRect && iframeRef.current) {
      try {
        const iframeEl = iframeRef.current
        const iframeBounds = iframeEl.getBoundingClientRect()
        const elRect = combinedRect || selectedEl?.rect
        if (elRect && elRect.width > 0 && elRect.height > 0) {
          // Tính hệ số scale giữa kích thước hiển thị trên Canvas và kích thước nội bộ iframe
          const iframeW = iframeEl.clientWidth || iframeEl.offsetWidth || 1
          const iframeH = iframeEl.clientHeight || iframeEl.offsetHeight || 1
          const scaleX = iframeBounds.width / iframeW
          const scaleY = iframeBounds.height / iframeH

          // Toạ độ thực tế của phần tử trên màn hình ứng dụng (đã nhân scale)
          const targetX = Math.round(iframeBounds.left + elRect.left * scaleX)
          const targetY = Math.round(iframeBounds.top + elRect.top * scaleY)
          const targetW = Math.round(elRect.width * scaleX)
          const targetH = Math.round(elRect.height * scaleY)

          // Cắt gọn trong phạm vi khung nhìn của iframe (tránh dính thanh công cụ hoặc Inspector bên phải)
          const clampedX = Math.max(Math.round(iframeBounds.left), targetX)
          const clampedY = Math.max(Math.round(iframeBounds.top), targetY)
          const clampedW = Math.max(1, Math.min(Math.round(iframeBounds.right) - clampedX, targetW))
          const clampedH = Math.max(1, Math.min(Math.round(iframeBounds.bottom) - clampedY, targetH))

          const rect = {
            x: clampedX,
            y: clampedY,
            width: clampedW,
            height: clampedH,
          }
          const shot = await api.window.captureRect(rect)
          if (shot && shot.startsWith('data:image/')) {
            realScreenshot = shot
          }
        }
      } catch {
        // ignore
      }
    }

    // Trích xuất script nội dòng hoặc script gắn với phần tử nếu có (bỏ script chuyển trang)
    let finalHtml = cleanTarget
    let extractedJs = ''
    const scriptMatches = finalHtml.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)
    if (scriptMatches) {
      extractedJs = scriptMatches
        .map((s) => s.replace(/<script\b[^>]*>|<\/script>/gi, '').trim())
        .filter((code) => Boolean(code) && !isNavigationScript(code))
        .join('\n\n')
      finalHtml = finalHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').trim()
    }
    // Tách liên kết chuyển trang / endpoint cũ khỏi Part (chỉ giữ HTML/CSS/JS thuần)
    finalHtml = stripPartExternalLinks(finalHtml)

    // Trích xuất stylesheet và CSS thực tế từ Canvas thông qua RPC cross-origin
    const extractedStylesheets: string[] = [...(partCaptureData?.stylesheets || [])]
    let extractedRules = css || ''

    if (partCaptureData) {
      // 2. Thu thập các quy tắc CSS từ stylesheets nếu chưa có css truyền vào
      if (!extractedRules) {
        try {
          const classNames = new Set<string>()
          const idNames = new Set<string>()
          const tempDiv = document.createElement('div')
          tempDiv.innerHTML = finalHtml
          tempDiv.querySelectorAll('*').forEach((node) => {
            node.classList.forEach((c) => classNames.add(c))
            if (node.id) idNames.add(node.id)
          })

          const matchedRules: string[] = []
          const selectorHits = buildSelectorMatcher(classNames, idNames)
          const MAX_RULES = 600

          // A. Đọc từ các thẻ <style> inline trong trang
          for (const cssText of partCaptureData.inlineStyles || []) {
            if (!cssText) continue
            matchedRules.push(...extractMatchedRules(cssText, selectorHits))
          }

          // B. Đọc từ CSSOM rules thu thập được trong iframe
          for (const r of partCaptureData.sheetRules || []) {
            if (matchedRules.length >= MAX_RULES) break
            if (selectorHits(r.selectorText || '')) {
              matchedRules.push(r.cssText)
            }
          }

          // C. Nếu matchedRules vẫn ít hoặc bị CORS chặn, fetch nội dung từ các link stylesheet.
          //    Đi kèm @import nội bộ (vd variables.css chứa design token) để part không mất biến CSS.
          if (matchedRules.length === 0 && extractedStylesheets.length > 0) {
            const readCss = async (href: string, depth = 0): Promise<string> => {
              const res = await fetch(href)
              if (!res.ok) return ''
              const text = await res.text()
              if (depth >= 5) return text
              const imports = Array.from(text.matchAll(/@import\s+(?:url\()?['"]?([^'");]+)['"]?\)?[^;]*;/gi))
                .map((m) => m[1].trim())
                .filter((url) => !/^(?:[a-z]+:)?\/\//i.test(url) && !url.startsWith('data:'))
              if (imports.length === 0) return text
              const nested: string[] = []
              for (const url of imports) {
                try {
                  nested.push(await readCss(new URL(url, href).href, depth + 1))
                } catch {
                  // Bỏ qua @import không đọc được
                }
              }
              return `${nested.join('\n')}\n${text}`
            }
            for (const href of extractedStylesheets.slice(0, 5)) {
              try {
                const text = await readCss(href)
                for (const rule of extractMatchedRules(text, selectorHits)) {
                  if (matchedRules.length >= MAX_RULES) break
                  matchedRules.push(rule)
                }
              } catch {
                // Ignore fetch error
              }
            }
          }

          // D. Nếu vẫn không có rule nào, trích xuất computed styles thiết yếu từ metadata phần tử
          if (matchedRules.length === 0 && targetItems.length > 0) {
            const propMap: Array<[string, keyof RealElementInfo['computedStyles']]> = [
              ['background-color', 'backgroundColor'],
              ['color', 'color'],
              ['font-family', 'fontFamily'],
              ['font-size', 'fontSize'],
              ['font-weight', 'fontWeight'],
              ['padding', 'padding'],
              ['margin', 'margin'],
              ['border', 'border'],
              ['border-radius', 'borderRadius'],
              ['display', 'display'],
            ]
            targetItems.slice(0, 5).forEach((item, idx) => {
              const cs = item.computedStyles
              if (!cs) return
              const decls = propMap
                .map(([cssProp, key]) => {
                  const val = cs[key]
                  return val && val !== 'none' && val !== 'normal' && val !== 'auto' && val !== 'rgba(0, 0, 0, 0)'
                    ? `${cssProp}: ${val};`
                    : ''
                })
                .filter(Boolean)
                .join(' ')
              if (decls) {
                const selector = item.className
                  ? `.${item.className.trim().split(/\s+/).join('.')}`
                  : (item.id ? `#${item.id}` : `part-el-${idx}`)
                matchedRules.push(`${selector} { ${decls} }`)
              }
            })
          }

          if (matchedRules.length > 0) {
            extractedRules = Array.from(new Set(matchedRules)).join('\n')
          }
        } catch {
          // ignore
        }
      }

      // E. Quét thêm các script liên quan đến id của phần tử trong trang
      if (!extractedJs) {
        try {
          const idNames = new Set<string>()
          const tempDiv = document.createElement('div')
          tempDiv.innerHTML = finalHtml
          tempDiv.querySelectorAll('[id]').forEach((el) => {
            if (el.id) idNames.add(el.id)
          })
          const foundScripts: string[] = []
          for (const scText of partCaptureData.inlineScripts || []) {
            if (!scText || isNavigationScript(scText)) continue
            const hasIdRef = Array.from(idNames).some((id) => scText.includes(id))
            if (hasIdRef) {
              foundScripts.push(scText.trim())
            }
          }
          if (foundScripts.length > 0) {
            extractedJs = foundScripts.join('\n\n')
          }
        } catch {
          // ignore
        }
      }
    }

    setSavePartHtml(finalHtml)
    setSavePartCss(extractedRules)
    setSavePartJs(extractedJs)
    setSavePartStylesheets(extractedStylesheets)
    setSavePartPreviewImage(realScreenshot)
    setSavePartModalOpen(true)
  }, [selectedEl, multiSelection, showToast])

  const currentVp = VIEWPORTS.find((v) => v.key === viewport) ?? VIEWPORTS[0]

  // Báo ngữ cảnh phần tử đang chọn ra ngoài cho AI Panel.
  useEffect(() => {
    if (!onSelectionChange) return
    if (multiSelection.length > 1) {
      const summaryText = multiSelection
        .map((el, i) => `${i + 1}. <${el.tagName}${el.id ? `#${el.id}` : ''}>: "${el.textSnippet || ''}"`)
        .join('\n')
      onSelectionChange({
        tag: `Vùng khoanh (${multiSelection.length} phần tử)`,
        id: undefined,
        className: undefined,
        text: summaryText,
        outerHTML: multiSelection.map((el) => el.outerHTML).join('\n'),
        computedStyles: selectedEl?.computedStyles as unknown as Record<string, string>,
        selector: multiSelection.map((el) => el.selector).join(', '),
        filePath: sourceLoc?.fullPath || sourceLoc?.filePath,
        lineNumber: sourceLoc?.lineNumber,
      })
      return
    }
    if (!selectedEl) {
      onSelectionChange(null)
      return
    }
    onSelectionChange({
      tag: selectedEl.tagName,
      id: selectedEl.id || undefined,
      className: selectedEl.className || undefined,
      text: selectedEl.textSnippet || undefined,
      outerHTML: selectedEl.outerHTML,
      computedStyles: selectedEl.computedStyles as unknown as Record<string, string>,
      selector: selectedEl.selector,
      filePath: sourceLoc?.fullPath || sourceLoc?.filePath,
      lineNumber: sourceLoc?.lineNumber,
    })
  }, [selectedEl, multiSelection, sourceLoc, onSelectionChange])

  // Đồng bộ phần tử đang chọn trên Canvas sang cây Layers khi bật syncCanvasToTree
  useEffect(() => {
    if (canvasSettings.syncCanvasToTree === false) return
    window.dispatchEvent(new CustomEvent('pm:selected-element-changed', { detail: selectedElRef.current }))
  }, [selectedElKey, selectedEl?.computedStyles, selectedEl?.textSnippet, canvasSettings.syncCanvasToTree])

  // Zoom to Fit (F) — tính theo đúng kích thước sân khấu để khung thiết bị vừa khít.
  const zoomToFit = useCallback(
    (vp: ViewportConfig = currentVp) => {
      const stage = stageRef.current
      if (!stage) return
      if (vp.key === 'responsive' || !vp.w || !vp.h) {
        // Chế độ toàn khung đã phủ 100% sân khấu.
        setZoom(100)
        setPan({ x: 0, y: 0 })
        return
      }
      const PADDING = 48 // chừa viền hai bên cho dễ thở
      const FRAME_BAR = 30 // thanh tiêu đề của khung thiết bị
      const stageW = stage.clientWidth - PADDING
      const stageH = stage.clientHeight - PADDING
      if (stageW <= 0 || stageH <= 0) return
      const scaleX = stageW / vp.w
      const scaleY = stageH / (vp.h + FRAME_BAR)
      const next = Math.round(Math.min(scaleX, scaleY) * 100)
      setZoom(Math.max(10, Math.min(200, next)))
      setPan({ x: 0, y: 0 })
    },
    [currentVp.key, currentVp.w, currentVp.h],
  )

  // Nhập % phóng to trực tiếp trên thanh công cụ.
  const beginZoomEdit = useCallback(() => {
    setZoomDraft(String(zoom))
    setZoomEditing(true)
  }, [zoom])

  const commitZoomEdit = useCallback(() => {
    const parsed = Number.parseInt(zoomDraft.replace(/[^\d]/g, ''), 10)
    if (Number.isFinite(parsed)) {
      const next = Math.max(10, Math.min(200, parsed))
      setZoom(next)
      // "Toàn khung" luôn phủ kín 100%, nên đổi % chỉ có ý nghĩa ở khung thiết bị.
      if (viewport === 'responsive' && next !== 100) setViewport('desktop')
    }
    setZoomEditing(false)
  }, [zoomDraft, viewport])

  useEffect(() => {
    if (!zoomEditing) return
    const input = zoomInputRef.current
    input?.focus()
    input?.select()
  }, [zoomEditing])

  // Lắng nghe phím tắt bàn phím
  useEffect(() => {
    if (!active) return
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
        return
      }
      // Chế độ Đa màn hình có bộ phím tắt riêng: không để phím tắt Canvas can thiệp.
      if (isPageFlowOpen) return
      // Không xử lý phím tắt khi đang mở hộp thoại (diff, tokens, v.v.)
      const hasDialog = Boolean(document.querySelector('.pm-overlay'))

      // Phím tắt toàn cục: Hoàn tác (Ctrl+Z), Làm lại (Ctrl+Y hoặc Ctrl+Shift+Z), Lưu (Ctrl+S)
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault()
          e.stopImmediatePropagation()
          if (e.shiftKey) {
            if (editorBuffer.canRedo()) editorBuffer.redo()
          } else {
            if (editorBuffer.canUndo()) editorBuffer.undo()
          }
          return
        }
        if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault()
          e.stopImmediatePropagation()
          if (editorBuffer.canRedo()) editorBuffer.redo()
          return
        }
        if (e.key === 's' || e.key === 'S') {
          e.preventDefault()
          e.stopImmediatePropagation()
          void saveAllDirtyWithPendingLocates(showToast)
          return
        }
        if (e.key === 'd' || e.key === 'D') {
          if (selectedEl && !pendingMutation && !hasDialog) {
            e.preventDefault()
            void beginToolboxDuplicate()
          }
          return
        }
        if (e.key === 'c' || e.key === 'C') {
          if (e.altKey) {
            if (selectedEl && !hasDialog) {
              e.preventDefault()
              canvasActionsRef.current.copyStyle()
            }
            return
          }
          if ((selectedEl || multiSelection.length > 0) && !hasDialog) {
            e.preventDefault()
            canvasActionsRef.current.copy()
          }
          return
        }
        if (e.key === 'v' || e.key === 'V') {
          if (e.altKey) {
            if (isInspectMode && (selectedEl || multiSelection.length > 0) && !hasDialog && !pendingMutation) {
              e.preventDefault()
              canvasActionsRef.current.pasteStyle()
            }
            return
          }
          if (isInspectMode && !hasDialog && !pendingMutation) {
            e.preventDefault()
            canvasActionsRef.current.paste()
          }
          return
        }
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        isInspectMode &&
        (selectedEl || multiSelection.length > 0) &&
        !pendingMutation &&
        !hasDialog
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        canvasActionsRef.current.nudge(dx, dy)
        return
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedEl || multiSelection.length > 0) && !pendingMutation && !hasDialog) {
        e.preventDefault()
        canvasActionsRef.current.deleteSelection()
        return
      }

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'a' || e.key === 'A')) {
        if (selectedEl && !pendingMutation && !hasDialog) {
          e.preventDefault()
          setIsSidecarOpen((open) => !open)
          return
        }
      }

      if (e.code === 'Space' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !hasDialog) {
        spacePressedRef.current = true
        setIsSpacePanning(true)
        if (stageRef.current) stageRef.current.style.cursor = 'grab'
      }

      if (e.key === 'F4' || (e.altKey && e.key === 'Enter')) {
        e.preventDefault()
        setIsPropWinOpen((open) => !open)
        return
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !hasDialog) {
        const key = e.key.toUpperCase()
        if (key === 'V') setTool('select')
        else if (key === 'H') setTool('pan')
        else if (key === 'R') setTool('rect')
        else if (key === 'T') setTool('text')
        else if (key === 'C') setTool('comment')
        else if (key === 'M') setTool('measure')
        else if (key === 'F') zoomToFit()
        else if (key === 'E') {
          e.preventDefault()
          void handlePickColorRef.current()
        } else if (key === 'I') {
          const next = !isInspectMode
          setIsInspectMode(next)
          if (!next) {
            setSelectedEl(null)
            setHoverEl(null)
            setMultiSelection([])
            iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
          }
          showToast(
            next ? 'Đã bật chế độ Soi — chuột phải hoặc F4 để mở Thuộc tính' : 'Đã tắt chế độ Soi phần tử',
            next ? 'ok' : 'info',
            next ? 'Phím I' : undefined,
          )
        }
      }

      if (e.key === 'Escape') {
        if (hasDialog) return
        if (canvasContextMenu || hasOpenContextMenuRef.current) {
          e.stopImmediatePropagation()
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
          return
        }
        if (isShareOpen) {
          e.stopImmediatePropagation()
          setIsShareOpen(false)
          return
        }
        if (eyedropperResult || eyedropperError) {
          e.stopImmediatePropagation()
          setEyedropperResult(null)
          setEyedropperError(null)
          return
        }
        if (isSidecarOpen) {
          e.stopImmediatePropagation()
          setIsSidecarOpen(false)
          return
        }
        if (isPropWinOpen) {
          e.stopImmediatePropagation()
          setIsPropWinOpen(false)
          return
        }
        if (isSelectingForPartRef.current) {
          e.stopImmediatePropagation()
          setIsSelectingForPart(false)
          showToast('Đã huỷ khoanh vùng lưu Part', 'info')
        } else if (selectedEl || multiSelection.length > 0) {
          e.stopImmediatePropagation()
          setSelectedEl(null)
          setMultiSelection([])
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
        } else if (isInspectMode) {
          e.stopImmediatePropagation()
          setIsInspectMode(false)
          setHoverEl(null)
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
          showToast('Đã tắt chế độ Soi phần tử', 'info')
        }
      }
    }

    const resetSpacePan = () => {
      if (spacePressedRef.current) {
        spacePressedRef.current = false
        setIsSpacePanning(false)
        if (stageRef.current) {
          stageRef.current.style.cursor = ''
        }
      }
    }

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        resetSpacePan()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', resetSpacePan)
    return () => {
      resetSpacePan()
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', resetSpacePan)
    }
  }, [active, isInspectMode, isSidecarOpen, isPropWinOpen, isShareOpen, canvasContextMenu, selectedEl, multiSelection.length, zoomToFit, showToast, sourceLoc?.fullPath, projectPath, pendingMutation, isPageFlowOpen, eyedropperResult, eyedropperError])

  // Xử lý zoom bằng bánh lăn chuột (Ctrl + Wheel)
  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const delta = e.deltaY > 0 ? -5 : 5
      setZoom((z) => Math.max(10, Math.min(200, z + delta)))
      if (viewport === 'responsive') setViewport('desktop')
    } else {
      setPan((p) => ({
        x: p.x - e.deltaX,
        y: p.y - e.deltaY,
      }))
    }
  }

  // Xử lý kéo Pan sân khấu & công cụ vẽ trực tiếp (R / T / C / M)
  const isPanActive = tool === 'pan' || isSpacePanning
  const [toolDraw, setToolDraw] = useState<{
    tool: 'rect' | 'text' | 'measure'
    startX: number
    startY: number
    curX: number
    curY: number
  } | null>(null)
  const [measureLine, setMeasureLine] = useState<{
    startX: number
    startY: number
    endX: number
    endY: number
  } | null>(null)
  const normalizeCommentRoute = useCallback(
    (r?: string | null) => ((r || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/').toLowerCase(),
    []
  )
  const [activeCommentRoute, setActiveCommentRoute] = useState<string>(() =>
    ((currentRoute || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/').toLowerCase()
  )
  useEffect(() => {
    if (currentRoute) {
      setActiveCommentRoute(normalizeCommentRoute(currentRoute))
    }
  }, [currentRoute, normalizeCommentRoute])
  const [canvasComments, setCanvasComments] = useState<
    Array<{ id: string; x: number; y: number; text: string; route: string; author?: string; resolved?: boolean }>
  >([])
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentText, setEditingCommentText] = useState('')
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null)
  const [iframeScroll, setIframeScroll] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [commentContextMenu, setCommentContextMenu] = useState<{
    id: string
    x: number
    y: number
  } | null>(null)
  const [shareState, setShareState] = useState<{
    active: boolean
    port: number
    localUrl: string
    lanUrls: string[]
    publicUrl: string | null
    tunnelStatus: 'idle' | 'starting' | 'ready' | 'error'
    tunnelError?: string
  }>({
    active: false,
    port: 0,
    localUrl: '',
    lanUrls: [],
    publicUrl: null,
    tunnelStatus: 'idle',
  })

  const updateAndSyncComments = useCallback(
    (
      updater: (
        prev: Array<{ id: string; x: number; y: number; text: string; route: string; author?: string; resolved?: boolean }>
      ) => Array<{ id: string; x: number; y: number; text: string; route: string; author?: string; resolved?: boolean }>
    ) => {
      setCanvasComments((prev) => {
        const next = updater(prev)
        if (projectPath && api.share?.syncComments) {
          void api.share
            .syncComments({
              projectPath,
              projectName,
              targetUrl: currentLiveUrl || url,
              comments: next,
            })
            .catch(() => {})
        }
        return next
      })
    },
    [projectPath, projectName, currentLiveUrl, url]
  )

  useEffect(() => {
    if (!projectPath || !api.share?.syncComments) return
    void api.share
      .syncComments({
        projectPath,
        projectName,
        targetUrl: currentLiveUrl || url,
      })
      .then((res) => {
        if (res) {
          setShareState({
            active: res.active,
            port: res.port,
            localUrl: res.localUrl,
            lanUrls: res.lanUrls || [],
            publicUrl: res.publicUrl,
            tunnelStatus: res.tunnelStatus,
            tunnelError: res.tunnelError,
          })
          if (Array.isArray(res.comments)) {
            setCanvasComments(res.comments)
          }
        }
      })
      .catch(() => {})
  }, [projectPath, projectName, currentLiveUrl, url])

  useEffect(() => {
    if (!shareState.active || !projectPath || !api.share?.syncComments) return
    const timer = window.setInterval(() => {
      if (editingCommentId) return
      void api.share
        .syncComments({
          projectPath,
          projectName,
          targetUrl: currentLiveUrl || url,
        })
        .then((res) => {
          if (res) {
            setShareState({
              active: res.active,
              port: res.port,
              localUrl: res.localUrl,
              lanUrls: res.lanUrls || [],
              publicUrl: res.publicUrl,
              tunnelStatus: res.tunnelStatus,
              tunnelError: res.tunnelError,
            })
            if (Array.isArray(res.comments)) {
              setCanvasComments(res.comments)
            }
          }
        })
        .catch(() => {})
    }, 2000)
    return () => window.clearInterval(timer)
  }, [shareState.active, projectPath, projectName, currentLiveUrl, url, editingCommentId])

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('pixelmind:share-state', { detail: { active: shareState.active } }))
  }, [shareState.active])

  useEffect(() => {
    const handleToggleShare = async () => {
      if (!activeRef.current) return
      setIsShareOpen((prev) => {
        const nextOpen = !prev
        if (nextOpen && !shareState.active && projectPath && api.share?.start) {
          void api.share
            .start({
              projectPath,
              projectName,
              targetUrl: currentLiveUrl || url,
              comments: canvasComments,
            })
            .then((res) => {
              setShareState({
                active: res.active,
                port: res.port,
                localUrl: res.localUrl,
                lanUrls: res.lanUrls || [],
                publicUrl: res.publicUrl,
                tunnelStatus: res.tunnelStatus,
                tunnelError: res.tunnelError,
              })
              if (Array.isArray(res.comments)) setCanvasComments(res.comments)
              showToast('Đã bật link chia sẻ Web (Chế độ Chỉ xem & Ghi chú)', 'ok')
            })
            .catch(() => {
              showToast('Không thể khởi tạo máy chủ chia sẻ', 'err')
            })
        }
        return nextOpen
      })
    }
    window.addEventListener('pixelmind:toggle-share', handleToggleShare)
    return () => window.removeEventListener('pixelmind:toggle-share', handleToggleShare)
  }, [shareState.active, projectPath, projectName, currentLiveUrl, url, canvasComments, showToast])

  const insertQuickDomElement = useCallback(
    (tag: 'div' | 'p', htmlSnippet: string, label: string) => {
      const targetUid = selectedEl?.uid || 'pm_body'
      const placement: InsertPlacement = selectedEl?.uid ? 'after' : 'inside'
      const win = iframeRef.current?.contentWindow
      if (!win) return
      const requestId = `tb_q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const promise = new Promise<any>((resolve) => {
        const timer = window.setTimeout(() => {
          toolboxRequestsRef.current.delete(requestId)
          resolve(null)
        }, 2500)
        toolboxRequestsRef.current.set(requestId, (data) => {
          window.clearTimeout(timer)
          resolve(data)
        })
      })
      win.postMessage({ type: 'PM_TOOLBOX_INSERT', requestId, html: htmlSnippet, targetUid, placement }, '*')
      void promise.then((domData) => {
        const r = domData?.result
        const uid = r?.uids?.[0] || 'pm_' + Math.random().toString(36).slice(2, 9)
        editorBuffer.pushAction({
          type: 'INSERT',
          description: label,
          target: {
            tagName: tag,
            uid,
            domPath: selectedEl?.domPath ? `${selectedEl.domPath} > ${tag}` : `body > ${tag}`,
          },
          before: { styles: {} },
          after: { styles: {} },
          dom: {
            kind: 'insert',
            parentUid: r?.parentUid || 'body',
            index: typeof r?.index === 'number' ? r.index : 0,
            uids: r?.uids || [uid],
            html: htmlSnippet,
          },
          projectPath,
          docEpoch: docEpochRef.current,
        })
        if (r?.uids?.[0]) {
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SELECT_BY_UID', uid: r.uids[0] }, '*')
        }
      })
    },
    [projectPath, selectedEl?.uid, selectedEl?.domPath]
  )

  const handleMouseDown = (e: React.MouseEvent) => {
    if (isPanActive || e.button === 1) {
      e.preventDefault()
      setIsPanning(true)
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
      return
    }
    if (e.button !== 0 || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const x = Math.round(e.clientX - rect.left)
    const y = Math.round(e.clientY - rect.top)
    if (tool === 'comment') {
      e.preventDefault()
      e.stopPropagation()
      const frameRect = iframeRef.current?.getBoundingClientRect() || rect
      const scale = zoom / 100
      const pageX = Math.round((e.clientX - frameRect.left) / scale + iframeScroll.x)
      const pageY = Math.round((e.clientY - frameRect.top) / scale + iframeScroll.y)
      const pageRoute = normalizeCommentRoute(activeCommentRoute || currentRouteRef.current || currentRoute)
      const pageCount = canvasComments.filter((c) => normalizeCommentRoute(c.route) === pageRoute).length
      const nextNum = pageCount + 1
      const newId = `comment-${Date.now()}`
      const defaultText = `Ghi chú #${nextNum}`
      updateAndSyncComments((prev) => [
        ...prev,
        { id: newId, x: pageX, y: pageY, text: defaultText, route: pageRoute },
      ])
      showToast(`Đã tạo ${defaultText} (Chuột trái vào thẻ để ghi chú, chuột phải để mở menu)`, 'ok', 'Phím C')
      setTool('select')
      return
    }
    if (tool === 'rect' || tool === 'text' || tool === 'measure') {
      e.preventDefault()
      e.stopPropagation()
      setToolDraw({ tool, startX: x, startY: y, curX: x, curY: y })
      if (tool === 'measure') {
        setMeasureLine({ startX: x, startY: y, endX: x, endY: y })
      }
    }
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isPanning) {
      setPan({
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      })
      return
    }
    if (toolDraw && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect()
      const curX = Math.round(e.clientX - rect.left)
      const curY = Math.round(e.clientY - rect.top)
      setToolDraw((prev) => (prev ? { ...prev, curX, curY } : null))
      if (toolDraw.tool === 'measure') {
        setMeasureLine({ startX: toolDraw.startX, startY: toolDraw.startY, endX: curX, endY: curY })
      }
    }
  }

  const handleMouseUp = () => {
    if (isPanning) setIsPanning(false)
    if (!toolDraw) return
    const current = toolDraw
    setToolDraw(null)
    const w = Math.max(80, Math.round(Math.abs(current.curX - current.startX)))
    const h = Math.max(48, Math.round(Math.abs(current.curY - current.startY)))
    if (current.tool === 'measure') {
      const dist = Math.round(Math.hypot(current.curX - current.startX, current.curY - current.startY))
      if (dist < 4) {
        setMeasureLine(null)
        showToast('Đã xoá thước đo', 'info', 'Phím M')
      } else {
        showToast(
          `Khoảng cách đo: ${dist}px (${Math.abs(current.curX - current.startX)} × ${Math.abs(current.curY - current.startY)} px) — Nhấp vào số đo để xoá`,
          'info',
          'Phím M'
        )
        setTool('select')
      }
      return
    }
    if (current.tool === 'rect') {
      insertQuickDomElement(
        'div',
        `<div style="width:${w}px;height:${h}px;min-height:48px;border-radius:8px;background:rgba(109,93,245,0.12);border:1.5px solid #6d5df5;padding:12px;box-sizing:border-box;">Khối mới (${w}×${h})</div>`,
        `Chèn khung chữ nhật (${w}×${h})`
      )
      showToast(`Đã tạo khung chữ nhật ${w} × ${h}px trên Canvas`, 'ok', 'Phím R')
      setTool('select')
      return
    }
    if (current.tool === 'text') {
      insertQuickDomElement(
        'p',
        `<p style="font-size:16px;line-height:1.5;margin:8px 0;">Văn bản mới</p>`,
        'Chèn khối văn bản mới'
      )
      showToast('Đã chèn khối Văn bản mới trên Canvas', 'ok', 'Phím T')
      setTool('select')
    }
  }

  // ─── LẮNG NGHE POSTMESSAGE TỪ TRÌNH DUYỆT THẬT (IFRAME) ───
  useEffect(() => {
    const handleWindowMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return
      // Chỉ nhận thông điệp từ iframe xem trước chính; bỏ qua các iframe phụ trong
      // MultiPageCanvas (Đa màn hình liên kết) hoặc MultiViewportStage để không bị đổi trang nhầm.
      const primaryWin = iframeRef.current?.contentWindow
      if (!primaryWin || e.source !== primaryWin) return

      if (e.data.type === 'PM_IFRAME_MOUSEDOWN') {
        if (hasOpenContextMenuRef.current) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        return
      }

      if (e.data.type === 'PM_SCROLL') {
        const nextScrollX = Number(e.data.scrollX) || 0
        const nextScrollY = Number(e.data.scrollY) || 0
        const didScroll =
          Math.abs(nextScrollX - lastIframeScrollRef.current.x) > 1 ||
          Math.abs(nextScrollY - lastIframeScrollRef.current.y) > 1
        lastIframeScrollRef.current = { x: nextScrollX, y: nextScrollY }
        // Chỉ đóng menu chuột phải khi trang thực sự cuộn (tránh PM_SCROLL do iframe đổi chiều cao khi thanh breadcrumb bật/tắt)
        if (hasOpenContextMenuRef.current && didScroll) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        setIframeScroll({
          x: nextScrollX,
          y: nextScrollY,
        })
        setHoverEl(null)
        if (e.data.selectedRect) {
          const nextRect = e.data.selectedRect
          const targetUid = typeof e.data.selectedUid === 'string' ? e.data.selectedUid : null
          setSelectedEl((prev) => {
            if (!prev) return null
            if (targetUid && prev.uid && prev.uid !== targetUid) return prev
            return {
              ...prev,
              rect: {
                top: Number(nextRect.top) || 0,
                left: Number(nextRect.left) || 0,
                width: Number(nextRect.width) || 0,
                height: Number(nextRect.height) || 0,
              },
            }
          })
        }
        return
      }

      if (e.data.type === 'PM_LOCATION_CHANGE') {
        lastIframeScrollRef.current = { x: 0, y: 0 }
        setIframeScroll({ x: 0, y: 0 })
        const { pathname, href, docId } = e.data.payload || {}
        // Phát hiện iframe được tải lại (hot-reload của dev server hoặc điều hướng cứng).
        // Khi tài liệu đổi, mọi uid cũ không còn giá trị → tăng epoch để vô hiệu
        // hoá các thao tác DOM thủ công khi Undo/Redo.
        if (typeof docId === 'string' && docId && docId !== docIdRef.current) {
          const isReload = docIdRef.current !== null
          docIdRef.current = docId
          if (isReload) {
            docEpochRef.current += 1
            editorBuffer.setDocumentEpoch(docEpochRef.current)
            setSelectedEl(null)
            setMultiSelection([])
            setHiddenElements([])
          }
        }
        if (isXrayModeRef.current) {
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SET_XRAY', enabled: true }, '*')
        }
        if (pendingLocateRef.current) {
          canvasActionsRef.current.dispatchPendingLocate()
        }
        const previousRoute = currentRouteRef.current
        if (pathname) {
          currentRouteRef.current = pathname
          setActiveCommentRoute(normalizeCommentRoute(pathname))
          setLivePathname(pathname)
        }
        // Chuyển trang: vùng chọn, thước đo và menu ghi chú của trang cũ không còn ý nghĩa
        if (pathname && pathname !== previousRoute) {
          setSelectedEl(null)
          setMultiSelection([])
          setMeasureLine(null)
          setEditingCommentId(null)
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
        }
        if (href) {
          if (/^https?:/i.test(href)) {
            setCurrentLiveUrl(href)
            onUrlChange?.(href, pathname || '/')
          }
        } else if (pathname && url && /^https?:/i.test(url)) {
          try {
            const parsed = new URL(url)
            parsed.pathname = pathname
            const newHref = parsed.href
            setCurrentLiveUrl(newHref)
            onUrlChange?.(newHref, pathname)
          } catch { }
        }
      } else if (e.data.type === 'PM_DROP_TARGET_HOVER') {
        setDropTargetHover(e.data.payload || null)
      } else if (e.data.type === 'PM_REPARENT_NOTIFY') {
        const payload = e.data || {}
        const targetUid = payload.uid || selectedEl?.uid
        const oldParentUid = payload.oldParentUid || moveStartRef.current?.oldParentUid || selectedEl?.parent?.uid || ''
        const oldIndex = typeof payload.oldIndex === 'number' && payload.oldIndex >= 0
          ? payload.oldIndex
          : (moveStartRef.current?.oldIndex ?? -1)
        let newParentUid = payload.newParentUid || ''
        let newIndex = typeof payload.newIndex === 'number' ? payload.newIndex : -1

        void (async () => {
          type MiniNodeInfo = { tagName?: string; id?: string; className?: string; uid?: string; textSnippet?: string }
          let domMeta: {
            parentUid?: string
            index?: number
            elementInfo?: MiniNodeInfo | null
            parentInfo?: MiniNodeInfo | null
            prevSiblingInfo?: MiniNodeInfo | null
            nextSiblingInfo?: MiniNodeInfo | null
          } | null = null

          if (targetUid) {
            domMeta = await requestFromIframe(iframeRef.current, 'getDomParentMeta', { uid: targetUid }, 800)
            if (domMeta) {
              if (!newParentUid && domMeta.parentUid) newParentUid = domMeta.parentUid
              if (newIndex < 0 && typeof domMeta.index === 'number') newIndex = domMeta.index
            }
          }

          if (!targetUid || !projectPath) return

          const elemInfo = (payload.elementInfo as MiniNodeInfo | null | undefined) || domMeta?.elementInfo
          const newParentInfo = (payload.newParentInfo as MiniNodeInfo | null | undefined) || domMeta?.parentInfo
          const prevSibInfo = (payload.prevSiblingInfo as MiniNodeInfo | null | undefined) || domMeta?.prevSiblingInfo
          const nextSibInfo = (payload.nextSiblingInfo as MiniNodeInfo | null | undefined) || domMeta?.nextSiblingInfo

          const tagName = (elemInfo?.tagName || payload.tagName || selectedEl?.tagName || 'div').toLowerCase()

          let resolvedFullPath = sourceLoc?.fullPath
          let resolvedLineNumber = sourceLoc?.lineNumber
          if (!resolvedFullPath && api?.inspect?.locateSource) {
            try {
              const loc = await api.inspect.locateSource({
                projectPath,
                textSnippet: elemInfo?.textSnippet || selectedEl?.textSnippet || '',
                tagName,
                className: elemInfo?.className || selectedEl?.className || '',
                currentPath: currentRouteRef.current,
                id: elemInfo?.id || selectedEl?.id || '',
                selector: selectedEl?.selector || '',
                domPath: selectedEl?.domPath || '',
              })
              if (loc?.fullPath) {
                resolvedFullPath = loc.fullPath
                resolvedLineNumber = loc.lineNumber
              }
            } catch { }
          }

          const targetMutation: ElementMutationTarget = {
            tagName,
            id: elemInfo?.id || selectedEl?.id,
            className: elemInfo?.className || selectedEl?.className,
            domPath: selectedEl?.domPath,
            uid: targetUid,
            selector: selectedEl?.selector,
            textSnippet: elemInfo?.textSnippet || selectedEl?.textSnippet,
            currentPath: currentRouteRef.current,
            fullPath: resolvedFullPath,
            lineNumber: resolvedLineNumber,
          }

          let targetParent: ElementMutationTarget | undefined
          const pTag = (newParentInfo?.tagName || '').toLowerCase()
          if (pTag && pTag !== 'body' && pTag !== 'html') {
            targetParent = {
              tagName: pTag,
              id: newParentInfo?.id,
              className: newParentInfo?.className,
              uid: newParentInfo?.uid || newParentUid,
              textSnippet: newParentInfo?.textSnippet,
              currentPath: currentRouteRef.current,
            }
          }

          let targetSibling: ElementMutationTarget | undefined
          let placement: InsertPlacement = 'inside'
          if (nextSibInfo?.tagName) {
            targetSibling = {
              tagName: nextSibInfo.tagName.toLowerCase(),
              id: nextSibInfo.id,
              className: nextSibInfo.className,
              uid: nextSibInfo.uid || undefined,
              textSnippet: nextSibInfo.textSnippet,
              currentPath: currentRouteRef.current,
            }
            placement = 'before'
          } else if (prevSibInfo?.tagName) {
            targetSibling = {
              tagName: prevSibInfo.tagName.toLowerCase(),
              id: prevSibInfo.id,
              className: prevSibInfo.className,
              uid: prevSibInfo.uid || undefined,
              textSnippet: prevSibInfo.textSnippet,
              currentPath: currentRouteRef.current,
            }
            placement = 'after'
          }

          let fileBefore: string | undefined
          let fileAfter: string | undefined
          let reparentSourceLoc = sourceLoc ? { ...sourceLoc } : null

          // Thực hiện ghi cấu trúc mới xuống mã nguồn
          try {
            const mutateRes = await api.toolbox.mutate({
              kind: 'reparent',
              projectPath,
              target: targetMutation,
              targetParent,
              targetSibling,
              placement,
              index: newIndex,
              dryRun: false,
            })

            if (mutateRes.success && mutateRes.newText !== undefined) {
              fileBefore = mutateRes.oldText
              fileAfter = mutateRes.newText
              if (mutateRes.fullPath) {
                reparentSourceLoc = {
                  filePath: mutateRes.filePath || '',
                  fullPath: mutateRes.fullPath,
                  lineNumber: mutateRes.startLine || 1,
                  lineContent: '',
                }
                setSourceLoc(reparentSourceLoc)
              }
              showToast(
                `Đã chuyển <${tagName}> và ghi cấu trúc vào mã nguồn thành công!`
              )
            } else {
              showToast(payload.message || 'Đã cập nhật phân cấp phần tử trên giao diện!')
            }
          } catch {
            showToast(payload.message || 'Đã cập nhật phân cấp phần tử!')
          }

          editorBuffer.pushAction({
            type: 'MOVE',
            description: `Chuyển vị trí <${tagName}>`,
            target: {
              tagName,
              id: targetMutation.id,
              className: targetMutation.className,
              domPath: targetMutation.domPath,
              uid: targetUid,
              selector: targetMutation.selector,
              textSnippet: targetMutation.textSnippet,
            },
            sourceLoc: reparentSourceLoc
              ? {
                filePath: reparentSourceLoc.filePath,
                fullPath: reparentSourceLoc.fullPath,
                lineNumber: reparentSourceLoc.lineNumber,
              }
              : undefined,
            before: {
              styles: {},
            },
            after: {
              styles: {},
            },
            dom: {
              kind: 'move',
              targetUid: targetUid,
              parentUid: newParentUid,
              index: newIndex,
              oldParentUid,
              oldIndex,
            },
            fileBefore,
            fileAfter,
            projectPath,
            docEpoch: docEpochRef.current,
          })
        })()
      } else if (e.data.type === 'PM_HOVER_ELEMENT') {
        if (!hoverOutline) {
          if (hoverEl) setHoverEl(null)
        } else {
          setHoverEl(e.data.payload)
        }
      } else if (e.data.type === 'PM_SELECT_ELEMENT') {
        if (hasOpenContextMenuRef.current) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        if (e.data.payload) {
          const payload = e.data.payload as RealElementInfo
          // Phát sự kiện element-picked ra toàn ứng dụng (cho AI Panel)
          window.dispatchEvent(new CustomEvent('pixelmind:element-picked', { detail: payload }))
          // Click / Alt+Click chọn một phần tử: xoá vùng chọn nhiều trước đó
          if (e.data.source === 'click' || e.data.source === 'alt-click') {
            setMultiSelection([])
          }
          setSelectedEl(payload)
          setHoverEl(null)
          if (!isInspectMode) {
            setIsInspectMode(true)
          }
          if (e.data.source === 'alt-click') {
            canvasActionsRef.current.jumpToSource(payload)
          }
          if (payload.currentPath) {
            currentRouteRef.current = payload.currentPath
            setLivePathname(payload.currentPath)
          }
          // D2-20: Nếu đang ở chế độ mô phỏng Prototype và phần tử có trigger click
          if (isPrototypeModeRef.current) {
            const matched = getInteractionsForElement(
              prototypeInteractionsRef.current,
              payload.uid,
              payload.domPath
            ).filter((item) => item.trigger === 'click')

            if (matched.length > 0) {
              for (const it of matched) {
                executeInteraction(it)
              }
            }
          }
          if (isSelectingForPartRef.current) {
            setIsSelectingForPart(false)
            showToast(`✨ Đã chọn phần tử ${payload.tagName.toUpperCase()} vào Part!`, 'ok')
            void handleOpenSavePart(undefined, undefined, [payload])
          }
        }
      } else if (e.data.type === 'PM_SELECTION_CHANGED') {
        if (hasOpenContextMenuRef.current) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        const payload = e.data.payload || {}
        const items = Array.isArray(payload.items) ? (payload.items as RealElementInfo[]) : []
        setMultiSelection(items)
        setHoverEl(null)
        if (items.length > 0) {
          // Phát sự kiện area-picked ra toàn ứng dụng (cho AI Panel)
          window.dispatchEvent(new CustomEvent('pixelmind:area-picked', { detail: items }))
        }
        if (payload.primary) {
          const primary = payload.primary as RealElementInfo
          setSelectedEl(primary)
          if (primary.currentPath) {
            currentRouteRef.current = primary.currentPath
            setLivePathname(primary.currentPath)
          }
        } else if (items.length === 0) {
          setSelectedEl(null)
        }
        if (isSelectingForPartRef.current && items.length > 0) {
          setIsSelectingForPart(false)
          showToast(`✨ Đã gom ${items.length} phần tử vào Part!`, 'ok')
          void handleOpenSavePart(undefined, undefined, items)
        }
      } else if (e.data.type === 'PM_KEYBOARD_SHORTCUT') {
        const { key, shiftKey, ctrlKey, altKey } = e.data.payload || {}
        const lowerKey = typeof key === 'string' ? key.toLowerCase() : ''
        if (lowerKey === 'escape' || lowerKey === 'esc') {
          if (hasOpenContextMenuRef.current) {
            setCanvasContextMenu(null)
            setCommentContextMenu(null)
            return
          }
          if (isSelectingForPartRef.current) {
            setIsSelectingForPart(false)
            showToast('Đã huỷ khoanh vùng lưu Part', 'info')
          } else if (tool !== 'select') {
            setTool('select')
            setMeasureLine(null)
          } else if (selectedEl || multiSelectionRef.current.length > 0) {
            setSelectedEl(null)
            setMultiSelection([])
            iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
          } else if (isInspectMode) {
            setIsInspectMode(false)
            setHoverEl(null)
            showToast('Đã tắt chế độ Soi phần tử', 'info')
          }
        } else if (ctrlKey && lowerKey === 's') {
          void saveAllDirtyWithPendingLocates(showToast)
        } else if (ctrlKey && lowerKey === 'z' && !shiftKey) {
          if (editorBuffer.canUndo()) editorBuffer.undo()
        } else if (ctrlKey && (lowerKey === 'y' || (lowerKey === 'z' && shiftKey))) {
          if (editorBuffer.canRedo()) editorBuffer.redo()
        } else if (lowerKey === 'delete' || lowerKey === 'backspace') {
          canvasActionsRef.current.deleteSelection()
        } else if (lowerKey === 'd' && ctrlKey) {
          void beginToolboxDuplicate()
        } else if (lowerKey === 'c' && ctrlKey && altKey) {
          canvasActionsRef.current.copyStyle()
        } else if (lowerKey === 'v' && ctrlKey && altKey) {
          canvasActionsRef.current.pasteStyle()
        } else if (lowerKey === 'c' && ctrlKey) {
          canvasActionsRef.current.copy()
        } else if (lowerKey === 'v' && ctrlKey) {
          canvasActionsRef.current.paste()
        } else if (
          !ctrlKey &&
          !altKey &&
          (lowerKey === 'arrowup' || lowerKey === 'arrowdown' || lowerKey === 'arrowleft' || lowerKey === 'arrowright')
        ) {
          const step = shiftKey ? 10 : 1
          const dx = lowerKey === 'arrowleft' ? -step : lowerKey === 'arrowright' ? step : 0
          const dy = lowerKey === 'arrowup' ? -step : lowerKey === 'arrowdown' ? step : 0
          canvasActionsRef.current.nudge(dx, dy)
        } else if (!ctrlKey && !altKey) {
          if (lowerKey === 'v') setTool('select')
          else if (lowerKey === 'h') setTool('pan')
          else if (lowerKey === 'r') setTool('rect')
          else if (lowerKey === 't') setTool('text')
          else if (lowerKey === 'c') setTool('comment')
          else if (lowerKey === 'm') setTool('measure')
          else if (lowerKey === 'f') zoomToFit()
          else if (lowerKey === 'i') {
            setIsInspectMode((prev) => {
              const next = !prev
              if (!next) {
                setSelectedEl(null)
                setHoverEl(null)
                setMultiSelection([])
                iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
              }
              showToast(
                next ? 'Đã bật chế độ Soi phần tử' : 'Đã tắt chế độ Soi phần tử',
                next ? 'ok' : 'info',
                next ? 'Phím I' : undefined
              )
              return next
            })
          }
        }
      } else if (e.data.type === 'PM_TOOLBOX_DOM_RESULT') {
        const resolver = toolboxRequestsRef.current.get(e.data.requestId)
        if (resolver) {
          toolboxRequestsRef.current.delete(e.data.requestId)
          resolver(e.data)
        }
      } else if (e.data.type === 'PM_TOOLBOX_DROP_HOVER') {
        setToolboxDropHover(e.data.payload || null)
      } else if (e.data.type === 'PM_TOOLBOX_DROP') {
        const item = toolboxDrag.current()
        if (item) {
          toolboxDrag.end()
          void beginToolboxInsertRef.current(item, {
            targetUid: e.data.payload?.targetUid,
            placement: e.data.payload?.placement,
          })
        }
      } else if (e.data.type === 'PM_ELEMENT_DBLCLICK') {
        if (hasOpenContextMenuRef.current) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        const payload = e.data.payload as RealElementInfo | undefined
        if (payload) {
          setSelectedEl(payload)
          setHoverEl(null)
          setIsInspectMode(true)
          setInspectorTab('design')
          setIsPropWinOpen(true)
        }
      } else if (e.data.type === 'PM_START_DIRECT_MOVE') {
        if (hasOpenContextMenuRef.current) {
          setCanvasContextMenu(null)
          setCommentContextMenu(null)
        }
        const payload = e.data.payload
        if (payload?.info) {
          const iframeEl = iframeRef.current
          const iframeRect = iframeEl?.getBoundingClientRect()
          const scale = iframeEl && iframeEl.offsetWidth > 0 && iframeRect ? iframeRect.width / iframeEl.offsetWidth : 1
          const startScreenX = iframeRect ? iframeRect.left + payload.startClientX * scale : payload.startClientX
          const startScreenY = iframeRect ? iframeRect.top + payload.startClientY * scale : payload.startClientY
          const curScreenX =
            typeof payload.clientX === 'number'
              ? (iframeRect ? iframeRect.left + payload.clientX * scale : payload.clientX)
              : startScreenX
          const curScreenY =
            typeof payload.clientY === 'number'
              ? (iframeRect ? iframeRect.top + payload.clientY * scale : payload.clientY)
              : startScreenY
          startDirectMoveRef.current(
            startScreenX,
            startScreenY,
            payload.info as RealElementInfo,
            Boolean(payload.isMulti),
            Array.isArray(payload.items) ? (payload.items as RealElementInfo[]) : undefined,
            {
              clientX: curScreenX,
              clientY: curScreenY,
              shiftKey: Boolean(payload.shiftKey),
              altKey: Boolean(payload.altKey),
              ctrlKey: Boolean(payload.ctrlKey),
            },
          )
        }
      } else if (e.data.type === 'PM_DIRECT_MOVE_UPDATE') {
        const payload = e.data.payload
        if (payload && isMovingElRef.current) {
          const iframeEl = iframeRef.current
          const iframeRect = iframeEl?.getBoundingClientRect()
          const scale = iframeEl && iframeEl.offsetWidth > 0 && iframeRect ? iframeRect.width / iframeEl.offsetWidth : 1
          directMoveUpdateRef.current({
            clientX: iframeRect ? iframeRect.left + payload.clientX * scale : payload.clientX,
            clientY: iframeRect ? iframeRect.top + payload.clientY * scale : payload.clientY,
            shiftKey: Boolean(payload.shiftKey),
            altKey: Boolean(payload.altKey),
            ctrlKey: Boolean(payload.ctrlKey),
          })
        }
      } else if (e.data.type === 'PM_DIRECT_MOVE_END') {
        const payload = e.data.payload || {}
        if (isMovingElRef.current) {
          const iframeEl = iframeRef.current
          const iframeRect = iframeEl?.getBoundingClientRect()
          const scale = iframeEl && iframeEl.offsetWidth > 0 && iframeRect ? iframeRect.width / iframeEl.offsetWidth : 1
          directMoveEndRef.current({
            clientX:
              typeof payload.clientX === 'number'
                ? (iframeRect ? iframeRect.left + payload.clientX * scale : payload.clientX)
                : 0,
            clientY:
              typeof payload.clientY === 'number'
                ? (iframeRect ? iframeRect.top + payload.clientY * scale : payload.clientY)
                : 0,
            shiftKey: Boolean(payload.shiftKey),
            altKey: Boolean(payload.altKey),
            ctrlKey: Boolean(payload.ctrlKey),
            canceled: Boolean(payload.canceled),
          })
        }
      } else if (e.data.type === 'PM_FRAME_READY') {
        if (isXrayModeRef.current) {
          iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SET_XRAY', enabled: true }, '*')
        }
        if (pendingLocateRef.current) {
          canvasActionsRef.current.dispatchPendingLocate()
        }
      } else if (e.data.type === 'PM_HIDDEN_LIST') {
        setHiddenElements(Array.isArray(e.data.payload) ? (e.data.payload as Array<{ uid: string; label: string }>) : [])
      } else if (e.data.type === 'PM_LOCATE_RESULT') {
        const seq = Number(e.data.seq) || 0
        if (seq && seq === lastHandledLocateSeqRef.current) return
        if (pendingLocateRef.current && seq && seq !== pendingLocateRef.current.seq) return
        lastHandledLocateSeqRef.current = seq
        pendingLocateRef.current = null
        clearLocateTimers()
        if (e.data.found && e.data.info) {
          const info = e.data.info as RealElementInfo
          setIsInspectMode(true)
          setMultiSelection([])
          setHoverEl(null)
          setSelectedEl(info)
          const total = Number(e.data.totalMatches) || 1
          const label = `<${formatAncestorLabel(info.tagName, info.id, info.className)}>`
          showToast(
            total > 1 ? `Đã định vị ${label} (khớp ${total} phần tử)` : `Đã định vị ${label} trên Canvas`,
            'ok',
          )
        } else {
          showToast('Không tìm thấy phần tử khớp trên trang Canvas hiện tại.', 'warn')
        }
        onLocateInCanvasHandledRef.current?.()
      } else if (e.data.type === 'PM_ELEMENT_CONTEXTMENU') {
        const payload = e.data.payload
        if (payload?.info) {
          const iframeEl = iframeRef.current
          const iframeRect = iframeEl?.getBoundingClientRect()
          const scale = iframeEl && iframeEl.offsetWidth > 0 && iframeRect ? iframeRect.width / iframeEl.offsetWidth : 1
          const screenX = iframeRect ? Math.round(iframeRect.left + payload.clientX * scale) : payload.clientX
          const screenY = iframeRect ? Math.round(iframeRect.top + payload.clientY * scale) : payload.clientY
          if (!payload.inMultiSelection) {
            setMultiSelection([])
          }
          setSelectedEl(payload.info)
          contextMenuOpenedAtRef.current = performance.now()
          setCanvasContextMenu({
            x: screenX,
            y: screenY,
            info: payload.info,
          })
        }
      }
    }

    window.addEventListener('message', handleWindowMessage)
    return () => window.removeEventListener('message', handleWindowMessage)
  }, [isInspectMode, selectedEl, showToast, sourceLoc?.fullPath, projectPath])

  const isAnyContextMenuOpen = Boolean(canvasContextMenu || commentContextMenu)

  // Tự động dò các tệp mã nguồn liên quan (HTML/CSS/JS/...) mỗi khi mở menu chuột phải trên 1 phần tử
  useEffect(() => {
    if (!canvasContextMenu || !projectPath || multiSelectionRef.current.length > 1 || !api?.inspect?.locateRelatedSources) {
      setContextRelatedSources({ loading: false, items: [] })
      return
    }
    let cancelled = false
    setContextRelatedSources({ loading: true, items: [] })
    const info = canvasContextMenu.info
    void api.inspect
      .locateRelatedSources({
        projectPath,
        textSnippet: info.textSnippet,
        tagName: info.tagName,
        className: info.className,
        currentPath: info.currentPath || currentRouteRef.current,
        id: info.id,
        selector: info.selector,
        domPath: info.domPath,
        outerHTML: info.outerHTML,
        occurrenceIndex: info.occurrenceIndex,
      })
      .then((items) => {
        if (!cancelled) {
          setContextRelatedSources({ loading: false, items: Array.isArray(items) ? items : [] })
        }
      })
      .catch(() => {
        if (!cancelled) setContextRelatedSources({ loading: false, items: [] })
      })
    return () => {
      cancelled = true
    }
  }, [canvasContextMenu, projectPath])

  useEffect(() => {
    hasOpenContextMenuRef.current = isAnyContextMenuOpen
    if (!isAnyContextMenuOpen) return
    contextMenuOpenedAtRef.current = performance.now()

    const dismissMenus = () => {
      setCanvasContextMenu(null)
      setCommentContextMenu(null)
    }

    const handleParentMouseDown = (e: MouseEvent) => {
      const rawTarget = e.target as Node | null
      const targetEl = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement
      if (targetEl?.closest('.pm-ctx, [data-pm-ctx-menu]')) return
      dismissMenus()
    }

    const handleParentBlur = () => {
      // Chuột phải trực tiếp vào iframe khi focus đang ở nút trên thanh công cụ có thể bắn blur trễ sau PM_ELEMENT_CONTEXTMENU
      if (
        document.activeElement === iframeRef.current &&
        performance.now() - contextMenuOpenedAtRef.current < 250
      ) {
        return
      }
      dismissMenus()
    }

    window.addEventListener('mousedown', handleParentMouseDown, true)
    window.addEventListener('blur', handleParentBlur)

    let iframeWin: Window | null = null
    try {
      iframeWin = iframeRef.current?.contentWindow || null
      iframeWin?.addEventListener('mousedown', dismissMenus, true)
    } catch {
      iframeWin = null
    }

    return () => {
      window.removeEventListener('mousedown', handleParentMouseDown, true)
      window.removeEventListener('blur', handleParentBlur)
      try {
        iframeWin?.removeEventListener('mousedown', dismissMenus, true)
      } catch { }
    }
  }, [isAnyContextMenuOpen])

  // Đồng bộ trạng thái inspect mode xuống Electron main process và iframe
  useEffect(() => {
    api.inspect.setMode(isInspectMode).catch(() => { })

    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        { type: 'PM_SET_INSPECT_MODE', enabled: isInspectMode },
        '*'
      )
    }
    if (!isInspectMode) {
      setMultiSelection([])
    }
  }, [isInspectMode])

  // Đồng bộ chế độ X-Ray (hiện viền nét đứt mọi phần tử) xuống iframe
  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SET_XRAY', enabled: isXrayMode }, '*')
  }, [isXrayMode])

  // Lắng nghe kích hoạt chế độ Soi / Khoanh vùng từ AI Panel
  useEffect(() => {
    const handleInspectRequest = (e: Event) => {
      const detail = (e as CustomEvent<{ mode: 'single' | 'area' | null; enabled?: boolean }>).detail
      if (detail?.enabled === false || detail?.mode === null) {
        setIsInspectMode(false)
        return
      }
      setIsInspectMode(true)
      if (detail?.mode === 'single') {
        showToast('Cây bút: Hãy nhấp vào 1 phần tử trên Canvas để đính kèm vào AI', 'info')
      } else if (detail?.mode === 'area') {
        showToast('Cây bút: Hãy kéo chuột khoanh 1 vùng trên Canvas để đính kèm vào AI', 'info')
      }
    }
    const handleToggleInspect = () => {
      setIsInspectMode((prev) => !prev)
    }
    window.addEventListener('pixelmind:enable-inspect', handleInspectRequest)
    window.addEventListener('pixelmind:toggle-inspect', handleToggleInspect)
    return () => {
      window.removeEventListener('pixelmind:enable-inspect', handleInspectRequest)
      window.removeEventListener('pixelmind:toggle-inspect', handleToggleInspect)
    }
  }, [showToast])

  // Đồng bộ modifiedStyles & mốc originalStyles trước khi paint khi thực sự đổi phần tử (theo selectedElKey)
  useLayoutEffect(() => {
    const cur = selectedElRef.current
    if (!selectedElKey || !cur) {
      setModifiedStyles({})
      setOriginalStyles(null)
      originalStylesRef.current = null
      return
    }
    let baseline = baselineByKeyRef.current.get(selectedElKey)
    if (!baseline) {
      baseline = {
        text: cur.textSnippet,
        styles: { ...cur.computedStyles },
      }
      baselineByKeyRef.current.set(selectedElKey, baseline)
    }
    setOriginalStyles(baseline)
    originalStylesRef.current = baseline
    setModifiedStyles(modifiedByKeyRef.current.get(selectedElKey) ?? {})
  }, [selectedElKey])

  // Lắng nghe thay đổi của EditorBuffer (Dirty flag cho RAM Designer)
  useEffect(() => {
    return editorBuffer.subscribe(() => {
      setIsDirtyBuffer(editorBuffer.isDirty())
    })
  }, [])

  // Đăng ký bộ xử lý phản chiếu Undo/Redo lên DOM thật trong iframe
  useEffect(() => {
    const unsub = editorBuffer.onApplyHistory((action, isUndo) => {
      // Nếu iframe đã tải lại kể từ lúc thao tác được ghi (hot-reload của dev server),
      // DOM hiện tại đã được render lại từ mã nguồn. Chèn/xoá DOM thủ công lúc này sẽ
      // tạo phần tử trùng lặp chồng lên nhau. Chỉ cần phần ghi tệp ở editorBuffer là đủ.
      if (action.dom && action.docEpoch !== undefined && action.docEpoch !== docEpochRef.current) {
        return
      }
      // ── Thao tác Hộp công cụ: phản chiếu bằng DOM op thay vì style delta ──
      if (action.dom) {
        const dom = action.dom
        if (dom.kind === 'insert' || dom.kind === 'duplicate') {
          if (isUndo) {
            void sendToolboxMessage('PM_TOOLBOX_DOM_REMOVE', { uids: dom.uids || [] })
          } else {
            void sendToolboxMessage('PM_TOOLBOX_DOM_INSERT', {
              parentUid: dom.parentUid,
              index: dom.index,
              html: dom.html,
            }).then((data) => {
              if (data?.result?.uids) dom.uids = data.result.uids
            })
          }
        } else if (dom.kind === 'delete') {
          if (isUndo) {
            void sendToolboxMessage('PM_TOOLBOX_DOM_INSERT', {
              parentUid: dom.parentUid,
              index: dom.index,
              html: dom.html,
            })
          } else {
            void sendToolboxMessage('PM_TOOLBOX_DOM_REMOVE', { uids: dom.uids || [] })
          }
        } else if (dom.kind === 'delete-batch') {
          if (isUndo) {
            const records = (dom.records || []).slice().sort((a, b) => a.index - b.index)
            void (async () => {
              for (const record of records) {
                await sendToolboxMessage('PM_TOOLBOX_DOM_INSERT', {
                  parentUid: record.parentUid,
                  index: record.index,
                  html: record.html,
                })
              }
            })()
          } else {
            void sendToolboxMessage('PM_TOOLBOX_DOM_REMOVE', { uids: dom.uids || [] })
          }
        } else if (dom.kind === 'attributes') {
          void sendToolboxMessage('PM_TOOLBOX_DOM_ATTRS', {
            uid: dom.targetUid,
            attributes: isUndo ? dom.attributesBefore : dom.attributesAfter,
            text: isUndo ? dom.textBefore : dom.textAfter,
          })
        } else if (dom.kind === 'move') {
          const targetUid = dom.targetUid || action.target.uid
          const targetParentUid = isUndo ? dom.oldParentUid : dom.parentUid
          const targetIndex = isUndo ? dom.oldIndex : dom.index

          // Gửi lệnh hoàn tác/làm lại vị trí DOM qua postMessage (an toàn cross-origin)
          if (targetParentUid !== undefined && typeof targetIndex === 'number') {
            void sendToolboxMessage('PM_TOOLBOX_DOM_MOVE', {
              uid: targetUid,
              parentUid: targetParentUid,
              index: targetIndex,
            })
          }

          // Làm mới cây phân cấp phần tử và cập nhật viền chọn
          if (iframeRef.current?.contentWindow) {
            iframeRef.current.contentWindow.postMessage({ type: 'PM_GET_DOM_TREE' }, '*')
            if (targetUid) {
              iframeRef.current.contentWindow.postMessage({ type: 'PM_SELECT_BY_UID', uid: targetUid }, '*')
            }
          }
        } else if (dom.kind === 'wrap') {
          if (isUndo) {
            void sendToolboxMessage('PM_TOOLBOX_UNWRAP', { wrapperUid: dom.wrapperUid }).then((data) => {
              if (data?.result?.info) setSelectedEl(data.result.info as RealElementInfo)
            })
          } else {
            void sendToolboxMessage('PM_TOOLBOX_WRAP', {
              uid: dom.targetUid,
              wrapperUid: dom.wrapperUid,
              tagName: 'div',
            }).then((data) => {
              if (data?.result?.wrapperUid) dom.wrapperUid = data.result.wrapperUid
              if (data?.result?.info) setSelectedEl(data.result.info as RealElementInfo)
            })
          }
        }
        showToast(isUndo ? `↶ Hoàn tác: ${action.description}` : `↷ Làm lại: ${action.description}`)
        return
      }

      // 1. Chỉ lấy đúng các thuộc tính style delta thực tế thay vì áp đặt cả 50 computed styles
      const delta = action.deltaStyles || {}
      const deltaKeys = Object.keys(delta)
      if (deltaKeys.length === 0 && action.after.styles && action.before.styles) {
        for (const [k, v] of Object.entries(action.after.styles)) {
          if (action.before.styles[k] !== v) {
            deltaKeys.push(k)
          }
        }
      }

      const stylesToApply: Record<string, string> = {}
      for (const k of deltaKeys) {
        if (isUndo) {
          // Khi Hoàn tác (Undo): khôi phục lại giá trị trước đó (hoặc đặt rỗng '' để xóa inline style)
          stylesToApply[k] = action.before.styles[k] || ''
        } else {
          // Khi Làm lại (Redo): áp dụng lại giá trị sau thay đổi
          stylesToApply[k] = action.after.styles[k] || delta[k] || ''
        }
      }

      const hasTextChange =
        action.type === 'TEXT' ||
        (action.before.text !== undefined &&
          action.after.text !== undefined &&
          action.before.text !== action.after.text)
      const textToApply = hasTextChange ? (isUndo ? action.before.text : action.after.text) : undefined

      // 2. Phản chiếu ngược lại iframe DOM cho ĐÚNG phần tử mục tiêu (action.target)
      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage(
          {
            type: 'PM_APPLY_STYLE',
            payload: {
              target: {
                tagName: action.target.tagName,
                id: action.target.id,
                className: action.target.className,
                domPath: action.target.domPath,
                uid: action.target.uid,
                selector: action.target.selector,
                textSnippet: action.target.textSnippet,
              },
              styles: stylesToApply,
              textContent: textToApply,
            },
          },
          '*'
        )
      }

      // 3. Cập nhật state selectedEl chuyển sang đúng phần tử mục tiêu
      const targetKey = elementStateKey(action.target)
      const targetBaseline = targetKey ? baselineByKeyRef.current.get(targetKey) : undefined
      setSelectedEl((prev) => {
        const isSame = prev && (
          (action.target.uid && prev.uid === action.target.uid) ||
          (action.target.selector && prev.selector === action.target.selector) ||
          (action.target.id && prev.id === action.target.id) ||
          (action.target.domPath && prev.domPath === action.target.domPath)
        )
        const fallbackBaseline = targetBaseline ?? (isSame ? originalStylesRef.current : null)

        const baseStyles = isSame ? { ...prev.computedStyles } : { ...(action.before.styles || {}) }
        for (const k of deltaKeys) {
          if (isUndo) {
            if (action.before.styles[k]) {
              baseStyles[k] = action.before.styles[k]
            } else if (fallbackBaseline?.styles?.[k]) {
              baseStyles[k] = fallbackBaseline.styles[k]
            } else {
              delete (baseStyles as any)[k]
            }
          } else {
            baseStyles[k] = stylesToApply[k]
          }
        }

        const rectToUse = isUndo ? action.before.rect : action.after.rect

        return {
          uid: action.target.uid || prev?.uid,
          selector: action.target.selector || prev?.selector,
          tagName: action.target.tagName,
          id: action.target.id || '',
          className: action.target.className || '',
          domPath: action.target.domPath || prev?.domPath || '',
          textSnippet:
            textToApply !== undefined
              ? textToApply
              : (isUndo ? action.before.text : action.after.text) ?? prev?.textSnippet ?? '',
          rect: rectToUse ? { ...(prev?.rect || { top: 0, left: 0, width: 0, height: 0 }), ...rectToUse } : (prev?.rect || { top: 0, left: 0, width: 0, height: 0 }),
          computedStyles: baseStyles as any,
          isLeaf: prev?.isLeaf,
          childrenCount: prev?.childrenCount,
        }
      })

      // 4. Cập nhật modifiedStyles đúng theo khóa của phần tử mục tiêu và so với mốc gốc của chính nó
      const origTargetStyles =
        targetBaseline?.styles ??
        (targetKey && targetKey === selectedElKeyRef.current ? originalStylesRef.current?.styles : undefined)
      const nextModified = { ...(targetKey ? (modifiedByKeyRef.current.get(targetKey) ?? {}) : {}) }
      for (const k of deltaKeys) {
        const nextVal = isUndo ? (action.before.styles[k] ?? '') : stylesToApply[k]
        const origVal = origTargetStyles?.[k] ?? ''
        if (normalizeCssValueForCompare(nextVal) === normalizeCssValueForCompare(origVal)) {
          delete nextModified[k]
        } else {
          nextModified[k] = nextVal
        }
      }
      if (targetKey) {
        if (Object.keys(nextModified).length > 0) modifiedByKeyRef.current.set(targetKey, nextModified)
        else modifiedByKeyRef.current.delete(targetKey)
      }
      setModifiedStyles(nextModified)

      showToast(isUndo ? `↶ Hoàn tác: ${action.description}` : `↷ Làm lại: ${action.description}`)
    })

    return unsub
  }, [showToast])

  // ─── ÁP DỤNG THAY ĐỔI LIVE (STYLE / TEXT) & ĐẨY VÀO RAM BUFFER ───
  const handleApplyLiveChange = useCallback(
    (
      styles?: Record<string, string>,
      textContent?: string,
      options?: { skipHistory?: boolean; description?: string; actionType?: ActionType }
    ) => {
      if (!selectedEl) return

      const multiTargets = multiSelectionRef.current

      // ─── Đang chọn nhiều phần tử: áp dụng cùng một thay đổi style cho TẤT CẢ ───
      if (styles && multiTargets.length > 1) {
        const description = options?.description || `Chỉnh sửa ${multiTargets.length} phần tử`
        const win = iframeRef.current?.contentWindow

        const nextItems = multiTargets.map((item) => {
          const itemKey = elementStateKey(item)
          let itemBaseline = baselineByKeyRef.current.get(itemKey)
          if (!itemBaseline) {
            itemBaseline = { text: item.textSnippet, styles: { ...item.computedStyles } }
            baselineByKeyRef.current.set(itemKey, itemBaseline)
          }
          const nextItemMod = { ...(modifiedByKeyRef.current.get(itemKey) ?? {}) }
          for (const [k, v] of Object.entries(styles)) {
            const origVal = itemBaseline.styles[k] ?? ''
            if (normalizeCssValueForCompare(v) === normalizeCssValueForCompare(origVal)) {
              delete nextItemMod[k]
            } else {
              nextItemMod[k] = v
            }
          }
          if (Object.keys(nextItemMod).length > 0) modifiedByKeyRef.current.set(itemKey, nextItemMod)
          else modifiedByKeyRef.current.delete(itemKey)

          // silent: true để không phát ngược PM_SELECT_ELEMENT làm nhảy selectedEl & lệch modifiedByKeyRef
          win?.postMessage(
            {
              type: 'PM_APPLY_STYLE',
              payload: { target: item, styles, silent: true },
            },
            '*'
          )

          const nextStyles = { ...item.computedStyles, ...styles }
          if (!options?.skipHistory && activePseudoState === 'default') {
            const pushForItem = (
              loc?: { filePath: string; fullPath: string; lineNumber: number } | null
            ) => {
              editorBuffer.pushAction({
                type: options?.actionType || 'STYLE',
                description,
                target: {
                  tagName: item.tagName,
                  id: item.id,
                  className: item.className,
                  domPath: item.domPath,
                  uid: item.uid,
                  selector: item.selector,
                  textSnippet: item.textSnippet,
                },
                sourceLoc: loc
                  ? {
                      filePath: loc.filePath,
                      fullPath: loc.fullPath,
                      lineNumber: loc.lineNumber,
                    }
                  : undefined,
                before: {
                  styles: { ...item.computedStyles },
                  text: item.textSnippet,
                  rect: { ...item.rect },
                },
                after: {
                  styles: nextStyles,
                  text: item.textSnippet,
                  rect: { ...item.rect },
                },
                deltaStyles: styles,
                projectPath,
              })
            }

            const cachedLoc = sourceLocByKeyRef.current.get(itemKey)
            if (cachedLoc) {
              pushForItem(cachedLoc)
            } else if (projectPath) {
              void resolveElementSourceLoc(item).then((loc) => pushForItem(loc))
            } else {
              pushForItem(null)
            }
          }

          return { ...item, computedStyles: nextStyles }
        })

        multiSelectionRef.current = nextItems
        setMultiSelection(nextItems)
        const primaryKey = selectedElKeyRef.current
        if (primaryKey) {
          setModifiedStyles(modifiedByKeyRef.current.get(primaryKey) ?? {})
        }
        setSelectedEl((prev) =>
          prev ? { ...prev, computedStyles: { ...prev.computedStyles, ...styles } } : prev
        )
        return
      }

      if (styles) {
        setModifiedStyles((prev) => mergeModifiedStyles(prev, styles, true))
      }

      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage(
          {
            type: 'PM_APPLY_STYLE',
            payload: {
              target: {
                tagName: selectedEl.tagName,
                id: selectedEl.id,
                className: selectedEl.className,
                domPath: selectedEl.domPath,
                uid: selectedEl.uid,
                selector: selectedEl.selector,
                textSnippet: selectedEl.textSnippet,
              },
              styles,
              textContent,
            },
          },
          '*'
        )
      }

      if (activePseudoState === 'default') {
        api.inspect.applyStyle({ styles, textContent }).catch(() => { })
      }

      const beforeSnapshot: ElementSnapshot = {
        styles: { ...selectedEl.computedStyles },
        text: selectedEl.textSnippet,
        rect: { ...selectedEl.rect },
      }

      const nextStyles = {
        ...selectedEl.computedStyles,
        ...(styles || {}),
      }
      const nextText = typeof textContent === 'string' ? textContent : selectedEl.textSnippet

      setSelectedEl((prev) => {
        if (!prev) return null
        return {
          ...prev,
          textSnippet: nextText,
          computedStyles: nextStyles,
        }
      })

      if (!options?.skipHistory && activePseudoState === 'default') {
        const pushSingleAction = (
          loc?: { filePath: string; fullPath: string; lineNumber: number } | null
        ) => {
          editorBuffer.pushAction({
            type: options?.actionType || (textContent !== undefined ? 'TEXT' : 'STYLE'),
            description: options?.description || `Chỉnh sửa <${selectedEl.tagName.toLowerCase()}>`,
            target: {
              tagName: selectedEl.tagName,
              id: selectedEl.id,
              className: selectedEl.className,
              domPath: selectedEl.domPath,
              uid: selectedEl.uid,
              selector: selectedEl.selector,
              textSnippet: selectedEl.textSnippet,
            },
            sourceLoc: loc
              ? {
                  filePath: loc.filePath,
                  fullPath: loc.fullPath,
                  lineNumber: loc.lineNumber,
                }
              : undefined,
            before: beforeSnapshot,
            after: {
              styles: nextStyles,
              text: nextText,
              rect: { ...selectedEl.rect },
            },
            deltaStyles: styles,
            projectPath,
          })
        }

        const resolvedSingleLoc =
          sourceLoc || sourceLocByKeyRef.current.get(elementStateKey(selectedEl)) || null
        if (resolvedSingleLoc) {
          pushSingleAction(resolvedSingleLoc)
        } else if (projectPath) {
          void resolveElementSourceLoc(selectedEl).then((loc) => pushSingleAction(loc))
        } else {
          pushSingleAction(null)
        }
      }
    },
    [selectedEl, sourceLoc, activePseudoState, projectPath, mergeModifiedStyles, resolveElementSourceLoc]
  )

  // Lắng nghe sự kiện áp dụng token trực tiếp từ Design Sidebar
  useEffect(() => {
    const handleApplyTokenStyle = (e: Event) => {
      const custom = e as CustomEvent<{
        styles: Record<string, string>
        textContent?: string
        tokenName?: string
      }>
      if (!custom.detail?.styles) return
      if (selectedEl) {
        handleApplyLiveChange(custom.detail.styles, custom.detail.textContent, {
          description: `Áp dụng token ${custom.detail.tokenName || ''}`,
        })
      }
    }
    window.addEventListener('pm:apply-token-style', handleApplyTokenStyle)
    return () => window.removeEventListener('pm:apply-token-style', handleApplyTokenStyle)
  }, [selectedEl, handleApplyLiveChange])

  // D2-14 — Trích xuất danh sách biến CSS (--*) áp dụng lên phần tử đang chọn qua RPC cross-origin
  const [elementCssVariables, setElementCssVariables] = useState<ElementCssVar[]>([])
  useEffect(() => {
    if (!selectedEl) {
      setElementCssVariables([])
      return
    }
    let active = true
    void requestFromIframe<ElementCssVar[]>(
      iframeRef.current,
      'getCssVariables',
      { uid: selectedEl.uid, selector: selectedEl.selector },
      800,
    ).then((vars) => {
      if (active) setElementCssVariables(Array.isArray(vars) ? vars : [])
    })
    return () => {
      active = false
    }
  }, [selectedEl, selectedEl?.computedStyles, iframeKey])

  // D2-14 — Gán / Chỉnh sửa / Xóa biến CSS của phần tử
  const handleApplyVariableChange = useCallback(
    (varName: string, value: string, isDelete?: boolean) => {
      if (!selectedEl) return
      sendToIframe(iframeRef.current, 'PM_SET_CSS_VAR', {
        uid: selectedEl.uid,
        selector: selectedEl.selector,
        varName,
        value,
        isDelete,
      })

      handleApplyLiveChange(
        { [varName]: isDelete ? '' : value },
        undefined,
        {
          description: isDelete ? `Xóa biến CSS ${varName}` : `Gán biến CSS: ${varName} = ${value}`,
          actionType: 'STYLE',
        }
      )
      showToast(
        isDelete ? `Đã xóa biến ${varName}` : `Đã gán biến ${varName}: ${value}`,
        'ok',
        sourceLoc ? `${sourceLoc.filePath}:${sourceLoc.lineNumber}` : undefined
      )
    },
    [selectedEl, handleApplyLiveChange, showToast, sourceLoc]
  )

  // D2-14 — Gán Token / Biến CSS thay thế giá trị viết cứng
  const handleApplyPropertyToken = useCallback(
    (propertyName: string, tokenVarReference: string) => {
      if (!selectedEl) return
      handleApplyLiveChange(
        { [propertyName]: tokenVarReference },
        undefined,
        {
          description: `Gán token cho ${propertyName}: ${tokenVarReference}`,
          actionType: 'STYLE',
        }
      )
      showToast(
        `Đã gán ${tokenVarReference} vào ${propertyName}`,
        'ok',
        sourceLoc ? `${sourceLoc.filePath}:${sourceLoc.lineNumber}` : undefined
      )
    },
    [selectedEl, handleApplyLiveChange, showToast, sourceLoc]
  )

  // ─── KÉO CO GIÃN 8 ĐIỂM NEO PHẦN TỬ THẬT ───
  const handleStartElementResize = (e: React.MouseEvent, handle: HandleDirection) => {
    e.preventDefault()
    e.stopPropagation()
    if (!selectedEl) return

    const parentRect = selectedEl.parent?.rect || null
    const containerSize = { width: currentVp.w, height: currentVp.h }
    const baseCandidates = collectCandidateRects(null, selectedEl.uid, parentRect, containerSize)
    candidateRectsRef.current = baseCandidates
    if (selectedEl.uid) {
      void requestFromIframe<{ siblings?: RectBox[] }>(
        iframeRef.current,
        'getSnapRects',
        { uid: selectedEl.uid },
        600,
      ).then((snap) => {
        if (snap?.siblings?.length) {
          candidateRectsRef.current = [...baseCandidates, ...snap.siblings]
        }
      })
    }

    resizeStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startWidth: selectedEl.rect.width,
      startHeight: selectedEl.rect.height,
      beforeStyles: { ...selectedEl.computedStyles },
      beforeRect: { ...selectedEl.rect },
      beforeText: selectedEl.textSnippet,
    }

    setResizingEl({
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startWidth: selectedEl.rect.width,
      startHeight: selectedEl.rect.height,
      startTop: selectedEl.rect.top,
      startLeft: selectedEl.rect.left,
    })
  }

  useEffect(() => {
    if (!resizingEl) return

    const handleMouseMove = (e: MouseEvent) => {
      e.preventDefault()
      const scale = zoom / 100
      const dx = (e.clientX - resizingEl.startX) / scale
      const dy = (e.clientY - resizingEl.startY) / scale

      let newWidth = resizingEl.startWidth
      let newHeight = resizingEl.startHeight
      let newTop = resizingEl.startTop
      let newLeft = resizingEl.startLeft

      if (resizingEl.handle.includes('e')) newWidth = Math.max(10, resizingEl.startWidth + dx)
      if (resizingEl.handle.includes('s')) newHeight = Math.max(10, resizingEl.startHeight + dy)
      if (resizingEl.handle.includes('w')) {
        newWidth = Math.max(10, resizingEl.startWidth - dx)
        newLeft = resizingEl.startLeft + (resizingEl.startWidth - newWidth)
      }
      if (resizingEl.handle.includes('n')) {
        newHeight = Math.max(10, resizingEl.startHeight - dy)
        newTop = resizingEl.startTop + (resizingEl.startHeight - newHeight)
      }

      // D2-07: Tính snapping và smart guides khi co giãn
      const bypass = e.altKey || e.ctrlKey
      const snap = calculateResizeSnap(
        resizingEl.handle,
        { left: newLeft, top: newTop, width: newWidth, height: newHeight },
        candidateRectsRef.current,
        6,
        bypass
      )

      newWidth = snap.width
      newHeight = snap.height
      newTop = snap.top
      newLeft = snap.left
      setSmartGuides(snap.guides)

      setSelectedEl((prev) => {
        if (!prev) return null
        return {
          ...prev,
          rect: {
            ...prev.rect,
            width: Math.round(newWidth),
            height: Math.round(newHeight),
            top: Math.round(newTop),
            left: Math.round(newLeft),
          },
          computedStyles: {
            ...prev.computedStyles,
            width: `${Math.round(newWidth)}px`,
            height: `${Math.round(newHeight)}px`,
          },
        }
      })

      handleApplyLiveChange(
        {
          width: `${Math.round(newWidth)}px`,
          height: `${Math.round(newHeight)}px`,
        },
        undefined,
        { skipHistory: true }
      )
    }

    const handleMouseUp = () => {
      setResizingEl(null)
      setSmartGuides([])
      const initial = resizeStartRef.current
      if (!selectedEl || !initial.startWidth) return

      const curW = parseInt(selectedEl.computedStyles.width) || selectedEl.rect.width
      const curH = parseInt(selectedEl.computedStyles.height) || selectedEl.rect.height

      if (curW !== initial.startWidth || curH !== initial.startHeight) {
        editorBuffer.pushAction({
          type: 'RESIZE',
          description: `Co giãn <${selectedEl.tagName.toLowerCase()}> (${Math.round(curW)} × ${Math.round(curH)})`,
          target: {
            tagName: selectedEl.tagName,
            id: selectedEl.id,
            className: selectedEl.className,
            domPath: selectedEl.domPath,
            uid: selectedEl.uid,
            selector: selectedEl.selector,
            textSnippet: selectedEl.textSnippet,
          },
          sourceLoc: sourceLoc
            ? {
              filePath: sourceLoc.filePath,
              fullPath: sourceLoc.fullPath,
              lineNumber: sourceLoc.lineNumber,
            }
            : undefined,
          before: {
            styles: initial.beforeStyles,
            text: initial.beforeText,
            rect: initial.beforeRect,
          },
          after: {
            styles: {
              ...selectedEl.computedStyles,
              width: `${Math.round(curW)}px`,
              height: `${Math.round(curH)}px`,
            },
            text: selectedEl.textSnippet,
            rect: { ...selectedEl.rect },
          },
          deltaStyles: {
            width: `${Math.round(curW)}px`,
            height: `${Math.round(curH)}px`,
          },
        })
      }
    }

    const toParentMouseEvent = (ev: MouseEvent): MouseEvent => {
      const iframeEl = iframeRef.current
      const iframeRect = iframeEl?.getBoundingClientRect()
      const scale = iframeEl && iframeEl.offsetWidth > 0 && iframeRect ? iframeRect.width / iframeEl.offsetWidth : 1
      return {
        clientX: iframeRect ? iframeRect.left + ev.clientX * scale : ev.clientX,
        clientY: iframeRect ? iframeRect.top + ev.clientY * scale : ev.clientY,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        ctrlKey: ev.ctrlKey,
        preventDefault: () => ev.preventDefault(),
      } as MouseEvent
    }

    const handleIframeMouseMove = (ev: MouseEvent) => handleMouseMove(toParentMouseEvent(ev))
    const handleIframeMouseUp = () => handleMouseUp()

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    const iframeWin = iframeRef.current?.contentWindow
    try {
      iframeWin?.addEventListener('mousemove', handleIframeMouseMove, true)
      iframeWin?.addEventListener('mouseup', handleIframeMouseUp, true)
    } catch { }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      try {
        iframeWin?.removeEventListener('mousemove', handleIframeMouseMove, true)
        iframeWin?.removeEventListener('mouseup', handleIframeMouseUp, true)
      } catch { }
      setSmartGuides([])
    }
  }, [resizingEl, zoom, handleApplyLiveChange, selectedEl, sourceLoc])

  // ─── KÉO DI CHUYỂN TRONG KHUNG CHA + TỰ ĐỘNG ĐỔI KHUNG KHI KÉO RA NGOÀI ───
  const lastFreeMoveRef = useRef<{ left: number; top: number; position: string } | null>(null)
  const dragModeRef = useRef<'move' | 'reparent'>('move')
  const multiMoveStartRef = useRef<{
    startX: number
    startY: number
    lastDx: number
    lastDy: number
    items: Array<{
      info: RealElementInfo
      initialLeft: number
      initialTop: number
      isAbsolute: boolean
      beforeStyles: Record<string, string>
      beforeRect: RealElementInfo['rect']
    }>
  } | null>(null)
  type DirectMovePointer = {
    clientX: number
    clientY: number
    shiftKey: boolean
    altKey: boolean
    ctrlKey: boolean
    canceled?: boolean
  }
  const isMovingElRef = useRef(false)
  const directMoveUpdateRef = useRef<(pt: DirectMovePointer) => void>(() => {})
  const directMoveEndRef = useRef<(pt: DirectMovePointer) => void>(() => {})
  const startDirectMoveRef = useRef<
    (
      startX: number,
      startY: number,
      el: RealElementInfo,
      isMulti: boolean,
      items?: RealElementInfo[],
      initialPt?: DirectMovePointer,
    ) => void
  >(() => {})

  const beginDirectMove = (
    startX: number,
    startY: number,
    targetEl: RealElementInfo,
    isMulti: boolean,
    items?: RealElementInfo[],
    initialPt?: DirectMovePointer,
  ) => {
    setHoverEl(null)
    setCanvasContextMenu(null)
    setSelectedEl(targetEl)
    selectedElRef.current = targetEl
    const targetKey = elementStateKey(targetEl)
    selectedElKeyRef.current = targetKey
    let targetBaseline = baselineByKeyRef.current.get(targetKey)
    if (!targetBaseline) {
      targetBaseline = {
        text: targetEl.textSnippet,
        styles: { ...targetEl.computedStyles },
      }
      baselineByKeyRef.current.set(targetKey, targetBaseline)
    }
    setOriginalStyles(targetBaseline)
    originalStylesRef.current = targetBaseline
    setModifiedStyles(modifiedByKeyRef.current.get(targetKey) ?? {})

    if (isMulti && items && items.length >= 2) {
      for (const item of items) {
        const k = elementStateKey(item)
        if (!baselineByKeyRef.current.has(k)) {
          baselineByKeyRef.current.set(k, {
            text: item.textSnippet,
            styles: { ...item.computedStyles },
          })
        }
      }
      setMultiSelection(items)
      multiMoveStartRef.current = {
        startX,
        startY,
        lastDx: 0,
        lastDy: 0,
        items: items.map((item) => {
          const pos = item.computedStyles?.position || ''
          return {
            info: item,
            initialLeft: parseInt(item.computedStyles?.left || '0', 10) || 0,
            initialTop: parseInt(item.computedStyles?.top || '0', 10) || 0,
            isAbsolute: pos === 'absolute' || pos === 'fixed',
            beforeStyles: { ...item.computedStyles },
            beforeRect: { ...item.rect },
          }
        }),
      }
      lastFreeMoveRef.current = null
      dragModeRef.current = 'move'
      isMovingElRef.current = true
      setIsMovingEl(true)
      if (initialPt) directMoveUpdateRef.current(initialPt)
      return
    }

    multiMoveStartRef.current = null
    setMultiSelection([])
    lastFreeMoveRef.current = null
    dragModeRef.current = 'move'
    const curLeft = parseInt(targetEl.computedStyles.left || '0', 10) || 0
    const curTop = parseInt(targetEl.computedStyles.top || '0', 10) || 0

    const parentRect = targetEl.parent?.rect || null
    const containerSize = { width: currentVp.w, height: currentVp.h }
    const baseCandidates = collectCandidateRects(null, targetEl.uid, parentRect, containerSize)
    candidateRectsRef.current = baseCandidates

    const domOldParentUid = targetEl.parent?.uid || ''
    const domOldIndex = -1
    const liveParentRect = targetEl.parent?.rect ? { ...targetEl.parent.rect } : null

    moveStartRef.current = {
      startX,
      startY,
      initialLeft: curLeft,
      initialTop: curTop,
      beforeStyles: { ...targetEl.computedStyles },
      beforeRect: { ...targetEl.rect },
      parentRect: liveParentRect,
      siblingContainerRects: targetEl.siblingContainers || [],
      beforeText: targetEl.textSnippet,
      oldParentUid: domOldParentUid,
      oldIndex: domOldIndex,
    }

    isMovingElRef.current = true
    setIsMovingEl(true)
    if (initialPt) directMoveUpdateRef.current(initialPt)

    if (targetEl.uid) {
      void requestFromIframe<{
        siblings?: RectBox[]
        domOldParentUid?: string
        domOldIndex?: number
        liveParentRect?: { top: number; left: number; width: number; height: number } | null
      }>(iframeRef.current, 'getSnapRects', { uid: targetEl.uid }, 600).then((snap) => {
        if (!snap) return
        if (snap.siblings?.length) {
          candidateRectsRef.current = [...baseCandidates, ...snap.siblings]
        }
        if (snap.domOldParentUid) moveStartRef.current.oldParentUid = snap.domOldParentUid
        if (typeof snap.domOldIndex === 'number' && snap.domOldIndex >= 0) {
          moveStartRef.current.oldIndex = snap.domOldIndex
        }
        if (snap.liveParentRect && snap.liveParentRect.width > 0 && snap.liveParentRect.height > 0) {
          moveStartRef.current.parentRect = snap.liveParentRect
        }
      })
    }
  }
  startDirectMoveRef.current = beginDirectMove

  const handleDirectMoveUpdate = (e: DirectMovePointer) => {
      if (!isMovingElRef.current) return
      const iframe = iframeRef.current
      const iframeRect = iframe?.getBoundingClientRect()
      const scale =
        iframe && iframe.offsetWidth > 0 && iframeRect
          ? iframeRect.width / iframe.offsetWidth
          : zoom / 100

      // ─── Kéo đồng thời nhiều phần tử đang bôi đen ───
      const multiMove = multiMoveStartRef.current
      if (multiMove) {
        const dx = Math.round((e.clientX - multiMove.startX) / scale)
        const dy = Math.round((e.clientY - multiMove.startY) / scale)
        multiMove.lastDx = dx
        multiMove.lastDy = dy

        const primaryUid = selectedElRef.current?.uid
        const batchStyles: Array<{ uid?: string; styles: Record<string, string> }> = []
        for (const item of multiMove.items) {
          const nextPos = item.isAbsolute ? item.beforeStyles.position : 'relative'
          const nextLeft = `${item.initialLeft + dx}px`
          const nextTop = `${item.initialTop + dy}px`
          if (item.info.uid) {
            batchStyles.push({
              uid: item.info.uid,
              styles: { position: nextPos, left: nextLeft, top: nextTop },
            })
          }
          if (primaryUid && item.info.uid === primaryUid) {
            setSelectedEl((prev) =>
              prev
                ? {
                    ...prev,
                    rect: {
                      ...item.beforeRect,
                      left: Math.round(item.beforeRect.left + dx),
                      top: Math.round(item.beforeRect.top + dy),
                    },
                    computedStyles: {
                      ...prev.computedStyles,
                      position: nextPos,
                      left: nextLeft,
                      top: nextTop,
                    },
                  }
                : null,
            )
          }
        }
        if (batchStyles.length > 0) {
          sendToIframe(iframe, 'PM_APPLY_MULTI_STYLE', { items: batchStyles })
        }
        return
      }

      const currentEl = selectedElRef.current
      if (!currentEl) return
      const dx = (e.clientX - moveStartRef.current.startX) / scale
      const dy = (e.clientY - moveStartRef.current.startY) / scale
      const pointerX = iframeRect ? (e.clientX - iframeRect.left) / scale : 0
      const pointerY = iframeRect ? (e.clientY - iframeRect.top) / scale : 0

      const curPos = currentEl.computedStyles?.position
      const isAbsolute = curPos === 'absolute' || curPos === 'fixed'
      const pRect = moveStartRef.current.parentRect
      const isOutsideParent = Boolean(
        pRect &&
          iframeRect &&
          (pointerX < pRect.left ||
            pointerX > pRect.left + pRect.width ||
            pointerY < pRect.top ||
            pointerY > pRect.top + pRect.height)
      )
      const isOverSiblingContainer = Boolean(
        iframeRect &&
          moveStartRef.current.siblingContainerRects?.some(
            (r) =>
              pointerX >= r.left &&
              pointerX <= r.left + r.width &&
              pointerY >= r.top &&
              pointerY <= r.top + r.height
          )
      )

      // Cách A (tự động): Kéo chuột ra khỏi khung cha hoặc đi vào một khung chứa anh em (vd: <nav>, <div>) → chế độ đổi khung cha
      if (e.shiftKey || (!isAbsolute && (isOutsideParent || isOverSiblingContainer))) {
        dragModeRef.current = 'reparent'
        setSmartGuides([])
        // Khôi phục vị trí tạm thời trước khi thả vào khung mới để tránh dính offset cũ
        if (lastFreeMoveRef.current) {
          lastFreeMoveRef.current = null
          const initial = moveStartRef.current
          const restorePatch = {
            position: initial.beforeStyles.position || '',
            left: initial.beforeStyles.left || '',
            top: initial.beforeStyles.top || '',
          }
          if (iframe?.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                type: 'PM_APPLY_STYLE',
                payload: {
                  target: {
                    tagName: currentEl.tagName,
                    id: currentEl.id,
                    className: currentEl.className,
                    domPath: currentEl.domPath,
                    uid: currentEl.uid,
                    selector: currentEl.selector,
                    textSnippet: currentEl.textSnippet,
                  },
                  styles: restorePatch,
                  silent: true,
                },
              },
              '*'
            )
          }
          if (initial.beforeRect) {
            setSelectedEl((prev) =>
              prev ? { ...prev, rect: { ...initial.beforeRect! }, computedStyles: { ...prev.computedStyles, ...restorePatch } } : null
            )
          }
        }

        if (iframe?.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              type: 'PM_DRAG_OVER',
              dragUid: currentEl.uid,
              x: pointerX,
              y: pointerY,
            },
            '*'
          )
        }
        return
      }

      // Kéo trong khung cha: di chuyển tự do nhưng bị giới hạn (clamp) nằm gọn trong viền khung cha + D2-07 Smart Snapping
      dragModeRef.current = 'move'
      setDropTargetHover(null)

      const beforeRect = moveStartRef.current.beforeRect
      let clampedDx = dx
      let clampedDy = dy
      if (beforeRect) {
        const proposedRect = {
          left: beforeRect.left + dx,
          top: beforeRect.top + dy,
          width: beforeRect.width,
          height: beforeRect.height,
        }
        const bypass = e.altKey || e.ctrlKey
        const snap = calculateMoveSnap(proposedRect, candidateRectsRef.current, 6, bypass)
        setSmartGuides(snap.guides)
        clampedDx = snap.left - beforeRect.left
        clampedDy = snap.top - beforeRect.top
      }
      if (pRect && beforeRect) {
        const minDx = Math.min(0, pRect.left - beforeRect.left)
        const maxDx = Math.max(0, pRect.left + pRect.width - (beforeRect.left + beforeRect.width))
        const minDy = Math.min(0, pRect.top - beforeRect.top)
        const maxDy = Math.max(0, pRect.top + pRect.height - (beforeRect.top + beforeRect.height))
        clampedDx = Math.max(minDx, Math.min(maxDx, clampedDx))
        clampedDy = Math.max(minDy, Math.min(maxDy, clampedDy))
      }

      const nextPos = isAbsolute ? curPos : 'relative'
      const nextLeft = Math.round(moveStartRef.current.initialLeft + clampedDx)
      const nextTop = Math.round(moveStartRef.current.initialTop + clampedDy)
      lastFreeMoveRef.current = { left: nextLeft, top: nextTop, position: nextPos }

      const stylesPatch = {
        position: nextPos,
        left: `${nextLeft}px`,
        top: `${nextTop}px`,
      }

      if (iframe?.contentWindow) {
        iframe.contentWindow.postMessage(
          {
            type: 'PM_APPLY_STYLE',
            payload: {
              target: {
                tagName: currentEl.tagName,
                id: currentEl.id,
                className: currentEl.className,
                domPath: currentEl.domPath,
                uid: currentEl.uid,
                selector: currentEl.selector,
                textSnippet: currentEl.textSnippet,
              },
              styles: stylesPatch,
              silent: true,
            },
          },
          '*'
        )
      }

      const curKey = elementStateKey(currentEl)
      const curPrevMod = modifiedByKeyRef.current.get(curKey) ?? {}
      setModifiedStyles(mergeModifiedStyles(curPrevMod, stylesPatch))
      setSelectedEl((prev) => {
        if (!prev) return null
        return {
          ...prev,
          rect: beforeRect
            ? {
                ...prev.rect,
                left: Math.round(beforeRect.left + clampedDx),
                top: Math.round(beforeRect.top + clampedDy),
              }
            : prev.rect,
          computedStyles: {
            ...prev.computedStyles,
            ...stylesPatch,
          },
        }
      })
  }

  const handleDirectMoveEnd = (e: DirectMovePointer) => {
      if (!isMovingElRef.current) return
      isMovingElRef.current = false
      setIsMovingEl(false)
      setSmartGuides([])
      setDropTargetHover(null)
      sendToIframe(iframeRef.current, 'PM_DIRECT_MOVE_DONE')

      // ─── Hoàn tất kéo đồng thời nhiều phần tử ───
      const multiMove = multiMoveStartRef.current
      if (multiMove) {
        multiMoveStartRef.current = null
        const { lastDx, lastDy, items } = multiMove
        if (lastDx === 0 && lastDy === 0) return

        const iframeWin = iframeRef.current?.contentWindow
        const nextMulti: RealElementInfo[] = items.map((item) => {
          const nextPos = item.isAbsolute ? item.beforeStyles.position : 'relative'
          const deltaStyles = {
            position: nextPos,
            left: `${item.initialLeft + lastDx}px`,
            top: `${item.initialTop + lastDy}px`,
          }
          iframeWin?.postMessage(
            {
              type: 'PM_APPLY_STYLE',
              payload: {
                target: item.info,
                styles: deltaStyles,
                silent: true,
              },
            },
            '*',
          )
          const updatedItem: RealElementInfo = {
            ...item.info,
            rect: {
              ...item.beforeRect,
              left: Math.round(item.beforeRect.left + lastDx),
              top: Math.round(item.beforeRect.top + lastDy),
            },
            computedStyles: {
              ...item.info.computedStyles,
              ...deltaStyles,
            },
          }

          const pushItemMove = (loc?: { filePath: string; fullPath: string; lineNumber: number }) => {
            editorBuffer.pushAction({
              type: 'MOVE',
              description: `Di chuyển nhóm <${item.info.tagName.toLowerCase()}> (${deltaStyles.left}, ${deltaStyles.top})`,
              target: {
                tagName: item.info.tagName,
                id: item.info.id,
                className: item.info.className,
                domPath: item.info.domPath,
                uid: item.info.uid,
                selector: item.info.selector,
                textSnippet: item.info.textSnippet,
              },
              sourceLoc: loc,
              before: {
                styles: item.beforeStyles,
                text: item.info.textSnippet,
                rect: item.beforeRect,
              },
              after: {
                styles: updatedItem.computedStyles,
                text: item.info.textSnippet,
                rect: updatedItem.rect,
              },
              deltaStyles,
              projectPath,
            })
          }

          if (projectPath) {
            void resolveElementSourceLoc(item.info)
              .then((loc) =>
                pushItemMove(
                  loc
                    ? { filePath: loc.filePath, fullPath: loc.fullPath, lineNumber: loc.lineNumber }
                    : undefined,
                ),
              )
              .catch(() => pushItemMove(undefined))
          } else {
            pushItemMove(undefined)
          }

          return updatedItem
        })

        setMultiSelection(nextMulti)
        showToast(`Đã di chuyển ${items.length} phần tử (${lastDx}px, ${lastDy}px)`, 'ok')
        return
      }

      const initial = moveStartRef.current
      const currentEl = selectedElRef.current
      const mode = dragModeRef.current
      dragModeRef.current = 'move'
      if (!currentEl) return

      // Nếu kéo ra ngoài khung cha (hoặc giữ Shift) khi thả chuột: thực hiện Reparent / Reorder sang khung mới
      if (!e.canceled && (e.shiftKey || mode === 'reparent')) {
        lastFreeMoveRef.current = null
        const curPos = currentEl.computedStyles?.position
        const isAbsolute = curPos === 'absolute' || curPos === 'fixed'
        const iframe = iframeRef.current
        if (iframe?.contentWindow && !isAbsolute) {
          const iframeRect = iframe.getBoundingClientRect()
          const scale = iframe.offsetWidth > 0 ? iframeRect.width / iframe.offsetWidth : zoom / 100
          const x = (e.clientX - iframeRect.left) / scale
          const y = (e.clientY - iframeRect.top) / scale
          iframe.contentWindow.postMessage(
            {
              type: 'PM_DROP_REPARENT',
              uid: currentEl.uid,
              x,
              y,
            },
            '*'
          )
        }
        return
      }

      const moved = lastFreeMoveRef.current
      lastFreeMoveRef.current = null
      if (!moved) return

      if (moved.left !== initial.initialLeft || moved.top !== initial.initialTop) {
        const deltaStyles = {
          position: moved.position,
          left: `${moved.left}px`,
          top: `${moved.top}px`,
        }
        api.inspect.applyStyle({ styles: deltaStyles }).catch(() => {})

        const pushMoveAction = (loc: { filePath: string; fullPath: string; lineNumber: number } | null) => {
          editorBuffer.pushAction({
            type: 'MOVE',
            description: `Di chuyển tự do <${currentEl.tagName.toLowerCase()}> (${moved.left}px, ${moved.top}px)`,
            target: {
              tagName: currentEl.tagName,
              id: currentEl.id,
              className: currentEl.className,
              domPath: currentEl.domPath,
              uid: currentEl.uid,
              selector: currentEl.selector,
              textSnippet: currentEl.textSnippet,
            },
            sourceLoc: loc
              ? {
                  filePath: loc.filePath,
                  fullPath: loc.fullPath,
                  lineNumber: loc.lineNumber,
                }
              : undefined,
            before: {
              styles: initial.beforeStyles,
              text: initial.beforeText,
              rect: initial.beforeRect,
            },
            after: {
              styles: {
                ...currentEl.computedStyles,
                ...deltaStyles,
              },
              text: currentEl.textSnippet,
              rect: { ...currentEl.rect },
            },
            deltaStyles,
            projectPath,
          })
        }

        const cachedLoc = sourceLocByKeyRef.current.get(elementStateKey(currentEl))
        if (cachedLoc) {
          pushMoveAction(cachedLoc)
        } else if (projectPath) {
          void resolveElementSourceLoc(currentEl)
            .then((resolved) => {
              if (resolved && selectedElKeyRef.current === elementStateKey(currentEl)) {
                setSourceLoc(resolved)
              }
              pushMoveAction(resolved)
            })
            .catch(() => pushMoveAction(null))
        } else {
          pushMoveAction(null)
        }
      }
  }
  directMoveUpdateRef.current = handleDirectMoveUpdate
  directMoveEndRef.current = handleDirectMoveEnd

  useEffect(() => {
    if (!isMovingEl) return

    const handleWindowMouseMove = (ev: MouseEvent) => {
      ev.preventDefault()
      directMoveUpdateRef.current({
        clientX: ev.clientX,
        clientY: ev.clientY,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        ctrlKey: ev.ctrlKey,
      })
    }
    const handleWindowMouseUp = (ev: MouseEvent) => {
      directMoveEndRef.current({
        clientX: ev.clientX,
        clientY: ev.clientY,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        ctrlKey: ev.ctrlKey,
      })
    }

    window.addEventListener('mousemove', handleWindowMouseMove)
    window.addEventListener('mouseup', handleWindowMouseUp)

    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove)
      window.removeEventListener('mouseup', handleWindowMouseUp)
      setSmartGuides([])
    }
  }, [isMovingEl])

  // ─── ĐẶT LẠI VỊ TRÍ PHẦN TỬ VỀ TỰ NHIÊN (RESET RELATIVE/TOP/LEFT + LƯU BUFFER) ───
  const handleResetElementPosition = () => {
    const targets = multiSelectionRef.current.length > 1 ? multiSelectionRef.current : selectedEl ? [selectedEl] : []
    if (targets.length === 0) return
    handleApplyLiveChange(
      { position: '', left: '', top: '', right: '', bottom: '' },
      undefined,
      { description: 'Đặt lại vị trí tự nhiên', actionType: 'MOVE' },
    )
    if (targets.length === 1 && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage({ type: 'PM_RESET_POSITION', uid: selectedEl?.uid }, '*')
    }
    showToast('Đã đặt lại vị trí tự nhiên trong khung cha!', 'ok')
  }

  // ─── TỰ ĐỘNG DÒ TÌM TỆP MÃ NGUỒN CHỨA PHẦN TỬ (CODE LOCATOR) ───
  useEffect(() => {
    if (!selectedEl || !projectPath) {
      setSourceLoc(null)
      return
    }

    let isMounted = true
    const reqId = ++sourceLocEpochRef.current
    const cached = sourceLocByKeyRef.current.get(elementStateKey(selectedEl))
    if (cached) {
      setSourceLoc(cached)
      setIsLocatingSource(false)
      return
    }
    setSourceLoc(null)
    setIsLocatingSource(true)

    void resolveElementSourceLoc(selectedEl)
      .then((loc) => {
        if (isMounted && sourceLocEpochRef.current === reqId) {
          setSourceLoc(loc as any)
          setIsLocatingSource(false)
        }
      })
      .catch(() => {
        if (isMounted && sourceLocEpochRef.current === reqId) setIsLocatingSource(false)
      })

    return () => {
      isMounted = false
    }
  }, [selectedEl?.uid, selectedEl?.selector, selectedEl?.occurrenceIndex, selectedEl?.domPath, selectedEl?.textSnippet, projectPath, resolveElementSourceLoc])

  // Tự động dò sẵn tệp mã nguồn cho tất cả phần tử trong vùng chọn nhiều để bấm sửa là đẩy vào buffer ngay
  useEffect(() => {
    if (!projectPath || multiSelection.length <= 1) return
    for (const item of multiSelection) {
      if (!sourceLocByKeyRef.current.has(elementStateKey(item))) {
        void resolveElementSourceLoc(item)
      }
    }
  }, [multiSelection, projectPath, resolveElementSourceLoc])

  // ─── GHI THAY ĐỔI VÀO MÃ NGUỒN THẬT TRÊN Ổ ĐĨA ───
  const handleSyncCodeToFile = async () => {
    const multiTargets = multiSelectionRef.current
    const isMultiSave = multiTargets.length > 1

    if (!sourceLoc && !isMultiSave) {
      showToast('Chưa tìm thấy tệp mã nguồn tương ứng!')
      return
    }

    setIsSyncingCode(true)
    try {
      // ─── Lưu nhiều phần tử: ghi cùng bộ style đã sửa vào từng phần tử ───
      if (isMultiSave) {
        let saved = 0
        let failed = 0
        const savedItems: RealElementInfo[] = []

        for (const item of multiTargets) {
          const isPrimary = Boolean(item.uid && item.uid === selectedEl?.uid)
          let fullPath = isPrimary ? sourceLoc?.fullPath : undefined
          let lineNumber = isPrimary ? sourceLoc?.lineNumber : undefined

          if (!fullPath) {
            try {
              const loc = await resolveElementSourceLoc(item)
              fullPath = loc?.fullPath
              lineNumber = loc?.lineNumber
            } catch { }
          }

          if (!fullPath) {
            failed += 1
            continue
          }

          try {
            const res = await api.inspect.syncCode({
              fullPath,
              // Không đổi nội dung chữ — chỉ ghi style cho từng phần tử.
              oldText: item.textSnippet,
              newText: item.textSnippet,
              styles: modifiedStyles,
              tagName: item.tagName,
              lineNumber,
              projectPath: projectPath || undefined,
              styleMode: canvasSettings.styleSync,
            })
            if (res?.success) {
              saved += 1
              savedItems.push(item)
            } else failed += 1
          } catch {
            failed += 1
          }
        }

        if (saved > 0) {
          setModifiedStyles({})
          for (const item of savedItems) {
            const itemKey = elementStateKey(item)
            baselineByKeyRef.current.set(itemKey, { text: item.textSnippet, styles: { ...item.computedStyles } })
            modifiedByKeyRef.current.delete(itemKey)
          }
          if (selectedEl && savedItems.some((it) => it.uid === selectedEl.uid)) {
            const savedBaseline = { text: selectedEl.textSnippet, styles: { ...selectedEl.computedStyles } }
            setOriginalStyles(savedBaseline)
            originalStylesRef.current = savedBaseline
          }
          showToast(
            failed > 0
              ? `Đã lưu ${saved}/${multiTargets.length} phần tử, ${failed} phần tử không tìm thấy mã nguồn.`
              : `Đã lưu thay đổi cho cả ${saved} phần tử đang chọn!`
          )
        } else {
          showToast('Không tìm thấy mã nguồn của các phần tử đang chọn.')
        }
        return
      }

      const res = await api.inspect.syncCode({
        fullPath: sourceLoc!.fullPath,
        oldText: originalStyles?.text || selectedEl?.textSnippet,
        newText: selectedEl?.textSnippet,
        styles: modifiedStyles,
        tagName: selectedEl?.tagName,
        lineNumber: sourceLoc!.lineNumber,
        projectPath: projectPath || undefined,
        styleMode: canvasSettings.styleSync,
      })

      if (res?.success) {
        if (res?.mode === 'tailwind' && res.appliedClasses?.length) {
          showToast(
            `Đã lưu vào ${sourceLoc!.filePath}: ${res.appliedClasses.length} class Tailwind, ${Object.keys(res.residualStyles || {}).length} thuộc tính giữ inline.`
          )
        } else {
          showToast(`Đã lưu inline vào ${sourceLoc!.filePath} (không chuyển được sang Tailwind).`)
        }
        setModifiedStyles({})
        if (selectedEl) {
          const savedBaseline = { text: selectedEl.textSnippet, styles: { ...selectedEl.computedStyles } }
          setOriginalStyles(savedBaseline)
          originalStylesRef.current = savedBaseline
          if (selectedElKeyRef.current) {
            baselineByKeyRef.current.set(selectedElKeyRef.current, savedBaseline)
            modifiedByKeyRef.current.delete(selectedElKeyRef.current)
          }
        }
      } else {
        showToast(`Lỗi khi lưu tệp: ${res?.error || 'Không xác định'}`)
      }
    } catch {
      showToast('Không thể lưu vào tệp mã nguồn!')
    } finally {
      setIsSyncingCode(false)
    }
  }

  // ─── D2-03: AI SIDECAR CALLBACKS (PREVIEW, UNDO, CODE SYNC) ───
  const handleAiPreview = useCallback((change: { styles?: Record<string, string>; textContent?: string }) => {
    if (!selectedEl) return
    if (!preAiStylesRef.current) {
      preAiStylesRef.current = {
        styles: { ...(selectedEl.computedStyles as unknown as Record<string, string>) },
        textSnippet: selectedEl.textSnippet,
      }
    }

    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'PM_APPLY_STYLE',
          payload: {
            target: {
              tagName: selectedEl.tagName,
              id: selectedEl.id,
              className: selectedEl.className,
              domPath: selectedEl.domPath,
              uid: selectedEl.uid,
              selector: selectedEl.selector,
              textSnippet: selectedEl.textSnippet,
            },
            styles: change.styles || {},
            textContent: change.textContent,
          },
        },
        '*'
      )
    }

    setSelectedEl((prev) => {
      if (!prev) return null
      return {
        ...prev,
        textSnippet: change.textContent ?? prev.textSnippet ?? '',
        computedStyles: {
          ...prev.computedStyles,
          ...(change.styles || {}),
        } as any,
      }
    })
  }, [selectedEl])

  const handleAiUndo = useCallback(() => {
    if (!selectedEl || !preAiStylesRef.current) return
    const backup = preAiStylesRef.current

    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'PM_APPLY_STYLE',
          payload: {
            target: {
              tagName: selectedEl.tagName,
              id: selectedEl.id,
              className: selectedEl.className,
              domPath: selectedEl.domPath,
              uid: selectedEl.uid,
              selector: selectedEl.selector,
              textSnippet: selectedEl.textSnippet,
            },
            styles: backup.styles,
            textContent: backup.textSnippet,
          },
        },
        '*'
      )
    }

    setSelectedEl((prev) => {
      if (!prev) return null
      return {
        ...prev,
        textSnippet: backup.textSnippet ?? prev.textSnippet ?? '',
        computedStyles: {
          ...prev.computedStyles,
          ...backup.styles,
        } as any,
      }
    })

    preAiStylesRef.current = null
  }, [selectedEl])

  const handleAiSyncCode = useCallback(async (change: { styles?: Record<string, string>; textContent?: string }): Promise<boolean> => {
    if (!selectedEl) {
      showToast('Không có phần tử nào đang chọn!', 'err')
      return false
    }
    if (!sourceLoc?.fullPath) {
      showToast('Chưa xác định được tệp mã nguồn tương ứng của phần tử!', 'err')
      return false
    }

    try {
      const res = await api.inspect.syncCode({
        fullPath: sourceLoc.fullPath,
        oldText: selectedEl.textSnippet,
        newText: change.textContent ?? selectedEl.textSnippet,
        styles: change.styles || {},
        tagName: selectedEl.tagName,
        lineNumber: sourceLoc.lineNumber,
        projectPath: projectPath || undefined,
      })

      if (res?.success) {
        showToast(`Đã đồng bộ code thành công vào ${sourceLoc.filePath}!`, 'ok')
        preAiStylesRef.current = null
        return true
      } else {
        showToast(`Lỗi khi lưu mã nguồn: ${res?.error || 'Không xác định'}`, 'err')
        return false
      }
    } catch (err) {
      showToast(`Không thể lưu vào tệp mã nguồn: ${(err as Error).message}`, 'err')
      return false
    }
  }, [selectedEl, sourceLoc, projectPath, showToast])

  // ─── HỘP CÔNG CỤ: CẦU NỐI DOM ↔ MÃ NGUỒN ───
  const sendToolboxMessage = useCallback(
    (type: string, payload: Record<string, unknown> = {}, timeout = 2500): Promise<any> => {
      return new Promise((resolve) => {
        const win = iframeRef.current?.contentWindow
        if (!win) {
          resolve(null)
          return
        }
        const requestId = `tb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        toolboxRequestsRef.current.set(requestId, resolve)
        try {
          win.postMessage({ type, requestId, payload, ...payload }, '*')
        } catch {
          toolboxRequestsRef.current.delete(requestId)
          resolve(null)
          return
        }
        window.setTimeout(() => {
          if (toolboxRequestsRef.current.has(requestId)) {
            toolboxRequestsRef.current.delete(requestId)
            resolve(null)
          }
        }, timeout)
      })
    },
    [],
  )

  const buildTarget = useCallback(
    (info: RealElementInfo | null, placement?: InsertPlacement) => ({
      uid: info?.uid,
      tagName: info?.tagName,
      id: info?.id,
      className: info?.className,
      textSnippet: info?.textSnippet,
      domPath: info?.domPath,
      selector: info?.selector,
      currentPath: info?.currentPath || currentRouteRef.current,
      fullPath: info?.uid && info.uid === selectedEl?.uid ? sourceLoc?.fullPath : undefined,
      lineNumber: info?.uid && info.uid === selectedEl?.uid ? sourceLoc?.lineNumber : undefined,
      placement,
    }),
    [selectedEl?.uid, sourceLoc?.fullPath, sourceLoc?.lineNumber],
  )

  // Xác định tệp nguồn đích cho thao tác chèn/dán: luôn ưu tiên tệp của trang đang mở
  // thay vì _Layout.cshtml hay tệp trang khác mà locateSource có thể bắt nhầm.
  const resolveInsertTargetFile = useCallback(
    async (info: RealElementInfo | null) => {
      const activeRoute = info?.currentPath || currentRouteRef.current || currentRoute || '/'
      const pageFile = pageFileForRoute(pages, activeRoute)
      const pageFullPath =
        projectPath && pageFile
          ? `${projectPath.replace(/[\\/]+$/, '')}/${pageFile.replace(/\\/g, '/')}`
          : undefined
      const normPath = (value?: string) => (value ? value.replace(/\\/g, '/').toLowerCase() : '')

      let resolvedFullPath: string | undefined
      let resolvedLineNumber: number | undefined

      const selectedMatchesInfo = Boolean(info?.uid && info.uid === selectedEl?.uid)
      const currentSourcePath = selectedMatchesInfo ? sourceLoc?.fullPath : undefined

      if (pageFullPath) {
        resolvedFullPath = pageFullPath
        if (
          currentSourcePath &&
          !isSharedLayoutFile(currentSourcePath) &&
          normPath(currentSourcePath) === normPath(pageFullPath)
        ) {
          resolvedLineNumber = sourceLoc?.lineNumber
        } else if (projectPath && info && api?.inspect?.locateSource) {
          try {
            const loc = await api.inspect.locateSource({
              projectPath,
              textSnippet: info.textSnippet,
              tagName: info.tagName,
              className: info.className,
              currentPath: activeRoute,
              id: info.id,
              selector: info.selector,
              domPath: info.domPath,
            })
            if (
              loc?.fullPath &&
              !isSharedLayoutFile(loc.fullPath) &&
              normPath(loc.fullPath) === normPath(pageFullPath)
            ) {
              resolvedLineNumber = loc.lineNumber
            }
          } catch { }
        }
      } else {
        const cleanRoute = activeRoute.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
        // Chỉ dùng kết quả dò tự do khi đang ở trang chủ (/); với route con chưa có trong pages,
        // để backend tự dò chính xác theo route (tránh ghi nhầm sang trang chủ hay _Layout).
        if (cleanRoute === '/') {
          if (currentSourcePath && !isSharedLayoutFile(currentSourcePath)) {
            resolvedFullPath = currentSourcePath
            resolvedLineNumber = sourceLoc?.lineNumber
          } else if (projectPath && info && api?.inspect?.locateSource) {
            try {
              const loc = await api.inspect.locateSource({
                projectPath,
                textSnippet: info.textSnippet,
                tagName: info.tagName,
                className: info.className,
                currentPath: activeRoute,
                id: info.id,
                selector: info.selector,
                domPath: info.domPath,
              })
              if (loc?.fullPath && !isSharedLayoutFile(loc.fullPath)) {
                resolvedFullPath = loc.fullPath
                resolvedLineNumber = loc.lineNumber
              }
            } catch { }
          }
        }
      }

      return { activeRoute, resolvedFullPath, resolvedLineNumber }
    },
    [projectPath, pages, currentRoute, selectedEl?.uid, sourceLoc?.fullPath, sourceLoc?.lineNumber],
  )

  const beginToolboxInsert = useCallback(
    async (item: ToolboxDragItem, target?: { targetUid?: string; placement?: InsertPlacement }) => {
      if (!projectPath) {
        showToast('Hãy mở một dự án trước khi chèn phần tử.', 'err')
        return
      }

      // Ngăn chặn các sự kiện chèn lặp lại (debounce 500ms)
      const now = Date.now()
      if (isInsertingRef.current || (now - lastInsertTimeRef.current < 500)) {
        return
      }
      isInsertingRef.current = true
      lastInsertTimeRef.current = now
      toolboxDrag.end()

      try {
        let info: RealElementInfo | null = selectedEl
        const targetUid = target?.targetUid || selectedEl?.uid || 'pm_body'
        const placement = target?.placement || (selectedEl ? 'after' : 'inside')

        if (targetUid && targetUid !== info?.uid) {
          const data = await sendToolboxMessage('PM_TOOLBOX_GET_INFO', { uid: targetUid })
          if (data?.info) info = data.info as RealElementInfo
        }

        const { activeRoute, resolvedFullPath, resolvedLineNumber } = await resolveInsertTargetFile(info)

        const targetObj = {
          ...buildTarget(info, placement),
          currentPath: activeRoute,
          fullPath: resolvedFullPath,
          lineNumber: resolvedLineNumber,
        }

        const styleTag = item.css ? `\n<style data-pm-toolbox>${item.css}</style>` : ''
        const scriptTag = item.js ? `\n<script data-pm-toolbox>${item.js}</script>` : ''
        const domHtml = `${item.html}${styleTag}${scriptTag}`

        const startEpoch = docEpochRef.current

        // 1. Chèn ngay lập tức vào Live DOM trong iframe (hiển thị lập tức tại vị trí kéo thả, không cần tải lại)
        const domData = await sendToolboxMessage('PM_TOOLBOX_INSERT', {
          html: domHtml || '',
          targetUid,
          placement,
        })
        const r = domData?.result

        // 2. Tự động ghi đồng bộ vào mã nguồn tệp tương ứng trên ổ đĩa
        let writeResult: Awaited<ReturnType<typeof api.toolbox.mutate>> | null = null
        try {
          writeResult = await api.toolbox.mutate({
            kind: 'insert',
            projectPath,
            target: targetObj,
            html: item.html,
            css: item.css,
            js: item.js,
            dryRun: false,
          })
        } catch (err) {
          console.warn('Lỗi ghi mã nguồn khi chèn công cụ:', err)
        }

        if (writeResult?.success && writeResult.fullPath) {
          // Chặn kết quả locateSource cũ (chạy trước khi tệp kịp ghi) ghi đè sourceLoc về _Layout/null
          sourceLocEpochRef.current += 1
          setSourceLoc({
            filePath: writeResult.filePath || '',
            fullPath: writeResult.fullPath,
            lineNumber: writeResult.startLine || 1,
            lineContent: '',
          })
          setIsLocatingSource(false)
        }

        // 3. Đưa vào bộ đệm hoàn tác (Ctrl+Z / Ctrl+Y)
        editorBuffer.pushAction({
          type: 'INSERT',
          description: `Chèn ${item.name}`,
          target: {
            tagName: targetObj.tagName || 'div',
            id: targetObj.id,
            className: targetObj.className,
            domPath: targetObj.domPath,
            uid: targetObj.uid,
            selector: targetObj.selector,
            textSnippet: targetObj.textSnippet,
          },
          sourceLoc: writeResult?.fullPath
            ? {
              filePath: writeResult.filePath || '',
              fullPath: writeResult.fullPath,
              lineNumber: writeResult.startLine || 1,
            }
            : (resolvedFullPath
              ? {
                filePath: writeResult?.filePath || '',
                fullPath: resolvedFullPath,
                lineNumber: resolvedLineNumber || 1,
              }
              : undefined),
          before: { styles: {} },
          after: { styles: {} },
          dom: {
            kind: 'insert',
            parentUid: r?.parentUid,
            index: r?.index,
            uids: r?.uids || [],
            html: domHtml,
          },
          fileBefore: writeResult?.oldText,
          fileAfter: writeResult?.newText,
          projectPath,
          docEpoch: startEpoch,
        })

        if (!writeResult?.success) {
          showToast(`${writeResult?.error || 'Không ghi được vào tệp nguồn'} — part chỉ mới hiện trên canvas.`, 'warn')
        } else {
          showToast(`Đã chèn “${item.name}” vào ${writeResult.filePath || 'trang'} (Ctrl+Z để hoàn tác)`, 'ok')
        }
      } finally {
        window.setTimeout(() => {
          isInsertingRef.current = false
        }, 400)
      }
    },
    [projectPath, selectedEl, buildTarget, resolveInsertTargetFile, sendToolboxMessage, showToast],
  )
  beginToolboxInsertRef.current = beginToolboxInsert

  const beginToolboxDelete = useCallback(async () => {
    if (!projectPath || !selectedEl) {
      showToast('Chọn một phần tử trên canvas trước.', 'info')
      return
    }
    const payload: ToolboxMutationPayload = {
      kind: 'delete',
      projectPath,
      target: buildTarget(selectedEl),
      dryRun: true,
    }
    try {
      const preview = await api.toolbox.mutate(payload)
      if (!preview.success) {
        showToast(preview.error || 'Không thể xoá phần tử.', 'err')
        return
      }
      setPendingMutation({
        payload,
        preview,
        title: `Xoá <${selectedEl.tagName.toLowerCase()}>`,
        subtitle: 'Phần tử sẽ bị xoá khỏi cả canvas lẫn mã nguồn. Có thể hoàn tác bằng Ctrl+Z.',
        mode: 'delete',
        targetUid: selectedEl.uid,
      })
    } catch {
      showToast('Không thể tạo bản xem trước.', 'err')
    }
  }, [projectPath, selectedEl, sourceLoc, buildTarget, showToast])

  // ─── CĂN VỊ TRÍ PHẦN TỬ, CĂN NỘI DUNG BÊN TRONG & PHÂN BỔ (CHUẨN FIGMA + NETBEANS) ───
  type AlignType = ElementAlignType
  type DistributeType = 'horizontal' | 'vertical'
  type IframeAlignMetric = ElementAlignMetric

  /**
   * Áp dụng bản vá style riêng cho từng phần tử (đơn hoặc đa chọn):
   * - cập nhật DOM bằng PM_APPLY_STYLE silent: true (không phát ngược PM_SELECT_ELEMENT),
   * - đồng bộ baselineByKeyRef & modifiedByKeyRef cho từng phần tử,
   * - đẩy vào editorBuffer kèm sourceLoc chính xác (phân biệt phần tử trùng bằng occurrenceIndex).
   */
  const applyPerItemStyles = useCallback(
    (
      updates: Array<{
        item: RealElementInfo
        styles: Record<string, string>
        description: string
        actionType: ActionType
        rectDelta?: { dx?: number; dy?: number }
      }>,
    ) => {
      if (updates.length === 0) return
      const win = iframeRef.current?.contentWindow
      const updatedByUid = new Map<string, RealElementInfo>()

      for (const upd of updates) {
        const { item, styles, description, actionType, rectDelta } = upd
        if (Object.keys(styles).length === 0) continue
        const itemKey = elementStateKey(item)

        let itemBaseline = baselineByKeyRef.current.get(itemKey)
        if (!itemBaseline) {
          itemBaseline = { text: item.textSnippet, styles: { ...item.computedStyles } }
          baselineByKeyRef.current.set(itemKey, itemBaseline)
        }
        const nextItemMod = { ...(modifiedByKeyRef.current.get(itemKey) ?? {}) }
        for (const [k, v] of Object.entries(styles)) {
          const origVal = itemBaseline.styles[k] ?? ''
          if (normalizeCssValueForCompare(v) === normalizeCssValueForCompare(origVal)) {
            delete nextItemMod[k]
          } else {
            nextItemMod[k] = v
          }
        }
        if (Object.keys(nextItemMod).length > 0) modifiedByKeyRef.current.set(itemKey, nextItemMod)
        else modifiedByKeyRef.current.delete(itemKey)

        const keepSilent = Boolean(rectDelta) || updates.length > 1 || multiSelectionRef.current.length > 1
        win?.postMessage(
          { type: 'PM_APPLY_STYLE', payload: { target: item, styles, silent: keepSilent } },
          '*',
        )

        const nextStyles = { ...item.computedStyles, ...styles }
        const nextRect = {
          ...item.rect,
          left: Math.round(item.rect.left + (rectDelta?.dx || 0)),
          top: Math.round(item.rect.top + (rectDelta?.dy || 0)),
        }
        const nextInfo: RealElementInfo = {
          ...item,
          rect: nextRect,
          computedStyles: nextStyles,
        }
        if (item.uid) updatedByUid.set(item.uid, nextInfo)

        if (activePseudoState === 'default') {
          const beforeStyles: Record<string, string> = {}
          const afterStyles: Record<string, string> = {}
          for (const k of Object.keys(styles)) {
            beforeStyles[k] = item.computedStyles?.[k] ?? ''
            afterStyles[k] = styles[k]
          }
          const pushItemAction = (
            loc?: { filePath: string; fullPath: string; lineNumber: number } | null,
          ) => {
            editorBuffer.pushAction({
              type: actionType,
              description,
              target: {
                tagName: item.tagName,
                id: item.id,
                className: item.className,
                domPath: item.domPath,
                uid: item.uid,
                selector: item.selector,
                textSnippet: item.textSnippet,
              },
              sourceLoc: loc
                ? { filePath: loc.filePath, fullPath: loc.fullPath, lineNumber: loc.lineNumber }
                : undefined,
              before: { styles: beforeStyles, text: item.textSnippet, rect: { ...item.rect } },
              after: { styles: afterStyles, text: item.textSnippet, rect: nextRect },
              deltaStyles: styles,
              projectPath,
              docEpoch: docEpochRef.current,
            })
          }

          const cachedLoc = sourceLocByKeyRef.current.get(itemKey)
          if (cachedLoc) {
            pushItemAction(cachedLoc)
          } else if (projectPath) {
            void resolveElementSourceLoc(item).then((loc) => pushItemAction(loc))
          } else {
            pushItemAction(null)
          }
        }
      }

      if (multiSelectionRef.current.length > 1) {
        const nextMulti = multiSelectionRef.current.map((it) =>
          it.uid && updatedByUid.has(it.uid) ? updatedByUid.get(it.uid)! : it,
        )
        multiSelectionRef.current = nextMulti
        setMultiSelection(nextMulti)
      }

      const curSel = selectedElRef.current
      if (curSel) {
        const curUpdated = curSel.uid ? updatedByUid.get(curSel.uid) : undefined
        if (curUpdated) {
          selectedElRef.current = curUpdated
          setSelectedEl(curUpdated)
        }
        const curKey = elementStateKey(curSel)
        setModifiedStyles(modifiedByKeyRef.current.get(curKey) ?? {})
      }
    },
    [activePseudoState, projectPath, resolveElementSourceLoc],
  )

  /** Căn NỘI DUNG BÊN TRONG (chữ và phần tử con) theo lưới 3×3 Figma & H/V NetBeans. */
  const handleContentAlign = useCallback(
    (target: { horizontal?: ContentAlignH; vertical?: ContentAlignV }) => {
      const targets =
        multiSelectionRef.current.length > 1
          ? multiSelectionRef.current
          : selectedEl
            ? [selectedEl]
            : []
      if (targets.length === 0) return

      const vText =
        target.vertical === 'top'
          ? 'Trên'
          : target.vertical === 'middle'
            ? 'Giữa dọc'
            : target.vertical === 'bottom'
              ? 'Dưới'
              : ''
      const hText =
        target.horizontal === 'left'
          ? 'Trái'
          : target.horizontal === 'center'
            ? 'Giữa ngang'
            : target.horizontal === 'right'
              ? 'Phải'
              : ''
      const label = [vText, hText].filter(Boolean).join(' – ') || 'nội dung'

      const updates = targets.map((item) => {
        const itemMod = modifiedByKeyRef.current.get(elementStateKey(item)) ?? {}
        const curDisplay = itemMod.display ?? item.computedStyles?.display ?? 'block'
        const curFlexDir = itemMod.flexDirection ?? item.computedStyles?.flexDirection ?? 'row'
        const styles = buildContentAlignStyles(
          { display: curDisplay, flexDirection: curFlexDir },
          target,
          { forceFlexForBlock: Boolean(target.vertical) || (item.childrenCount ?? 0) > 0 },
        )
        return {
          item,
          styles,
          description: `Căn nội dung (${label}) <${item.tagName.toLowerCase()}>`,
          actionType: 'STYLE' as ActionType,
        }
      })

      applyPerItemStyles(updates)
      showToast(
        targets.length > 1
          ? `Đã căn nội dung (${label}) cho ${targets.length} phần tử!`
          : `Đã căn nội dung (${label}) bên trong <${targets[0].tagName.toLowerCase()}>!`,
        'ok',
      )
    },
    [selectedEl, applyPerItemStyles, showToast],
  )

  /** Căn ngang văn bản bên trong phần tử (Trái / Giữa / Phải / Đều). */
  const handleTextAlign = useCallback(
    (align: TextAlignMode) => {
      const targets =
        multiSelectionRef.current.length > 1
          ? multiSelectionRef.current
          : selectedEl
            ? [selectedEl]
            : []
      if (targets.length === 0) return

      const label =
        align === 'left'
          ? 'trái'
          : align === 'center'
            ? 'giữa'
            : align === 'right'
              ? 'phải'
              : 'đều 2 bên'

      const updates = targets.map((item) => {
        const itemMod = modifiedByKeyRef.current.get(elementStateKey(item)) ?? {}
        const curDisplay = itemMod.display ?? item.computedStyles?.display ?? 'block'
        const curFlexDir = itemMod.flexDirection ?? item.computedStyles?.flexDirection ?? 'row'
        const styles = buildTextAlignStyles(
          { display: curDisplay, flexDirection: curFlexDir },
          align,
        )
        return {
          item,
          styles,
          description: `Căn chữ ${label} <${item.tagName.toLowerCase()}>`,
          actionType: 'STYLE' as ActionType,
        }
      })

      applyPerItemStyles(updates)
      showToast(
        targets.length > 1
          ? `Đã căn chữ ${label} cho ${targets.length} phần tử!`
          : `Đã căn chữ ${label} cho <${targets[0].tagName.toLowerCase()}>!`,
        'ok',
      )
    },
    [selectedEl, applyPerItemStyles, showToast],
  )

  const handleAlignSelection = useCallback(
    async (type: AlignType) => {
      const list = multiSelectionRef.current.length > 1 ? multiSelectionRef.current : []

      // ─── TRƯỜNG HỢP 1: Căn 1 phần tử theo vùng nội dung khung cha (tôn trọng padding cha) ───
      if (list.length < 2) {
        if (!selectedEl?.uid) return
        const metrics = await requestFromIframe<IframeAlignMetric[]>(
          iframeRef.current,
          'getAlignRects',
          { uids: [selectedEl.uid] },
          800,
        )
        const m = metrics?.[0]
        if (!m || !m.parentRect) return

        const res = computeSingleElementAlignStyles(m, type)
        handleApplyLiveChange(res.styles, undefined, {
          description: `Căn ${res.label} <${selectedEl.tagName.toLowerCase()}>`,
          actionType: res.alignedContentFallback ? 'STYLE' : 'MOVE',
        })
        showToast(
          res.alignedContentFallback
            ? `Phần tử chiếm hết khung cha — đã căn ${res.label} cho <${selectedEl.tagName.toLowerCase()}>!`
            : `Đã căn ${res.label} cho <${selectedEl.tagName.toLowerCase()}>!`,
          'ok',
        )
        return
      }

      // ─── TRƯỜNG HỢP 2: Căn nhiều phần tử theo nhau (Multi-select) ───
      const uids = list.map((item) => item.uid).filter((u): u is string => Boolean(u))
      const rawMetrics = await requestFromIframe<IframeAlignMetric[]>(
        iframeRef.current,
        'getAlignRects',
        { uids },
        800,
      )
      if (!rawMetrics || rawMetrics.length < 2) return
      const metricByUid = new Map(rawMetrics.map((m) => [m.uid, m]))

      const itemsWithDom = list
        .map((item) => {
          const m = item.uid ? metricByUid.get(item.uid) : undefined
          if (!m) return null
          return {
            info: item,
            rect: m.rect,
            curLeft: m.curLeft,
            curTop: m.curTop,
            computedPosition: m.position,
            display: m.display,
            flexDirection: m.flexDirection || 'row',
            parentContentWidth: m.parentContentWidth,
          }
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))

      if (itemsWithDom.length < 2) return

      const updates: Parameters<typeof applyPerItemStyles>[0] = []
      let label = ''

      const queueItem = (
        item: (typeof itemsWithDom)[number],
        styles: Record<string, string>,
        dx: number,
        dy: number,
        desc: string,
        isContentFallback = false,
      ) => {
        const applied: Record<string, string> = { ...styles }
        if ((dx !== 0 || dy !== 0) && item.computedPosition === 'static') {
          applied.position = 'relative'
        }
        updates.push({
          item: item.info,
          styles: applied,
          description: desc,
          actionType: isContentFallback ? 'STYLE' : 'MOVE',
          rectDelta: { dx, dy },
        })
      }

      if (type === 'left') {
        label = 'lề trái'
        const minLeft = Math.min(...itemsWithDom.map((i) => i.rect.left))
        itemsWithDom.forEach((item) => {
          const isFullWidth = item.parentContentWidth > 0 && item.rect.width >= item.parentContentWidth - 2
          const dx = isFullWidth ? 0 : minLeft - item.rect.left
          const newLeft = Math.round(item.curLeft + dx)
          const styles = isFullWidth
            ? buildContentAlignStyles({ display: item.display, flexDirection: item.flexDirection }, { horizontal: 'left' })
            : { left: `${newLeft}px` }
          queueItem(item, styles, dx, 0, `Căn lề trái <${item.info.tagName.toLowerCase()}>`, isFullWidth)
        })
      } else if (type === 'center') {
        label = 'giữa ngang'
        const minLeft = Math.min(...itemsWithDom.map((i) => i.rect.left))
        const maxRight = Math.max(...itemsWithDom.map((i) => i.rect.right))
        const targetCenter = (minLeft + maxRight) / 2
        itemsWithDom.forEach((item) => {
          const isFullWidth = item.parentContentWidth > 0 && item.rect.width >= item.parentContentWidth - 2
          const dx = isFullWidth ? 0 : targetCenter - (item.rect.left + item.rect.width / 2)
          const newLeft = Math.round(item.curLeft + dx)
          const styles = isFullWidth
            ? buildContentAlignStyles({ display: item.display, flexDirection: item.flexDirection }, { horizontal: 'center' })
            : { left: `${newLeft}px` }
          queueItem(item, styles, dx, 0, `Căn giữa ngang <${item.info.tagName.toLowerCase()}>`, isFullWidth)
        })
      } else if (type === 'right') {
        label = 'lề phải'
        const maxRight = Math.max(...itemsWithDom.map((i) => i.rect.right))
        itemsWithDom.forEach((item) => {
          const isFullWidth = item.parentContentWidth > 0 && item.rect.width >= item.parentContentWidth - 2
          const dx = isFullWidth ? 0 : maxRight - item.rect.right
          const newLeft = Math.round(item.curLeft + dx)
          const styles = isFullWidth
            ? buildContentAlignStyles({ display: item.display, flexDirection: item.flexDirection }, { horizontal: 'right' })
            : { left: `${newLeft}px` }
          queueItem(item, styles, dx, 0, `Căn lề phải <${item.info.tagName.toLowerCase()}>`, isFullWidth)
        })
      } else if (type === 'top') {
        label = 'lề trên'
        const minTop = Math.min(...itemsWithDom.map((i) => i.rect.top))
        itemsWithDom.forEach((item) => {
          const dy = minTop - item.rect.top
          const newTop = Math.round(item.curTop + dy)
          queueItem(item, { top: `${newTop}px` }, 0, dy, `Căn lề trên <${item.info.tagName.toLowerCase()}>`)
        })
      } else if (type === 'middle') {
        label = 'giữa dọc'
        const minTop = Math.min(...itemsWithDom.map((i) => i.rect.top))
        const maxBottom = Math.max(...itemsWithDom.map((i) => i.rect.bottom))
        const targetMiddle = (minTop + maxBottom) / 2
        itemsWithDom.forEach((item) => {
          const dy = targetMiddle - (item.rect.top + item.rect.height / 2)
          const newTop = Math.round(item.curTop + dy)
          queueItem(item, { top: `${newTop}px` }, 0, dy, `Căn giữa dọc <${item.info.tagName.toLowerCase()}>`)
        })
      } else if (type === 'bottom') {
        label = 'lề dưới'
        const maxBottom = Math.max(...itemsWithDom.map((i) => i.rect.bottom))
        itemsWithDom.forEach((item) => {
          const dy = maxBottom - item.rect.bottom
          const newTop = Math.round(item.curTop + dy)
          queueItem(item, { top: `${newTop}px` }, 0, dy, `Căn lề dưới <${item.info.tagName.toLowerCase()}>`)
        })
      }

      applyPerItemStyles(updates)
      showToast(`Đã căn ${label} cho ${itemsWithDom.length} phần tử!`, 'ok')
    },
    [selectedEl, handleApplyLiveChange, applyPerItemStyles, showToast]
  )

  const handleDistributeSelection = useCallback(
    async (type: DistributeType) => {
      const list = multiSelectionRef.current.length > 1 ? multiSelectionRef.current : []
      if (list.length < 3) {
        showToast('Cần chọn từ 3 phần tử trở lên để phân bổ khoảng cách đều.', 'info')
        return
      }

      const uids = list.map((item) => item.uid).filter((u): u is string => Boolean(u))
      const rawMetrics = await requestFromIframe<IframeAlignMetric[]>(
        iframeRef.current,
        'getAlignRects',
        { uids },
        800,
      )
      if (!rawMetrics || rawMetrics.length < 3) {
        showToast('Cần ít nhất 3 phần tử để phân bổ khoảng cách đều.', 'info')
        return
      }
      const metricByUid = new Map(rawMetrics.map((m) => [m.uid, m]))

      const itemsWithDom = list
        .map((item) => {
          const m = item.uid ? metricByUid.get(item.uid) : undefined
          if (!m) return null
          return {
            info: item,
            rect: m.rect,
            curLeft: m.curLeft,
            curTop: m.curTop,
            computedPosition: m.position,
          }
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))

      if (itemsWithDom.length < 3) {
        showToast('Cần ít nhất 3 phần tử để phân bổ khoảng cách đều.', 'info')
        return
      }

      const updates: Parameters<typeof applyPerItemStyles>[0] = []

      if (type === 'horizontal') {
        const sorted = [...itemsWithDom].sort((a, b) => a.rect.left - b.rect.left)
        const first = sorted[0]
        const last = sorted[sorted.length - 1]

        const totalSpan = last.rect.left - first.rect.right
        const midWidths = sorted.slice(1, -1).reduce((sum, item) => sum + item.rect.width, 0)
        const totalGapSpace = totalSpan - midWidths
        const gap = totalGapSpace / (sorted.length - 1)

        let prevEdge = first.rect.right
        sorted.slice(1, -1).forEach((item) => {
          const targetLeft = prevEdge + gap
          const dx = targetLeft - item.rect.left
          const newLeft = Math.round(item.curLeft + dx)
          const styles: Record<string, string> =
            item.computedPosition === 'static'
              ? { position: 'relative', left: `${newLeft}px` }
              : { left: `${newLeft}px` }

          updates.push({
            item: item.info,
            styles,
            description: `Phân bổ khoảng cách ngang <${item.info.tagName.toLowerCase()}>`,
            actionType: 'MOVE',
            rectDelta: { dx },
          })

          prevEdge = targetLeft + item.rect.width
        })

        applyPerItemStyles(updates)
        showToast(`Đã phân bổ khoảng cách ngang đều nhau (${Math.round(gap)}px) cho ${sorted.length} phần tử!`, 'ok')
      } else {
        const sorted = [...itemsWithDom].sort((a, b) => a.rect.top - b.rect.top)
        const first = sorted[0]
        const last = sorted[sorted.length - 1]

        const totalSpan = last.rect.top - first.rect.bottom
        const midHeights = sorted.slice(1, -1).reduce((sum, item) => sum + item.rect.height, 0)
        const totalGapSpace = totalSpan - midHeights
        const gap = totalGapSpace / (sorted.length - 1)

        let prevEdge = first.rect.bottom
        sorted.slice(1, -1).forEach((item) => {
          const targetTop = prevEdge + gap
          const dy = targetTop - item.rect.top
          const newTop = Math.round(item.curTop + dy)
          const styles: Record<string, string> =
            item.computedPosition === 'static'
              ? { position: 'relative', top: `${newTop}px` }
              : { top: `${newTop}px` }

          updates.push({
            item: item.info,
            styles,
            description: `Phân bổ khoảng cách dọc <${item.info.tagName.toLowerCase()}>`,
            actionType: 'MOVE',
            rectDelta: { dy },
          })

          prevEdge = targetTop + item.rect.height
        })

        applyPerItemStyles(updates)
        showToast(`Đã phân bổ khoảng cách dọc đều nhau (${Math.round(gap)}px) cho ${sorted.length} phần tử!`, 'ok')
      }
    },
    [applyPerItemStyles, showToast]
  )

  // ─── SAO CHÉP / DÁN PHẦN TỬ (HOẠT ĐỘNG XUYÊN TRANG) ───
  const copySelection = useCallback(() => {
    const list = multiSelection.length > 0 ? multiSelection : selectedEl ? [selectedEl] : []
    if (list.length === 0) {
      showToast('Hãy chọn ít nhất một phần tử trên canvas trước khi sao chép.', 'info')
      return
    }

    const parts: string[] = []
    for (const info of list) {
      const html = (info.outerHTML || '')
        // Bỏ các thuộc tính đánh dấu nội bộ để bản sao sạch khi dán sang trang khác
        .replace(/\sdata-pm-(?:uid|multi)(?:="[^"]*")?/g, '')
        .trim()
      if (html) parts.push(html)
    }
    if (parts.length === 0) {
      showToast('Không lấy được mã HTML của phần tử đã chọn.', 'warn')
      return
    }

    const html = parts.join('\n')
    elementClipboard.set({
      html,
      count: parts.length,
      sourceRoute: currentRouteRef.current,
      tags: list.map((info) => info.tagName),
    })
    // Đồng thời đưa vào clipboard hệ thống để có thể dán ra ngoài ứng dụng
    try {
      Promise.resolve(navigator.clipboard?.writeText(html)).catch(() => { })
    } catch {
      /* Clipboard hệ thống có thể bị từ chối quyền — bỏ qua */
    }
    showToast(
      `Đã sao chép ${parts.length} phần tử. Chuyển sang trang khác rồi nhấn Ctrl+V để dán.`,
      'ok',
      'Ctrl+C',
    )
  }, [multiSelection, selectedEl, showToast])

  const pasteSelection = useCallback(async () => {
    const clip = elementClipboard.get()
    if (!clip || !clip.html.trim()) {
      showToast('Bộ nhớ tạm đang trống — hãy chọn phần tử và nhấn Ctrl+C trước.', 'info')
      return
    }
    if (isInsertingRef.current) return
    if (!iframeRef.current?.contentWindow) {
      showToast('Canvas chưa sẵn sàng để dán. Hãy chờ trang tải xong.', 'warn')
      return
    }

    isInsertingRef.current = true
    const now = Date.now()
    lastInsertTimeRef.current = now
    try {
      const info = selectedEl
      const placement: InsertPlacement = info ? 'after' : 'inside'
      const domTargetUid = info?.uid || 'pm_body'
      const domHtml = clip.html

      const { activeRoute, resolvedFullPath, resolvedLineNumber } = await resolveInsertTargetFile(info)

      const targetObj = {
        ...buildTarget(info, placement),
        currentPath: activeRoute,
        fullPath: resolvedFullPath,
        lineNumber: resolvedLineNumber,
      }

      const startEpoch = docEpochRef.current

      // 1. Chèn vào DOM thật trong iframe TRƯỚC khi ghi tệp. Nếu ghi tệp trước,
      //    dev server có thể hot-reload và render sẵn phần tử mới, khiến lần chèn
      //    thủ công ngay sau đó tạo ra bản sao trùng lặp.
      const domData = await sendToolboxMessage('PM_TOOLBOX_INSERT', {
        html: domHtml,
        targetUid: domTargetUid,
        placement,
      })
      const r = domData?.result
      if (!r) {
        showToast('Không dán được phần tử vào canvas.', 'err')
        return
      }

      // 2. Ghi vào mã nguồn của trang hiện tại (một lần ghi duy nhất)
      let writeResult: Awaited<ReturnType<typeof api.toolbox.mutate>> | null = null
      if (projectPath) {
        try {
          writeResult = await api.toolbox.mutate({
            kind: 'insert',
            projectPath,
            target: targetObj,
            html: domHtml,
            dryRun: false,
          })
        } catch (err) {
          console.warn('Lỗi ghi mã nguồn khi dán phần tử:', err)
        }
      }

      if (writeResult?.success && writeResult.fullPath) {
        sourceLocEpochRef.current += 1
        setSourceLoc({
          filePath: writeResult.filePath || '',
          fullPath: writeResult.fullPath,
          lineNumber: writeResult.startLine || 1,
          lineContent: '',
        })
        setIsLocatingSource(false)
      }

      // 3. Đưa vào bộ đệm hoàn tác (Ctrl+Z / Ctrl+Y)
      editorBuffer.pushAction({
        type: 'INSERT',
        description: clip.count > 1 ? `Dán ${clip.count} phần tử` : 'Dán phần tử',
        target: {
          tagName: targetObj.tagName || 'div',
          id: targetObj.id,
          className: targetObj.className,
          domPath: targetObj.domPath,
          uid: targetObj.uid,
          selector: targetObj.selector,
          textSnippet: targetObj.textSnippet,
        },
        sourceLoc: writeResult?.fullPath
          ? {
            filePath: writeResult.filePath || '',
            fullPath: writeResult.fullPath,
            lineNumber: writeResult.startLine || 1,
          }
          : resolvedFullPath
            ? {
              filePath: '',
              fullPath: resolvedFullPath,
              lineNumber: resolvedLineNumber || 1,
            }
            : undefined,
        before: { styles: {} },
        after: { styles: {} },
        dom: {
          kind: 'insert',
          parentUid: r.parentUid,
          index: r.index,
          uids: r.uids || [],
          html: domHtml,
        },
        fileBefore: writeResult?.oldText,
        fileAfter: writeResult?.newText,
        projectPath,
        docEpoch: startEpoch,
      })

      if (r.uids?.[0]) {
        iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SELECT_BY_UID', uid: r.uids[0] }, '*')
      }
      setMultiSelection([])

      if (projectPath && !writeResult?.success) {
        showToast(writeResult?.error || 'Không ghi được mã nguồn, chỉ dán trên canvas.', 'warn')
      } else {
        const crossPage = Boolean(clip.sourceRoute && clip.sourceRoute !== currentRouteRef.current)
        const targetLabel = writeResult?.filePath ? ` vào ${writeResult.filePath}` : crossPage ? ' sang trang này' : ''
        showToast(
          `Đã dán ${clip.count} phần tử${targetLabel} (Ctrl+Z để hoàn tác).`,
          'ok',
          'Ctrl+V',
        )
      }
    } finally {
      window.setTimeout(() => {
        isInsertingRef.current = false
      }, 400)
    }
  }, [
    projectPath,
    selectedEl,
    buildTarget,
    resolveInsertTargetFile,
    sendToolboxMessage,
    showToast,
  ])

  // ─── XOÁ NHIỀU PHẦN TỬ ĐANG CHỌN (MỘT LẦN HOÀN TÁC) ───
  const beginDeleteSelection = useCallback(async () => {
    const list = multiSelection.length > 0 ? multiSelection : selectedEl ? [selectedEl] : []
    if (list.length === 0) {
      showToast('Chọn một hoặc nhiều phần tử trên canvas trước.', 'info')
      return
    }
    // Một phần tử + có dự án: giữ nguyên luồng xem diff & xác nhận như cũ
    if (list.length === 1 && selectedEl && list[0].uid === selectedEl.uid && projectPath) {
      void beginToolboxDelete()
      return
    }
    if (pendingMutation) return
    if (mutationBusy) return

    // Epoch tại thời điểm bắt đầu: các dom record bên dưới thuộc về tài liệu này.
    const startEpoch = docEpochRef.current

    setMutationBusy(true)
    const domRecords: Array<{ parentUid: string; index: number; html: string; uid: string }> = []
    const fileEdits = new Map<
      string,
      { filePath?: string; fullPath: string; lineNumber?: number; before: string; after: string }
    >()
    let sourceFailures = 0

    try {
      // 1) Xoá DOM TRƯỚC khi ghi tệp. Nếu ghi tệp trước, dev server có thể
      //    hot-reload iframe giữa chừng và làm mất data-pm-uid của các bước sau.
      //    Thứ tự ngược tài liệu giúp index chèn lại khi Undo luôn ổn định.
      for (let i = list.length - 1; i >= 0; i--) {
        const info = list[i]
        if (!info.uid) continue
        const data = await sendToolboxMessage('PM_TOOLBOX_DELETE', { uid: info.uid })
        const result = data?.result
        if (result) {
          domRecords.push({
            parentUid: result.parentUid,
            index: result.index,
            html: result.html,
            uid: info.uid,
          })
        }
      }

      // 2) Dò tệp nguồn cho từng phần tử rồi gom theo tệp. Mỗi tệp chỉ bị ghi
      //    MỘT lần bằng delete-batch để tránh hot-reload giữa các lần xoá.
      if (projectPath) {
        const groups = new Map<string, ElementMutationTarget[]>()
        for (const info of list) {
          let fullPath: string | undefined
          let lineNumber: number | undefined
          if (api?.inspect?.locateSource) {
            try {
              const loc = await api.inspect.locateSource({
                projectPath,
                textSnippet: info.textSnippet,
                tagName: info.tagName,
                className: info.className,
                currentPath: info.currentPath || currentRouteRef.current,
                id: info.id,
                selector: info.selector,
                domPath: info.domPath,
              })
              if (loc?.fullPath) {
                fullPath = loc.fullPath
                lineNumber = loc.lineNumber
              }
            } catch {
              /* dò thất bại — tính vào sourceFailures bên dưới */
            }
          }
          if (!fullPath) {
            sourceFailures++
            continue
          }
          const target: ElementMutationTarget = {
            uid: info.uid,
            tagName: info.tagName,
            id: info.id,
            className: info.className,
            textSnippet: info.textSnippet,
            domPath: info.domPath,
            selector: info.selector,
            currentPath: info.currentPath || currentRouteRef.current,
            fullPath,
            lineNumber,
          }
          const group = groups.get(fullPath) || []
          group.push(target)
          groups.set(fullPath, group)
        }

        for (const [fullPath, targets] of groups) {
          try {
            const res = await api.toolbox.mutate({
              kind: 'delete-batch',
              projectPath,
              targets,
              dryRun: false,
            })
            if (res.success && typeof res.oldText === 'string' && typeof res.newText === 'string') {
              fileEdits.set(res.fullPath || fullPath, {
                filePath: res.filePath,
                fullPath: res.fullPath || fullPath,
                lineNumber: res.startLine,
                before: res.oldText,
                after: res.newText,
              })
              const matched = res.matchedCount ?? targets.length
              sourceFailures += Math.max(0, targets.length - matched)
            } else {
              sourceFailures += targets.length
            }
          } catch {
            sourceFailures += targets.length
          }
        }
      }

      if (domRecords.length > 0 || fileEdits.size > 0) {
        domRecords.sort((a, b) => a.index - b.index)
        const editList = Array.from(fileEdits.values())
        const firstEdit = editList[0]
        const first = list[0]
        editorBuffer.pushAction({
          type: 'DELETE',
          description: `Xoá ${domRecords.length || list.length} phần tử`,
          target: {
            tagName: first.tagName,
            id: first.id,
            className: first.className,
            domPath: first.domPath,
            uid: first.uid,
            selector: first.selector,
            textSnippet: first.textSnippet,
          },
          sourceLoc: firstEdit
            ? {
              filePath: firstEdit.filePath || '',
              fullPath: firstEdit.fullPath,
              lineNumber: firstEdit.lineNumber || 1,
            }
            : undefined,
          before: { styles: {} },
          after: { styles: {} },
          dom: {
            kind: 'delete-batch',
            uids: domRecords.map((record) => record.uid).filter(Boolean),
            records: domRecords,
          },
          fileEdits: editList,
          projectPath,
          docEpoch: startEpoch,
        })
      }

      setMultiSelection([])
      setSelectedEl(null)
      iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')

      if (domRecords.length === 0 && fileEdits.size === 0) {
        showToast('Không xoá được phần tử nào trên canvas.', 'err')
      } else if (!projectPath) {
        showToast(`Đã xoá ${domRecords.length} phần tử trên canvas (chưa gắn dự án nên không ghi mã nguồn).`, 'warn')
      } else if (sourceFailures > 0) {
        showToast(
          `Đã xoá ${domRecords.length} phần tử trên canvas; ${sourceFailures} phần tử chưa dò được mã nguồn.`,
          'warn',
        )
      } else {
        showToast(`Đã xoá ${domRecords.length} phần tử khỏi trang và mã nguồn (Ctrl+Z để hoàn tác).`, 'ok')
      }
    } finally {
      setMutationBusy(false)
    }
  }, [
    multiSelection,
    selectedEl,
    projectPath,
    pendingMutation,
    mutationBusy,
    sendToolboxMessage,
    showToast,
    beginToolboxDelete,
  ])

  const selectElementByUid = useCallback((uid: string) => {
    if (!uid) return
    iframeRef.current?.contentWindow?.postMessage({ type: 'PM_SELECT_BY_UID', uid }, '*')
  }, [])

  const hoverElementByUid = useCallback((uid: string | null) => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'PM_HOVER_BY_UID', uid: uid || '' }, '*')
    if (!uid) setHoverEl(null)
  }, [])

  const selectParentElement = useCallback(
    (info?: RealElementInfo | null) => {
      const target = info ?? selectedElRef.current
      if (!target?.parent?.uid) {
        showToast('Phần tử này đã nằm ở cấp cao nhất.', 'info')
        return
      }
      selectElementByUid(target.parent.uid)
    },
    [selectElementByUid, showToast],
  )

  const jumpToElementSource = useCallback(
    async (info?: RealElementInfo | null) => {
      const target = info ?? selectedElRef.current
      if (!target || !projectPath || !onOpenRelatedSources || !api?.inspect?.locateRelatedSources) {
        showToast('Chưa thể mở mã nguồn cho phần tử này.', 'warn')
        return
      }
      try {
        const items = await api.inspect.locateRelatedSources({
          projectPath,
          textSnippet: target.textSnippet,
          tagName: target.tagName,
          className: target.className,
          currentPath: target.currentPath || currentRouteRef.current,
          id: target.id,
          selector: target.selector,
          domPath: target.domPath,
          outerHTML: target.outerHTML,
          occurrenceIndex: target.occurrenceIndex,
        })
        const list = Array.isArray(items) ? items : []
        if (list.length === 0) {
          showToast('Không tìm thấy tệp mã nguồn khớp phần tử này.', 'warn')
          return
        }
        const best = list.find((it) => it.kind === 'html') || list[0]
        onOpenRelatedSources([best])
      } catch {
        showToast('Không thể dò mã nguồn của phần tử này.', 'err')
      }
    },
    [projectPath, onOpenRelatedSources, showToast],
  )

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (dx === 0 && dy === 0) return
      const targets =
        multiSelectionRef.current.length > 1
          ? multiSelectionRef.current
          : selectedElRef.current
            ? [selectedElRef.current]
            : []
      if (targets.length === 0) return
      const updates = targets.map((item) => {
        const { styles } = computeNudgeUpdate(
          item.computedStyles?.left,
          item.computedStyles?.top,
          item.computedStyles?.position,
          dx,
          dy,
        )
        return {
          item,
          styles,
          description: `Dịch chuyển <${item.tagName.toLowerCase()}> (${dx >= 0 ? `+${dx}` : dx}, ${dy >= 0 ? `+${dy}` : dy}px)`,
          actionType: 'MOVE' as ActionType,
          rectDelta: { dx, dy },
        }
      })
      applyPerItemStyles(updates)
    },
    [applyPerItemStyles],
  )

  const copyElementStyles = useCallback(
    (info?: RealElementInfo | null) => {
      const target = info ?? selectedElRef.current
      if (!target) return
      const itemKey = elementStateKey(target)
      const styles = extractCopyableStyles(target.computedStyles, modifiedByKeyRef.current.get(itemKey))
      const count = Object.keys(styles).length
      if (count === 0) {
        showToast('Phần tử này không có thuộc tính giao diện nổi bật để sao chép.', 'info')
        return
      }
      const sourceLabel = formatAncestorLabel(target.tagName, target.id, target.className)
      styleClipboard.set({ styles, sourceLabel })
      setStyleClipTick((t) => t + 1)
      showToast(`Đã sao chép ${count} thuộc tính Style từ <${sourceLabel}>.`, 'ok', 'Ctrl+Alt+C')
    },
    [showToast],
  )

  const pasteElementStyles = useCallback(() => {
    const clip = styleClipboard.get()
    if (!clip || Object.keys(clip.styles).length === 0) {
      showToast('Chưa có Style nào được sao chép.', 'info')
      return
    }
    const targets =
      multiSelectionRef.current.length > 1
        ? multiSelectionRef.current
        : selectedElRef.current
          ? [selectedElRef.current]
          : []
    if (targets.length === 0) return
    const updates = targets.map((item) => ({
      item,
      styles: { ...clip.styles },
      description: `Dán Style từ <${clip.sourceLabel}> sang <${item.tagName.toLowerCase()}>`,
      actionType: 'STYLE' as ActionType,
    }))
    applyPerItemStyles(updates)
    showToast(
      targets.length > 1
        ? `Đã dán Style từ <${clip.sourceLabel}> cho ${targets.length} phần tử.`
        : `Đã dán Style từ <${clip.sourceLabel}> (Ctrl+Z để hoàn tác).`,
      'ok',
      'Ctrl+Alt+V',
    )
  }, [applyPerItemStyles, showToast])

  const copyElementCss = useCallback(
    async (info?: RealElementInfo | null) => {
      const target = info ?? selectedElRef.current
      if (!target) return
      const itemKey = elementStateKey(target)
      const styles = extractCopyableStyles(target.computedStyles, modifiedByKeyRef.current.get(itemKey))
      const cleanSelector = target.id?.trim()
        ? `#${target.id.trim()}`
        : target.className?.trim()
          ? `.${target.className.trim().split(/\s+/).filter(Boolean).join('.')}`
          : target.selector || target.tagName.toLowerCase()
      const cssBlock = formatElementCssBlock(cleanSelector, styles)
      try {
        await navigator.clipboard.writeText(cssBlock)
        showToast(`Đã sao chép CSS (${Object.keys(styles).length} thuộc tính).`, 'ok')
      } catch {
        showToast('Không thể sao chép CSS vào bộ nhớ tạm.', 'err')
      }
    },
    [showToast],
  )

  const hideElementsTemporarily = useCallback(
    (items: RealElementInfo[]) => {
      const uids = items.map((it) => it.uid).filter((u): u is string => Boolean(u))
      if (uids.length === 0 || !iframeRef.current?.contentWindow) return
      iframeRef.current.contentWindow.postMessage({ type: 'PM_SET_HIDDEN', uids, hidden: true }, '*')
      setSelectedEl(null)
      setMultiSelection([])
      setHoverEl(null)
      showToast(
        uids.length > 1
          ? `Đã ẩn tạm ${uids.length} phần tử (không sửa mã nguồn).`
          : 'Đã ẩn tạm phần tử (chỉ trên xem trước, không sửa mã nguồn).',
        'info',
      )
    },
    [showToast],
  )

  const unhideAllElements = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'PM_UNHIDE_ALL' }, '*')
    setHiddenElements([])
    showToast('Đã hiện lại tất cả phần tử đã ẩn tạm.', 'ok')
  }, [showToast])

  const dispatchPendingLocate = useCallback(() => {
    const req = pendingLocateRef.current
    if (!req) return
    if (req.seq === lastHandledLocateSeqRef.current) {
      pendingLocateRef.current = null
      return
    }
    setIsInspectMode(true)
    const sendOnce = () => {
      const current = pendingLocateRef.current
      if (!current || current.seq !== req.seq) return
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'PM_LOCATE_ELEMENT', seq: req.seq, hint: req.hint },
        '*',
      )
    }
    clearLocateTimers()
    sendOnce()
    // Thử lại nhẹ phòng trường hợp iframe vừa mount và script inspector đang được tiêm vào DOM
    locateTimersRef.current.push(
      window.setTimeout(sendOnce, 300),
      window.setTimeout(sendOnce, 850),
      window.setTimeout(() => {
        if (pendingLocateRef.current?.seq !== req.seq) return
        if (!runningRef.current && !urlRef.current) {
          lastHandledLocateSeqRef.current = req.seq
          pendingLocateRef.current = null
          showToast('Chưa có bản xem trước để định vị phần tử. Hãy bấm Chạy dự án (F5).', 'warn')
          onLocateInCanvasHandledRef.current?.()
        }
      }, 1500),
    )
  }, [clearLocateTimers, showToast])

  useEffect(() => {
    if (!pendingLocateInCanvas) return
    if (pendingLocateInCanvas.seq === lastHandledLocateSeqRef.current) return
    pendingLocateRef.current = pendingLocateInCanvas
    dispatchPendingLocate()
  }, [pendingLocateInCanvas, dispatchPendingLocate])

  useEffect(() => clearLocateTimers, [clearLocateTimers])

  canvasActionsRef.current = {
    copy: copySelection,
    paste: pasteSelection,
    copyStyle: () => copyElementStyles(),
    pasteStyle: pasteElementStyles,
    nudge: nudgeSelection,
    jumpToSource: (info) => void jumpToElementSource(info),
    dispatchPendingLocate,
    deleteSelection: beginDeleteSelection,
  }

  const beginToolboxWrap = useCallback(
    async (targetInfo?: RealElementInfo | null) => {
      const targetEl = targetInfo ?? selectedEl
      if (!projectPath || !targetEl) {
        showToast('Chọn một phần tử trên canvas trước.', 'info')
        return
      }
      const payload: ToolboxMutationPayload = {
        kind: 'wrap',
        projectPath,
        target: buildTarget(targetEl),
        tagName: 'div',
        dryRun: true,
      }
      try {
        const preview = await api.toolbox.mutate(payload)
        if (!preview.success) {
          showToast(preview.error || 'Không thể bọc phần tử trong <div>.', 'err')
          return
        }
        setPendingMutation({
          payload,
          preview,
          title: `Bọc <${targetEl.tagName.toLowerCase()}> trong <div>`,
          subtitle: 'Phần tử đang chọn sẽ được đặt bên trong một thẻ <div> mới (có sao lưu & Ctrl+Z để tháo bọc).',
          mode: 'wrap',
          targetUid: targetEl.uid,
        })
      } catch {
        showToast('Không thể tạo bản xem trước.', 'err')
      }
    },
    [projectPath, selectedEl, buildTarget, showToast],
  )

  const beginToolboxDuplicate = useCallback(async () => {
    if (!projectPath || !selectedEl) {
      showToast('Chọn một phần tử trên canvas trước.', 'info')
      return
    }
    const payload: ToolboxMutationPayload = {
      kind: 'duplicate',
      projectPath,
      target: buildTarget(selectedEl),
      dryRun: true,
    }
    try {
      const preview = await api.toolbox.mutate(payload)
      if (!preview.success) {
        showToast(preview.error || 'Không thể nhân bản phần tử.', 'err')
        return
      }
      setPendingMutation({
        payload,
        preview,
        title: `Nhân bản <${selectedEl.tagName.toLowerCase()}>`,
        subtitle: 'Một bản sao sẽ được thêm ngay sau phần tử đang chọn.',
        mode: 'duplicate',
        targetUid: selectedEl.uid,
      })
    } catch {
      showToast('Không thể tạo bản xem trước.', 'err')
    }
  }, [projectPath, selectedEl, sourceLoc, buildTarget, showToast])

  const beginToolboxAttributes = useCallback(async () => {
    if (!projectPath || !selectedEl) {
      showToast('Chọn một phần tử trên canvas trước.', 'info')
      return
    }

    const attributes: Record<string, string | null> = {}
    const before: Record<string, string | null> = {}
    const after: Record<string, string | null> = {}

    const nextId = attrsDraft.id.trim()
    const nextClass = attrsDraft.className.trim()
    if (nextId !== (selectedEl.id || '')) {
      attributes.id = nextId || null
      before.id = selectedEl.id || null
      after.id = nextId || null
    }
    if (nextClass !== (selectedEl.className || '')) {
      attributes.class = nextClass || null
      before.class = selectedEl.className || null
      after.class = nextClass || null
    }

    const textChanged = Boolean(selectedEl.isLeaf) && attrsDraft.text !== selectedEl.textSnippet
    if (Object.keys(attributes).length === 0 && !textChanged) {
      showToast('Chưa có thay đổi thuộc tính nào.', 'info')
      return
    }

    const payload: ToolboxMutationPayload = {
      kind: 'attributes',
      projectPath,
      target: buildTarget(selectedEl),
      attributes,
      text: textChanged ? attrsDraft.text : undefined,
      dryRun: true,
    }

    try {
      const preview = await api.toolbox.mutate(payload)
      if (!preview.success) {
        showToast(preview.error || 'Không thể sửa thuộc tính.', 'err')
        return
      }
      setPendingMutation({
        payload,
        preview,
        title: `Sửa thuộc tính <${selectedEl.tagName.toLowerCase()}>`,
        subtitle: 'Chỉ các thuộc tính thay đổi mới được ghi vào mã nguồn.',
        mode: 'attributes',
        targetUid: selectedEl.uid,
        attrsBefore: before,
        attrsAfter: after,
        textBefore: selectedEl.textSnippet,
        textAfter: textChanged ? attrsDraft.text : undefined,
      })
    } catch {
      showToast('Không thể tạo bản xem trước.', 'err')
    }
  }, [projectPath, selectedEl, sourceLoc, attrsDraft, buildTarget, showToast])

  const applyPendingMutation = useCallback(async (customBlock?: string) => {
    if (!pendingMutation) return
    setMutationBusy(true)
    const startEpoch = docEpochRef.current
    try {
      const {
        payload,
        mode,
        domHtml,
        targetUid,
        placement,
        attrsBefore,
        attrsAfter,
        textBefore,
        textAfter,
        preview,
      } = pendingMutation

      let result: MutationPreview
      // Nếu người dùng chọn lọc từng hunk và customBlock khác với newBlock dự tính:
      if (customBlock && preview?.fullPath && preview?.oldBlock && customBlock !== preview.newBlock) {
        if (customBlock === preview.oldBlock) {
          showToast('Đã bỏ qua tất cả đoạn thay đổi (giữ nguyên mã nguồn).', 'info')
          setPendingMutation(null)
          setMutationBusy(false)
          return
        }

        const fileRes = await api.fs.read(preview.fullPath)
        if (fileRes && typeof fileRes.text === 'string' && fileRes.text.includes(preview.oldBlock)) {
          const updatedFullText = fileRes.text.replace(preview.oldBlock, customBlock)
          const writeRes = await api.toolbox.writeFile({
            projectPath: payload.projectPath,
            fullPath: preview.fullPath,
            text: updatedFullText,
            backup: true,
          })
          if (!writeRes.success) {
            showToast(writeRes.error || 'Không ghi được mã nguồn.', 'err')
            setMutationBusy(false)
            return
          }
          result = {
            success: true,
            fullPath: preview.fullPath,
            filePath: preview.filePath,
            startLine: preview.startLine,
            endLine: preview.endLine,
            oldBlock: preview.oldBlock,
            newBlock: customBlock,
            oldText: fileRes.text,
            newText: updatedFullText,
          }
        } else {
          result = await api.toolbox.mutate({ ...payload, dryRun: false })
          if (!result.success) {
            showToast(result.error || 'Không ghi được mã nguồn.', 'err')
            setMutationBusy(false)
            return
          }
        }
      } else {
        result = await api.toolbox.mutate({ ...payload, dryRun: false })
        if (!result.success) {
          showToast(result.error || 'Không ghi được mã nguồn.', 'err')
          setMutationBusy(false)
          return
        }
      }

      let dom: DomMutationRecord | undefined
      if (mode === 'insert') {
        const data = await sendToolboxMessage('PM_TOOLBOX_INSERT', {
          html: domHtml || '',
          targetUid,
          placement,
        })
        const r = data?.result
        dom = {
          kind: 'insert',
          parentUid: r?.parentUid,
          index: r?.index,
          uids: r?.uids || [],
          html: domHtml,
        }
        if (r?.uids?.[0] && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage({ type: 'PM_SELECT_BY_UID', uid: r.uids[0] }, '*')
        }
      } else if (mode === 'wrap') {
        const data = await sendToolboxMessage('PM_TOOLBOX_WRAP', {
          uid: targetUid,
          tagName: payload.tagName || 'div',
        })
        const r = data?.result
        dom = {
          kind: 'wrap',
          targetUid: r?.targetUid || targetUid,
          wrapperUid: r?.wrapperUid,
        }
        if (r?.info) {
          setSelectedEl(r.info as RealElementInfo)
        }
      } else if (mode === 'duplicate') {
        const data = await sendToolboxMessage('PM_TOOLBOX_DUPLICATE', { uid: targetUid })
        const r = data?.result
        dom = {
          kind: 'duplicate',
          parentUid: r?.parentUid,
          index: r?.index,
          uids: r?.uids || [],
          html: r?.html,
        }
      } else if (mode === 'delete') {
        const data = await sendToolboxMessage('PM_TOOLBOX_DELETE', { uid: targetUid })
        const r = data?.result
        dom = {
          kind: 'delete',
          parentUid: r?.parentUid,
          index: r?.index,
          html: r?.html,
          uids: targetUid ? [targetUid] : [],
        }
      } else {
        const data = await sendToolboxMessage('PM_TOOLBOX_ATTRS', {
          uid: targetUid,
          attributes: attrsAfter,
          text: textAfter,
        })
        dom = {
          kind: 'attributes',
          targetUid,
          attributesBefore: attrsBefore,
          attributesAfter: attrsAfter,
          textBefore,
          textAfter,
        }
        if (data?.info) {
          setSelectedEl(data.info as RealElementInfo)
        }
      }

      editorBuffer.pushAction({
        type:
          mode === 'insert'
            ? 'INSERT'
            : mode === 'delete'
              ? 'DELETE'
              : mode === 'duplicate'
                ? 'DUPLICATE'
                : mode === 'wrap'
                  ? 'WRAP'
                  : 'ATTRS',
        description:
          mode === 'insert'
            ? 'Chèn phần tử mới'
            : mode === 'delete'
              ? 'Xoá phần tử'
              : mode === 'duplicate'
                ? 'Nhân bản phần tử'
                : mode === 'wrap'
                  ? 'Bọc phần tử trong <div>'
                  : 'Sửa thuộc tính',
        target: {
          tagName: payload.target?.tagName || 'div',
          id: payload.target?.id,
          className: payload.target?.className,
          domPath: payload.target?.domPath,
          uid: payload.target?.uid,
          selector: payload.target?.selector,
          textSnippet: payload.target?.textSnippet,
        },
        sourceLoc: result.fullPath
          ? {
            filePath: result.filePath || '',
            fullPath: result.fullPath,
            lineNumber: result.startLine || 1,
          }
          : undefined,
        before: { styles: {}, text: textBefore },
        after: { styles: {}, text: textAfter },
        dom,
        fileBefore: preview.oldText,
        fileAfter: result.newText,
        projectPath,
        docEpoch: startEpoch,
      })

      setPendingMutation(null)
      showToast(
        mode === 'insert'
          ? 'Đã chèn phần tử vào trang và mã nguồn.'
          : mode === 'delete'
            ? 'Đã xoá phần tử khỏi trang và mã nguồn.'
            : mode === 'duplicate'
              ? 'Đã nhân bản phần tử.'
              : mode === 'wrap'
                ? 'Đã bọc phần tử trong <div> và cập nhật mã nguồn.'
                : 'Đã cập nhật thuộc tính phần tử.',
        'ok',
      )
    } catch {
      showToast('Không áp dụng được thay đổi.', 'err')
    } finally {
      setMutationBusy(false)
    }
  }, [pendingMutation, projectPath, sendToolboxMessage, showToast])

  const applyPreviewOnlyMutation = useCallback(async () => {
    if (!pendingMutation) return
    setMutationBusy(true)
    const startEpoch = docEpochRef.current
    try {
      const {
        payload,
        mode,
        domHtml,
        targetUid,
        placement,
        attrsBefore,
        attrsAfter,
        textBefore,
        textAfter,
      } = pendingMutation

      let dom: DomMutationRecord | undefined
      if (mode === 'insert') {
        const data = await sendToolboxMessage('PM_TOOLBOX_INSERT', {
          html: domHtml || '',
          targetUid,
          placement,
        })
        const r = data?.result
        dom = {
          kind: 'insert',
          parentUid: r?.parentUid,
          index: r?.index,
          uids: r?.uids || [],
          html: domHtml,
        }
        if (r?.uids?.[0] && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage({ type: 'PM_SELECT_BY_UID', uid: r.uids[0] }, '*')
        }
      } else if (mode === 'wrap') {
        const data = await sendToolboxMessage('PM_TOOLBOX_WRAP', {
          uid: targetUid,
          tagName: payload.tagName || 'div',
        })
        const r = data?.result
        dom = {
          kind: 'wrap',
          targetUid: r?.targetUid || targetUid,
          wrapperUid: r?.wrapperUid,
        }
        if (r?.info) {
          setSelectedEl(r.info as RealElementInfo)
        }
      } else if (mode === 'duplicate') {
        const data = await sendToolboxMessage('PM_TOOLBOX_DUPLICATE', { uid: targetUid })
        const r = data?.result
        dom = {
          kind: 'duplicate',
          parentUid: r?.parentUid,
          index: r?.index,
          uids: r?.uids || [],
          html: r?.html,
        }
      } else if (mode === 'delete') {
        const data = await sendToolboxMessage('PM_TOOLBOX_DELETE', { uid: targetUid })
        const r = data?.result
        dom = {
          kind: 'delete',
          parentUid: r?.parentUid,
          index: r?.index,
          html: r?.html,
          uids: targetUid ? [targetUid] : [],
        }
      } else {
        const data = await sendToolboxMessage('PM_TOOLBOX_ATTRS', {
          uid: targetUid,
          attributes: attrsAfter,
          text: textAfter,
        })
        dom = {
          kind: 'attributes',
          targetUid,
          attributesBefore: attrsBefore,
          attributesAfter: attrsAfter,
          textBefore,
          textAfter,
        }
        if (data?.info) {
          setSelectedEl(data.info as RealElementInfo)
        }
      }

      editorBuffer.pushAction({
        type:
          mode === 'insert'
            ? 'INSERT'
            : mode === 'delete'
              ? 'DELETE'
              : mode === 'duplicate'
                ? 'DUPLICATE'
                : mode === 'wrap'
                  ? 'WRAP'
                  : 'ATTRS',
        description:
          mode === 'insert'
            ? 'Chèn phần tử (Live Preview)'
            : mode === 'delete'
              ? 'Xoá phần tử (Live Preview)'
              : mode === 'duplicate'
                ? 'Nhân bản phần tử (Live Preview)'
                : mode === 'wrap'
                  ? 'Bọc phần tử trong <div> (Live Preview)'
                  : 'Sửa thuộc tính (Live Preview)',
        target: {
          tagName: payload.target?.tagName || 'div',
          id: payload.target?.id,
          className: payload.target?.className,
          domPath: payload.target?.domPath,
          uid: payload.target?.uid,
          selector: payload.target?.selector,
          textSnippet: payload.target?.textSnippet,
        },
        before: { styles: {}, text: textBefore },
        after: { styles: {}, text: textAfter },
        dom,
        projectPath,
        docEpoch: startEpoch,
      })

      setPendingMutation(null)
      showToast('Đã áp dụng vào xem trước (Live Preview). Chưa ghi vào mã nguồn.', 'ok')
    } catch {
      showToast('Không áp dụng được thay đổi.', 'err')
    } finally {
      setMutationBusy(false)
    }
  }, [pendingMutation, projectPath, sendToolboxMessage, showToast])

  useEffect(() => {
    const unsub = onToolboxInsert((request) => {
      void beginToolboxInsert(request.item, {
        targetUid: request.targetUid,
        placement: request.placement,
      })
    })
    const pending = takePendingToolboxInsert()
    if (pending) {
      void beginToolboxInsert(pending.item, {
        targetUid: pending.targetUid,
        placement: pending.placement,
      })
    }
    return unsub
  }, [beginToolboxInsert])

  useEffect(() => {
    if (!selectedEl) {
      setAttrsDraft({ id: '', className: '', text: '' })
      return
    }
    setAttrsDraft({
      id: selectedEl.id || '',
      className: selectedEl.className || '',
      text: selectedEl.textSnippet || '',
    })
  }, [selectedEl?.uid, selectedEl?.id, selectedEl?.className, selectedEl?.textSnippet])

  // ─── KÉO DI CHUYỂN & CO GIÃN CỬA SỔ THUỘC TÍNH NỔI (CLASSIC IDE) ───
  const handlePropWinDragStart = (mode: 'move' | 'resize', e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    propWinDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...propWinRect },
    }
    setPropWinDragMode(mode)
  }

  useEffect(() => {
    if (!propWinDragMode) return
    document.body.classList.add('pm-dragging-propwin')

    const handleMouseMove = (e: MouseEvent) => {
      e.preventDefault()
      const dx = e.clientX - propWinDragRef.current.startX
      const dy = e.clientY - propWinDragRef.current.startY
      const start = propWinDragRef.current.startRect
      const next: FloatingRect =
        propWinDragMode === 'move'
          ? { ...start, x: start.x + dx, y: start.y + dy }
          : { ...start, width: start.width + dx, height: start.height + dy }
      setPropWinRect(clampFloatingRect(next, window.innerWidth, window.innerHeight))
    }

    const handleMouseUp = () => {
      setPropWinDragMode(null)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.body.classList.remove('pm-dragging-propwin')
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      setSmartGuides([])
    }
  }, [propWinDragMode])

  // Khôi phục thuộc tính gốc
  const handleResetOriginal = useCallback(() => {
    if (!selectedEl) return

    setModifiedStyles({})
    if (selectedElKeyRef.current) modifiedByKeyRef.current.delete(selectedElKeyRef.current)

    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'PM_RESET_ORIGINAL',
        },
        '*'
      )
    }

    api.inspect.resetOriginal().catch(() => { })

    if (originalStyles) {
      const beforeSnapshot = {
        styles: { ...selectedEl.computedStyles },
        text: selectedEl.textSnippet,
        rect: { ...selectedEl.rect },
      }

      setSelectedEl((prev) => {
        if (!prev) return null
        return {
          ...prev,
          textSnippet: originalStyles.text,
          computedStyles: {
            ...prev.computedStyles,
            ...originalStyles.styles,
          },
        }
      })

      editorBuffer.pushAction({
        type: 'STYLE',
        description: `Khôi phục cài đặt gốc <${selectedEl.tagName.toLowerCase()}>`,
        target: {
          tagName: selectedEl.tagName,
          id: selectedEl.id,
          className: selectedEl.className,
          domPath: selectedEl.domPath,
          uid: selectedEl.uid,
          selector: selectedEl.selector,
          textSnippet: selectedEl.textSnippet,
        },
        sourceLoc: sourceLoc
          ? {
            filePath: sourceLoc.filePath,
            fullPath: sourceLoc.fullPath,
            lineNumber: sourceLoc.lineNumber,
          }
          : undefined,
        before: beforeSnapshot,
        after: {
          styles: { ...selectedEl.computedStyles, ...originalStyles.styles },
          text: originalStyles.text,
          rect: { ...selectedEl.rect },
        },
      })

      showToast('Đã khôi phục thuộc tính gốc của phần tử')
    }
  }, [selectedEl, originalStyles, sourceLoc, showToast])

  // Sao chép CSS Selector
  const handleCopySelector = () => {
    if (!selectedEl) return
    let selector = selectedEl.tagName
    if (selectedEl.id) {
      selector += `#${selectedEl.id}`
    } else if (selectedEl.className) {
      const cls = selectedEl.className.split(/\s+/).filter(Boolean).slice(0, 3).join('.')
      if (cls) selector += `.${cls}`
    }
    navigator.clipboard.writeText(selector)
    showToast(`Đã sao chép CSS Selector: ${selector}`)
  }

  // D2-11 — State Switcher: Giả lập trạng thái tương tác (:hover, :focus, :active, :disabled) qua RPC cross-origin
  const handleTogglePseudoState = useCallback(
    async (targetState: PseudoStateKey) => {
      if (!selectedEl) return
      const existingSnapshot = pseudoSnapshotRef.current

      // Nếu bấm lại chính state đang bật hoặc bấm 'default' -> trở về Normal
      if (targetState === 'default' || targetState === activePseudoState) {
        sendToIframe(iframeRef.current, 'PM_RESTORE_PSEUDO_STATE')
        if (existingSnapshot) {
          const restoredStyles = { ...existingSnapshot.originalStyles }
          pseudoSnapshotRef.current = null
          setSelectedEl((prev) => (prev ? { ...prev, computedStyles: restoredStyles } : prev))
        }
        setActivePseudoState('default')
        return
      }

      const snapshot = existingSnapshot || {
        uid: selectedEl.uid,
        selector: selectedEl.selector,
        originalStyles: { ...selectedEl.computedStyles },
      }

      const res = await requestFromIframe<{ state: PseudoStateKey; pseudoStyles: Record<string, string> }>(
        iframeRef.current,
        'togglePseudoState',
        { uid: selectedEl.uid, selector: selectedEl.selector, state: targetState },
        800,
      )
      if (!res) return

      pseudoSnapshotRef.current = snapshot
      const mergedStyles = { ...snapshot.originalStyles, ...(res.pseudoStyles || {}) }
      setActivePseudoState(targetState)
      setSelectedEl((prev) => (prev ? { ...prev, computedStyles: mergedStyles } : prev))
    },
    [selectedEl, activePseudoState],
  )

  // Tự động hoàn nguyên trạng thái khi bỏ chọn hoặc đổi sang phần tử khác
  useEffect(() => {
    const currentUid = selectedEl?.uid || selectedEl?.domPath
    if (lastSelectedUidRef.current !== currentUid) {
      if (pseudoSnapshotRef.current) {
        sendToIframe(iframeRef.current, 'PM_RESTORE_PSEUDO_STATE')
        pseudoSnapshotRef.current = null
        setActivePseudoState('default')
      }
      lastSelectedUidRef.current = currentUid
    }
  }, [selectedEl?.uid, selectedEl?.domPath])

  // Hoàn nguyên trạng thái khi chuyển route hoặc reload iframe
  useEffect(() => {
    if (pseudoSnapshotRef.current) {
      sendToIframe(iframeRef.current, 'PM_RESTORE_PSEUDO_STATE')
      pseudoSnapshotRef.current = null
    }
    setActivePseudoState('default')
  }, [currentRoute, reloadToken])

  // D2-12 — Lưu màu hút được thành Design Token của dự án
  const handleSaveColorToken = useCallback(
    async (name: string, value: string) => {
      if (!projectPath) {
        showToast('Cần mở dự án để lưu Design Token', 'err')
        return
      }
      const currentTokens: DesignTokens = projectTokens || {
        colors: [],
        spacing: [],
        typography: [],
        radius: [],
        breakpoints: [],
      }
      const newColorToken: ColorToken = {
        id: 'c_picked_' + Math.random().toString(36).slice(2, 9),
        name: name.trim(),
        value: value.trim(),
        category: 'brand',
      }
      const updatedTokens: DesignTokens = {
        ...currentTokens,
        colors: [...(currentTokens.colors || []), newColorToken],
      }

      try {
        if (api?.tokens?.save) {
          await api.tokens.save({ projectPath, tokens: updatedTokens })
        }
        setProjectTokens(updatedTokens)
        showToast(`Đã lưu token màu "${name}" thành công!`, 'ok')
      } catch {
        showToast('Lỗi khi lưu Design Token vào tệp dự án', 'err')
      }
    },
    [projectPath, projectTokens, showToast]
  )

  // D2-12 — Hút màu trực tiếp qua Eyedropper API
  const handlePickColor = useCallback(
    async (targetProperty?: 'color' | 'backgroundColor' | 'borderColor') => {
      setIsPickingColor(true)
      setEyedropperError(null)
      try {
        const res = await pickColorWithEyeDropper()
        if (!res) {
          // Người dùng nhấn Esc hoặc click hủy
          return
        }

        if (targetProperty && selectedEl) {
          // Nếu gọi từ nút hút màu cạnh thuộc tính trong Inspector
          handleApplyLiveChange(
            { [targetProperty]: res.hex },
            undefined,
            { description: `Hút màu ${res.hex} vào ${targetProperty}` }
          )
          showToast(`Đã áp dụng màu ${res.hex.toUpperCase()} vào ${targetProperty}!`, 'ok')
        } else {
          // Nếu kích hoạt từ Toolbar hoặc phím tắt E
          setEyedropperResult(res)
        }
      } catch (err: any) {
        if (err?.name === 'NotAllowedError' || err?.message === 'PERMISSION_DENIED') {
          setEyedropperError('PERMISSION_DENIED')
        } else {
          setEyedropperError('UNSUPPORTED')
        }
      } finally {
        setIsPickingColor(false)
      }
    },
    [selectedEl, handleApplyLiveChange, showToast]
  )

  handlePickColorRef.current = handlePickColor

  // Tính toán dòng Diff Preview cho Tab Mã nguồn thật
  const diffPreview = (() => {
    if (!sourceLoc) return null
    const origLine = sourceLoc.lineContent
    let newLine = origLine

    if (selectedEl && originalStyles && selectedEl.textSnippet !== originalStyles.text) {
      newLine = newLine.replace(originalStyles.text, selectedEl.textSnippet)
    }

    const entries = Object.entries(modifiedStyles).filter(([_, v]) => Boolean(v))
    if (entries.length > 0 && selectedEl) {
      const isJsx = sourceLoc.fullPath.endsWith('.tsx') || sourceLoc.fullPath.endsWith('.jsx')
      if (isJsx) {
        const jsxStyle = entries.map(([k, v]) => `${k}: '${v}'`).join(', ')
        if (/style=\{\{.*?\}\}/.test(newLine)) {
          newLine = newLine.replace(/style=\{\{.*?\}\}/, `style={{ ${jsxStyle} }}`)
        } else {
          const tagRegex = new RegExp(`(<${selectedEl.tagName})([\\s>])`)
          if (tagRegex.test(newLine)) {
            newLine = newLine.replace(tagRegex, `$1 style={{ ${jsxStyle} }}$2`)
          }
        }
      } else {
        const toKebab = (s: string) => s.replace(/([a-z0-9]|(?=[A-Z]))([A-Z])/g, '$1-$2').toLowerCase()
        const htmlStyle = entries.map(([k, v]) => `${toKebab(k)}: ${v};`).join(' ')
        if (/style=".*?"/.test(newLine)) {
          newLine = newLine.replace(/style=".*?"/, `style="${htmlStyle}"`)
        } else {
          const tagRegex = new RegExp(`(<${selectedEl.tagName})([\\s>])`)
          if (tagRegex.test(newLine)) {
            newLine = newLine.replace(tagRegex, `$1 style="${htmlStyle}"$2`)
          }
        }
      }
    }

    return { origLine, newLine }
  })()

  const modifiedCount = Object.keys(modifiedStyles).length + (selectedEl && originalStyles && selectedEl.textSnippet !== originalStyles.text ? 1 : 0)

  const renderReferenceView = () => {
    if (!referenceAsset) return null
    return (
      <div
        className="canvas__reference-view"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="canvas__reference-bar">
          <span className="canvas__reference-name" title={referenceAsset.path}>
            <ImageIcon size={12} /> {referenceAsset.name}
          </span>
          <span className="canvas__reference-meta">
            {referenceSize ? `${referenceSize.w} × ${referenceSize.h}` : 'Đang đọc ảnh…'}
            {referenceAsset.size > 0 ? ` · ${formatBytes(referenceAsset.size)}` : ''}
          </span>
          <span className="canvas__tools-spacer" />
          <button
            className="canvas__tool-btn"
            title="Thu nhỏ ảnh mẫu"
            onClick={() => setReferenceZoom((z) => Math.max(10, z - 10))}
          >
            <ZoomOut size={13} />
          </button>
          <span className="canvas__zoom-badge">{referenceZoom}%</span>
          <button
            className="canvas__tool-btn"
            title="Phóng to ảnh mẫu"
            onClick={() => setReferenceZoom((z) => Math.min(400, z + 10))}
          >
            <ZoomIn size={13} />
          </button>
          <button
            className="canvas__tool-btn"
            title="Kích thước gốc 1:1"
            style={{ fontSize: 10, fontWeight: 700, width: 'auto', padding: '0 5px' }}
            onClick={() => {
              setReferenceZoom(100)
              setReferencePan({ x: 0, y: 0 })
            }}
          >
            1:1
          </button>
          <button
            className="canvas__tool-btn"
            title="Vừa khung nhìn"
            onClick={() => fitReference()}
          >
            <Maximize2 size={13} />
          </button>
          <button
            className="canvas__tool-btn"
            title="Quay lại giao diện Live (Esc)"
            onClick={() => toggleReference(false)}
          >
            <Monitor size={13} />
          </button>
          <button
            className="canvas__tool-btn canvas__tool-btn--danger"
            title="Bỏ ảnh mẫu"
            onClick={() => {
              toggleReference(false)
              onClearReference?.()
            }}
          >
            <X size={13} />
          </button>
        </div>

        <div
          ref={referenceCanvasRef}
          className={`canvas__reference-canvas ${!canvasGrid ? 'no-grid' : ''} ${isReferenceDragging ? 'is-dragging' : ''}`}
          onWheel={handleReferenceWheel}
          onMouseDown={handleReferenceMouseDown}
          onMouseMove={handleReferenceMouseMove}
          onMouseUp={endReferenceDrag}
          onMouseLeave={endReferenceDrag}
        >
          <img
            src={referenceAsset.dataUrl}
            alt={referenceAsset.name}
            className="canvas__reference-img"
            draggable={false}
            style={{
              transform: `translate(${referencePan.x}px, ${referencePan.y}px) scale(${referenceZoom / 100})`,
            }}
            onLoad={(event) => {
              const size = {
                w: event.currentTarget.naturalWidth,
                h: event.currentTarget.naturalHeight,
              }
              setReferenceSize(size)
              fitReference(size)
            }}
          />
        </div>
      </div>
    )
  }

  const renderInspectOverlays = () => (
    <>
      {(isPanActive ||
        isPanning ||
        tool === 'rect' ||
        tool === 'text' ||
        tool === 'comment' ||
        tool === 'measure') && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 50,
            cursor: isPanActive || isPanning
              ? isPanning
                ? 'grabbing'
                : 'grab'
              : tool === 'text'
                ? 'text'
                : 'crosshair',
          }}
        />
      )}

      {/* D2-04: Khung viền hover phần tử khi soi (chỉ hiển thị khi hoverOutline bật) */}
      {isInspectMode && hoverOutline && canvasSettings.hoverOutline !== false && hoverEl && (!selectedEl || hoverEl.uid !== selectedEl.uid) && (
        <div
          className="canvas__inspect-hover"
          style={{
            top: hoverEl.rect.top,
            left: hoverEl.rect.left,
            width: hoverEl.rect.width,
            height: hoverEl.rect.height,
          }}
        >
          <span
            className="canvas__inspect-hover-tag"
            style={
              hoverEl.rect.top < 24
                ? { top: 'auto', bottom: -21, left: 0 }
                : undefined
            }
          >
            {hoverEl.tagName}
            {hoverEl.className ? `.${hoverEl.className.split(/\s+/)[0]}` : ''} · {Math.round(hoverEl.rect.width)} × {Math.round(hoverEl.rect.height)}
          </span>
        </div>
      )}

      {/* Khung viền phần tử ĐÃ CHỌN (Selection Box gọn — không che chữ bên trong) */}
      {isInspectMode && selectedEl && (() => {
        const isCompactBox = selectedEl.rect.width < 56 || selectedEl.rect.height < 28
        const handles = isCompactBox
          ? RESIZE_HANDLES.filter((h) => h.key.length === 2)
          : RESIZE_HANDLES
        const activeFrameH =
          viewport === 'multi'
            ? VIEWPORTS.find((v) => v.key === multiActiveFrame)?.h || 900
            : viewport !== 'responsive' && currentVp.h > 0
              ? currentVp.h
              : frameContentRef.current?.clientHeight || stageRef.current?.clientHeight || window.innerHeight
        const isBarBelow =
          selectedEl.rect.top < 24 && selectedEl.rect.top + selectedEl.rect.height <= activeFrameH
        return (
          <div
            className="canvas__inspect-selected"
            style={{
              top: selectedEl.rect.top,
              left: selectedEl.rect.left,
              width: selectedEl.rect.width,
              height: selectedEl.rect.height,
            }}
          >
            <div className={`canvas__inspect-bar ${isBarBelow ? 'is-below' : ''}`}>
              <span className="canvas__inspect-selected-tag">
                {selectedEl.tagName}
                {selectedEl.id ? `#${selectedEl.id}` : ''}
                {multiSelection.length > 1 ? ` (+${multiSelection.length - 1})` : ''}
                {activePseudoState !== 'default' ? ` :${activePseudoState}` : ''}
                {' · '}
                {Math.round(selectedEl.rect.width)}×{Math.round(selectedEl.rect.height)}
              </span>
              {multiSelection.length <= 1 && selectedEl.parent?.uid && (
                <button
                  type="button"
                  className="canvas__inspect-bar-btn"
                  title={`Chọn thẻ cha (${selectedEl.parent.tag})`}
                  aria-label="Chọn thẻ cha"
                  data-testid="canvas-select-parent-btn"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    selectParentElement(selectedEl)
                  }}
                >
                  <ArrowUp size={10} />
                </button>
              )}
              {multiSelection.length <= 1 && onOpenRelatedSources && (
                <button
                  type="button"
                  className="canvas__inspect-bar-btn"
                  title="Mở mã nguồn (Alt+Click)"
                  aria-label="Mở mã nguồn"
                  data-testid="canvas-jump-code-btn"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    void jumpToElementSource(selectedEl)
                  }}
                >
                  <Code2 size={10} />
                </button>
              )}
            </div>

            {handles.map((h) => (
              <span
                key={h.key}
                className={`canvas__inspect-handle ${h.key}`}
                onMouseDown={(e) => handleStartElementResize(e, h.key)}
                title={`Kéo để thay đổi kích thước (${h.label})`}
              />
            ))}
          </div>
        )
      })()}

      {/* D2-03: Component AI Sidecar gắn vào phần tử đang chọn */}
      {isInspectMode && isSidecarOpen && selectedEl && (
        <AISidecar
          x={sidecarPos.x}
          y={sidecarPos.y}
          label={`<${selectedEl.tagName.toLowerCase()}${selectedEl.id ? `#${selectedEl.id}` : ''}>`}
          detail={
            sourceLoc
              ? `${sourceLoc.filePath}:${sourceLoc.lineNumber}`
              : selectedEl.className
              ? `.${selectedEl.className.split(' ').filter(Boolean).slice(0, 3).join('.')}`
              : selectedEl.selector
          }
          projectId={projectId}
          projectPath={projectPath}
          projectName={projectName}
          currentRoute={currentRoute}
          selectedEl={selectedEl}
          sourceLoc={sourceLoc}
          initialExpanded={true}
          onClose={() => setIsSidecarOpen(false)}
          onOpenPanel={() => onOpenAIPanel?.()}
          onShowToast={(kind, text) => showToast(text, kind === 'err' ? 'err' : kind === 'ok' ? 'ok' : 'info')}
          onPreview={handleAiPreview}
          onUndo={handleAiUndo}
          onSyncCode={handleAiSyncCode}
        />
      )}

      {/* D2-07: Smart guides và snapping khi kéo Move / Resize */}
      {isInspectMode && smartGuides.length > 0 && (
        <SmartGuidesOverlay guides={smartGuides} />
      )}
    </>
  )

  const renderFrameContent = () => (
    <>
      {/* Chặng 7 & D2-01 — Split slider so sánh Live với ảnh mẫu */}
      {effectiveIsSplitCompare && (referenceAsset?.dataUrl || effectiveOverlayImage) ? (
        <CanvasSplitSlider
          imageSrc={referenceAsset?.dataUrl || effectiveOverlayImage!}
          imageName={referenceAsset?.name || 'Ảnh thiết kế'}
          splitPosition={effectiveSplitPosition}
          onSplitChange={updateSplitPosition}
          onClose={() => setSplitCompareState(false)}
        />
      ) : (
        effectiveOverlayImage && effectiveOverlayVisible && (
          <div
            className="canvas__design-overlay"
            style={{
              position: 'absolute',
              inset: 0,
              backgroundImage: `url(${effectiveOverlayImage})`,
              backgroundSize: 'contain',
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'top center',
              opacity: effectiveOverlayOpacity / 100,
              pointerEvents: 'none',
              zIndex: 35,
              transition: 'opacity 0.1s ease',
            }}
          />
        )
      )}

      {(isPanActive ||
        isPanning ||
        tool === 'rect' ||
        tool === 'text' ||
        tool === 'comment' ||
        tool === 'measure') && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 50,
            cursor: isPanActive || isPanning
              ? isPanning
                ? 'grabbing'
                : 'grab'
              : tool === 'text'
                ? 'text'
                : 'crosshair',
          }}
        />
      )}

      {/* Đường căn thông minh (Smart Guides) khi bật trong Cài đặt Canvas */}
      {isInspectMode && canvasSettings.smartGuides !== false && selectedEl && (
        <>
          <div
            className="canvas__smart-guide canvas__smart-guide--h"
            style={{
              position: 'absolute',
              top: selectedEl.rect.top,
              left: 0,
              right: 0,
              height: 0,
              borderTop: '1px dashed rgba(244, 63, 94, 0.55)',
              pointerEvents: 'none',
              zIndex: 37,
            }}
          />
          <div
            className="canvas__smart-guide canvas__smart-guide--v"
            style={{
              position: 'absolute',
              left: selectedEl.rect.left,
              top: 0,
              bottom: 0,
              width: 0,
              borderLeft: '1px dashed rgba(244, 63, 94, 0.55)',
              pointerEvents: 'none',
              zIndex: 37,
            }}
          />
        </>
      )}

      {/* D2-04: Khung viền hover phần tử khi soi (chỉ hiển thị khi hoverOutline bật) */}
      {isInspectMode && hoverOutline && canvasSettings.hoverOutline !== false && hoverEl && (!selectedEl || hoverEl.uid !== selectedEl.uid) && (
                  <div
                    className="canvas__inspect-hover"
                    style={{
                      top: hoverEl.rect.top,
                      left: hoverEl.rect.left,
                      width: hoverEl.rect.width,
                      height: hoverEl.rect.height,
                    }}
                  >
                    <span
                      className="canvas__inspect-hover-tag"
                      style={
                        hoverEl.rect.top < 24
                          ? { top: 'auto', bottom: -21, left: 0 }
                          : undefined
                      }
                    >
                      {hoverEl.tagName}
                      {hoverEl.className ? `.${hoverEl.className.split(/\s+/)[0]}` : ''} · {Math.round(hoverEl.rect.width)} × {Math.round(hoverEl.rect.height)}
                    </span>
                  </div>
                )}

      {/* Khung viền chỉ báo Khung cha (Chỉ hiển thị khi đang kéo chuột di chuyển để định hướng) */}
      {isInspectMode && isMovingEl && selectedEl && selectedEl.parent && (
        <div
          style={{
            position: 'absolute',
            top: selectedEl.parent.rect.top,
            left: selectedEl.parent.rect.left,
            width: selectedEl.parent.rect.width,
            height: selectedEl.parent.rect.height,
            border: '1.5px dashed rgba(99, 102, 241, 0.45)',
            borderRadius: 6,
            pointerEvents: 'none',
            zIndex: 35,
          }}
        >
          <span
            style={{
              position: 'absolute',
              bottom: '100%',
              left: 0,
              marginBottom: 2,
              padding: '1px 6px',
              borderRadius: 4,
              background: 'rgba(99, 102, 241, 0.85)',
              color: '#ffffff',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: '0.02em',
            }}
          >
            Khung cha: {selectedEl.parent.tag}
          </span>
        </div>
      )}

      {/* Khung viền chỉ báo Đích Thả Mới (Drop Target Zone Indicator) */}
      {isInspectMode && isMovingEl && dropTargetHover && (
        <div
          style={{
            position: 'absolute',
            top: dropTargetHover.rect.top,
            left: dropTargetHover.rect.left,
            width: dropTargetHover.rect.width,
            height: dropTargetHover.rect.height,
            border: '2px solid #22c55e',
            backgroundColor: 'rgba(34, 197, 94, 0.12)',
            borderRadius: 6,
            pointerEvents: 'none',
            zIndex: 38,
            boxShadow: '0 0 0 3px rgba(34, 197, 94, 0.25)',
            transition: 'all 60ms ease-out',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: -22,
              left: 0,
              padding: '2px 8px',
              borderRadius: 4,
              background: '#16a34a',
              color: '#ffffff',
              fontSize: 10.5,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
            }}
          >
            <span>📥 Thả vào:</span>
            <code>{dropTargetHover.tag}</code>
          </span>
        </div>
      )}

      {/* Khung chỉ báo thả phần tử từ Hộp công cụ — chuẩn VS2022 / Webflow */}
      {toolboxDropHover && (
        <>
          {/* Bounding box mờ bao quanh phần tử mục tiêu */}
          <div
            style={{
              position: 'absolute',
              top: toolboxDropHover.rect.top,
              left: toolboxDropHover.rect.left,
              width: toolboxDropHover.rect.width,
              height: toolboxDropHover.rect.height,
              border: toolboxDropHover.placement === 'inside'
                ? '2.5px dashed #0284c7'
                : '1px dashed rgba(2, 132, 199, 0.45)',
              backgroundColor: toolboxDropHover.placement === 'inside'
                ? 'rgba(2, 132, 199, 0.14)'
                : 'rgba(2, 132, 199, 0.04)',
              borderRadius: 6,
              pointerEvents: 'none',
              zIndex: 39,
              boxShadow: toolboxDropHover.placement === 'inside'
                ? '0 0 0 3px rgba(2, 132, 199, 0.25), inset 0 0 14px rgba(2, 132, 199, 0.15)'
                : 'none',
              transition: 'all 60ms ease-out',
            }}
          />

          {/* VẠCH XANH CHỈ THỊ CHÈN TRƯỚC / SAU CHUẨN VS2022 / FIGMA */}
          {toolboxDropHover.placement !== 'inside' && (
            <div
              style={{
                position: 'absolute',
                top: toolboxDropHover.placement === 'before'
                  ? toolboxDropHover.rect.top - 2
                  : toolboxDropHover.rect.top + toolboxDropHover.rect.height - 2,
                left: Math.max(0, toolboxDropHover.rect.left - 4),
                width: toolboxDropHover.rect.width + 8,
                height: 4,
                background: '#0284c7',
                borderRadius: 2,
                zIndex: 41,
                pointerEvents: 'none',
                boxShadow: '0 0 10px rgba(2, 132, 199, 0.8), 0 0 3px #38bdf8',
              }}
            >
              {/* Điểm neo tròn bên trái */}
              <span
                style={{
                  position: 'absolute',
                  left: -4,
                  top: -3,
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: '#0284c7',
                  border: '2px solid #ffffff',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
                }}
              />
              {/* Điểm neo tròn bên phải */}
              <span
                style={{
                  position: 'absolute',
                  right: -4,
                  top: -3,
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: '#0284c7',
                  border: '2px solid #ffffff',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
                }}
              />
            </div>
          )}

          {/* Pill nhãn hiển thị vị trí chèn */}
          <div
            style={{
              position: 'absolute',
              top: toolboxDropHover.placement === 'before'
                ? Math.max(2, toolboxDropHover.rect.top - 24)
                : toolboxDropHover.placement === 'after'
                  ? toolboxDropHover.rect.top + toolboxDropHover.rect.height + 4
                  : Math.max(2, toolboxDropHover.rect.top - 22),
              left: toolboxDropHover.rect.left,
              padding: '3px 9px',
              borderRadius: 4,
              background: '#0284c7',
              color: '#ffffff',
              fontSize: 10.5,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
              zIndex: 42,
              pointerEvents: 'none',
            }}
          >
            <span>
              {toolboxDropHover.placement === 'inside'
                ? '📥 Thả vào trong:'
                : toolboxDropHover.placement === 'before'
                  ? '⬆️ Chèn trước:'
                  : '⬇️ Chèn sau:'}
            </span>
            <code style={{ background: 'rgba(0,0,0,0.25)', padding: '1px 5px', borderRadius: 3 }}>
              {toolboxDropHover.tag}
            </code>
          </div>
        </>
      )}

      {/* Khung viền phần tử ĐÃ CHỌN (Selection Box gọn — không che chữ bên trong) */}
      {isInspectMode && selectedEl && (() => {
        const isCompactBox = selectedEl.rect.width < 56 || selectedEl.rect.height < 28
        const handles = isCompactBox
          ? RESIZE_HANDLES.filter((h) => h.key.length === 2)
          : RESIZE_HANDLES
        const activeFrameH =
          viewport === 'multi'
            ? VIEWPORTS.find((v) => v.key === multiActiveFrame)?.h || 900
            : viewport !== 'responsive' && currentVp.h > 0
              ? currentVp.h
              : frameContentRef.current?.clientHeight || stageRef.current?.clientHeight || window.innerHeight
        const isBarBelow =
          selectedEl.rect.top < 24 && selectedEl.rect.top + selectedEl.rect.height <= activeFrameH
        return (
          <div
            className="canvas__inspect-selected"
            style={{
              top: selectedEl.rect.top,
              left: selectedEl.rect.left,
              width: selectedEl.rect.width,
              height: selectedEl.rect.height,
            }}
          >
            <div className={`canvas__inspect-bar ${isBarBelow ? 'is-below' : ''}`}>
              <span className="canvas__inspect-selected-tag">
                {selectedEl.tagName}
                {selectedEl.id ? `#${selectedEl.id}` : ''}
                {multiSelection.length > 1 ? ` (+${multiSelection.length - 1})` : ''}
                {activePseudoState !== 'default' ? ` :${activePseudoState}` : ''}
                {' · '}
                {Math.round(selectedEl.rect.width)}×{Math.round(selectedEl.rect.height)}
              </span>
              {multiSelection.length <= 1 && selectedEl.parent?.uid && (
                <button
                  type="button"
                  className="canvas__inspect-bar-btn"
                  title={`Chọn thẻ cha (${selectedEl.parent.tag})`}
                  aria-label="Chọn thẻ cha"
                  data-testid="canvas-select-parent-btn"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    selectParentElement(selectedEl)
                  }}
                >
                  <ArrowUp size={10} />
                </button>
              )}
              {multiSelection.length <= 1 && onOpenRelatedSources && (
                <button
                  type="button"
                  className="canvas__inspect-bar-btn"
                  title="Mở mã nguồn (Alt+Click)"
                  aria-label="Mở mã nguồn"
                  data-testid="canvas-jump-code-btn"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    void jumpToElementSource(selectedEl)
                  }}
                >
                  <Code2 size={10} />
                </button>
              )}
            </div>

            {handles.map((h) => (
              <span
                key={h.key}
                className={`canvas__inspect-handle ${h.key}`}
                onMouseDown={(e) => handleStartElementResize(e, h.key)}
                title={`Kéo để thay đổi kích thước (${h.label})`}
              />
            ))}
          </div>
        )
      })()}

      {/* D2-03: Component AI Sidecar gắn vào phần tử đang chọn */}
      {isInspectMode && isSidecarOpen && selectedEl && (
        <AISidecar
          x={sidecarPos.x}
          y={sidecarPos.y}
          label={`<${selectedEl.tagName.toLowerCase()}${selectedEl.id ? `#${selectedEl.id}` : ''}>`}
          detail={
            sourceLoc
              ? `${sourceLoc.filePath}:${sourceLoc.lineNumber}`
              : selectedEl.className
              ? `.${selectedEl.className.split(' ').filter(Boolean).slice(0, 3).join('.')}`
              : selectedEl.selector
          }
          projectId={projectId}
          projectPath={projectPath}
          projectName={projectName}
          currentRoute={currentRoute}
          selectedEl={selectedEl}
          sourceLoc={sourceLoc}
          initialExpanded={true}
          onClose={() => setIsSidecarOpen(false)}
          onOpenPanel={() => onOpenAIPanel?.()}
          onShowToast={(kind, text) => showToast(text, kind === 'err' ? 'err' : kind === 'ok' ? 'ok' : 'info')}
          onPreview={handleAiPreview}
          onUndo={handleAiUndo}
          onSyncCode={handleAiSyncCode}
        />
      )}

      {/* D2-07: Smart guides và snapping khi kéo Move / Resize */}
      {isInspectMode && smartGuides.length > 0 && (
        <SmartGuidesOverlay guides={smartGuides} />
      )}

      {error ? (
        <div style={{ height: '100%', overflowY: 'auto' }}>
          <VisualErrorCard
            error={error}
            installing={installing}
            onInstall={onInstall}
            updatingDb={updatingDb}
            onDatabaseUpdate={onDatabaseUpdate}
            onRetry={onRun}
            onAskAI={onOpenAIPanel}
          />
        </div>
      ) : running && url && !isServerReady ? (
        <div className="canvas__frame-fallback" style={{ gap: 14 }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: 'var(--panel-2)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--accent)',
              position: 'relative',
            }}
          >
            <RefreshCw size={24} className="pm-spin" />
          </div>
          <div style={{ textAlign: 'center' }}>
            <h3 style={{ fontSize: 16, fontWeight: 650, marginBottom: 6 }}>
              Đang kết nối tới máy chủ...
            </h3>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 12px',
                borderRadius: 6,
                background: 'var(--panel-2)',
                fontSize: 12,
                fontFamily: 'monospace',
                color: 'var(--accent-text)',
                marginBottom: 10,
              }}
            >
              <span className="pm-dot live" />
              {url}
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-3)', maxWidth: 420, margin: '0 auto 16px' }}>
              {connectTimeout
                ? 'Máy chủ phản hồi chậm hoặc đang gặp sự cố khi khởi động. Bạn có thể bấm thử lại hoặc mở bằng trình duyệt ngoài.'
                : `Đang chờ máy chủ ${projectName} biên dịch và phản hồi kết nối HTTP...${connectRetryCount > 0 ? ` (Lần thử ${connectRetryCount})` : ''
                }`}
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button
                className="btn secondary"
                onClick={() => setIframeKey((k) => k + 1)}
                style={{
                  fontSize: 12,
                  padding: '6px 14px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={12} />
                Thử lại ngay
              </button>
              {onOpenExternal && (
                <button
                  className="btn secondary"
                  onClick={() => onOpenExternal(url)}
                  style={{
                    fontSize: 12,
                    padding: '6px 14px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                  }}
                >
                  <ExternalLink size={12} />
                  Mở trình duyệt ngoài
                </button>
              )}
            </div>
          </div>
        </div>
      ) : running && safeCanvasUrl && isServerReady ? (
        <iframe
          ref={iframeRef}
          key={iframeKey}
          src={safeCanvasUrl}
          className="canvas__iframe"
          title={projectName}
          style={{
            width: '100%',
            height: '100%',
            border: 0,
            display: 'block',
            background: '#ffffff',
            pointerEvents: isPanActive || isPanning ? 'none' : 'auto',
          }}
          onLoad={() => {
            if (iframeLoadedOnceRef.current) {
              docEpochRef.current += 1
              editorBuffer.setDocumentEpoch(docEpochRef.current)
              baselineByKeyRef.current.clear()
              modifiedByKeyRef.current.clear()
              sourceLocByKeyRef.current.clear()
              sourceLocInFlightRef.current.clear()
              setSelectedEl(null)
              setMultiSelection([])
              setHiddenElements([])
            } else {
              iframeLoadedOnceRef.current = true
            }
            try {
              const win = iframeRef.current?.contentWindow
              if (win && win.location) {
                const href = win.location.href
                const pathname = win.location.pathname || '/'
                if (href && href.startsWith('chrome-error://')) {
                  if (running) {
                    setIsServerReady(false)
                    window.setTimeout(() => {
                      setIframeKey((k) => k + 1)
                    }, 500)
                  }
                  return
                }
                if (href && /^https?:/i.test(href)) {
                  setCurrentLiveUrl(href)
                  onUrlChange?.(href, pathname)
                }
              }
            } catch { }
            setTimeout(() => {
              if (iframeRef.current?.contentWindow) {
                iframeRef.current.contentWindow.postMessage({ type: 'PM_GET_DOM_TREE' }, '*')
                if (isXrayModeRef.current) {
                  iframeRef.current.contentWindow.postMessage({ type: 'PM_SET_XRAY', enabled: true }, '*')
                }
              }
              if (pendingLocateRef.current) {
                canvasActionsRef.current.dispatchPendingLocate()
              }
            }, 250)
          }}
        />
      ) : running && !url ? (
        <div className="canvas__frame-fallback" style={{ gap: 14 }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: 'var(--panel-2)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--accent)',
            }}
          >
            <RefreshCw size={24} className="pm-spin" />
          </div>
          <div style={{ textAlign: 'center' }}>
            <h3 style={{ fontSize: 16, fontWeight: 650, marginBottom: 6 }}>
              Đang khởi động máy chủ...
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-3)', maxWidth: 380, margin: '0 auto' }}>
              Đang biên dịch và kích hoạt dịch vụ phát triển cho <b>{projectName}</b>. Địa chỉ xem trước sẽ tự động mở khi sẵn sàng.
            </p>
          </div>
        </div>
      ) : (
        <div className="canvas__frame-fallback">
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              background: 'var(--panel-2)',
              display: 'grid',
              placeItems: 'center',
              marginBottom: 14,
              color: 'var(--accent-text)',
            }}
          >
            <Globe size={24} />
          </div>
          <h3 style={{ fontSize: 16, fontWeight: 650, marginBottom: 6 }}>
            Chưa có bản xem trước trực tiếp
          </h3>
          <p style={{ fontSize: 12.5, color: 'var(--text-3)', maxWidth: 380, marginBottom: 18 }}>
            Khởi động máy chủ phát triển của <b>{projectName}</b> để xem giao diện ứng dụng hoạt động thực tế ngay trên khung này.
          </p>
          {onRun && (
            <button
              className="btn primary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '8px 18px',
                borderRadius: 8,
                fontSize: 12.5,
                fontWeight: 600,
                background: 'var(--accent)',
                color: '#fff',
                border: 0,
                cursor: 'pointer',
              }}
              onClick={onRun}
            >
              <Play size={12} fill="currentColor" /> Chạy dự án (F5)
            </button>
          )}
        </div>
      )}

      {/* Các thẻ Ghi chú gắn trực tiếp lên toạ độ trang web hiện tại (chỉ hiển thị đúng trang đã ghim) */}
      {canvasComments
        .filter((item) => normalizeCommentRoute(item.route) === normalizeCommentRoute(activeCommentRoute))
        .map((item) => {
        const isEditing = editingCommentId === item.id
        const isExpanded = isEditing || hoveredCommentId === item.id
        return (
          <div
            key={item.id}
            onMouseEnter={() => setHoveredCommentId(item.id)}
            onMouseLeave={() => setHoveredCommentId((prev) => (prev === item.id ? null : prev))}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              setCommentContextMenu(null)
              if (!isEditing) {
                setEditingCommentId(item.id)
                setEditingCommentText(item.text)
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setCommentContextMenu({ id: item.id, x: e.clientX, y: e.clientY })
            }}
            title="Rê chuột để xem • Chuột trái: Nhập/sửa ghi chú • Chuột phải: Tùy chọn"
            style={{
              position: 'absolute',
              left: item.x - iframeScroll.x,
              top: item.y - iframeScroll.y,
              transform: 'translate(0, -100%)',
              zIndex: isExpanded ? 85 : 77,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: isExpanded ? 6 : 0,
              minWidth: 24,
              height: isEditing ? 28 : 24,
              padding: isEditing ? '3px 6px' : isExpanded ? '3px 10px' : '0 6px',
              borderRadius: '12px 12px 12px 2px',
              background: item.resolved ? '#22c55e' : '#f59e0b',
              color: '#0f172a',
              border: '1.5px solid #ffffff',
              fontSize: 11,
              fontWeight: 700,
              cursor: isEditing ? 'text' : 'pointer',
              boxShadow: '0 3px 10px rgba(0,0,0,0.32)',
              maxWidth: isExpanded ? 280 : 26,
              transition: 'max-width 140ms ease, padding 140ms ease',
            }}
          >
            <MessageSquare size={12} style={{ flexShrink: 0 }} />
            {isEditing ? (
              <input
                type="text"
                autoFocus
                value={editingCommentText}
                onChange={(e) => setEditingCommentText(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') {
                    const clean = editingCommentText.trim() || item.text
                    updateAndSyncComments((prev) =>
                      prev.map((c) => (c.id === item.id ? { ...c, text: clean } : c))
                    )
                    setEditingCommentId(null)
                    showToast('Đã lưu nội dung ghi chú', 'ok')
                  } else if (e.key === 'Escape') {
                    setEditingCommentId(null)
                  }
                }}
                onBlur={() => {
                  const clean = editingCommentText.trim() || item.text
                  updateAndSyncComments((prev) =>
                    prev.map((c) => (c.id === item.id ? { ...c, text: clean } : c))
                  )
                  setEditingCommentId(null)
                }}
                placeholder="Nhập ghi chú..."
                style={{
                  width: 170,
                  padding: '2px 6px',
                  borderRadius: 6,
                  border: '1px solid rgba(15,23,42,0.25)',
                  background: '#ffffff',
                  color: '#0f172a',
                  fontSize: 11,
                  fontWeight: 600,
                  outline: 'none',
                }}
              />
            ) : isExpanded ? (
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textDecoration: item.resolved ? 'line-through' : 'none',
                }}
              >
                {item.author ? `[${item.author}] ` : ''}{item.text}
              </span>
            ) : null}
          </div>
        )
      })}
    </>
  )

  return (
    <div className="canvas">
      {/* Toast thông báo nổi HUD cao cấp (Figma / Webflow Style) */}
      {toast && (
        <div className={`canvas__toast canvas__toast--${toast.kind || 'ok'}`}>
          <div className="canvas__toast-icon">
            {toast.kind === 'err' ? (
              <AlertCircle size={13} />
            ) : toast.kind === 'warn' ? (
              <AlertTriangle size={13} />
            ) : toast.kind === 'info' ? (
              <Info size={13} />
            ) : (
              <CheckCircle2 size={13} />
            )}
          </div>
          <span className="canvas__toast-text">{toast.text}</span>
          {toast.shortcut && <kbd className="canvas__toast-kbd">{toast.shortcut}</kbd>}
        </div>
      )}

      {/* Lớp Drag Shield toàn màn hình */}
      {(resizingEl || propWinDragMode || isMovingEl || isProtoDragging) && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            userSelect: 'none',
            cursor: isProtoDragging
              ? 'grabbing'
              : propWinDragMode === 'move' || isMovingEl
                ? 'move'
                : propWinDragMode === 'resize'
                  ? 'nwse-resize'
                  : resizingEl
                    ? `${resizingEl.handle}-resize`
                    : 'default',
          }}
        />
      )}

      {/* D2-20: Floating draggable indicator khi ở chế độ Mô phỏng Prototype (kéo thả toàn màn hình) */}
      {isPrototypeMode && (
        <div
          ref={protoIndicatorRef}
          className={`pm-proto-active-indicator ${isProtoDragging ? 'is-dragging' : ''}`}
          style={
            protoIndicatorPos
              ? {
                  position: 'fixed',
                  left: protoIndicatorPos.x,
                  top: protoIndicatorPos.y,
                  transform: 'none',
                }
              : {
                  position: 'fixed',
                  bottom: 32,
                  left: '50%',
                  transform: 'translateX(-50%)',
                }
          }
          onMouseDown={handleProtoIndicatorMouseDown}
          title="Nhấn giữ và kéo để di chuyển bảng điều khiển này đến bất kỳ vị trí nào"
        >
          <div className="pm-proto-drag-handle" title="Kéo để di chuyển">
            <GripVertical size={13} />
          </div>
          <button
            type="button"
            className="pm-proto-active-pill-btn"
            onClick={togglePrototypeMode}
            title="Đang bật Mô phỏng Prototype — Bấm vào đây để Tắt mô phỏng"
          >
            <Play size={11} fill="currentColor" />
            <span>Chế độ Prototype (Đang chạy mô phỏng)</span>
          </button>
          <button
            type="button"
            className="pm-proto-active-reset-btn"
            onClick={handleResetPrototypeState}
            title="Reset trạng thái về ban đầu"
          >
            <RotateCcw size={11} />
            <span>Reset trạng thái</span>
          </button>
          <button
            type="button"
            className="pm-proto-active-close-btn"
            onClick={togglePrototypeMode}
            title="Thoát chế độ mô phỏng Prototype"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════════
          HÀNG 1: THANH CÔNG CỤ ĐỈNH CANVAS
          ═══════════════════════════════════════════════ */}
      {!isPageFlowOpen && (isToolbarCollapsed ? (
        <div
          className="canvas__tools-collapsed"
          onClick={() => setIsToolbarCollapsed(false)}
          title="Mở rộng thanh công cụ Canvas"
        >
          <ChevronDown size={12} />
          <span>Mở rộng thanh công cụ</span>
        </div>
      ) : (
        <div className="canvas__tools">
          {/* Nhóm 1: Soi phần tử & Con trỏ */}
          <div className="canvas__seg">
            <button
              className={`canvas__seg-btn ${isInspectMode ? 'active accent' : ''}`}
              onClick={() => {
                const next = !isInspectMode
                setIsInspectMode(next)
                if (!next) {
                  setSelectedEl(null)
                  setHoverEl(null)
                  setMultiSelection([])
                  iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
                }
                showToast(
                  next ? 'Đã bật chế độ Soi — chuột phải hoặc F4 để mở Thuộc tính' : 'Đã tắt chế độ Soi phần tử',
                  next ? 'ok' : 'info',
                  next ? 'Phím I' : undefined,
                )
              }}
              title="Bật/Tắt chế độ Soi phần tử (Phím tắt: I)"
              style={{
                height: 24,
                padding: '0 9px',
                gap: 6,
                borderRadius: 6,
                fontWeight: 650,
                background: isInspectMode ? 'var(--accent, #6d5df5)' : 'var(--panel-2)',
                color: isInspectMode ? '#ffffff' : 'var(--text)',
                border: '1px solid var(--line)',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <PencilFillIcon size={12} />
            </button>

            {TOOLS.map((t) => (
              <button
                key={t.key}
                className={`canvas__seg-btn icon-only ${tool === t.key ? 'active' : ''}`}
                onClick={() => setTool(t.key)}
                title={t.label}
              >
                <t.icon size={13} />
              </button>
            ))}

            {/* D2-12: Nút Ống hút màu (Eyedropper) */}
            <button
              className={`canvas__seg-btn icon-only ${isPickingColor || eyedropperResult ? 'active' : ''}`}
              onClick={() => handlePickColor()}
              title="Ống hút màu trên Canvas (Phím tắt: E)"
            >
              <Pipette size={13} />
            </button>

            {/* Chế độ X-Ray: hiện khung viền nét đứt của mọi phần tử để kiểm tra bố cục */}
            <button
              className={`canvas__seg-btn icon-only ${isXrayMode ? 'active' : ''}`}
              onClick={() => {
                setIsXrayMode((prev) => {
                  const next = !prev
                  showToast(next ? 'Đã bật chế độ X-Ray (hiện viền mọi phần tử).' : 'Đã tắt chế độ X-Ray.', 'info')
                  return next
                })
              }}
              title="Bật/Tắt chế độ X-Ray (hiện viền nét đứt mọi phần tử)"
              aria-label="Chế độ X-Ray"
              data-testid="canvas-xray-btn"
            >
              <Grid2x2 size={13} />
            </button>

            <button
              className={`canvas__seg-btn icon-only ${isPageFlowOpen ? 'active' : ''}`}
              onClick={() => setIsPageFlowOpen((open) => !open)}
              title={isPageFlowOpen ? 'Đóng không gian Đa màn hình liên kết' : 'Không gian Đa màn hình liên kết (Multi-Page Canvas)'}
            >
              <Network size={13} />
            </button>

            {/* D2-16: Nút Xuất ảnh PNG */}
            <button
              className={`canvas__seg-btn icon-only ${isExportPngModalOpen ? 'active' : ''}`}
              onClick={() => {
                setIsExportPdfModalOpen(false)
                setIsExportPngModalOpen((open) => !open)
              }}
              title="Xuất ảnh PNG (Chụp khung nhìn, toàn trang hoặc phần tử)"
            >
              <Camera size={13} />
            </button>

            {/* D2-17: Nút Xuất PDF */}
            <button
              className={`canvas__seg-btn icon-only ${isExportPdfModalOpen ? 'active' : ''}`}
              onClick={() => {
                setIsExportPngModalOpen(false)
                setIsExportPdfModalOpen((open) => !open)
              }}
              title="Xuất tệp PDF (Khổ giấy A4, A3, Letter)"
            >
              <FileText size={13} />
            </button>
          </div>

          <div className="canvas__tools-spacer" />

          {/* Nhóm 2: Thiết bị / Viewport */}
          <div className="canvas__seg">
            {VIEWPORTS.map((v) => (
              <button
                key={v.key}
                className={`canvas__seg-btn ${viewport === v.key ? 'active' : ''}`}
                onClick={() => {
                  setViewport(v.key)
                  // Đổi thiết bị thì tự canh vừa khung cho đúng kích thước mới.
                  zoomToFit(v)
                }}
                title={
                  v.key === 'responsive'
                    ? 'Toàn khung (100% full màn hình, chuẩn web)'
                    : `${v.label} · ${v.w} × ${v.h}`
                }
              >
                <v.icon size={12} />
                <span>{v.label}</span>
              </button>
            ))}
          </div>

          <div className="canvas__tools-spacer" />

          {/* Nhóm 4: Zoom */}
          <div className="canvas__seg">
            <button
              className="canvas__tool-btn"
              title="Thu nhỏ"
              onClick={() => {
                setZoom((z) => Math.max(10, z - 10))
                if (viewport === 'responsive') setViewport('desktop')
              }}
            >
              <ZoomOut size={13} />
            </button>
            {zoomEditing ? (
              <>
                <input
                  ref={zoomInputRef}
                  className="canvas__zoom-input"
                  value={zoomDraft}
                  inputMode="numeric"
                  onChange={(e) => setZoomDraft(e.target.value.replace(/[^\d]/g, ''))}
                  onBlur={commitZoomEdit}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitZoomEdit()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setZoomEditing(false)
                    }
                  }}
                  title="Nhập % phóng to (10–200), Enter để áp dụng"
                />
                <span className="canvas__zoom-unit">%</span>
              </>
            ) : (
              <span
                className="canvas__zoom-badge"
                onClick={beginZoomEdit}
                title="Nhấp để nhập % phóng to (F: vừa khung)"
              >
                {zoom}%
              </span>
            )}
            <button
              className="canvas__tool-btn"
              title="Phóng to"
              onClick={() => {
                setZoom((z) => Math.min(200, z + 10))
                if (viewport === 'responsive') setViewport('desktop')
              }}
            >
              <ZoomIn size={13} />
            </button>
            <button
              className="canvas__tool-btn"
              title="Khôi phục kích thước 100% (Scale 1:1)"
              onClick={() => {
                setZoom(100)
                setPan({ x: 0, y: 0 })
              }}
              style={{ fontSize: 10, fontWeight: 700, padding: '0 4px', width: 'auto' }}
            >
              1:1
            </button>
            <button
              className="canvas__tool-btn"
              title="Vừa khung nhìn (F) — canh thiết bị vừa khít khu canvas"
              onClick={() => zoomToFit()}
            >
              <Scan size={13} />
            </button>
          </div>

          {/* Nút thu gọn thanh công cụ lên đỉnh */}
          <button
            className="canvas__tool-btn"
            title="Thu gọn thanh công cụ để mở rộng không gian Canvas"
            onClick={() => setIsToolbarCollapsed(true)}
            style={{ marginLeft: 2 }}
          >
            <ChevronUp size={13} />
          </button>
        </div>
      ))}
      {/* ═══════════════════════════════════════════════
          THÂN CANVAS: BÊN TRÁI LÀ STAGE, BÊN PHẢI LÀ INSPECTOR SIDE PANEL
          ═══════════════════════════════════════════════ */}
      <div className="canvas__body">
        {/* SÂN KHẤU VÔ CỰC (Bên trái) */}
        <div
          className={`canvas__stage ${!canvasGrid ? 'no-grid' : ''} tool-${tool} ${isPanning ? 'is-panning' : ''}`}
          ref={stageRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onClick={() => {
            if (!isPanActive) {
              setSelectedEl(null)
              setMultiSelection([])
              iframeRef.current?.contentWindow?.postMessage({ type: 'PM_CLEAR_MULTI_SELECTION' }, '*')
            }
          }}
        >
          {/* SÂN KHẤU: Giữ nguyên cấu trúc cây để đổi giữa Toàn khung và Mobile/Desktop không tháo/nạp lại iframe */}
          <div
            className={viewport === 'responsive' ? 'canvas__responsive-wrap' : 'canvas__transform-layer'}
            style={
              viewport === 'responsive'
                ? {
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  overflow: 'hidden',
                  background: '#ffffff',
                }
                : {
                  transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom / 100})`,
                }
            }
          >
            {viewport === 'multi' ? (
              <MultiViewportStage
                safeCanvasUrl={safeCanvasUrl}
                projectName={projectName}
                running={running}
                isServerReady={isServerReady}
                globalIframeKey={iframeKey}
                activeFrame={multiActiveFrame}
                onSelectActiveFrame={setMultiActiveFrame}
                onFocusSingle={(vp) => {
                  setViewport(vp)
                  zoomToFit(VIEWPORTS.find((v) => v.key === vp))
                }}
                primaryIframeRef={iframeRef}
                renderPrimaryOverlays={renderInspectOverlays}
                onUrlChange={(href, pathname) => {
                  setCurrentLiveUrl(href)
                  onUrlChange?.(href, pathname)
                }}
              />
            ) : (
              <div
                className={viewport === 'responsive' ? undefined : 'canvas__frame-wrap'}
                style={viewport === 'responsive' ? { width: '100%', height: '100%' } : { width: currentVp.w }}
                onClick={(e) => e.stopPropagation()}
              >
                {viewport !== 'responsive' ? (
                  <div key="frame-bar" className="canvas__frame-bar">
                    <div className="canvas__frame-dots">
                      <span className="dot red" />
                      <span className="dot yellow" />
                      <span className="dot green" />
                    </div>
                    <span className="canvas__frame-url" title={currentLiveUrl || url || ''}>
                      {(currentLiveUrl || url) ? (currentLiveUrl || url)!.replace(/^https?:\/\//, '') : 'localhost:Chưa khởi động'}
                    </span>
                    <span className="canvas__frame-size">
                      {currentVp.w} × {currentVp.h}
                    </span>
                  </div>
                ) : null}

                <div
                  ref={frameContentRef}
                  key="canvas-frame-content"
                  className={
                    viewport === 'responsive'
                      ? 'canvas__frame-content canvas__frame-content--responsive'
                      : 'canvas__frame-content'
                  }
                  style={{
                    width: viewport === 'responsive' ? '100%' : undefined,
                    height: viewport === 'responsive' ? '100%' : currentVp.h,
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                  onDragOver={(e) => {
                    if (toolboxDrag.current()) {
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'copy'
                    }
                  }}
                >
                  {renderFrameContent()}
                </div>
              </div>
            )}
          </div>

          {/* Lớp xem ảnh mẫu phủ kín stage nhưng KHÔNG unmount iframe Live bên dưới. */}
          {!isPageFlowOpen && effectiveShowReference && referenceAsset && renderReferenceView()}

          {/* Khung xem trước khi đang kéo vẽ Hình chữ nhật (R) hoặc Văn bản (T) */}
          {toolDraw && (toolDraw.tool === 'rect' || toolDraw.tool === 'text') && (
            <div
              style={{
                position: 'absolute',
                left: Math.min(toolDraw.startX, toolDraw.curX),
                top: Math.min(toolDraw.startY, toolDraw.curY),
                width: Math.max(12, Math.abs(toolDraw.curX - toolDraw.startX)),
                height: Math.max(12, Math.abs(toolDraw.curY - toolDraw.startY)),
                border: '1.5px dashed #6d5df5',
                background: 'rgba(109, 93, 245, 0.14)',
                borderRadius: 6,
                pointerEvents: 'none',
                zIndex: 75,
              }}
            />
          )}

          {/* Thước đo khoảng cách pixel trên Canvas (M) — Nhấp chuột trái hoặc phải vào thước để xoá */}
          {measureLine && (
            <svg
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                zIndex: 76,
              }}
            >
              {/* Đường bắt click rộng để dễ bấm xoá thước */}
              <line
                x1={measureLine.startX}
                y1={measureLine.startY}
                x2={measureLine.endX}
                y2={measureLine.endY}
                stroke="transparent"
                strokeWidth={14}
                style={{ pointerEvents: toolDraw ? 'none' : 'stroke', cursor: 'pointer' }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  setMeasureLine(null)
                  showToast('Đã xoá thước đo', 'info')
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setMeasureLine(null)
                  showToast('Đã xoá thước đo', 'info')
                }}
              />
              <line
                x1={measureLine.startX}
                y1={measureLine.startY}
                x2={measureLine.endX}
                y2={measureLine.endY}
                stroke="#f43f5e"
                strokeWidth={2}
                strokeDasharray="4 3"
              />
              <circle cx={measureLine.startX} cy={measureLine.startY} r={4} fill="#f43f5e" />
              <circle cx={measureLine.endX} cy={measureLine.endY} r={4} fill="#f43f5e" />
              <g
                transform={`translate(${Math.round((measureLine.startX + measureLine.endX) / 2)}, ${Math.round((measureLine.startY + measureLine.endY) / 2 - 10)})`}
                style={{ pointerEvents: toolDraw ? 'none' : 'all', cursor: 'pointer' }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  setMeasureLine(null)
                  showToast('Đã xoá thước đo', 'info')
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setMeasureLine(null)
                  showToast('Đã xoá thước đo', 'info')
                }}
              >
                <title>Nhấp chuột để xoá thước đo</title>
                <rect x={-44} y={-14} width={88} height={20} rx={5} fill="#f43f5e" />
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={10.5}
                  fontWeight={700}
                  fontFamily="monospace"
                >
                  {Math.round(
                    Math.hypot(
                      measureLine.endX - measureLine.startX,
                      measureLine.endY - measureLine.startY
                    )
                  )}
                  px ×
                </text>
              </g>
            </svg>
          )}

          {/* Menu chuột phải cho thẻ Ghi chú */}
          {active && commentContextMenu && (() => {
            const targetComment = canvasComments.find((c) => c.id === commentContextMenu.id)
            if (!targetComment) return null
            const menuW = 220
            const menuH = 230
            const clampedLeft = Math.max(8, Math.min(window.innerWidth - menuW - 8, commentContextMenu.x))
            const clampedTop = Math.max(8, Math.min(window.innerHeight - menuH - 8, commentContextMenu.y))
            return (
              <div
                data-pm-ctx-menu="true"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  left: clampedLeft,
                  top: clampedTop,
                  zIndex: 9999,
                  minWidth: 190,
                  padding: 5,
                  borderRadius: 10,
                  background: '#0f172a',
                  border: '1px solid rgba(148, 163, 184, 0.25)',
                  boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
                  color: '#f8fafc',
                  fontSize: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(targetComment.id)
                    setEditingCommentText(targetComment.text)
                    setCommentContextMenu(null)
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  ✏️ Sửa nội dung ghi chú
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateAndSyncComments((prev) =>
                      prev.map((c) => (c.id === targetComment.id ? { ...c, resolved: !c.resolved } : c))
                    )
                    setCommentContextMenu(null)
                    showToast(
                      targetComment.resolved ? 'Đã mở lại ghi chú' : 'Đã đánh dấu hoàn thành ghi chú',
                      'ok'
                    )
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  {targetComment.resolved ? '🔄 Mở lại ghi chú' : '✅ Đánh dấu đã xong'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(targetComment.text).catch(() => {})
                    setCommentContextMenu(null)
                    showToast('Đã sao chép nội dung ghi chú', 'ok')
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  📋 Sao chép nội dung
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateAndSyncComments((prev) => [
                      ...prev,
                      {
                        ...targetComment,
                        id: `comment-${Date.now()}`,
                        x: targetComment.x + 20,
                        y: targetComment.y + 20,
                      },
                    ])
                    setCommentContextMenu(null)
                    showToast('Đã nhân bản thẻ ghi chú', 'ok')
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  📑 Nhân bản thẻ ghi chú
                </button>
                <div style={{ height: 1, background: 'rgba(148, 163, 184, 0.2)', margin: '2px 4px' }} />
                <button
                  type="button"
                  onClick={() => {
                    updateAndSyncComments((prev) => prev.filter((c) => c.id !== targetComment.id))
                    setCommentContextMenu(null)
                    showToast(`Đã xoá "${targetComment.text}"`, 'info')
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'transparent',
                    color: '#f87171',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  🗑️ Xoá thẻ ghi chú này
                </button>
                {(() => {
                  const curPageComments = canvasComments.filter(
                    (c) => normalizeCommentRoute(c.route) === normalizeCommentRoute(activeCommentRoute)
                  )
                  if (curPageComments.length <= 1) return null
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const curRoute = normalizeCommentRoute(activeCommentRoute)
                        updateAndSyncComments((prev) => prev.filter((c) => normalizeCommentRoute(c.route) !== curRoute))
                        setCommentContextMenu(null)
                        showToast('Đã xoá toàn bộ ghi chú trên trang này', 'info')
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '6px 10px',
                        borderRadius: 6,
                        border: 'none',
                        background: 'transparent',
                        color: '#f87171',
                        cursor: 'pointer',
                        fontSize: 12,
                      }}
                    >
                      🧹 Xoá tất cả ghi chú trang này ({curPageComments.length})
                    </button>
                  )
                })()}
              </div>
            )
          })()}

          {/* Hộp thoại Chia sẻ dự án qua trình duyệt Web (Chỉ xem & Ghi chú) */}
          {active && isShareOpen && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                top: 38,
                right: 'min(110px, max(8px, calc(100vw - 436px)))',
                zIndex: 9998,
                width: 420,
                maxWidth: 'calc(100vw - 16px)',
                padding: 16,
                borderRadius: 14,
                background: 'var(--panel)',
                border: '1px solid var(--line)',
                boxShadow: 'var(--shadow-lg, 0 16px 40px rgba(0, 0, 0, 0.35))',
                color: 'var(--text)',
                fontSize: 12.5,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13.5 }}>
                  <span>🌐 Chia sẻ dự án trên Trình duyệt Web</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsShareOpen(false)}
                  title="Đóng (Esc)"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-3)',
                    cursor: 'pointer',
                    padding: 4,
                  }}
                >
                  <X size={15} />
                </button>
              </div>

              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--color-info-muted)',
                  border: '1px solid var(--line)',
                  color: 'var(--color-info-text)',
                  fontSize: 11.5,
                  lineHeight: 1.5,
                }}
              >
                🔒 <b>Chế độ Chỉ xem & Ghi chú:</b> Người nhận mở link trên trình duyệt web sẽ dùng được dự án như web/app thật và ghim được bình luận (đồng bộ trực tiếp về máy bạn), nhưng <b>không thể sửa giao diện hay mã nguồn</b>.
              </div>

              {/* Bật / Tắt máy chủ chia sẻ */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--text-2)', fontSize: 12 }}>
                  Trạng thái:{' '}
                  <b style={{ color: shareState.active ? 'var(--color-success-text)' : 'var(--color-error-text)' }}>
                    {shareState.active ? `Đang chia sẻ (Cổng ${shareState.port})` : 'Đang tắt'}
                  </b>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (shareState.active) {
                      const res = await api.share.stop()
                      setShareState({
                        active: res.active,
                        port: res.port,
                        localUrl: res.localUrl,
                        lanUrls: res.lanUrls || [],
                        publicUrl: res.publicUrl,
                        tunnelStatus: res.tunnelStatus,
                        tunnelError: res.tunnelError,
                      })
                      showToast('Đã tắt chia sẻ dự án', 'info')
                    } else if (projectPath) {
                      const res = await api.share.start({
                        projectPath,
                        projectName,
                        targetUrl: currentLiveUrl || url,
                        comments: canvasComments,
                      })
                      setShareState({
                        active: res.active,
                        port: res.port,
                        localUrl: res.localUrl,
                        lanUrls: res.lanUrls || [],
                        publicUrl: res.publicUrl,
                        tunnelStatus: res.tunnelStatus,
                        tunnelError: res.tunnelError,
                      })
                      showToast('Đã bật chia sẻ dự án qua Web', 'ok')
                    }
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 7,
                    border: 'none',
                    background: shareState.active ? '#ef4444' : '#0ea5e9',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: 11.5,
                    cursor: 'pointer',
                  }}
                >
                  {shareState.active ? 'Tắt chia sẻ' : 'Bật chia sẻ'}
                </button>
              </div>

              {shareState.active && (
                <>
                  {/* 1. Link Cùng mạng (LAN / Wi-Fi) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 11.5, color: 'var(--text-3)' }}>
                      1. CÙNG MẠNG (WI-FI / LAN / MÁY HIỆN TẠI)
                    </span>
                    {[...(shareState.lanUrls || []), shareState.localUrl]
                      .filter(Boolean)
                      .map((link) => (
                        <div
                          key={link}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '6px 8px',
                            borderRadius: 8,
                            background: 'var(--panel-2)',
                            border: '1px solid var(--line)',
                          }}
                        >
                          <input
                            type="text"
                            readOnly
                            value={link}
                            style={{
                              flex: 1,
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--color-info-text)',
                              fontSize: 12,
                              fontFamily: 'monospace',
                              outline: 'none',
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(link).catch(() => {})
                              showToast(`Đã sao chép link: ${link}`, 'ok')
                            }}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              border: '1px solid var(--line)',
                              background: 'var(--panel-3)',
                              color: 'var(--text)',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            📋 Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenExternal?.(link)}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              border: 'none',
                              background: '#0ea5e9',
                              color: '#ffffff',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            ↗ Mở Web
                          </button>
                        </div>
                      ))}
                  </div>

                  {/* 2. Link Khác mạng (Internet Public Tunnel) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 11.5, color: 'var(--text-3)' }}>
                      2. KHÁC MẠNG (INTERNET — MỌI MÁY Ở BẤT KỲ ĐÂU)
                    </span>
                    {shareState.publicUrl ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: 'var(--color-success-muted)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        <input
                          type="text"
                          readOnly
                          value={shareState.publicUrl}
                          style={{
                            flex: 1,
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--color-success-text)',
                            fontSize: 12,
                            fontFamily: 'monospace',
                            outline: 'none',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(shareState.publicUrl!).catch(() => {})
                            showToast(`Đã sao chép link Internet: ${shareState.publicUrl}`, 'ok')
                          }}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: 'none',
                            background: '#16a34a',
                            color: '#ffffff',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          📋 Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenExternal?.(shareState.publicUrl!)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: 'none',
                            background: '#0ea5e9',
                            color: '#ffffff',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          ↗ Mở Web
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={shareState.tunnelStatus === 'starting'}
                        onClick={async () => {
                          setShareState((prev) => ({ ...prev, tunnelStatus: 'starting', tunnelError: undefined }))
                          const res = await api.share.startTunnel()
                          setShareState({
                            active: res.active,
                            port: res.port,
                            localUrl: res.localUrl,
                            lanUrls: res.lanUrls || [],
                            publicUrl: res.publicUrl,
                            tunnelStatus: res.tunnelStatus,
                            tunnelError: res.tunnelError,
                          })
                          if (res.publicUrl) {
                            navigator.clipboard?.writeText(res.publicUrl).catch(() => {})
                            showToast(`Đã tạo và copy link Internet: ${res.publicUrl}`, 'ok')
                          }
                        }}
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px dashed var(--line-2)',
                          background: 'var(--color-info-muted)',
                          color: 'var(--color-info-text)',
                          fontWeight: 700,
                          fontSize: 12,
                          cursor: shareState.tunnelStatus === 'starting' ? 'wait' : 'pointer',
                          textAlign: 'center',
                        }}
                      >
                        {shareState.tunnelStatus === 'starting'
                          ? '⏳ Đang khởi tạo đường hầm Internet công khai...'
                          : '🌍 Tạo link Internet công khai (Cho máy khác mạng)'}
                      </button>
                    )}
                    {shareState.tunnelError && (
                      <span style={{ color: 'var(--color-error-text)', fontSize: 11 }}>{shareState.tunnelError}</span>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="canvas__hint">
            {isSelectingForPart ? (
              <span style={{ color: '#34d399', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <BoxSelect size={13} />
                Đang ở chế độ Khoanh vùng lưu Part: Hãy kéo chuột khoanh các phần tử trên Canvas (hoặc click để chọn, bấm Esc để huỷ)
              </span>
            ) : (
              <span>▷ Soi (I) · Kéo trực tiếp phần tử để di chuyển · Kéo nền trống để chọn nhiều · Chuột phải mở menu &amp; Thuộc tính (F4)</span>
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════
            CỬA SỔ THUỘC TÍNH NỔI PHONG CÁCH CLASSIC DESKTOP IDE (KÉO THẢ & CO GIÃN TỰ DO)
            ═══════════════════════════════════════════════ */}
        {active && isPropWinOpen && typeof document !== 'undefined' && createPortal(
          <div
            className={`pm-propwin ${propWinDragMode ? 'is-dragging' : ''}`}
            role="dialog"
            aria-label="Thuộc tính phần tử"
            style={{
              left: propWinRect.x,
              top: propWinRect.y,
              width: propWinRect.width,
              height: propWinRect.height,
            }}
            onWheel={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Thanh tiêu đề kéo thả tự do */}
            <div
              className="pm-propwin__titlebar"
              onMouseDown={(e) => handlePropWinDragStart('move', e)}
              title="Kéo để di chuyển cửa sổ Thuộc tính"
            >
              <div className="pm-propwin__title">
                <Sliders size={12} style={{ flex: 'none', color: 'var(--classic-accent)' }} />
                {selectedEl ? (
                  <>
                    <code>
                      &lt;{selectedEl.tagName.toLowerCase()}&gt;
                      {selectedEl.id ? `#${selectedEl.id}` : ''}
                    </code>
                    <span>— Thuộc tính</span>
                    {multiSelection.length > 1 && (
                      <span className="pm-propwin__badge">+{multiSelection.length - 1}</span>
                    )}
                  </>
                ) : (
                  <span>Thuộc tính phần tử</span>
                )}
              </div>

              <div
                className="pm-propwin__title-actions"
                onMouseDown={(e) => e.stopPropagation()}
              >
                {selectedEl && (
                  <>
                    <button
                      type="button"
                      className="pm-propwin__iconbtn"
                      title="Sao chép CSS Selector"
                      onClick={handleCopySelector}
                    >
                      <Hash size={12} />
                    </button>
                    <button
                      type="button"
                      className="pm-propwin__iconbtn"
                      title="Nhân bản phần tử (Ctrl+D)"
                      onClick={() => void beginToolboxDuplicate()}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      className="pm-propwin__iconbtn"
                      title="Lưu phần tử thành Part (Toolbox)"
                      onClick={() => void handleOpenSavePart()}
                    >
                      <PackagePlus size={12} />
                    </button>
                    <button
                      type="button"
                      className="pm-propwin__iconbtn danger"
                      title={
                        multiSelection.length > 1
                          ? `Xoá ${multiSelection.length} phần tử đang chọn (Delete)`
                          : 'Xoá phần tử (Delete)'
                      }
                      onClick={() => void beginDeleteSelection()}
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="pm-propwin__iconbtn"
                  title="Đóng (F4)"
                  onClick={() => setIsPropWinOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {/* 4 Tab phẳng kiểu Desktop IDE */}
            <div className="pm-propwin__tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'design'}
                className={`pm-propwin__tab ${inspectorTab === 'design' ? 'active' : ''}`}
                onClick={() => setInspectorTab('design')}
              >
                <span>Thuộc tính</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'code'}
                className={`pm-propwin__tab ${inspectorTab === 'code' ? 'active' : ''}`}
                onClick={() => setInspectorTab('code')}
              >
                <span>Mã nguồn{modifiedCount > 0 ? ` (${modifiedCount})` : sourceLoc ? ' •' : ''}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'attrs'}
                className={`pm-propwin__tab ${inspectorTab === 'attrs' ? 'active' : ''}`}
                onClick={() => setInspectorTab('attrs')}
              >
                <span>Thẻ &amp; Bố cục</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'proto'}
                className={`pm-propwin__tab ${inspectorTab === 'proto' ? 'active' : ''}`}
                onClick={() => setInspectorTab('proto')}
              >
                <span>
                  Tương tác{prototypeInteractions.length > 0 ? ` (${prototypeInteractions.length})` : ''}
                </span>
              </button>
            </div>

            {selectedEl ? (
              <>
                <div className="pm-propwin__body">
                  {inspectorTab === 'design' ? (
                    <ClassicPropertyGrid
                      selectedEl={selectedEl}
                      modifiedStyles={modifiedStyles}
                      originalStyles={originalStyles?.styles}
                      activePseudoState={activePseudoState}
                      sourceFileLabel={sourceLoc ? `${sourceLoc.filePath}:${sourceLoc.lineNumber}` : null}
                      isLocatingSource={isLocatingSource}
                      focusKey={propFocusKey}
                      onApplyStyle={(styles, description) =>
                        handleApplyLiveChange(styles, undefined, { description, actionType: 'STYLE' })
                      }
                      onApplyContentAlign={handleContentAlign}
                      onApplyTextAlign={handleTextAlign}
                      onApplyText={(text) =>
                        handleApplyLiveChange(undefined, text, { description: 'Sửa nội dung chữ', actionType: 'TEXT' })
                      }
                      onChangePseudoState={handleTogglePseudoState}
                      onPickColor={(prop) => void handlePickColorRef.current(prop)}
                      onOpenAttrsTab={() => setInspectorTab('attrs')}
                      onOpenCodeTab={() => setInspectorTab('code')}
                    />
                  ) : (
                    <div className="pm-propwin__scroll-pane">
                      {inspectorTab === 'code' ? (
                    /* TAB 2: ĐỒNG BỘ MÃ NGUỒN THẬT (TWO-WAY CODE SYNC) */
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div className="canvas__source-card">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#94a3b8' }}>
                            Tệp mã nguồn tương ứng
                          </span>
                          {isLocatingSource && (
                            <span style={{ fontSize: 10, color: '#38bdf8' }}>Đang quét dự án...</span>
                          )}
                        </div>

                        {sourceLoc ? (
                          <>
                            <div className="canvas__source-badge">
                              📄 {sourceLoc.filePath} : dòng {sourceLoc.lineNumber}
                            </div>

                            {/* Badge số thay đổi đang chờ lưu */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span className="canvas__diff-badge">
                                ⚡ {modifiedCount} thay đổi đang chờ lưu
                              </span>
                            </div>

                            {/* DIFF VIEW (BEFORE & AFTER) */}
                            {diffPreview && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <span style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 600 }}>
                                  SO SÁNH MÃ NGUỒN (DIFF VIEW):
                                </span>
                                <div className="canvas__diff-container">
                                  <div className="canvas__diff-line old">
                                    <span className="canvas__diff-prefix">-</span>
                                    <span>{diffPreview.origLine}</span>
                                  </div>
                                  <div className="canvas__diff-line new">
                                    <span className="canvas__diff-prefix">+</span>
                                    <span>{diffPreview.newLine}</span>
                                  </div>
                                </div>
                              </div>
                            )}

                            <button
                              className="btn primary"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 7,
                                height: 36,
                                fontSize: 12.5,
                                fontWeight: 700,
                                borderRadius: 6,
                                background: 'linear-gradient(135deg, #10b981, #059669)',
                                color: '#fff',
                                boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                                border: 'none',
                                cursor: 'pointer',
                              }}
                              disabled={isSyncingCode}
                              onClick={handleSyncCodeToFile}
                            >
                              <Check size={14} />
                              {isSyncingCode ? 'Đang lưu vào tệp...' : '💾 Lưu thay đổi vào mã nguồn thật'}
                            </button>
                          </>
                        ) : (
                          <div style={{ padding: '16px 8px', textAlign: 'center', color: '#94a3b8', fontSize: 11.5 }}>
                            {isLocatingSource
                              ? 'Hệ thống đang quét toàn bộ thư mục dự án để tìm tệp chứa phần tử này...'
                              : 'Chưa tự động xác định được tệp nguồn. Bạn có thể mở tệp trong cây tệp bên trái để chỉnh sửa.'}
                          </div>
                        )}
                      </div>

                      <CssVariablesCard
                        variables={elementCssVariables}
                        designTokens={projectTokens}
                        computedStyles={selectedEl.computedStyles}
                        onApplyVariable={handleApplyVariableChange}
                        onApplyPropertyToken={handleApplyPropertyToken}
                        onOpenDesignTokensDialog={() => setIsTokensDialogOpen(true)}
                      />
                    </div>
                  ) : inspectorTab === 'proto' ? (
                    /* TAB 4: TƯƠNG TÁC PROTOTYPE (D2-20) */
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <PrototypeInspectorCard
                        selectedEl={selectedEl}
                        projectPath={projectPath}
                        pages={pages}
                        interactions={prototypeInteractions}
                        onSaveInteractions={handleSavePrototypeInteractions}
                        onTestTrigger={executeInteraction}
                        showToast={showToast}
                      />
                    </div>
                  ) : (
                    /* TAB 3: THUỘC TÍNH PHẦN TỬ (HỘP CÔNG CỤ) */
                    <div className="canvas__attrs-panel">
                      <div className="canvas__inspector-card">
                        <div className="canvas__inspector-card-hd">
                          <SlidersHorizontal size={13} style={{ color: '#38bdf8' }} />
                          <span>Thuộc tính HTML</span>
                        </div>

                        <div className="canvas__inspector-field">
                          <span className="canvas__inspector-field-lbl">ID</span>
                          <input
                            className="canvas__inspector-field-input"
                            value={attrsDraft.id}
                            placeholder="vd: hero-section"
                            onChange={(event) => setAttrsDraft((prev) => ({ ...prev, id: event.target.value }))}
                            onKeyDown={(event) => event.stopPropagation()}
                          />
                        </div>

                        <div className="canvas__inspector-field">
                          <span className="canvas__inspector-field-lbl">Class</span>
                          <input
                            className="canvas__inspector-field-input"
                            value={attrsDraft.className}
                            placeholder="vd: card shadow-lg"
                            onChange={(event) => setAttrsDraft((prev) => ({ ...prev, className: event.target.value }))}
                            onKeyDown={(event) => event.stopPropagation()}
                          />
                        </div>

                        <div className="canvas__inspector-field">
                          <span className="canvas__inspector-field-lbl">Nội dung văn bản</span>
                          <textarea
                            className="canvas__inspector-field-input"
                            rows={3}
                            value={attrsDraft.text}
                            disabled={!(selectedEl.isLeaf === true || selectedEl.childrenCount === 0)}
                            onChange={(event) => setAttrsDraft((prev) => ({ ...prev, text: event.target.value }))}
                            onKeyDown={(event) => event.stopPropagation()}
                          />
                          {!(selectedEl.isLeaf === true || selectedEl.childrenCount === 0) && (
                            <em className="canvas__attrs-hint">
                              Chỉ sửa được văn bản của phần tử không có phần tử con.
                            </em>
                          )}
                        </div>

                        <button
                          className="btn primary canvas__attrs-apply"
                          onClick={() => void beginToolboxAttributes()}
                        >
                          <Check size={13} /> Áp dụng & xem diff
                        </button>
                      </div>

                      {(multiSelection.length > 1 || selectedEl) && (() => {
                        const liveContentAlign = readCurrentContentAlign({
                          display: modifiedStyles.display ?? selectedEl?.computedStyles?.display,
                          flexDirection: modifiedStyles.flexDirection ?? selectedEl?.computedStyles?.flexDirection,
                          textAlign: modifiedStyles.textAlign ?? selectedEl?.computedStyles?.textAlign,
                          justifyContent: modifiedStyles.justifyContent ?? selectedEl?.computedStyles?.justifyContent,
                          alignItems: modifiedStyles.alignItems ?? selectedEl?.computedStyles?.alignItems,
                          justifyItems: modifiedStyles.justifyItems ?? selectedEl?.computedStyles?.justifyItems,
                        })
                        return (
                        <div className="canvas__inspector-card">
                          <div className="canvas__inspector-card-hd">
                            <Layers size={13} style={{ color: '#a78bfa' }} />
                            <span>
                              {multiSelection.length > 1
                                ? `Căn vị trí & Nội dung (${multiSelection.length} phần tử)`
                                : `Căn lề (<${(selectedEl?.tagName || 'div').toLowerCase()}>)`}
                            </span>
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 0' }}>
                            {/* 1. Căn vị trí của phần tử (khối ngoài) — chuẩn Figma Alignment Bar */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              <div style={{ fontSize: 10.5, color: 'var(--text-3)' }}>
                                {multiSelection.length > 1
                                  ? '1. Căn vị trí các phần tử theo nhau'
                                  : '1. Căn vị trí phần tử trong khung cha'}
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 3 }}>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn lề trái các phần tử" : "Căn khối phần tử sang trái khung cha"}
                                  onClick={() => handleAlignSelection('left')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignLeft size={13} />
                                </button>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn giữa ngang các phần tử" : "Căn khối phần tử vào giữa ngang khung cha"}
                                  onClick={() => handleAlignSelection('center')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignCenter size={13} />
                                </button>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn lề phải các phần tử" : "Căn khối phần tử sang phải khung cha"}
                                  onClick={() => handleAlignSelection('right')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignRight size={13} />
                                </button>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn lề trên các phần tử" : "Căn khối phần tử lên trên khung cha"}
                                  onClick={() => handleAlignSelection('top')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignStartVertical size={13} />
                                </button>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn giữa dọc các phần tử" : "Căn khối phần tử vào giữa dọc khung cha"}
                                  onClick={() => handleAlignSelection('middle')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignCenterVertical size={13} />
                                </button>
                                <button
                                  className="pm-ibtn"
                                  title={multiSelection.length > 1 ? "Căn lề dưới các phần tử" : "Căn khối phần tử xuống dưới khung cha"}
                                  onClick={() => handleAlignSelection('bottom')}
                                  style={{ height: 26, width: '100%' }}
                                >
                                  <AlignEndVertical size={13} />
                                </button>
                              </div>
                            </div>

                            {/* 2. Căn nội dung BÊN TRONG phần tử — chuẩn Figma Auto Layout 3×3 + NetBeans H/V */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <div style={{ fontSize: 10.5, color: 'var(--text-3)' }}>
                                2. Căn nội dung bên trong (chữ &amp; phần tử con)
                              </div>
                              <div className="pm-align-panel">
                                <div className="pm-align-matrix is-lg" role="grid" aria-label="Lưới căn nội dung 9 vị trí">
                                  {(['top', 'middle', 'bottom'] as const).map((v) =>
                                    (['left', 'center', 'right'] as const).map((h) => {
                                      const active =
                                        liveContentAlign.horizontal === h && liveContentAlign.vertical === v
                                      const vLabel = v === 'top' ? 'Trên' : v === 'middle' ? 'Giữa dọc' : 'Dưới'
                                      const hLabel = h === 'left' ? 'Trái' : h === 'center' ? 'Giữa ngang' : 'Phải'
                                      return (
                                        <button
                                          key={`${v}-${h}`}
                                          type="button"
                                          className={`pm-align-matrix__cell ${active ? 'active' : ''}`}
                                          title={`Căn nội dung bên trong: ${vLabel} – ${hLabel}`}
                                          onClick={() => handleContentAlign({ horizontal: h, vertical: v })}
                                        >
                                          <span className="pm-align-matrix__dot" />
                                        </button>
                                      )
                                    }),
                                  )}
                                </div>
                                <div className="pm-align-panel__side">
                                  <div className="pm-align-textbar" role="group" aria-label="Căn ngang chữ">
                                    {(
                                      [
                                        { val: 'left' as const, label: 'Căn chữ trái', Icon: AlignLeft },
                                        { val: 'center' as const, label: 'Căn chữ giữa', Icon: AlignCenter },
                                        { val: 'right' as const, label: 'Căn chữ phải', Icon: AlignRight },
                                        { val: 'justify' as const, label: 'Căn đều 2 bên', Icon: AlignJustify },
                                      ]
                                    ).map(({ val, label, Icon }) => (
                                      <button
                                        key={val}
                                        type="button"
                                        className={`pm-align-textbar__btn ${liveContentAlign.textAlign === val ? 'active' : ''}`}
                                        title={label}
                                        onClick={() => handleTextAlign(val)}
                                      >
                                        <Icon size={12} />
                                      </button>
                                    ))}
                                  </div>
                                  <div className="pm-align-textbar" role="group" aria-label="Căn dọc nội dung">
                                    {(
                                      [
                                        { val: 'top' as const, label: 'Nội dung lên trên', Icon: AlignStartVertical },
                                        { val: 'middle' as const, label: 'Nội dung giữa dọc', Icon: AlignCenterVertical },
                                        { val: 'bottom' as const, label: 'Nội dung xuống dưới', Icon: AlignEndVertical },
                                      ]
                                    ).map(({ val, label, Icon }) => (
                                      <button
                                        key={val}
                                        type="button"
                                        className={`pm-align-textbar__btn ${liveContentAlign.vertical === val ? 'active' : ''}`}
                                        title={label}
                                        onClick={() => handleContentAlign({ vertical: val })}
                                      >
                                        <Icon size={12} />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {multiSelection.length > 1 && (
                              <>
                                <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 2 }}>Khoảng cách đều (Distribution)</div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                                  <button
                                    className="btn secondary"
                                    style={{ height: 26, fontSize: 10.5, padding: '0 6px', gap: 4, justifyContent: 'center' }}
                                    title="Phân bổ khoảng cách ngang đều nhau (tối thiểu 3 phần tử)"
                                    onClick={() => handleDistributeSelection('horizontal')}
                                  >
                                    <AlignHorizontalDistributeCenter size={12} /> Cách đều ngang
                                  </button>
                                  <button
                                    className="btn secondary"
                                    style={{ height: 26, fontSize: 10.5, padding: '0 6px', gap: 4, justifyContent: 'center' }}
                                    title="Phân bổ khoảng cách dọc đều nhau (tối thiểu 3 phần tử)"
                                    onClick={() => handleDistributeSelection('vertical')}
                                  >
                                    <AlignVerticalDistributeCenter size={12} /> Cách đều dọc
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                        )
                      })()}

                      <div className="canvas__inspector-card">
                        <div className="canvas__inspector-card-hd">
                          <Copy size={13} style={{ color: '#a78bfa' }} />
                          <span>Thao tác nhanh</span>
                        </div>
                        <div className="canvas__attrs-quick">
                          <button className="btn secondary" onClick={() => void beginToolboxDuplicate()}>
                            <Copy size={12} /> Nhân bản (Ctrl+D)
                          </button>
                          <button
                            className="btn secondary"
                            onClick={copySelection}
                            title="Sao chép phần tử đang chọn để dán sang trang khác (Ctrl+C)"
                          >
                            <Copy size={12} /> Sao chép (Ctrl+C)
                          </button>
                          <button
                            className="btn secondary"
                            onClick={() => void pasteSelection()}
                            title="Dán phần tử từ bộ nhớ tạm vào trang hiện tại (Ctrl+V)"
                          >
                            <ClipboardPaste size={12} /> Dán (Ctrl+V)
                          </button>
                          <button className="btn secondary canvas__attrs-danger" onClick={() => void beginDeleteSelection()}>
                            <Trash2 size={12} />{' '}
                            {multiSelection.length > 1 ? `Xoá ${multiSelection.length} phần tử (Delete)` : 'Xoá (Delete)'}
                          </button>
                        </div>
                        <p className="canvas__attrs-hint">
                          Mọi thay đổi đều hiển thị diff trước khi ghi và có thể hoàn tác bằng Ctrl+Z.
                        </p>
                      </div>
                    </div>
                  )}
                    </div>
                  )}
                </div>

                {/* Thanh đáy cửa sổ phẳng chuẩn Classic Desktop IDE */}
                <div className="pm-propwin__footer">
                  <div className="pm-propwin__status" title={isDirtyBuffer ? 'Có thay đổi chưa lưu trong RAM (Ctrl+S)' : 'Mã nguồn đã đồng bộ sạch'}>
                    <span className={`pm-propwin__dot ${isDirtyBuffer ? 'dirty' : ''}`} />
                    <span>{isDirtyBuffer ? 'Chưa lưu RAM' : 'Đã đồng bộ'}</span>
                  </div>
                  <button
                    type="button"
                    className="pm-propwin__btn"
                    onClick={handleResetOriginal}
                    title="Khôi phục thuộc tính và kích thước ban đầu"
                  >
                    <RotateCcw size={11} /> Khôi phục
                  </button>
                  <button
                    type="button"
                    className={`pm-propwin__btn ${isDirtyBuffer ? 'primary' : ''}`}
                    disabled={isSyncingCode}
                    onClick={async () => {
                      setIsSyncingCode(true)
                      await saveAllDirtyWithPendingLocates(showToast)
                      setIsSyncingCode(false)
                    }}
                    title="Lưu tất cả thay đổi vào tệp mã nguồn thật (Ctrl+S)"
                  >
                    <Check size={11} /> {isDirtyBuffer ? 'Lưu (Ctrl+S)' : 'Đã lưu'}
                  </button>
                </div>
              </>
            ) : inspectorTab === 'proto' ? (
              <>
                <div className="pm-propwin__body">
                  <div className="pm-propwin__scroll-pane">
                    <PrototypeInspectorCard
                      selectedEl={null}
                      projectPath={projectPath}
                      pages={pages}
                      interactions={prototypeInteractions}
                      onSaveInteractions={handleSavePrototypeInteractions}
                      onTestTrigger={executeInteraction}
                      showToast={showToast}
                    />
                  </div>
                </div>
                <div className="pm-propwin__footer">
                  <span className="pm-propwin__status">Chưa chọn phần tử trên Canvas</span>
                </div>
              </>
            ) : (
              <>
                <div className="pm-propwin__empty">
                  <h4>Chưa chọn phần tử nào</h4>
                  <p style={{ margin: 0 }}>
                    Nhấp <b>chuột phải</b> lên bất kỳ thành phần nào trên trang xem trước (kể cả khi chưa bật chế độ Soi), hoặc bật chế độ Soi rồi nhấp chọn — cửa sổ này sẽ tự cập nhật theo phần tử bạn chọn.
                  </p>
                  <div className="pm-propwin__empty-keys">
                    <span>Menu nhanh &amp; Thuộc tính</span>
                    <kbd>Chuột phải</kbd>
                    <span>Mở / đóng cửa sổ này</span>
                    <kbd>F4</kbd>
                    <span>Bật / tắt chọn &amp; kéo thả</span>
                    <kbd>I</kbd>
                    <span>Đóng cửa sổ</span>
                    <kbd>Esc</kbd>
                  </div>
                </div>
                <div className="pm-propwin__footer">
                  <span className="pm-propwin__status">Sẵn sàng</span>
                </div>
              </>
            )}

            {/* Tay kéo co giãn 2 chiều góc dưới-phải */}
            <div
              className="pm-propwin__resize-se"
              onMouseDown={(e) => handlePropWinDragStart('resize', e)}
              title="Kéo để thay đổi kích thước cửa sổ Thuộc tính"
            />
          </div>,
          document.body,
        )}

        {isPageFlowOpen && (
          <MultiPageCanvas
            projectName={projectName}
            projectPath={projectPath}
            pages={pages}
            previewUrl={url ?? currentLiveUrl}
            currentRoute={currentRoute ?? null}
            onNotify={(kind, message) => showToast(message, kind)}
            onOpenPage={(route) => {
              setIsPageFlowOpen(false)
              onOpenPage?.(route)
            }}
            onClose={() => setIsPageFlowOpen(false)}
          />
        )}
      </div>

      {/* Thanh đường dẫn thẻ cha-con (DOM Breadcrumb) & trạng thái X-Ray / Ẩn tạm ở đáy Canvas */}
      {!isPageFlowOpen && (isInspectMode || hiddenElements.length > 0 || isXrayMode) && (() => {
        const trail: CanvasAncestorInfo[] =
          isInspectMode && selectedEl
            ? selectedEl.ancestors && selectedEl.ancestors.length > 0
              ? selectedEl.ancestors
              : [
                  {
                    uid: selectedEl.uid || '',
                    tagName: selectedEl.tagName,
                    id: selectedEl.id,
                    className: selectedEl.className,
                    label: formatAncestorLabel(selectedEl.tagName, selectedEl.id, selectedEl.className),
                  },
                ]
            : []
        return (
          <div className="canvas__breadcrumb" data-testid="canvas-breadcrumb">
            <div
              className="canvas__crumb-trail"
              onMouseLeave={() => hoverElementByUid(null)}
            >
              {trail.length > 0 ? (
                <>
                  <span className="canvas__crumb-root">body</span>
                  {trail.map((node, idx) => {
                    const isCurrent = idx === trail.length - 1
                    return (
                      <span key={`${node.uid || node.label}-${idx}`} className="canvas__crumb-item">
                        <ChevronRight size={10} className="canvas__crumb-sep" />
                        <button
                          type="button"
                          className={`canvas__crumb-btn ${isCurrent ? 'is-current' : ''}`}
                          title={isCurrent ? `Đang chọn: ${node.label}` : `Bấm để chọn thẻ ${node.label}`}
                          data-testid={`canvas-crumb-${idx}`}
                          onMouseEnter={() => {
                            if (node.uid && !isCurrent) hoverElementByUid(node.uid)
                          }}
                          onClick={() => {
                            if (node.uid) selectElementByUid(node.uid)
                          }}
                        >
                          {node.label}
                        </button>
                      </span>
                    )
                  })}
                </>
              ) : (
                <span className="canvas__crumb-root">
                  {isXrayMode
                    ? 'Đang bật chế độ X-Ray'
                    : hiddenElements.length > 0
                      ? 'Đang có phần tử ẩn tạm'
                      : 'Chọn một phần tử trên trang để xem đường dẫn thẻ'}
                </span>
              )}
            </div>

            <div className="canvas__crumb-right">
              {hiddenElements.length > 0 && (
                <button
                  type="button"
                  className="canvas__crumb-hidden-btn"
                  onClick={unhideAllElements}
                  data-testid="canvas-crumb-unhide-btn"
                  title="Bấm để hiện lại toàn bộ phần tử đang ẩn tạm"
                >
                  <Eye size={11} />
                  <span>Hiện lại {hiddenElements.length} ẩn</span>
                </button>
              )}
              {isXrayMode && (
                <span className="canvas__crumb-xray" data-testid="canvas-crumb-xray-badge">
                  X-Ray
                </span>
              )}
              {trail.length > 0 && (
                <span className="canvas__crumb-hint">Alt+Click mở code · ↑↓←→ dịch chuyển</span>
              )}
            </div>
          </div>
        )
      })()}

      {isTokensDialogOpen && (
        <DesignTokensDialog
          projectPath={projectPath}
          projectName={projectName}
          onClose={() => setIsTokensDialogOpen(false)}
          showToast={showToast}
          onTokensUpdated={(t) => setProjectTokens(t)}
        />
      )}

      {/* D2-12 — Eyedropper (Hộp thoại kết quả hút màu & hướng dẫn cấp quyền) */}
      {(eyedropperResult || eyedropperError) && (
        <EyedropperResultModal
          result={eyedropperResult}
          error={eyedropperError}
          hasSelectedElement={Boolean(selectedEl)}
          onClose={() => {
            setEyedropperResult(null)
            setEyedropperError(null)
          }}
          onApplyStyle={(prop, val) => {
            if (selectedEl) {
              handleApplyLiveChange({ [prop]: val }, undefined, {
                description: `Hút màu ${val} vào ${prop}`,
              })
              showToast(`Đã áp dụng màu ${val.toUpperCase()} vào ${prop}!`, 'ok')
              setEyedropperResult(null)
            }
          }}
          onSaveToken={handleSaveColorToken}
          onRetryWithFallback={(color) => {
            const hex = normalizeHex(color)
            setEyedropperError(null)
            setEyedropperResult({ hex, rgba: hexToRgba(hex, 1) })
          }}
        />
      )}

      {/* ── Menu ngữ cảnh chuột phải chuẩn Classic IDE (chỉ giữ mục dùng được 100%) ── */}
      {active && canvasContextMenu && (() => {
        const isMulti = multiSelection.length > 1
        const canEditLeafText =
          !isMulti && (canvasContextMenu.info.isLeaf === true || canvasContextMenu.info.childrenCount === 0)
        const menuW = 244
        const menuH = 520
        const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, canvasContextMenu.x))
        const top = Math.max(8, Math.min(window.innerHeight - menuH - 8, canvasContextMenu.y))
        const flipSubmenuLeft = left + menuW + 345 > window.innerWidth
        const subCls = `pm-ctx__submenu ${flipSubmenuLeft ? 'flip-left' : ''}`
        const relatedUniqueFiles = Array.from(new Set(contextRelatedSources.items.map((it) => it.fullPath)))
        return (
          <div
            className="pm-ctx"
            role="menu"
            style={{ left, top }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="pm-ctx__hd">
              {isMulti ? (
                <span className="pm-ctx__tag">{multiSelection.length} phần tử đang chọn</span>
              ) : (
                <>
                  <span className="pm-ctx__tag">
                    &lt;{canvasContextMenu.info.tagName.toLowerCase()}&gt;
                  </span>
                  {canvasContextMenu.info.id && (
                    <span className="pm-ctx__id">#{canvasContextMenu.info.id}</span>
                  )}
                </>
              )}
            </div>

            {canEditLeafText && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  setInspectorTab('design')
                  setIsPropWinOpen(true)
                  setPropFocusKey((prev) => ({ seq: (prev?.seq ?? 0) + 1, key: 'textContent' }))
                  setCanvasContextMenu(null)
                }}
              >
                <Type size={12} />
                <span>Sửa nội dung chữ…</span>
              </button>
            )}

            {!isMulti && canvasContextMenu.info.parent?.uid && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  selectParentElement(canvasContextMenu.info)
                  setCanvasContextMenu(null)
                }}
              >
                <ArrowUp size={12} />
                <span>Chọn thẻ cha ({canvasContextMenu.info.parent.tag})</span>
              </button>
            )}

            {!isMulti && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  setInspectorTab('attrs')
                  setIsPropWinOpen(true)
                  setCanvasContextMenu(null)
                }}
              >
                <Hash size={12} />
                <span>Sửa ID / Class…</span>
              </button>
            )}

            {/* Submenu 1: Căn vị trí của khối phần tử (theo khung cha / giữa các phần tử chọn) */}
            <div className="pm-ctx__subwrap">
              <button type="button" className="pm-ctx__item">
                <Move size={12} />
                <span>Căn vị trí phần tử</span>
                <ChevronRight size={12} className="pm-ctx__chevron" />
              </button>
              <div className={subCls}>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('left')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignLeft size={12} />
                  <span>Căn lề trái</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('center')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignCenter size={12} />
                  <span>Căn giữa ngang</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('right')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignRight size={12} />
                  <span>Căn lề phải</span>
                </button>
                <div className="pm-ctx__divider" />
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('top')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignStartVertical size={12} />
                  <span>Căn lề trên</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('middle')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignCenterVertical size={12} />
                  <span>Căn giữa dọc</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleAlignSelection('bottom')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignEndVertical size={12} />
                  <span>Căn lề dưới</span>
                </button>
                {multiSelection.length >= 3 && (
                  <>
                    <div className="pm-ctx__divider" />
                    <button
                      type="button"
                      className="pm-ctx__item"
                      onClick={() => {
                        handleDistributeSelection('horizontal')
                        setCanvasContextMenu(null)
                      }}
                    >
                      <AlignHorizontalDistributeCenter size={12} />
                      <span>Cách đều ngang</span>
                    </button>
                    <button
                      type="button"
                      className="pm-ctx__item"
                      onClick={() => {
                        handleDistributeSelection('vertical')
                        setCanvasContextMenu(null)
                      }}
                    >
                      <AlignVerticalDistributeCenter size={12} />
                      <span>Cách đều dọc</span>
                    </button>
                  </>
                )}
                <div className="pm-ctx__divider" />
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleApplyLiveChange({ width: 'auto', height: 'auto' }, undefined, {
                      description: 'Đặt kích thước mặc định',
                      actionType: 'STYLE',
                    })
                    setCanvasContextMenu(null)
                  }}
                >
                  <RotateCcw size={12} />
                  <span>Đặt lại kích thước gốc</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleResetElementPosition()
                    setCanvasContextMenu(null)
                  }}
                >
                  <Move size={12} />
                  <span>Đặt lại vị trí gốc</span>
                </button>
              </div>
            </div>

            {/* Submenu 2: Căn nội dung BÊN TRONG phần tử (chữ & phần tử con — chuẩn Figma/NetBeans) */}
            <div className="pm-ctx__subwrap">
              <button type="button" className="pm-ctx__item">
                <AlignLeft size={12} />
                <span>Căn nội dung bên trong</span>
                <ChevronRight size={12} className="pm-ctx__chevron" />
              </button>
              <div className={subCls}>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ horizontal: 'left' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignLeft size={12} />
                  <span>Nội dung sang trái</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ horizontal: 'center' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignCenter size={12} />
                  <span>Nội dung giữa ngang</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ horizontal: 'right' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignRight size={12} />
                  <span>Nội dung sang phải</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleTextAlign('justify')
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignJustify size={12} />
                  <span>Căn đều 2 bên (Justify)</span>
                </button>
                <div className="pm-ctx__divider" />
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ vertical: 'top' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignStartVertical size={12} />
                  <span>Nội dung lên trên</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ vertical: 'middle' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignCenterVertical size={12} />
                  <span>Nội dung giữa dọc</span>
                </button>
                <button
                  type="button"
                  className="pm-ctx__item"
                  onClick={() => {
                    handleContentAlign({ vertical: 'bottom' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignEndVertical size={12} />
                  <span>Nội dung xuống dưới</span>
                </button>
                <div className="pm-ctx__divider" />
                <button
                  type="button"
                  className="pm-ctx__item is-primary"
                  onClick={() => {
                    handleContentAlign({ horizontal: 'center', vertical: 'middle' })
                    setCanvasContextMenu(null)
                  }}
                >
                  <AlignCenter size={12} />
                  <span>Chính giữa (Ngang + Dọc)</span>
                </button>
              </div>
            </div>

            <div className="pm-ctx__divider" />

            <button
              type="button"
              className="pm-ctx__item"
              onClick={() => {
                copySelection()
                setCanvasContextMenu(null)
              }}
            >
              <Copy size={12} />
              <span>Sao chép</span>
              <span className="pm-ctx__shortcut">Ctrl+C</span>
            </button>

            <button
              type="button"
              className="pm-ctx__item"
              onClick={() => {
                void pasteSelection()
                setCanvasContextMenu(null)
              }}
              disabled={!elementClipboard.has()}
            >
              <ClipboardPaste size={12} />
              <span>Dán</span>
              <span className="pm-ctx__shortcut">Ctrl+V</span>
            </button>

            {!isMulti && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  copyElementStyles(canvasContextMenu.info)
                  setCanvasContextMenu(null)
                }}
              >
                <Paintbrush size={12} />
                <span>Sao chép Style</span>
                <span className="pm-ctx__shortcut">Ctrl+Alt+C</span>
              </button>
            )}

            <button
              type="button"
              className="pm-ctx__item"
              onClick={() => {
                pasteElementStyles()
                setCanvasContextMenu(null)
              }}
              disabled={!styleClipboard.has()}
            >
              <ClipboardPaste size={12} />
              <span>Dán Style</span>
              <span className="pm-ctx__shortcut">Ctrl+Alt+V</span>
            </button>

            {!isMulti && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  void beginToolboxDuplicate()
                  setCanvasContextMenu(null)
                }}
              >
                <Copy size={12} />
                <span>Nhân bản</span>
                <span className="pm-ctx__shortcut">Ctrl+D</span>
              </button>
            )}

            {!isMulti && (
              <button
                type="button"
                className="pm-ctx__item"
                onClick={() => {
                  void beginToolboxWrap(canvasContextMenu.info)
                  setCanvasContextMenu(null)
                }}
              >
                <SquareDashed size={12} />
                <span>Bọc trong &lt;div&gt;</span>
              </button>
            )}

            <button
              type="button"
              className="pm-ctx__item"
              onClick={() => {
                hideElementsTemporarily(isMulti ? multiSelection : [canvasContextMenu.info])
                setCanvasContextMenu(null)
              }}
            >
              <EyeOff size={12} />
              <span>Ẩn tạm (chỉ xem trước)</span>
            </button>

            <button
              type="button"
              className="pm-ctx__item is-danger"
              onClick={() => {
                void beginDeleteSelection()
                setCanvasContextMenu(null)
              }}
            >
              <Trash2 size={12} />
              <span>Xoá {isMulti ? `${multiSelection.length} phần tử` : 'phần tử'}</span>
              <span className="pm-ctx__shortcut">Del</span>
            </button>

            <div className="pm-ctx__divider" />

            <button
              type="button"
              className="pm-ctx__item"
              onClick={() => {
                const items = isMulti ? multiSelection : [canvasContextMenu.info]
                setCanvasContextMenu(null)
                setTimeout(() => {
                  void handleOpenSavePart(undefined, undefined, items)
                }, 40)
              }}
            >
              <PackagePlus size={12} />
              <span>{isMulti ? `Lưu ${multiSelection.length} phần tử thành Part…` : 'Lưu thành Part…'}</span>
            </button>

            {/* Submenu động: Đi tới mã nguồn liên quan (HTML / CSS / JS / ...) & tô màu các dòng của phần tử */}
            {!isMulti && onOpenRelatedSources && (
              <div className="pm-ctx__subwrap">
                <button type="button" className="pm-ctx__item">
                  <FileText size={12} />
                  <span>Đi tới mã nguồn</span>
                  <ChevronRight size={12} className="pm-ctx__chevron" />
                </button>
                <div className={`${subCls} is-wide`}>
                  {contextRelatedSources.loading ? (
                    <button type="button" className="pm-ctx__item" disabled>
                      <span>Đang tìm mã nguồn liên quan…</span>
                    </button>
                  ) : contextRelatedSources.items.length === 0 ? (
                    <button type="button" className="pm-ctx__item" disabled>
                      <span>Không tìm thấy tệp nguồn liên quan</span>
                    </button>
                  ) : (
                    <>
                      {contextRelatedSources.items.length >= 2 && (
                        <>
                          <button
                            type="button"
                            className="pm-ctx__item is-primary"
                            onClick={() => {
                              onOpenRelatedSources(contextRelatedSources.items)
                              setCanvasContextMenu(null)
                            }}
                          >
                            <Code2 size={12} />
                            <span>
                              {relatedUniqueFiles.length >= 2
                                ? `Mở tất cả (${relatedUniqueFiles.length} tab)`
                                : `Mở & tô màu (${contextRelatedSources.items.length} vùng)`}
                            </span>
                          </button>
                          <div className="pm-ctx__divider" />
                        </>
                      )}
                      {contextRelatedSources.items.map((src, idx) => {
                        const baseName = src.filePath.split('/').pop() || src.filePath
                        return (
                          <button
                            key={`${src.kind}-${src.fullPath}-${src.lineNumber}-${idx}`}
                            type="button"
                            className="pm-ctx__item pm-ctx__src-item"
                            title={`${src.filePath}:${src.lineNumber}${src.detail ? ` (${src.detail})` : ''}`}
                            onClick={() => {
                              onOpenRelatedSources([src])
                              setCanvasContextMenu(null)
                            }}
                          >
                            <span className={`pm-ctx__badge is-${src.kind}`}>{src.badge}</span>
                            <span className="pm-ctx__src-file">
                              {baseName}:{src.lineNumber}
                            </span>
                            {src.detail && <span className="pm-ctx__src-detail">{src.detail}</span>}
                          </button>
                        )
                      })}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Submenu: Mã nguồn & Công cụ (chỉ hiện mục có dữ liệu thật) */}
            {!isMulti && (
              <div className="pm-ctx__subwrap">
                <button type="button" className="pm-ctx__item">
                  <Code2 size={12} />
                  <span>Mã nguồn</span>
                  <ChevronRight size={12} className="pm-ctx__chevron" />
                </button>
                <div className={subCls}>
                  <button
                    type="button"
                    className="pm-ctx__item"
                    onClick={() => {
                      setInspectorTab('code')
                      setIsPropWinOpen(true)
                      setCanvasContextMenu(null)
                    }}
                  >
                    <Code2 size={12} />
                    <span>Xem tệp nguồn &amp; Diff…</span>
                  </button>
                  {canvasContextMenu.info.outerHTML && (
                    <button
                      type="button"
                      className="pm-ctx__item"
                      onClick={() => {
                        void navigator.clipboard.writeText(canvasContextMenu.info.outerHTML!)
                        showToast('Đã sao chép mã HTML phần tử.', 'ok')
                        setCanvasContextMenu(null)
                      }}
                    >
                      <Copy size={12} />
                      <span>Sao chép mã HTML</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="pm-ctx__item"
                    onClick={() => {
                      void copyElementCss(canvasContextMenu.info)
                      setCanvasContextMenu(null)
                    }}
                  >
                    <Code2 size={12} />
                    <span>Sao chép CSS</span>
                  </button>
                  {canvasContextMenu.info.selector && (
                    <button
                      type="button"
                      className="pm-ctx__item"
                      onClick={() => {
                        if (canvasContextMenu.info.selector) {
                          void navigator.clipboard.writeText(canvasContextMenu.info.selector)
                          showToast('Đã sao chép CSS Selector.', 'ok')
                        }
                        setCanvasContextMenu(null)
                      }}
                    >
                      <Hash size={12} />
                      <span>Sao chép CSS Selector</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="pm-ctx__divider" />

            <button
              type="button"
              className="pm-ctx__item is-ai"
              onClick={() => {
                const items = isMulti ? multiSelection : [canvasContextMenu.info]
                const primary = canvasContextMenu.info
                const matchedLoc = selectedEl?.uid === primary.uid ? sourceLoc : null
                setCanvasContextMenu(null)
                onOpenAIPanel?.()
                window.dispatchEvent(
                  new CustomEvent('pixelmind:ai-attach-elements', {
                    detail: {
                      items,
                      filePath: matchedLoc?.filePath,
                      lineNumber: matchedLoc?.lineNumber,
                      route: currentRouteRef.current || currentRoute || '/',
                    },
                  }),
                )
              }}
            >
              <Sparkles size={12} />
              <span>{isMulti ? `Hỏi AI về ${multiSelection.length} phần tử…` : 'Hỏi AI về phần tử này…'}</span>
            </button>

            <button
              type="button"
              className="pm-ctx__item is-primary"
              onClick={() => {
                setInspectorTab('design')
                setIsPropWinOpen(true)
                setCanvasContextMenu(null)
              }}
            >
              <Sliders size={12} />
              <span>Thuộc tính (Properties)…</span>
              <span className="pm-ctx__shortcut">F4</span>
            </button>
          </div>
        )
      })()}

      <MutationDiffDialog
        open={Boolean(pendingMutation)}
        title={pendingMutation?.title || 'Xác nhận thay đổi mã nguồn'}
        subtitle={pendingMutation?.subtitle}
        preview={pendingMutation?.preview ?? null}
        busy={mutationBusy}
        confirmLabel={
          pendingMutation?.mode === 'delete'
            ? 'Xoá khỏi mã nguồn'
            : pendingMutation?.mode === 'duplicate'
              ? 'Nhân bản trong mã nguồn'
              : pendingMutation?.mode === 'wrap'
                ? 'Bọc trong <div>'
                : pendingMutation?.mode === 'attributes'
                  ? 'Ghi thuộc tính'
                  : 'Chèn vào mã nguồn'
        }
        onCancel={() => {
          if (!mutationBusy) setPendingMutation(null)
        }}
        onConfirm={(customBlock?: string) => void applyPendingMutation(customBlock)}
        onPreviewOnly={() => void applyPreviewOnlyMutation()}
      />

      <SavePartModal
        open={savePartModalOpen}
        initialHtml={savePartHtml}
        initialCss={savePartCss}
        initialJs={savePartJs}
        initialPreview={savePartPreviewImage}
        stylesheetLinks={savePartStylesheets}
        language="html"
        projectPath={projectPath}
        onClose={() => setSavePartModalOpen(false)}
        onPickFromCanvas={handleStartPartLasso}
        onSaved={(_part) => {
          window.dispatchEvent(new CustomEvent('pm:custom-parts-changed'))
        }}
        onShowToast={(kind, text) => showToast(text, kind)}
      />

      {/* D2-16: Hộp thoại Xuất ảnh PNG */}
      {active && (
        <ExportPngModal
          isOpen={isExportPngModalOpen}
          onClose={() => setIsExportPngModalOpen(false)}
          projectName={projectName}
          hasSelectedElement={Boolean(selectedEl)}
          selectedElementName={
            selectedEl
              ? `${selectedEl.tagName.toLowerCase()}${selectedEl.className ? '.' + selectedEl.className.split(/\s+/)[0] : ''}`
              : undefined
          }
          onCapture={handleCapturePng}
          onSavePng={handleSaveCapturedPng}
          onCopyPng={handleCopyCapturedPng}
          showToast={showToast}
        />
      )}

      {/* D2-17: Hộp thoại Xuất file PDF */}
      {active && (
        <ExportPdfModal
          isOpen={isExportPdfModalOpen}
          onClose={() => setIsExportPdfModalOpen(false)}
          projectName={projectName}
          currentRoute={currentRoute ?? undefined}
          onExportPdf={handleExportPdf}
          showToast={showToast}
        />
      )}

    </div>
  )
}

export default CanvasArea
