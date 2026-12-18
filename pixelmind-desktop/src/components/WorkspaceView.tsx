import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels'
import {
  Columns2,
  Copy,
  FileCode2,
  FileText,
  FolderOpen,
  FolderTree,
  Globe2,
  History,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  Boxes,
  Palette,
  Play,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import type { AiChange } from '@shared/ai'
import type {
  CodeLineRange,
  FileContent,
  FileNode,
  ProjectDiagnosis,
  ProjectPage,
  ProjectRecord,
  ProjectStat,
  RelatedSourceFile,
  RunLog,
  RunState,
  Settings,
} from '@shared/types'
import { parseRunError } from '../lib/errorParser'
import type { FileSearchRange } from '../../shared/api'
import { toWorkspaceCanvasSettings } from '../lib/canvasSettings'
import type { CanvasElementLocateHint } from '../lib/canvasQol'
import {
  disambiguateTabLabels,
  extractChangedRangesFromDiff,
  toRelativeProjectPath,
  type AskAiCodePayload,
} from '../lib/workspaceQol'
import { editorBuffer } from '../lib/editorBuffer'
import {
  LAYOUT_KEYS,
  PANEL_SIZE_DEFAULTS,
  PANEL_SIZE_LIMITS,
  persistFlag,
  persistPanelSizes,
  readPanelSizes,
  readStoredFlag,
  type PanelSizeKey,
  type PanelSizeMap,
} from '../lib/layoutPrefs'
import WorkspaceSidebar, { type ReferenceAsset, type SidebarTab } from './WorkspaceSidebar'
import FileViewer from './FileViewer'
import CanvasArea from './CanvasArea'
import LogPanel from './LogPanel'
import RunSidebar from './RunSidebar'
import AIPanel from './AIPanel'
import type { AiSelectedElement, AiTab } from '../lib/aiMock'

interface WorkspaceViewProps {
  project: ProjectRecord | null
  tree: FileNode[]
  treeLoading: boolean
  file: FileContent | null
  fileLoading: boolean
  selectedPath: string | null
  initialLine?: number | null
  /** Vùng khớp tìm kiếm cần đánh dấu trong dòng (0-based). */
  initialMatch?: FileSearchRange | null
  /** Các đoạn dòng cần tô màu highlight trên tab mã nguồn hiện tại. */
  highlightRanges?: CodeLineRange[] | null
  /** Mở một hoặc nhiều tab mã nguồn liên quan tới phần tử và highlight đúng các dòng tương ứng. */
  onOpenRelatedSources?: (targets: RelatedSourceFile[]) => void
  query: string
  onQuery: (value: string) => void
  onSelectFile: (node: FileNode, initialLine?: number, match?: FileSearchRange) => void
  onRefresh: () => void
  onOpenFolder: () => void
  run: RunState | null
  logs: RunLog[]
  onRun: () => void
  onStop: () => void
  onClearLogs: () => void
  settings: Settings
  stats: ProjectStat | null
  branch: string | null
  script: string
  diagnosis?: ProjectDiagnosis | null
  installing?: boolean
  onScript: (value: string) => void
  customCommand?: string
  onCustomCommand?: (value: string) => void
  onSaveCustomCommand?: (value: string) => void
  /** URL xem trước do App quản lý (đã nắn chỉnh route) — ưu tiên hơn run.url. */
  previewUrl?: string | null
  onSettings: () => void
  onReveal: () => void
  onOpenExternal: (url: string) => void
  onShowInFolder: (path: string) => void
  onOpenFileExternal: (path: string) => void
  onOpenDiagnosis?: () => void
  onInstall?: () => void
  updatingDb?: boolean
  onDatabaseUpdate?: () => void
  onCreateIndexHtml?: () => void
  onAddDevScript?: () => void
  activeTab: 'file' | 'preview'
  onActiveTab: (tab: 'file' | 'preview') => void
  tabs: string[]
  onCloseTab: (path: string) => void
  onCloseOtherTabs?: (keepPath: string) => void
  onCloseTabsToRight?: (anchorPath: string) => void
  onCloseAllTabs?: () => void
  onSelectTab: (path: string) => void
  isSidebarOpen?: boolean
  onToggleSidebar?: () => void
  isBottomPanelOpen?: boolean
  onToggleBottomPanel?: () => void
  isRightPanelOpen?: boolean
  onToggleRightPanel?: () => void
  sidebarTab?: SidebarTab
  onSidebarTabChange?: (tab: SidebarTab) => void
  onOpenPage?: (route: string) => void
  onAddPage?: () => void
  onEditPage?: (page: ProjectPage) => void
  onDeletePage?: (page: ProjectPage) => void
  onDuplicatePage?: (page: ProjectPage) => void
  onOpenParamChooser?: (page: ProjectPage) => void
  currentRoute?: string
  onUrlChange?: (url: string, pathname: string) => void
  onOpenTokens?: () => void
  onShowToast?: (kind: 'ok' | 'err' | 'info', text: string) => void
  aiPanelOpen?: boolean
  onToggleAIPanel?: () => void
  onOpenDesign?: () => void
  onOpenTheme?: () => void
  canvasReloadToken?: number
  onAIApplied?: () => void
  /** Chạy lại dự án sau khi AI sửa xong để tiến trình cũ không giữ mã lỗi. */
  onRestart?: () => void
  /** Workspace có đang là màn hình hiển thị không (vẫn mounted khi ẩn để giữ phiên AI). */
  active?: boolean
}

const DEFAULT_AI_PANEL_WIDTH = PANEL_SIZE_DEFAULTS.aiPanel
const DEFAULT_SIDEBAR_WIDTH = PANEL_SIZE_DEFAULTS.sidebar
const DEFAULT_RIGHT_PANEL_WIDTH = PANEL_SIZE_DEFAULTS.rightPanel

const WorkspaceView = ({
  project,
  tree,
  treeLoading,
  file,
  fileLoading,
  selectedPath,
  initialLine,
  initialMatch,
  highlightRanges,
  onOpenRelatedSources,
  query,
  onQuery,
  onSelectFile,
  onRefresh,
  onOpenFolder,
  run,
  logs,
  onRun,
  onStop,
  onClearLogs,
  settings,
  stats,
  branch,
  script,
  diagnosis,
  installing = false,
  onScript,
  customCommand = '',
  onCustomCommand,
  onSaveCustomCommand,
  previewUrl,
  onSettings,
  onReveal,
  onOpenExternal,
  onShowInFolder,
  onOpenFileExternal,
  onOpenDiagnosis,
  onInstall,
  updatingDb = false,
  onDatabaseUpdate,
  onCreateIndexHtml,
  onAddDevScript,
  activeTab,
  onActiveTab,
  tabs,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseAllTabs,
  onSelectTab,
  isSidebarOpen = true,
  onToggleSidebar,
  isBottomPanelOpen = true,
  onToggleBottomPanel,
  isRightPanelOpen = false,
  onToggleRightPanel,
  sidebarTab = 'files',
  onSidebarTabChange,
  onOpenPage,
  onAddPage,
  onEditPage,
  onDeletePage,
  onDuplicatePage,
  onOpenParamChooser,
  currentRoute,
  onUrlChange,
  onOpenTokens,
  onShowToast,
  aiPanelOpen = false,
  onToggleAIPanel,
  onOpenDesign,
  onOpenTheme,
  canvasReloadToken = 0,
  onAIApplied,
  onRestart,
  active = true,
}: WorkspaceViewProps) => {
  const rawParsedError = useMemo(() => parseRunError(logs, run), [logs, run])
  /* AI đã build kiểm tra vượt qua → ẩn thẻ lỗi cũ; lần chạy mới thì hiện lại. */
  const [fixVerified, setFixVerified] = useState(false)
  useEffect(() => {
    setFixVerified(false)
  }, [run])
  const parsedError = fixVerified ? null : rawParsedError
  /* App có thể đã nắn chỉnh route ASP.NET Core; ưu tiên URL đó. */
  const canvasUrl = previewUrl ?? run?.url ?? null

  const logPanelRef = usePanelRef()
  const sidebarPanelRef = usePanelRef()

  /* Chống gọi toggle hai lần khi kéo panel qua ngưỡng thu gọn (nhiều sự kiện resize). */
  const sidebarCollapseHandledRef = useRef(false)

  const [isLogCollapsed, setIsLogCollapsed] = useState(() =>
    readStoredFlag(LAYOUT_KEYS.logCollapsed, true),
  )
  const isLogCollapsedRef = useRef(isLogCollapsed)
  isLogCollapsedRef.current = isLogCollapsed
  // Trạng thái cửa sổ Thuộc tính nổi từ CanvasArea để đồng bộ dải icon phải
  const [inspectorUi, setInspectorUi] = useState({
    inspectMode: false,
    inspectorOpen: false,
    hasSelection: false,
  })
  const [inspectorCommand, setInspectorCommand] = useState<{
    seq: number
    action: 'open' | 'toggle'
  }>({ seq: 0, action: 'toggle' })
  // Chế độ tập trung toàn màn hình Canvas (ẩn cả cây tệp và sidebar)
  const [focusCanvas, setFocusCanvas] = useState(false)
  // Hàng đợi 1 phần tử khi chuyển từ FileViewer (Code) → CanvasArea (vì CanvasArea bị unmount lúc xem code)
  const locateSeqRef = useRef(0)
  const [pendingLocateInCanvas, setPendingLocateInCanvas] = useState<{
    seq: number
    hint: CanvasElementLocateHint
  } | null>(null)
  // Hàng đợi đoạn code gửi từ FileViewer (Monaco) → Trợ lý AI
  const askAiSeqRef = useRef(0)
  const [pendingCodeContext, setPendingCodeContext] = useState<(AskAiCodePayload & { seq: number }) | null>(null)
  // Menu chuột phải trên thanh tab mã nguồn
  const [tabMenu, setTabMenu] = useState<{ path: string; x: number; y: number } | null>(null)
  const tabLabels = useMemo(() => disambiguateTabLabels(tabs, project?.path), [tabs, project?.path])

  useEffect(() => {
    setPendingLocateInCanvas(null)
    setPendingCodeContext(null)
    setTabMenu(null)
  }, [project?.id])

  useEffect(() => {
    if (!tabMenu) return
    const close = () => setTabMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setTabMenu(null)
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [tabMenu])

  const handleAskAiFromEditor = useCallback(
    (payload: AskAiCodePayload) => {
      askAiSeqRef.current += 1
      setAiInitialTab('chat')
      setPendingCodeContext({ ...payload, seq: askAiSeqRef.current })
      if (!aiPanelOpen) {
        onToggleAIPanel?.()
      }
    },
    [aiPanelOpen, onToggleAIPanel],
  )

  const handleOpenAiChangedFile = useCallback(
    (chg: AiChange) => {
      if (!project) return
      if (chg.existedAfter === false && chg.status === 'applied') {
        onShowToast?.('info', 'Tệp này đã bị xoá — bạn có thể bấm Hoàn tác để khôi phục trước khi mở.')
        return
      }
      const normRoot = project.path.replace(/\\/g, '/').replace(/\/+$/, '')
      const rawFull = chg.fullPath
        ? chg.fullPath
        : /^[a-zA-Z]:[\\/]|^\//.test(chg.file)
          ? chg.file
          : `${normRoot}/${chg.file.replace(/^[/\\]+/, '')}`
      const ranges = extractChangedRangesFromDiff(chg.diff)
      const firstLine = ranges[0]?.startLine ?? 1
      const ext = (chg.file.split('.').pop() || '').toLowerCase()
      const kind: RelatedSourceFile['kind'] =
        ext === 'css' || ext === 'scss' || ext === 'less'
          ? 'css'
          : ext === 'js' || ext === 'ts' || ext === 'mjs' || ext === 'cjs'
            ? 'js'
            : ext === 'html' || ext === 'htm' || ext === 'cshtml' || ext === 'razor' || ext === 'jsx' || ext === 'tsx'
              ? 'html'
              : 'other'
      if (onOpenRelatedSources) {
        onOpenRelatedSources([
          {
            filePath: chg.file,
            fullPath: rawFull,
            lineNumber: firstLine,
            ranges: ranges.length > 0 ? ranges : [{ startLine: firstLine, endLine: firstLine }],
            kind,
            badge: (ext || 'file').toUpperCase(),
          },
        ])
      } else {
        const name = chg.file.split(/[\\/]/).pop() || chg.file
        onSelectFile({ path: rawFull, name, ext, type: 'file', size: 0 }, firstLine)
      }
    },
    [project, onOpenRelatedSources, onSelectFile, onShowToast],
  )

  // Kích thước panel đã lưu theo từng dự án (đọc một lần khi mở; đổi dự án sẽ nạp lại).
  const [initialPanelSizes] = useState<PanelSizeMap>(() => readPanelSizes(project?.id))
  /* Giữ cố định defaultSize của LogPanel: trong react-resizable-panels v4, đổi prop
     defaultSize giữa lúc kéo sẽ huỷ đăng ký Panel và cắt ngang thao tác kéo ngay lập tức. */
  const [initialLogDefaultSize] = useState<string>(() =>
    !isBottomPanelOpen
      ? '0px'
      : isLogCollapsed
        ? '36px'
        : initialPanelSizes.bottomPanel
          ? `${initialPanelSizes.bottomPanel}px`
          : '24%',
  )
  const panelSizesRef = useRef<PanelSizeMap>(initialPanelSizes)
  /* Kích thước "thoải mái" gần nhất trước khi kéo panel qua ngưỡng thu gọn: dùng để
     mở lại panel ở kích thước cũ thay vì dính mức tối thiểu. */
  const sidebarComfortRef = useRef(initialPanelSizes.sidebar ?? DEFAULT_SIDEBAR_WIDTH)
  const [rightDockWidth, setRightDockWidth] = useState(
    () => initialPanelSizes.rightPanel ?? DEFAULT_RIGHT_PANEL_WIDTH,
  )
  const [aiDockWidth, setAiDockWidth] = useState(
    () => initialPanelSizes.aiPanel ?? DEFAULT_AI_PANEL_WIDTH,
  )
  const [isResizingRightDock, setIsResizingRightDock] = useState(false)
  const rightDockDragRef = useRef<{
    startX: number
    startWidth: number
    kind: 'aiPanel' | 'rightPanel'
  }>({ startX: 0, startWidth: DEFAULT_AI_PANEL_WIDTH, kind: 'aiPanel' })
  const projectIdRef = useRef<string | null>(project?.id ?? null)
  const panelPersistTimerRef = useRef<number | null>(null)

  /** Ghi nhớ kích thước panel đang kéo, debounce 250ms rồi lưu vào localStorage. */
  const rememberPanelSize = useCallback((key: PanelSizeKey, pixels: number) => {
    const limits = PANEL_SIZE_LIMITS[key]
    if (!Number.isFinite(pixels) || pixels < limits.min) return
    const rounded = Math.round(pixels)
    if (panelSizesRef.current[key] === rounded) return
    panelSizesRef.current = { ...panelSizesRef.current, [key]: rounded }
    const projectId = projectIdRef.current
    if (!projectId) return
    const snapshot = { ...panelSizesRef.current }
    if (panelPersistTimerRef.current !== null) {
      window.clearTimeout(panelPersistTimerRef.current)
    }
    panelPersistTimerRef.current = window.setTimeout(() => {
      panelPersistTimerRef.current = null
      persistPanelSizes(projectId, snapshot)
    }, 250)
  }, [])

  /** Đọc kích thước đã lưu khi mở dự án hoặc chuyển dự án. */
  useEffect(() => {
    const projectId = project?.id ?? null
    projectIdRef.current = projectId
    const sizes = readPanelSizes(projectId)
    panelSizesRef.current = sizes
    if (sizes.sidebar) sidebarComfortRef.current = sizes.sidebar
    setRightDockWidth(sizes.rightPanel ?? DEFAULT_RIGHT_PANEL_WIDTH)
    setAiDockWidth(sizes.aiPanel ?? DEFAULT_AI_PANEL_WIDTH)
  }, [project?.id])

  // Sidebar trái bị tháo ra khi thu gọn rồi mở lại → áp lại kích thước gần nhất trong phiên.
  // Chỉ đọc từ ref (không đọc lại localStorage) và không đụng tới logPanelRef lúc người dùng đang kéo.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const sizes = panelSizesRef.current
      if (!focusCanvas && isSidebarOpen && sizes.sidebar) {
        sidebarPanelRef.current?.resize(`${sizes.sidebar}px`)
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [project?.id, focusCanvas, isSidebarOpen, sidebarPanelRef])

  // Kéo co giãn cột phải duy nhất (AI hoặc Điều khiển chạy) ngoài react-resizable-panels
  // để hai bảng không bao giờ tự bung song song khi chuyển qua lại.
  useEffect(() => {
    if (!isResizingRightDock) return
    document.body.classList.add('pm-resizing-inspector')

    const handleMouseMove = (e: MouseEvent) => {
      e.preventDefault()
      const { startX, startWidth, kind } = rightDockDragRef.current
      const limits = PANEL_SIZE_LIMITS[kind]
      const nextW = Math.max(limits.min, Math.min(limits.max, Math.round(startWidth + (startX - e.clientX))))
      if (kind === 'aiPanel') {
        setAiDockWidth(nextW)
      } else {
        setRightDockWidth(nextW)
      }
      rememberPanelSize(kind, nextW)
    }

    const handleMouseUp = () => {
      setIsResizingRightDock(false)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.body.classList.remove('pm-resizing-inspector')
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isResizingRightDock, rememberPanelSize])

  // Giữ LogPanel luôn mounted (thu gọn về 0px thay vì unmount) để bật/tắt Ctrl+J hoặc Focus Canvas không giết tiến trình terminal PTY.
  const bottomVisible = isBottomPanelOpen && !focusCanvas
  const bottomVisibleRef = useRef(bottomVisible)
  bottomVisibleRef.current = bottomVisible
  const bottomCollapseHandledRef = useRef(false)

  useEffect(() => {
    const id = window.setTimeout(() => {
      const panel = logPanelRef.current
      if (!panel) return
      if (!bottomVisible) {
        panel.collapse()
        return
      }
      bottomCollapseHandledRef.current = false
      panel.expand()
      const target = isLogCollapsedRef.current
        ? '36px'
        : panelSizesRef.current.bottomPanel
          ? `${panelSizesRef.current.bottomPanel}px`
          : '24%'
      panel.resize(target)
    }, 0)
    return () => window.clearTimeout(id)
  }, [bottomVisible, logPanelRef])

  useEffect(() => {
    const handleExpandLog = () => {
      const target = panelSizesRef.current.bottomPanel
        ? `${panelSizesRef.current.bottomPanel}px`
        : '24%'
      setIsLogCollapsed(false)
      logPanelRef.current?.expand()
      logPanelRef.current?.resize(target)
    }
    const handleToggleFocusCanvas = () => setFocusCanvas((v) => !v)
    window.addEventListener('pm:expand-log', handleExpandLog)
    window.addEventListener('pm:toggle-focus-canvas', handleToggleFocusCanvas)
    return () => {
      window.removeEventListener('pm:expand-log', handleExpandLog)
      window.removeEventListener('pm:toggle-focus-canvas', handleToggleFocusCanvas)
    }
  }, [logPanelRef])

  // Dọn timer lưu kích thước khi đóng Workspace.
  useEffect(() => {
    return () => {
      if (panelPersistTimerRef.current !== null) {
        window.clearTimeout(panelPersistTimerRef.current)
      }
    }
  }, [])
  const [localReloadToken, setLocalReloadToken] = useState(0)
  const [isBufferDirty, setIsBufferDirty] = useState(editorBuffer.isDirty())
  const [aiSelection, setAiSelection] = useState<AiSelectedElement | null>(null)
  const [referenceAsset, setReferenceAsset] = useState<ReferenceAsset | null>(null)
  const [aiInitialTab, setAiInitialTab] = useState<AiTab>('chat')

  // Chế độ so sánh thiết kế: Overlay, Ảnh mẫu và Split Slider (chuyển lên cạnh nút Toàn màn hình)
  const [overlayImage, setOverlayImage] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('pm.canvasOverlay')
    } catch {
      return null
    }
  })
  const [overlayVisible, setOverlayVisible] = useState(true)
  const [overlayOpacity, setOverlayOpacity] = useState(50)
  const overlayFileInputRef = useRef<HTMLInputElement>(null)

  const [showReference, setShowReference] = useState(false)
  const [isSplitCompare, setIsSplitCompare] = useState(false)
  const [splitPosition, setSplitPosition] = useState(50)

  const handleOverlayFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const b64 = reader.result as string
      try {
        window.localStorage.setItem('pm.canvasOverlay', b64)
      } catch {}
      setOverlayImage(b64)
      setOverlayVisible(true)
    }
    reader.readAsDataURL(file)
  }

  const handleClearOverlay = () => {
    try {
      window.localStorage.removeItem('pm.canvasOverlay')
    } catch {}
    setOverlayImage(null)
    setIsSplitCompare(false)
  }

  // Đồng bộ ảnh Overlay khi AIDesignImportDialog cập nhật localStorage
  useEffect(() => {
    const onOverlayUpdated = () => {
      try {
        const next = window.localStorage.getItem('pm.canvasOverlay')
        setOverlayImage(next)
        if (next) setOverlayVisible(true)
      } catch {}
    }
    window.addEventListener('pm:overlay-updated', onOverlayUpdated)
    return () => window.removeEventListener('pm:overlay-updated', onOverlayUpdated)
  }, [])

  // Đổi dự án thì bỏ ảnh mẫu cũ để tránh hiển thị nhầm ảnh của dự án trước.
  useEffect(() => {
    setReferenceAsset(null)
  }, [project?.id])

  // Nút "Tải lại giao diện Canvas" trên menu bar phát sự kiện này.
  useEffect(() => {
    const handleReloadCanvas = () => setLocalReloadToken((v) => v + 1)
    window.addEventListener('pixelmind:reload-canvas', handleReloadCanvas)
    return () => window.removeEventListener('pixelmind:reload-canvas', handleReloadCanvas)
  }, [])

  // Ghi nhớ trạng thái thu gọn bảng nhật ký (không gọi resize ngược khi người dùng đang kéo thanh chia).
  useEffect(() => persistFlag(LAYOUT_KEYS.logCollapsed, isLogCollapsed), [isLogCollapsed])

  // Đăng ký lắng nghe thay đổi của EditorBuffer (RAM Model chuẩn VS 2022)
  useEffect(() => {
    return editorBuffer.subscribe(() => {
      setIsBufferDirty(editorBuffer.isDirty())
    })
  }, [])

  // Phím tắt bàn phím toàn cục: Ctrl+S (Lưu), Ctrl+Z (Hoàn tác), Ctrl+Y (Làm lại), Ctrl+B (Toggle Sidebar)
  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      // Workspace vẫn mounted khi ở màn hình khác (giữ phiên AI) → chỉ nhận phím tắt khi đang hiển thị.
      if (!active) return
      const target = e.target as HTMLElement
      const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      // Ctrl + Shift + A: Bật / Tắt Trợ lý AI
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        onToggleAIPanel?.()
        return
      }

      // Ctrl + Alt + B: Bật / Tắt Right Panel (không đụng Ctrl+Shift+R tải lại ứng dụng)
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        onToggleRightPanel?.()
        return
      }

      // Ctrl + Alt + X: Mở Hộp công cụ (Toolbox)
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'x') {
        e.preventDefault()
        onSidebarTabChange?.('toolbox')
        if (!isSidebarOpen) onToggleSidebar?.()
        return
      }

      // Ctrl + S: Lưu tất cả thay đổi RAM buffer vào tệp vật lý
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (editorBuffer.isDirty()) {
          e.preventDefault()
          void editorBuffer.saveAllDirtyFiles()
        }
        return
      }

      // Ctrl + Z: Hoàn tác (chỉ khi không đang gõ trong input/Monaco)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.altKey) {
        if (!isInput && editorBuffer.canUndo()) {
          e.preventDefault()
          editorBuffer.undo()
        }
        return
      }

      // Ctrl + Y hoặc Ctrl + Shift + Z: Làm lại
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !e.shiftKey && !e.altKey) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z')
      ) {
        if (!isInput && editorBuffer.canRedo()) {
          e.preventDefault()
          editorBuffer.redo()
        }
        return
      }
    }

    window.addEventListener('keydown', handleGlobalShortcuts)
    return () => window.removeEventListener('keydown', handleGlobalShortcuts)
  }, [active, isSidebarOpen, onToggleSidebar, onToggleRightPanel, onSidebarTabChange, onToggleAIPanel])

  // Lắng nghe phím Escape để thoát chế độ Focus Canvas
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && focusCanvas) {
        setFocusCanvas(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [focusCanvas])

  if (!project) {
    return (
      <div className="pm-workspace" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="pm-empty" style={{ border: 0, background: 'transparent' }}>
          <div className="pm-empty__ico">
            <FolderOpen size={20} />
          </div>
          <h3>Chưa mở dự án nào</h3>
          <p>Chọn một thư mục mã nguồn để bắt đầu xem cây tệp, chạy máy chủ và xem trước giao diện.</p>
          <div className="pm-empty__actions">
            <button className="btn primary" onClick={onOpenFolder}>
              <FolderOpen size={13} /> Mở thư mục dự án
            </button>
          </div>
        </div>
      </div>
    )
  }

  /* Cột phải duy nhất: tại mỗi thời điểm chỉ hiển thị tối đa 1 trong 3 bảng (AI / Điều khiển chạy / Soi). */
  const aiVisible = aiPanelOpen && !focusCanvas
  const rightPanelVisible = isRightPanelOpen && !aiPanelOpen && !focusCanvas

  return (
    <div className="pm-workspace">
      <Group orientation="horizontal" style={{ flex: 1, minWidth: 0 }}>
        {/* ── Cột Sidebar 7-trong-1 (Ẩn khi ở chế độ Focus Canvas) ── */}
        {!focusCanvas && (
          isSidebarOpen ? (
            <>
              <Panel
                panelRef={sidebarPanelRef}
                defaultSize={`${initialPanelSizes.sidebar ?? DEFAULT_SIDEBAR_WIDTH}px`}
                minSize={PANEL_SIZE_LIMITS.sidebar.min}
                maxSize={PANEL_SIZE_LIMITS.sidebar.max}
                collapsible
                onResize={(size) => {
                  // Kéo qua ngưỡng thu gọn: đồng bộ cờ mở/đóng để nút trên thanh công cụ đổi theo.
                  const collapsed = (sidebarPanelRef.current?.isCollapsed() ?? false) || size.inPixels <= 0
                  if (collapsed) {
                    if (isSidebarOpen && !sidebarCollapseHandledRef.current) {
                      sidebarCollapseHandledRef.current = true
                      // Nhớ kích thước trước khi kéo qua ngưỡng, tránh lần sau mở lại ở mức tối thiểu.
                      rememberPanelSize('sidebar', sidebarComfortRef.current)
                      onToggleSidebar?.()
                    }
                    return
                  }
                  sidebarCollapseHandledRef.current = false
                  if (size.inPixels >= PANEL_SIZE_LIMITS.sidebar.min + 24) {
                    sidebarComfortRef.current = Math.round(size.inPixels)
                  }
                  rememberPanelSize('sidebar', size.inPixels)
                }}
              >
                <WorkspaceSidebar
                  project={project}
                  tree={tree}
                  treeLoading={treeLoading}
                  selectedPath={selectedPath}
                  query={query}
                  onQuery={onQuery}
                  onSelectFile={onSelectFile}
                  onRefresh={onRefresh}
                  onOpenFolder={onOpenFolder}
                  activeTab={sidebarTab}
                  onOpenPreview={() => onActiveTab('preview')}
                  onActiveTabChange={(tab) => {
                    if (sidebarTab === tab) {
                      onToggleSidebar?.()
                    } else {
                      onSidebarTabChange?.(tab)
                    }
                  }}
                  onCloseSidebar={() => onToggleSidebar?.()}
                  onOpenPage={onOpenPage ?? (() => {})}
                  onAddPage={onAddPage ?? (() => {})}
                  onEditPage={onEditPage}
                  onDeletePage={onDeletePage}
                  onDuplicatePage={onDuplicatePage}
                  onOpenParamChooser={onOpenParamChooser}
                  currentRoute={currentRoute}
                  onOpenTokens={onOpenTokens ?? (() => {})}
                  branch={branch}
                  onShowToast={onShowToast ?? (() => {})}
                  isRunning={run?.status === 'running' || run?.status === 'starting'}
                  onRun={onRun}
                  referenceAssetPath={referenceAsset?.path ?? null}
                  onSelectReference={setReferenceAsset}
                  onClearReference={() => setReferenceAsset(null)}
                  syncCanvasToTree={settings.syncCanvasToTree !== false}
                />
              </Panel>
              <Separator className="pm-resize" />
            </>
          ) : (
            /* Khi Sidebar thu gọn: Hiển thị Activity Bar 44px nhỏ gọn để 1-click mở lại bất kỳ tab nào */
            <div
              className="pm-ws-activity-bar"
              style={{ borderRight: '1px solid var(--line)' }}
              title="Nhấp vào biểu tượng bất kỳ để mở rộng thanh bên (Ctrl+B)"
            >
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'files' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('files')
                  onToggleSidebar?.()
                }}
                title="Mở Tệp mã nguồn (Ctrl+Shift+E)"
              >
                <FolderTree size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'layers' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('layers')
                  onToggleSidebar?.()
                }}
                title="Mở Cây phân cấp (Layers · Ctrl+Shift+L)"
              >
                <Layers size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'pages' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('pages')
                  onToggleSidebar?.()
                }}
                title="Mở Danh sách trang (Pages)"
              >
                <FileText size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'assets' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('assets')
                  onToggleSidebar?.()
                }}
                title="Mở Tài nguyên & Ảnh mẫu (Assets)"
              >
                <ImageIcon size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'versions' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('versions')
                  onToggleSidebar?.()
                }}
                title="Mở Lịch sử phiên bản (Versions)"
              >
                <History size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'design' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('design')
                  onToggleSidebar?.()
                }}
                title="Mở Hệ thống thiết kế (Design Tokens)"
              >
                <Palette size={16} />
              </button>
              <button
                className={`pm-ws-tab-btn ${sidebarTab === 'toolbox' ? 'active' : ''}`}
                onClick={() => {
                  onSidebarTabChange?.('toolbox')
                  onToggleSidebar?.()
                }}
                title="Mở Hộp công cụ (Ctrl+Alt+X)"
              >
                <Boxes size={16} />
              </button>
            </div>
          )
        )}

        {/* ── Nội dung chính ── */}
        <Panel minSize="15%">
          <div className="pm-panel">
            {/* Thanh Tabs */}
            <div className="pm-tabs">
              <button
                className={`pm-tab ${activeTab === 'preview' ? 'on' : ''}`}
                onClick={() => onActiveTab('preview')}
              >
                <Globe2 size={11} /> Xem trước{isBufferDirty ? '*' : ''}
                {run?.url && <span className="pm-dot live" style={{ marginLeft: 2 }} />}
              </button>
              {tabs.map((path) => {
                const info = tabLabels[path] ?? { name: path.split(/[\\/]/).pop() || path, dirHint: '' }
                return (
                  <button
                    key={path}
                    className={`pm-tab ${activeTab === 'file' && selectedPath === path ? 'on' : ''}`}
                    data-tab-path={path}
                    onClick={() => onSelectTab(path)}
                    onMouseDown={(e) => {
                      if (e.button === 1) e.preventDefault()
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault()
                        e.stopPropagation()
                        onCloseTab(path)
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setTabMenu({ path, x: e.clientX, y: e.clientY })
                    }}
                    title={path}
                  >
                    <FileCode2 size={11} />
                    <span>{info.name}{editorBuffer.isDirty(path) ? '*' : ''}</span>
                    {info.dirHint && <span className="pm-tab__dir">{info.dirHint}</span>}
                    <span
                      className="pm-tab__x"
                      role="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation()
                        onCloseTab(path)
                      }}
                      title="Đóng tab (Ctrl+W)"
                    >
                      <X size={10} />
                    </span>
                  </button>
                )
              })}
              <span style={{ flex: 1 }} />

              {/* Nhóm tiện ích: So sánh thiết kế (Overlay, Ảnh mẫu, Split Slider) & Toàn màn hình */}
              {activeTab === 'preview' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: '0 6px', flexShrink: 0 }}>
                  <input
                    type="file"
                    ref={overlayFileInputRef}
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleOverlayFileSelect}
                  />

                  {/* 1. Nút Overlay (Chỉ icon) */}
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`pm-ibtn ${overlayImage && overlayVisible ? 'on' : ''}`}
                      onClick={() => {
                        if (!overlayImage) {
                          overlayFileInputRef.current?.click()
                        } else {
                          setOverlayVisible((v) => !v)
                        }
                      }}
                      title={
                        overlayImage
                          ? overlayVisible
                            ? `Lớp phủ Overlay (${overlayOpacity}%) · Nhấp để ẩn`
                            : 'Hiện lớp phủ Overlay'
                          : 'Tải ảnh thiết kế lên để làm lớp phủ Overlay'
                      }
                    >
                      <Layers size={14} />
                    </button>
                    {overlayImage && overlayVisible && (
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          background: 'var(--panel-2)',
                          border: '1px solid var(--line)',
                          borderRadius: 4,
                          padding: '2px 4px',
                        }}
                      >
                        <input
                          type="range"
                          min="0"
                          max="100"
                          value={overlayOpacity}
                          onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                          style={{ width: 48, accentColor: 'var(--accent, #6d5df5)', cursor: 'pointer', height: 4 }}
                          title={`Độ mờ đục Overlay: ${overlayOpacity}%`}
                        />
                        <button
                          type="button"
                          className="pm-ibtn"
                          title="Chọn ảnh thiết kế khác"
                          onClick={() => overlayFileInputRef.current?.click()}
                          style={{ width: 20, height: 20, minWidth: 20, padding: 0 }}
                        >
                          <SlidersHorizontal size={11} />
                        </button>
                        <button
                          type="button"
                          className="pm-ibtn"
                          title="Xoá ảnh overlay"
                          onClick={handleClearOverlay}
                          style={{ width: 20, height: 20, minWidth: 20, padding: 0, color: 'var(--text-3)' }}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 2. Nút Ảnh mẫu (Chỉ icon) */}
                  <button
                    type="button"
                    className={`pm-ibtn ${showReference ? 'on' : ''}`}
                    style={{
                      color: referenceAsset ? 'var(--accent, #6d5df5)' : undefined,
                    }}
                    title={
                      referenceAsset
                        ? showReference
                          ? 'Đóng xem ảnh mẫu (Quay lại Live)'
                          : `Xem ảnh mẫu thiết kế: ${referenceAsset.name}`
                        : 'Chọn ảnh mẫu trong tab Assets'
                    }
                    onClick={() => {
                      if (!referenceAsset) {
                        onSidebarTabChange?.('assets')
                        if (!isSidebarOpen) onToggleSidebar?.()
                        return
                      }
                      setShowReference((open) => !open)
                      if (!showReference) setIsSplitCompare(false)
                    }}
                  >
                    <ImageIcon size={14} />
                  </button>

                  {/* 3. Nút So sánh (Split Slider) (Chỉ icon) */}
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`pm-ibtn ${isSplitCompare ? 'on' : ''}`}
                      title={
                        isSplitCompare
                          ? `Đang bật so sánh chia đôi (${Math.round(splitPosition)}%) · Nhấp để tắt`
                          : 'So sánh chia đôi Before / After giữa Live và Ảnh mẫu (Split Slider)'
                      }
                      onClick={() => {
                        if (!isSplitCompare) {
                          if (!referenceAsset && !overlayImage) {
                            onSidebarTabChange?.('assets')
                            if (!isSidebarOpen) onToggleSidebar?.()
                            return
                          }
                          setIsSplitCompare(true)
                          setShowReference(false)
                        } else {
                          setIsSplitCompare(false)
                        }
                      }}
                    >
                      <Columns2 size={14} />
                    </button>
                    {isSplitCompare && (
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 2,
                          background: 'var(--panel-2)',
                          border: '1px solid var(--line)',
                          borderRadius: 4,
                          padding: '2px 4px',
                        }}
                      >
                        <button
                          type="button"
                          style={{
                            height: 20,
                            minWidth: 26,
                            fontSize: 10,
                            padding: '0 4px',
                            fontWeight: splitPosition === 25 ? 700 : 500,
                            color: splitPosition === 25 ? '#ffffff' : 'var(--text-2)',
                            background: splitPosition === 25 ? 'var(--accent, #6d5df5)' : 'transparent',
                            border: 'none',
                            borderRadius: 3,
                            cursor: 'pointer',
                          }}
                          onClick={() => setSplitPosition(25)}
                          title="Chia tỷ lệ 25% Thiết kế / 75% Live"
                        >
                          25%
                        </button>
                        <button
                          type="button"
                          style={{
                            height: 20,
                            minWidth: 26,
                            fontSize: 10,
                            padding: '0 4px',
                            fontWeight: splitPosition === 50 ? 700 : 500,
                            color: splitPosition === 50 ? '#ffffff' : 'var(--text-2)',
                            background: splitPosition === 50 ? 'var(--accent, #6d5df5)' : 'transparent',
                            border: 'none',
                            borderRadius: 3,
                            cursor: 'pointer',
                          }}
                          onClick={() => setSplitPosition(50)}
                          title="Chia đều 50% / 50%"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          style={{
                            height: 20,
                            minWidth: 26,
                            fontSize: 10,
                            padding: '0 4px',
                            fontWeight: splitPosition === 75 ? 700 : 500,
                            color: splitPosition === 75 ? '#ffffff' : 'var(--text-2)',
                            background: splitPosition === 75 ? 'var(--accent, #6d5df5)' : 'transparent',
                            border: 'none',
                            borderRadius: 3,
                            cursor: 'pointer',
                          }}
                          onClick={() => setSplitPosition(75)}
                          title="Chia tỷ lệ 75% Thiết kế / 25% Live"
                        >
                          75%
                        </button>
                      </div>
                    )}
                  </div>

                  <span style={{ width: 1, height: 16, background: 'var(--line, rgba(255,255,255,0.1))', margin: '0 4px' }} />

                  {/* Nút Chế độ tập trung Canvas (Toàn màn hình) */}
                  <button
                    className={`pm-ibtn ${focusCanvas ? 'on' : ''}`}
                    onClick={() => setFocusCanvas((v) => !v)}
                    title={focusCanvas ? 'Thoát chế độ tập trung (Esc)' : 'Chế độ tập trung toàn màn hình Canvas'}
                    style={{
                      height: 26,
                      fontSize: 11,
                      gap: 4,
                      padding: '0 8px',
                      width: 'auto',
                      display: 'inline-flex',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    {focusCanvas ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                    <span>{focusCanvas ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Vùng hiển thị Canvas hoặc FileViewer kết hợp Nhật ký chạy phía dưới */}
            <Group orientation="vertical" style={{ flex: 1, minHeight: 0 }}>
              <Panel minSize="20%">
                <div style={{ width: '100%', height: '100%', position: 'relative' }}>
                  {activeTab === 'preview' ? (
                    <CanvasArea
                      active={active}
                      url={canvasUrl}
                      running={run?.status === 'running' || run?.status === 'starting'}
                      canvasSettings={toWorkspaceCanvasSettings(settings)}
                      projectName={project.name}
                      projectPath={project.path}
                      error={parsedError}
                      installing={installing}
                      onRun={onRun}
                      onStop={onStop}
                      onOpenExternal={onOpenExternal}
                      onInstall={onInstall}
                      updatingDb={updatingDb}
                      onDatabaseUpdate={onDatabaseUpdate}
                      onCreateIndexHtml={onCreateIndexHtml}
                      onAddDevScript={onAddDevScript}
                      onUrlChange={onUrlChange}
                      pages={project.meta.pages}
                      currentRoute={currentRoute ?? null}
                      onOpenPage={onOpenPage}
                      onOpenAIPanel={() => {
                        if (!aiPanelOpen) onToggleAIPanel?.()
                      }}
                      onSelectionChange={setAiSelection}
                      inspectorCommand={inspectorCommand}
                      onInspectUiChange={setInspectorUi}
                      reloadToken={(canvasReloadToken ?? 0) + localReloadToken}
                      projectId={project?.id}
                      referenceAsset={referenceAsset}
                      onClearReference={() => setReferenceAsset(null)}
                      onOpenAssets={() => {
                        onSidebarTabChange?.('assets')
                        if (!isSidebarOpen) onToggleSidebar?.()
                      }}
                      showReference={showReference}
                      onToggleReference={setShowReference}
                      overlayImage={overlayImage}
                      overlayVisible={overlayVisible}
                      overlayOpacity={overlayOpacity}
                      isSplitCompare={isSplitCompare}
                      onToggleSplitCompare={setIsSplitCompare}
                      splitPosition={splitPosition}
                      onSplitPositionChange={setSplitPosition}
                      hoverOutline={settings.hoverOutline !== false}
                      syncCanvasToTree={settings.syncCanvasToTree !== false}
                      canvasGrid={settings.canvasGrid !== false}
                      onOpenRelatedSources={onOpenRelatedSources}
                      pendingLocateInCanvas={pendingLocateInCanvas}
                      onLocateInCanvasHandled={() => setPendingLocateInCanvas(null)}
                    />
                  ) : (
                    <FileViewer
                      file={file}
                      loading={fileLoading}
                      projectPath={project?.path}
                      autoSave={settings.autoSave !== false}
                      rootPath={project.path}
                      initialLine={initialLine}
                      initialMatch={initialMatch}
                      highlightRanges={highlightRanges}
                      onOpenExternal={onOpenFileExternal}
                      onShowInFolder={onShowInFolder}
                      onShowToast={onShowToast}
                      onLocateInCanvas={(hint) => {
                        locateSeqRef.current += 1
                        setPendingLocateInCanvas({ seq: locateSeqRef.current, hint })
                        onActiveTab('preview')
                      }}
                      onAskAI={handleAskAiFromEditor}
                      fontSize={settings.editorFontSize || 13}
                      onRevealInTree={() => {
                        onSidebarTabChange?.('files')
                        if (!isSidebarOpen) onToggleSidebar?.()
                      }}
                    />
                  )}
                </div>
              </Panel>

              {/* Dải phân cách kéo co giãn dọc */}
              <Separator
                className="pm-resize-horizontal"
                style={bottomVisible ? undefined : { display: 'none' }}
              />

              {/* Panel Nhật ký chạy ở dưới cùng (luôn giữ mounted để bảo toàn tiến trình Terminal PTY) */}
              <Panel
                panelRef={logPanelRef}
                defaultSize={initialLogDefaultSize}
                minSize="36px"
                maxSize="75%"
                collapsible
                collapsedSize="0px"
                onResize={(size) => {
                  if (!bottomVisibleRef.current) return
                  const px = size.inPixels
                  if (px <= 4) {
                    if (!bottomCollapseHandledRef.current) {
                      bottomCollapseHandledRef.current = true
                      onToggleBottomPanel?.()
                    }
                    return
                  }
                  bottomCollapseHandledRef.current = false
                  const collapsed = px <= 44
                  setIsLogCollapsed((prev) => (prev === collapsed ? prev : collapsed))
                  // Bỏ qua lúc thu gọn để không ghi đè chiều cao đang dùng.
                  if (!collapsed) rememberPanelSize('bottomPanel', px)
                }}
              >
                <div
                  style={{
                    height: '100%',
                    display: bottomVisible ? 'flex' : 'none',
                    flexDirection: 'column',
                  }}
                >
                  <LogPanel
                    logs={logs}
                    run={run}
                    parsedError={parsedError}
                    projectId={project?.id}
                    projectPath={project?.path}
                    installing={installing}
                    onInstall={onInstall}
                    updatingDb={updatingDb}
                    onDatabaseUpdate={onDatabaseUpdate}
                    onRetry={onRun}
                    onOpenFile={(target) => {
                      const match = tabs.find((t) => t.toLowerCase().endsWith(target.toLowerCase()))
                      if (match) {
                        onSelectTab(match)
                      } else if (project) {
                        const isAbs = /^[a-zA-Z]:[\\/]|^\//.test(target)
                        const full = (isAbs ? target : `${project.path}/${target}`).replace(/\\/g, '/')
                        const name = full.split('/').pop() || full
                        const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
                        onSelectFile({ path: full, name, ext, type: 'file', size: 0 })
                      }
                    }}
                    onClear={onClearLogs}
                    isCollapsed={isLogCollapsed || !bottomVisible}
                    fontSize={settings.editorFontSize || 13}
                    onAskAI={() => {
                      setAiInitialTab('chat')
                      if (!aiPanelOpen && onToggleAIPanel) {
                        onToggleAIPanel()
                      }
                    }}
                    onToggleCollapse={() => {
                      if (logPanelRef.current) {
                        if (isLogCollapsed) {
                          const target = panelSizesRef.current.bottomPanel
                            ? `${panelSizesRef.current.bottomPanel}px`
                            : '24%'
                          logPanelRef.current.expand()
                          logPanelRef.current.resize(target)
                          setIsLogCollapsed(false)
                        } else {
                          logPanelRef.current.resize('36px')
                          setIsLogCollapsed(true)
                        }
                      }
                    }}
                  />
                </div>
              </Panel>
            </Group>
          </div>
        </Panel>
      </Group>

      {/* ── Cột phải duy nhất cho Điều khiển chạy & Trợ lý AI (AIPanel giữ mount với display:none khi ẩn) ── */}
      <div
        className="pm-right-dock"
        style={
          aiVisible
            ? { width: aiDockWidth }
            : rightPanelVisible
              ? { width: rightDockWidth }
              : { display: 'none' }
        }
      >
        <div
          className={`pm-right-dock__resizer ${isResizingRightDock ? 'is-resizing' : ''}`}
          title="Kéo sang trái/phải để thay đổi độ rộng bảng phải"
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const kind: 'aiPanel' | 'rightPanel' = aiVisible ? 'aiPanel' : 'rightPanel'
            rightDockDragRef.current = {
              startX: e.clientX,
              startWidth: kind === 'aiPanel' ? aiDockWidth : rightDockWidth,
              kind,
            }
            setIsResizingRightDock(true)
          }}
        />
        {rightPanelVisible && (
          <div className="pm-panel" style={{ flex: 1, minWidth: 0, borderLeft: '1px solid var(--line)' }}>
            <RunSidebar
              project={project}
              run={run}
              settings={settings}
              stats={stats}
              branch={branch}
              script={script}
              diagnosis={diagnosis}
              installing={installing}
              onScript={onScript}
              customCommand={customCommand}
              onCustomCommand={onCustomCommand}
              onSaveCustomCommand={onSaveCustomCommand}
              onRun={onRun}
              onStop={onStop}
              onReveal={onReveal}
              onRefresh={onRefresh}
              onSettings={onSettings}
              onOpenExternal={onOpenExternal}
              onOpenDiagnosis={onOpenDiagnosis}
              onInstall={onInstall}
              onCreateIndexHtml={onCreateIndexHtml}
              onAddDevScript={onAddDevScript}
              onClose={() => onToggleRightPanel?.()}
            />
          </div>
        )}
        <div
          style={{
            display: aiVisible ? 'flex' : 'none',
            flex: 1,
            minWidth: 0,
            height: '100%',
          }}
        >
          <AIPanel
            open
            onClose={() => onToggleAIPanel?.()}
            projectId={project.id}
            projectPath={project.path}
            projectName={project.name}
            route={currentRoute}
            selected={aiSelection}
            parsedError={parsedError}
            rawLogs={logs}
            initialTab={aiInitialTab}
            onTriggerBuild={onRun}
            errorLog={
              parsedError
                ? [
                    parsedError.title,
                    parsedError.summary,
                    parsedError.file
                      ? `${parsedError.file}${parsedError.line ? `:${parsedError.line}` : ''}`
                      : '',
                    parsedError.recommendation,
                  ]
                    .filter(Boolean)
                    .join('\n')
                : ''
            }
            onOpenDesign={() => onOpenDesign?.()}
            onOpenTheme={() => onOpenTheme?.()}
            onOpenSettings={onSettings}
            onApplied={onAIApplied}
            onFixVerified={() => setFixVerified(true)}
            onRestart={onRestart}
            onShowToast={onShowToast ?? (() => {})}
            pendingCodeContext={pendingCodeContext}
            onConsumePendingCodeContext={() => setPendingCodeContext(null)}
            onOpenChangedFile={handleOpenAiChangedFile}
          />
        </div>
      </div>

      {/* ── Dải tab phải (Thuộc tính nổi F4 · AI · Điều khiển chạy) ── */}
      {!focusCanvas && (() => {
        const propWinActive = activeTab === 'preview' && inspectorUi.inspectorOpen
        const propWinHasIndicator =
          activeTab === 'preview' && !propWinActive && (inspectorUi.hasSelection || inspectorUi.inspectMode)
        const serverRunning = run?.status === 'running' || run?.status === 'starting'
        return (
          <div className="pm-ws-right-rail" role="toolbar" aria-label="Thanh công cụ bên phải">
            <button
              type="button"
              className={`pm-ws-tab-btn ${propWinActive ? 'active' : ''}`}
              onClick={() => {
                const switchingTab = activeTab !== 'preview'
                if (switchingTab) onActiveTab('preview')
                setInspectorCommand((prev) => ({
                  seq: prev.seq + 1,
                  action: switchingTab ? 'open' : 'toggle',
                }))
              }}
              title={
                propWinActive
                  ? 'Đóng cửa sổ Thuộc tính (F4)'
                  : inspectorUi.hasSelection && activeTab === 'preview'
                    ? 'Mở cửa sổ Thuộc tính cho phần tử đang chọn (F4)'
                    : 'Mở cửa sổ Thuộc tính (F4 · Chuột phải trên Canvas)'
              }
            >
              <Sliders size={15} />
              {propWinHasIndicator && <span className="pm-ws-tab-dot" />}
            </button>

            <button
              type="button"
              className={`pm-ws-tab-btn ${aiVisible ? 'active' : ''}`}
              onClick={() => onToggleAIPanel?.()}
              title={aiVisible ? 'Thu gọn Trợ lý AI (Ctrl+Shift+A)' : 'Mở Trợ lý AI (Ctrl+Shift+A)'}
            >
              <Sparkles size={15} />
            </button>

            <button
              type="button"
              className={`pm-ws-tab-btn ${rightPanelVisible ? 'active' : ''}`}
              onClick={() => onToggleRightPanel?.()}
              title={rightPanelVisible ? 'Thu gọn Điều khiển chạy' : 'Mở Điều khiển chạy'}
            >
              <Play size={14} />
              {serverRunning && !rightPanelVisible && <span className="pm-ws-tab-dot live" />}
            </button>
          </div>
        )
      })()}

      {/* ── Menu chuột phải trên tab mã nguồn (IDE tab actions) ── */}
      {active &&
        tabMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const idx = tabs.indexOf(tabMenu.path)
            const hasOthers = tabs.length > 1
            const hasRight = idx >= 0 && idx < tabs.length - 1
            const relPath = toRelativeProjectPath(tabMenu.path, project.path) || tabMenu.path
            const left = Math.max(8, Math.min(window.innerWidth - 230, tabMenu.x))
            const top = Math.max(8, Math.min(window.innerHeight - 250, tabMenu.y))
            return (
              <div
                className="pm-tab-menu"
                role="menu"
                data-testid="tab-context-menu"
                style={{ left, top }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  onClick={() => {
                    const target = tabMenu.path
                    setTabMenu(null)
                    onCloseTab(target)
                  }}
                >
                  <span>Đóng tab</span>
                  <kbd>Ctrl+W</kbd>
                </button>
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  disabled={!hasOthers || !onCloseOtherTabs}
                  onClick={() => {
                    const target = tabMenu.path
                    setTabMenu(null)
                    onCloseOtherTabs?.(target)
                  }}
                >
                  <span>Đóng các tab khác</span>
                </button>
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  disabled={!hasRight || !onCloseTabsToRight}
                  onClick={() => {
                    const target = tabMenu.path
                    setTabMenu(null)
                    onCloseTabsToRight?.(target)
                  }}
                >
                  <span>Đóng các tab bên phải</span>
                </button>
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  disabled={!onCloseAllTabs}
                  onClick={() => {
                    setTabMenu(null)
                    onCloseAllTabs?.()
                  }}
                >
                  <span>Đóng tất cả tab</span>
                </button>
                <div className="pm-tab-menu__sep" />
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  onClick={() => {
                    setTabMenu(null)
                    void navigator.clipboard
                      ?.writeText(relPath)
                      .then(() => onShowToast?.('ok', `Đã sao chép đường dẫn: ${relPath}`))
                      .catch(() => onShowToast?.('err', 'Không thể sao chép đường dẫn.'))
                  }}
                >
                  <Copy size={11} />
                  <span>Sao chép đường dẫn tương đối</span>
                </button>
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  onClick={() => {
                    const full = tabMenu.path
                    setTabMenu(null)
                    void navigator.clipboard
                      ?.writeText(full)
                      .then(() => onShowToast?.('ok', `Đã sao chép đường dẫn đầy đủ: ${full}`))
                      .catch(() => onShowToast?.('err', 'Không thể sao chép đường dẫn.'))
                  }}
                >
                  <Copy size={11} />
                  <span>Sao chép đường dẫn đầy đủ</span>
                </button>
                <button
                  type="button"
                  className="pm-tab-menu__item"
                  onClick={() => {
                    const target = tabMenu.path
                    setTabMenu(null)
                    onSelectTab(target)
                    onSidebarTabChange?.('files')
                    if (!isSidebarOpen) onToggleSidebar?.()
                  }}
                >
                  <FolderTree size={11} />
                  <span>Hiện trong cây tệp</span>
                </button>
              </div>
            )
          })(),
          document.body,
        )}
    </div>
  )
}

export default WorkspaceView
