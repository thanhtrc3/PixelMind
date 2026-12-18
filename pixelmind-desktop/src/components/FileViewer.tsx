import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Editor, { loader, type OnMount } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  File as FileIcon,
  FileCode2,
  FileJson,
  FileText,
  FileType2,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Map as MapIcon,
  MessageSquarePlus,
  PackagePlus,
  Save,
  Sparkles,
  WrapText,
} from 'lucide-react'
import type { CodeLineRange, FileContent } from '@shared/types'
import type { FileSearchRange } from '@shared/api'
import type { CustomPartSource } from '@shared/toolbox'
import { formatBytes, languageOf } from '../lib/format'
import { api } from '../lib/bridge'
import {
  extractElementHintFromCode,
  supportsLocateInCanvas,
  type CanvasElementLocateHint,
} from '../lib/canvasQol'
import { findLinkedTagRanges, toRelativeProjectPath, type AskAiCodePayload } from '../lib/workspaceQol'
import SavePartModal from './ide/SavePartModal'

// Cấu hình loader dùng monaco-editor cục bộ (không cần tải từ CDN bên ngoài)
loader.config({ monaco })

// Monaco 0.57 không tự đăng ký LinkedEditingRangeProvider cho HTML/Razor/JSX → tự đăng ký 1 lần để đổi thẻ mở tự đổi thẻ đóng
const LINKED_TAG_LANGUAGES = ['html', 'razor', 'xml', 'handlebars', 'javascript', 'typescript', 'php'] as const
const LINKED_TAG_WORD_PATTERN = /[A-Za-z0-9_.:-]+/
let linkedEditingRegistered = false

function ensureLinkedEditingProvider(m: typeof monaco) {
  if (linkedEditingRegistered) return
  linkedEditingRegistered = true
  m.languages.registerLinkedEditingRangeProvider([...LINKED_TAG_LANGUAGES], {
    provideLinkedEditingRanges(model, position) {
      const pair = findLinkedTagRanges(model.getValue(), model.getOffsetAt(position))
      if (!pair) return null
      const [a, b] = pair
      const aStart = model.getPositionAt(a.start)
      const aEnd = model.getPositionAt(a.end)
      const bStart = model.getPositionAt(b.start)
      const bEnd = model.getPositionAt(b.end)
      return {
        ranges: [
          new m.Range(aStart.lineNumber, aStart.column, aEnd.lineNumber, aEnd.column),
          new m.Range(bStart.lineNumber, bStart.column, bEnd.lineNumber, bEnd.column),
        ],
        wordPattern: LINKED_TAG_WORD_PATTERN,
      }
    },
  })
}

const iconFor = (ext: string) => {
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro'].includes(e)) return FileCode2
  if (['json', 'jsonc', 'lock'].includes(e)) return FileJson
  if (['css', 'scss', 'sass', 'less'].includes(e)) return FileType2
  if (['md', 'markdown', 'txt'].includes(e)) return FileText
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif'].includes(e)) return ImageIcon
  return FileIcon
}

interface FileViewerProps {
  file: FileContent | null
  loading: boolean
  projectPath?: string
  autoSave?: boolean
  rootPath?: string
  initialLine?: number | null
  /** Vùng khớp tìm kiếm cần đánh dấu trong dòng (0-based). */
  initialMatch?: FileSearchRange | null
  /** Các đoạn dòng thuộc phần tử cần tô màu highlight trong editor (1-based). */
  highlightRanges?: CodeLineRange[] | null
  onOpenExternal: (path: string) => void
  onShowInFolder: (path: string) => void
  onShowToast?: (kind: 'ok' | 'err' | 'info', text: string) => void
  onRevealInTree?: (path: string) => void
  /** Chuyển sang Canvas và định vị phần tử khớp dòng con trỏ hiện tại. */
  onLocateInCanvas?: (hint: CanvasElementLocateHint) => void
  /** Gửi đoạn mã đang chọn (hoặc dòng hiện tại) sang Trợ lý AI để hỏi/sửa. */
  onAskAI?: (payload: AskAiCodePayload) => void
  fontSize?: number
}

/** Chuyển đổi đuôi file sang định danh ngôn ngữ chuẩn của Monaco */
const getMonacoLanguage = (ext: string, fileName?: string): string => {
  if (fileName && /^dockerfile(\.|$)/i.test(fileName.trim())) return 'dockerfile'
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  const map: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    html: 'html',
    htm: 'html',
    vue: 'html',
    svelte: 'html',
    astro: 'html',
    cshtml: 'razor',
    razor: 'razor',
    css: 'css',
    scss: 'scss',
    sass: 'scss',
    less: 'less',
    json: 'json',
    jsonc: 'json',
    md: 'markdown',
    markdown: 'markdown',
    py: 'python',
    pyw: 'python',
    php: 'php',
    rb: 'ruby',
    dart: 'dart',
    rs: 'rust',
    go: 'go',
    c: 'c',
    cpp: 'cpp',
    h: 'cpp',
    hpp: 'cpp',
    cs: 'csharp',
    java: 'java',
    kt: 'kotlin',
    sql: 'sql',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    ps1: 'powershell',
    bat: 'bat',
    cmd: 'bat',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    svg: 'xml',
    csproj: 'xml',
    fsproj: 'xml',
    vbproj: 'xml',
    props: 'xml',
    targets: 'xml',
    config: 'xml',
    ini: 'ini',
    env: 'ini',
    editorconfig: 'ini',
    dockerfile: 'dockerfile',
    graphql: 'graphql',
    gql: 'graphql',
  }
  return map[e] || 'plaintext'
}

const FileViewer = ({
  file,
  loading,
  projectPath,
  autoSave = true,
  rootPath,
  initialLine,
  initialMatch,
  highlightRanges,
  onOpenExternal,
  onShowInFolder,
  onShowToast,
  onRevealInTree,
  onLocateInCanvas,
  onAskAI,
  fontSize = 13,
}: FileViewerProps) => {
  const [code, setCode] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const [wordWrap, setWordWrap] = useState<'on' | 'off'>('on')
  const [minimapEnabled, setMinimapEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('pm.editor.minimap') !== '0'
    } catch {
      return true
    }
  })
  const [theme, setTheme] = useState<'vs-dark' | 'vs'>('vs-dark')
  const [cursorPos, setCursorPos] = useState({ ln: 1, col: 1, selected: 0 })
  const [partModalOpen, setPartModalOpen] = useState(false)
  const [partModalData, setPartModalData] = useState<{
    html: string
    language: 'html' | 'jsx'
    source?: CustomPartSource
  }>({ html: '', language: 'html' })

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const monacoInstanceRef = useRef<typeof monaco | null>(null)
  const decorationIdsRef = useRef<string[]>([])
  const handleSaveRef = useRef<(silent?: boolean) => Promise<void>>(async () => {})
  const handleSaveSelectionAsPartRef = useRef<() => void>(() => {})
  const handleLocateInCanvasRef = useRef<() => void>(() => {})
  const handleAskAIRef = useRef<() => void>(() => {})
  const [editorMountTick, setEditorMountTick] = useState(0)
  const autoSaveTimerRef = useRef<number | null>(null)
  const autoSaveRef = useRef(autoSave)
  const activeFileRef = useRef<FileContent | null>(file)
  const dirtyRef = useRef(false)
  const codeRef = useRef('')
  const isSyncingExternalRef = useRef(false)
  const lastRevealKeyRef = useRef('')

  autoSaveRef.current = autoSave
  dirtyRef.current = isDirty
  codeRef.current = code

  const breadcrumbSegments = useMemo(() => {
    if (!file?.path) return []
    const root = rootPath ? rootPath.replace(/\\/g, '/').replace(/\/+$/, '') : ''
    const current = file.path.replace(/\\/g, '/')
    const rel =
      root && current.toLowerCase().startsWith(`${root.toLowerCase()}/`)
        ? current.slice(root.length + 1)
        : current
    return rel.split('/').filter(Boolean)
  }, [file?.path, rootPath])

  // Theo dõi theme của PixelMind qua data-theme trên thẻ html
  useEffect(() => {
    const updateTheme = () => {
      const isLight = document.documentElement.getAttribute('data-theme') === 'light'
      setTheme(isLight ? 'vs' : 'vs-dark')
    }
    updateTheme()
    const observer = new MutationObserver(updateTheme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  // Đồng bộ nội dung khi chuyển sang file khác hoặc khi tệp được nạp lại từ đĩa
  useEffect(() => {
    const prevFile = activeFileRef.current
    const isSameFile = Boolean(prevFile && file && prevFile.path === file.path)
    // Không ghi đè nội dung đang sửa dở nếu cùng một tệp được nạp lại từ đĩa
    if (isSameFile && dirtyRef.current) {
      activeFileRef.current = file
      return
    }

    if (
      prevFile &&
      !prevFile.binary &&
      !prevFile.truncated &&
      prevFile.path !== file?.path &&
      dirtyRef.current &&
      autoSaveRef.current
    ) {
      const pendingCode = codeRef.current
      if (pendingCode !== (prevFile.text ?? '')) {
        prevFile.text = pendingCode
        void api.fs.write(prevFile.path, pendingCode)
      }
    }
    if (!isSameFile) {
      lastRevealKeyRef.current = ''
    }
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    activeFileRef.current = file

    if (!file || file.binary) {
      editorRef.current = null
    }
    if (file && !file.binary) {
      const nextText = file.text || ''
      setCode(nextText)
      codeRef.current = nextText
      setIsDirty(false)
      dirtyRef.current = false
      setLastAutoSavedAt(null)
      // Đồng bộ model Monaco khi chuyển về tệp đã cache model hoặc khi tệp được nạp lại từ đĩa
      const model = editorRef.current?.getModel()
      const m = monacoInstanceRef.current
      if (
        model &&
        (!m || model.uri.toString() === m.Uri.parse(file.path).toString()) &&
        model.getValue() !== nextText
      ) {
        isSyncingExternalRef.current = true
        try {
          model.setValue(nextText)
        } finally {
          isSyncingExternalRef.current = false
        }
      }
    } else {
      setCode('')
      codeRef.current = ''
      setIsDirty(false)
      dirtyRef.current = false
      setLastAutoSavedAt(null)
    }
    setCursorPos({ ln: 1, col: 1, selected: 0 })
    // Chỉ chạy lại khi đối tượng `file` thay đổi (tránh mất dữ liệu khi bật/tắt Auto-Save)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  // Ghi ngay các thay đổi đang chờ auto-save khi unmount (ví dụ chuyển sang tab Xem trước trong vòng 1.5s)
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
      const currentFile = activeFileRef.current
      if (
        autoSaveRef.current &&
        dirtyRef.current &&
        currentFile &&
        !currentFile.binary &&
        !currentFile.truncated
      ) {
        const pendingCode = codeRef.current
        if (pendingCode !== (currentFile.text ?? '')) {
          currentFile.text = pendingCode
          void api.fs.write(currentFile.path, pendingCode)
        }
      }
    }
  }, [])

  // Lưu file thật sự xuống đĩa (Ctrl+S / nút Lưu / Auto-Save)
  const handleSave = async (silent = false) => {
    if (!file || saving) return
    if (file.truncated) {
      if (!silent) {
        onShowToast?.(
          'info',
          '⚠️ Tệp quá lớn nên chỉ ở chế độ chỉ đọc — không thể lưu để tránh mất dữ liệu. Hãy mở bằng trình soạn thảo ngoài.',
        )
      }
      return
    }
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    setSaving(true)
    try {
      // Lấy nội dung mới nhất từ editor nếu có
      const currentCode = editorRef.current ? editorRef.current.getValue() : code
      await api.fs.write(file.path, currentCode)
      file.text = currentCode
      setCode(currentCode)
      codeRef.current = currentCode
      setIsDirty(false)
      dirtyRef.current = false
      if (silent) {
        setLastAutoSavedAt(Date.now())
      } else {
        setLastAutoSavedAt(null)
        onShowToast?.('ok', `Đã lưu tệp ${file.name} xuống đĩa thành công!`)
      }
    } catch (err: any) {
      onShowToast?.('err', `Lỗi khi lưu tệp: ${err?.message || ''}`)
    } finally {
      setSaving(false)
    }
  }

  // Tự động lưu theo timer (1.5s sau khi dừng gõ) khi bật Auto-Save
  useEffect(() => {
    if (!autoSave || !isDirty || !file || file.binary || file.truncated || saving) return
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current)
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null
      void handleSaveRef.current(true)
    }, 1500)
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
    }
  }, [autoSave, isDirty, code, file?.path, file?.binary, file?.truncated, saving])

  // Cập nhật ref để phím tắt trong monaco luôn gọi phiên bản mới nhất của handleSave
  handleSaveRef.current = handleSave

  // Lắng nghe lệnh Lưu từ Menu gốc Electron / TitleBar (Ctrl+S toàn cục)
  useEffect(() => {
    const onGlobalSave = () => {
      if (activeFileRef.current && !activeFileRef.current.binary) {
        void handleSaveRef.current(false)
      }
    }
    window.addEventListener('pixelmind:save-active-file', onGlobalSave)
    return () => window.removeEventListener('pixelmind:save-active-file', onGlobalSave)
  }, [])

  // Định dạng mã nguồn (Format Document)
  const handleFormat = async () => {
    if (!editorRef.current || file?.truncated) return
    try {
      const action = editorRef.current.getAction('editor.action.formatDocument')
      if (action) {
        await action.run()
        onShowToast?.('ok', 'Đã định dạng mã nguồn')
      } else {
        onShowToast?.('info', 'Định dạng mã nguồn không khả dụng cho ngôn ngữ này')
      }
    } catch (err: any) {
      onShowToast?.('err', `Lỗi khi định dạng: ${err?.message || ''}`)
    }
  }

  const handleCopy = async () => {
    if (!file) return
    try {
      const currentCode = editorRef.current ? editorRef.current.getValue() : code
      await navigator.clipboard.writeText(currentCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
      onShowToast?.('ok', 'Đã sao chép mã vào khay nhớ tạm')
    } catch {
      setCopied(false)
    }
  }

  const handleSaveSelectionAsPart = useCallback(() => {
    if (!editorRef.current || !file) return
    const selection = editorRef.current.getSelection()
    const model = editorRef.current.getModel()
    if (!selection || !model || selection.isEmpty()) {
      onShowToast?.('info', 'Hãy bôi đen đoạn mã cần lưu thành Part.')
      return
    }
    const selectedText = model.getValueInRange(selection)
    const normExt = (file.ext || '').toLowerCase().replace(/^\./, '')
    const isJsx = normExt === 'jsx' || normExt === 'tsx'
    setPartModalData({
      html: selectedText,
      language: isJsx ? 'jsx' : 'html',
      source: {
        filePath: file.path,
        startLine: selection.startLineNumber,
        endLine: selection.endLineNumber,
      },
    })
    setPartModalOpen(true)
  }, [file, onShowToast])

  handleSaveSelectionAsPartRef.current = handleSaveSelectionAsPart

  const canLocateInCanvas = Boolean(!file?.binary && onLocateInCanvas && supportsLocateInCanvas(file?.ext))

  const handleLocateInCanvas = useCallback(() => {
    if (!file || !onLocateInCanvas || !supportsLocateInCanvas(file.ext)) return
    const editor = editorRef.current
    const model = editor?.getModel()
    const source = model ? model.getValue() : codeRef.current
    const lineNumber = editor?.getPosition()?.lineNumber ?? cursorPos.ln ?? 1
    const hint = extractElementHintFromCode(source, lineNumber, file.ext, file.path)
    if (!hint) {
      onShowToast?.('info', 'Hãy đặt con trỏ vào một thẻ HTML/JSX hoặc bộ chọn CSS để soi trên Canvas.')
      return
    }
    onLocateInCanvas(hint)
  }, [file, onLocateInCanvas, onShowToast, cursorPos.ln])

  handleLocateInCanvasRef.current = handleLocateInCanvas

  const handleAskAI = useCallback(() => {
    if (!editorRef.current || !file || file.binary || !onAskAI) return
    const editor = editorRef.current
    const model = editor.getModel()
    if (!model) return
    const selection = editor.getSelection()
    let startLine = 1
    let endLine = 1
    let snippet = ''
    if (selection && !selection.isEmpty()) {
      startLine = selection.startLineNumber
      endLine = selection.endLineNumber
      snippet = model.getValueInRange(selection)
    } else {
      const pos = editor.getPosition()
      startLine = pos?.lineNumber ?? 1
      endLine = startLine
      snippet = model.getLineContent(startLine)
    }
    if (!snippet.trim()) {
      onShowToast?.('info', 'Hãy đặt con trỏ vào dòng mã hoặc bôi đen đoạn code muốn hỏi AI.')
      return
    }
    const relPath = toRelativeProjectPath(file.path, rootPath || projectPath) || file.name
    onAskAI({
      filePath: file.path,
      relPath,
      startLine,
      endLine,
      code: snippet,
      language: getMonacoLanguage(file.ext, file.name),
    })
  }, [file, onAskAI, onShowToast, rootPath, projectPath])

  handleAskAIRef.current = handleAskAI

  const canAskAI = Boolean(!file?.binary && onAskAI)

  // Đăng ký mục "Hỏi AI về đoạn code này" trong menu chuột phải của Monaco
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !canAskAI) return
    const disposable = editor.addAction({
      id: 'pm-ask-ai-selection',
      label: 'Hỏi AI về đoạn code này',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.1,
      run: () => {
        handleAskAIRef.current()
      },
    })
    return () => disposable.dispose()
  }, [canAskAI, editorMountTick])

  // Đăng ký mục "Soi phần tử này trên Canvas" trong menu chuột phải của Monaco khi mở tệp HTML/JSX/CSS
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !canLocateInCanvas) return
    const disposable = editor.addAction({
      id: 'pm-locate-in-canvas',
      label: 'Soi phần tử này trên Canvas',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.2,
      run: () => {
        handleLocateInCanvasRef.current()
      },
    })
    return () => disposable.dispose()
  }, [canLocateInCanvas, editorMountTick])

  // Nhảy tới dòng/vùng khớp và đánh dấu kết quả tìm kiếm hoặc vùng mã của phần tử trực tiếp trên editor
  const revealInitialTarget = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      const ranges = highlightRanges && highlightRanges.length > 0 ? highlightRanges : null
      const line = initialLine ?? (ranges ? ranges[0].startLine : null)
      if (!line && !ranges) {
        if (decorationIdsRef.current.length) {
          decorationIdsRef.current = editor.deltaDecorations(decorationIdsRef.current, [])
        }
        return
      }
      const model = editor.getModel()
      if (!model) return
      const maxLine = model.getLineCount()
      const lineNumber = Math.min(Math.max(1, line ?? 1), maxLine)
      const lineMax = model.getLineMaxColumn(lineNumber)
      const startColumn = Math.min(lineMax, Math.max(1, (initialMatch?.start ?? 0) + 1))
      const endColumn = Math.min(lineMax, Math.max(startColumn, (initialMatch?.end ?? initialMatch?.start ?? 0) + 1))
      const target = new monaco.Range(lineNumber, startColumn, lineNumber, endColumn)

      if (initialMatch) {
        // Bôi đen đúng đoạn khớp rồi đưa vào giữa khung nhìn
        editor.setSelection(target)
        editor.revealRangeInCenter(target, monaco.editor.ScrollType.Smooth)
      } else {
        editor.setPosition({ lineNumber, column: 1 })
        editor.revealLineInCenter(lineNumber, monaco.editor.ScrollType.Smooth)
      }
      editor.focus()

      const decorations: monaco.editor.IModelDeltaDecoration[] = []
      if (ranges) {
        for (const r of ranges) {
          const s = Math.min(Math.max(1, r.startLine), maxLine)
          const e = Math.min(Math.max(s, r.endLine), maxLine)
          decorations.push({
            range: new monaco.Range(s, 1, e, model.getLineMaxColumn(e)),
            options: {
              isWholeLine: true,
              className: 'pm-editor-search-line',
              overviewRuler: {
                color: '#f5a623',
                position: monaco.editor.OverviewRulerLane.Center,
              },
            },
          })
        }
      } else {
        decorations.push({
          range: new monaco.Range(lineNumber, 1, lineNumber, lineMax),
          options: { isWholeLine: true, className: 'pm-editor-search-line' },
        })
        if (initialMatch) {
          decorations.push({
            range: target,
            options: {
              inlineClassName: 'pm-editor-search-hit',
              overviewRuler: {
                color: '#f5a623',
                position: monaco.editor.OverviewRulerLane.Center,
              },
            },
          })
        }
      }
      decorationIdsRef.current = editor.deltaDecorations(decorationIdsRef.current, decorations)
    },
    [initialLine, initialMatch, highlightRanges],
  )

  const revealKey = useMemo(() => {
    const rangeSig =
      highlightRanges && highlightRanges.length > 0
        ? highlightRanges.map((r) => `${r.startLine}-${r.endLine}`).join(',')
        : ''
    const matchSig = initialMatch ? `${initialMatch.start}:${initialMatch.end}` : ''
    return `${file?.path ?? ''}|${initialLine ?? ''}|${matchSig}|${rangeSig}`
  }, [file?.path, initialLine, initialMatch, highlightRanges])

  // Lắng nghe thay đổi initialLine / highlightRanges / file để nhảy tới 1 lần cho mỗi lần điều hướng (không cướp con trỏ khi gõ)
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    if (lastRevealKeyRef.current === revealKey) return
    lastRevealKeyRef.current = revealKey
    revealInitialTarget(editor)
    const timer = window.setTimeout(() => {
      if (editorRef.current && lastRevealKeyRef.current === revealKey) {
        revealInitialTarget(editorRef.current)
      }
    }, 50)
    return () => window.clearTimeout(timer)
  }, [revealInitialTarget, revealKey, editorMountTick])

  // Callback khi Monaco editor được mount
  const handleEditorDidMount: OnMount = (editor, m) => {
    ensureLinkedEditingProvider(m)
    editorRef.current = editor
    monacoInstanceRef.current = m
    const currentFile = activeFileRef.current
    if (currentFile && !currentFile.binary && !dirtyRef.current) {
      const nextText = currentFile.text || ''
      const model = editor.getModel()
      if (model && model.uri.toString() === m.Uri.parse(currentFile.path).toString() && model.getValue() !== nextText) {
        isSyncingExternalRef.current = true
        try {
          model.setValue(nextText)
        } finally {
          isSyncingExternalRef.current = false
        }
      }
    }
    lastRevealKeyRef.current = ''
    setEditorMountTick((t) => t + 1)

    // Đăng ký phím tắt Ctrl+S / Cmd+S
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      void handleSaveRef.current()
    })

    // Đăng ký phím tắt Format Alt+Shift+F
    editor.addCommand(m.KeyMod.Alt | m.KeyMod.Shift | m.KeyCode.KeyF, () => {
      void editor.getAction('editor.action.formatDocument')?.run()
    })

    // Đăng ký hành động Lưu vùng chọn thành Part trong context menu chuột phải của editor
    editor.addAction({
      id: 'pm-save-selection-as-part',
      label: 'Lưu vùng chọn thành Part (Toolbox)...',
      contextMenuGroupId: '9_cutcopypaste',
      contextMenuOrder: 1.5,
      precondition: 'editorHasSelection',
      run: () => {
        handleSaveSelectionAsPartRef.current()
      },
    })

    // Lắng nghe thay đổi vị trí con trỏ và vùng bôi đen
    editor.onDidChangeCursorPosition((e) => {
      const selection = editor.getSelection()
      let selectedLen = 0
      if (selection && !selection.isEmpty()) {
        const model = editor.getModel()
        if (model) {
          selectedLen = model.getValueInRange(selection).length
        }
      }
      setCursorPos({
        ln: e.position.lineNumber,
        col: e.position.column,
        selected: selectedLen,
      })
    })

    editor.onDidChangeCursorSelection(() => {
      const selection = editor.getSelection()
      if (selection) {
        const model = editor.getModel()
        const selectedLen = model && !selection.isEmpty() ? model.getValueInRange(selection).length : 0
        setCursorPos((prev) => ({ ...prev, selected: selectedLen }))
      }
    })
  }

  const handleEditorChange = useCallback((value: string | undefined) => {
    if (isSyncingExternalRef.current) return
    const currentFile = activeFileRef.current
    if (!currentFile || currentFile.truncated) return
    const next = value ?? ''
    const dirty = next !== (currentFile.text ?? '')
    codeRef.current = next
    dirtyRef.current = dirty
    setCode(next)
    setIsDirty(dirty)
  }, [])

  const monacoLang = useMemo(() => {
    return file ? getMonacoLanguage(file.ext, file.name) : 'plaintext'
  }, [file?.ext, file?.name])

  const editorOptions = useMemo<monaco.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      fontSize,
      fontFamily: "var(--font-mono, 'Consolas', 'Courier New', monospace)",
      readOnly: Boolean(file?.truncated),
      tabSize: 2,
      minimap: { enabled: minimapEnabled, maxColumn: 80 },
      linkedEditing: true,
      colorDecorators: true,
      bracketPairColorization: { enabled: true },
      mouseWheelZoom: true,
      scrollBeyondLastLine: false,
      automaticLayout: true,
      wordWrap,
      lineNumbers: 'on',
      renderWhitespace: 'selection',
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'on',
      folding: true,
      renderLineHighlight: 'all',
      fixedOverflowWidgets: true,
      padding: { top: 8, bottom: 8 },
    }),
    [fontSize, file?.truncated, minimapEnabled, wordWrap],
  )

  useEffect(() => {
    try {
      window.localStorage.setItem('pm.editor.minimap', minimapEnabled ? '1' : '0')
    } catch {}
  }, [minimapEnabled])

  if (loading) {
    return (
      <div className="pm-viewer" style={{ display: 'grid', placeItems: 'center' }}>
        <span className="pm-row pm-muted" style={{ gap: 8 }}>
          <Loader2 size={14} className="spin" /> Đang đọc tệp…
        </span>
      </div>
    )
  }

  if (!file) {
    return (
      <div className="pm-viewer" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="pm-empty" style={{ border: 0, background: 'transparent', padding: 32 }}>
          <div className="pm-empty__ico">
            <FileCode2 size={20} />
          </div>
          <h3>Chọn một tệp để sửa</h3>
          <p>Nhấp vào tệp trong cây thư mục bên trái để xem và sửa mã nguồn bằng trình soạn thảo Monaco.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="pm-viewer" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* ── HEADER THANH CÔNG CỤ TỆP (1 hàng gọn: breadcrumb + trạng thái lưu + thao tác) ── */}
      <div className="pm-viewer__hd">
        <div className="path pm-viewer__crumb" title={file.path}>
          {breadcrumbSegments.length > 0 ? (
            <>
              {breadcrumbSegments.length > 1 && (
                <Folder size={11} className="pm-breadcrumb-root-icon" />
              )}
              {breadcrumbSegments.map((segment, idx) => {
                const isLast = idx === breadcrumbSegments.length - 1
                const Icon = isLast ? iconFor(file.ext) : null
                return (
                  <span key={idx} className="pm-breadcrumb-item">
                    {idx > 0 && <ChevronRight size={10} className="pm-breadcrumb-sep" />}
                    {Icon && <Icon size={12} className="pm-breadcrumb-icon" />}
                    <span
                      className={`pm-breadcrumb-text ${isLast ? 'is-file' : 'is-folder'}`}
                      title={isLast ? `${file.path} — bấm để sao chép đường dẫn` : `Hiện trong cây tệp: ${segment}`}
                      onClick={() => {
                        if (isLast) {
                          void navigator.clipboard
                            .writeText(file.path)
                            .then(() => onShowToast?.('ok', `Đã sao chép đường dẫn: ${file.path}`))
                            .catch(() => onShowToast?.('err', 'Không thể sao chép đường dẫn vào bộ nhớ tạm.'))
                        } else if (onRevealInTree) {
                          onRevealInTree(file.path)
                        }
                      }}
                    >
                      {segment}
                    </span>
                  </span>
                )
              })}
            </>
          ) : (
            <span className="pm-breadcrumb-text is-file">{file.path}</span>
          )}
        </div>

        {!file.binary && (
          file.truncated ? (
            <span
              style={{
                fontSize: 10,
                color: 'var(--color-warning-text)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
              }}
              title="Tệp lớn hơn 1 MB — mở ở chế độ chỉ đọc để tránh mất dữ liệu"
            >
              Chỉ đọc
            </span>
          ) : isDirty ? (
            <span className="pm-viewer__dirty-badge" title="Tệp đã chỉnh sửa, bấm Ctrl+S để lưu">
              ● {autoSave ? 'Chưa lưu (sẽ tự lưu)' : 'Chưa lưu'}
            </span>
          ) : (
            <span
              style={{
                fontSize: 10,
                color: 'var(--text-3)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
              }}
            >
              {lastAutoSavedAt
                ? `✓ Tự động lưu lúc ${new Date(lastAutoSavedAt).toLocaleTimeString('vi-VN')}`
                : '✓ Đã lưu'}
            </span>
          )
        )}

        <span className="grow" />

        <span className="pm-badge" style={{ fontSize: 10, padding: '1px 6px' }}>
          {languageOf(file.ext)}
        </span>
        <span style={{ color: 'var(--line-2)' }}>·</span>
        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{formatBytes(file.size)}</span>

        {/* Nút soi ngược phần tử tại dòng con trỏ sang Canvas */}
        {canLocateInCanvas && (
          <button
            className="btn secondary"
            onClick={handleLocateInCanvas}
            title="Chuyển sang Canvas và tô sáng phần tử tại dòng con trỏ"
            data-testid="fileviewer-locate-canvas-btn"
            style={{ height: 22, fontSize: 11, padding: '0 8px', gap: 4 }}
          >
            <Crosshair size={11} /> Soi trên Canvas
          </button>
        )}

        {/* Nút lưu tệp trực tiếp */}
        {!file.binary && (
          <button
            className={`btn ${isDirty && !file.truncated ? 'primary' : 'secondary'}`}
            onClick={() => void handleSave()}
            disabled={saving || !isDirty || file.truncated}
            title={file.truncated ? 'Tệp bị cắt ngắn — chế độ chỉ đọc' : 'Lưu tệp xuống đĩa (Ctrl+S)'}
            style={{ height: 22, fontSize: 11, padding: '0 8px', gap: 4 }}
          >
            <Save size={11} /> {saving ? 'Đang lưu…' : 'Lưu'}
          </button>
        )}

        {/* Nút định dạng code */}
        {!file.binary && (
          <button
            className="pm-ibtn"
            onClick={() => void handleFormat()}
            disabled={file.truncated}
            title="Định dạng mã nguồn (Alt+Shift+F)"
            style={{ width: 24, height: 24 }}
          >
            <Sparkles size={12} />
          </button>
        )}

        {/* Nút bật/tắt word wrap */}
        {!file.binary && (
          <button
            className={`pm-ibtn ${wordWrap === 'on' ? 'on' : ''}`}
            onClick={() => setWordWrap((prev) => (prev === 'on' ? 'off' : 'on'))}
            title={wordWrap === 'on' ? 'Tắt ngắt dòng mềm (Word Wrap)' : 'Bật ngắt dòng mềm (Word Wrap)'}
            style={{ width: 24, height: 24 }}
          >
            <WrapText size={12} />
          </button>
        )}

        {/* Nút bật/tắt Minimap */}
        {!file.binary && (
          <button
            className={`pm-ibtn ${minimapEnabled ? 'on' : ''}`}
            data-testid="fileviewer-minimap-btn"
            onClick={() => setMinimapEnabled((prev) => !prev)}
            title={minimapEnabled ? 'Tắt bản đồ thu nhỏ (Minimap)' : 'Bật bản đồ thu nhỏ (Minimap)'}
            style={{ width: 24, height: 24 }}
          >
            <MapIcon size={12} />
          </button>
        )}

        {canAskAI && cursorPos.selected > 0 && (
          <button
            className="btn secondary"
            data-testid="fileviewer-ask-ai-btn"
            onClick={handleAskAI}
            title="Đính kèm đoạn mã đang chọn sang Trợ lý AI"
            style={{ height: 22, fontSize: 11, padding: '0 8px', gap: 4 }}
          >
            <MessageSquarePlus size={11} /> Hỏi AI
          </button>
        )}

        {!file.binary && cursorPos.selected > 0 && (
          <button
            className="btn primary"
            onClick={handleSaveSelectionAsPart}
            title="Lưu đoạn mã đang bôi đen thành Part (Linh kiện mẫu vào Toolbox)"
            style={{ height: 22, fontSize: 11, padding: '0 8px', gap: 4 }}
          >
            <PackagePlus size={11} /> Lưu Part
          </button>
        )}

        {!file.binary && (
          <button
            className="pm-ibtn"
            onClick={handleCopy}
            title="Sao chép toàn bộ nội dung"
            style={{ width: 24, height: 24 }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        )}

        <button
          className="pm-ibtn"
          onClick={() => onShowInFolder(file.path)}
          title="Hiện trong thư mục (Explorer)"
          style={{ width: 24, height: 24 }}
        >
          <FolderOpen size={12} />
        </button>

        <button
          className="pm-ibtn"
          onClick={() => onOpenExternal(file.path)}
          title="Mở bằng ứng dụng mặc định của hệ thống"
          style={{ width: 24, height: 24 }}
        >
          <ExternalLink size={12} />
        </button>
      </div>

      {/* ── BODY NỘI DUNG TỆP ── */}
      <div
        className="pm-viewer__body"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          position: 'relative',
        }}
      >
        {file.truncated && (
          <div className="pm-banner" style={{ margin: '8px 14px 4px', flexShrink: 0 }}>
            <AlertTriangle size={13} />
            <span>
              Tệp lớn hơn 1 MB nên chỉ hiển thị phần đầu. Hãy mở bằng trình soạn thảo bên ngoài để xem đầy đủ.
            </span>
          </div>
        )}

        {file.binary ? (
          file.dataUrl ? (
            <div className="pm-viewer__img" style={{ flex: 1, overflow: 'auto' }}>
              <img src={file.dataUrl} alt={file.name} />
            </div>
          ) : (
            <div className="pm-hint" style={{ padding: 20 }}>
              Tệp nhị phân ({formatBytes(file.size)}) — không thể hiển thị dạng văn bản.
            </div>
          )
        ) : (
          // class monaco-component để .shadow-root-host của menu chuột phải Monaco 0.57 kế thừa --vscode-* (cả dark/light)
          <div className="monaco-component" style={{ flex: 1, minHeight: 0, width: '100%', position: 'relative' }}>
            <Editor
              height="100%"
              width="100%"
              path={file.path}
              language={monacoLang}
              theme={theme}
              defaultValue={file.text || ''}
              beforeMount={ensureLinkedEditingProvider}
              onChange={handleEditorChange}
              onMount={handleEditorDidMount}
              loading={
                <div style={{ display: 'grid', placeItems: 'center', height: '100%', color: 'var(--text-3)' }}>
                  <span className="pm-row" style={{ gap: 8, fontSize: 12 }}>
                    <Loader2 size={14} className="spin" /> Đang tải Monaco Editor…
                  </span>
                </div>
              }
              options={editorOptions}
            />
          </div>
        )}
      </div>

      {/* ── FOOTER STATUS BAR ── */}
      {!file.binary && (
        <div
          className="pm-viewer__status"
          style={{
            height: 22,
            padding: '0 10px',
            borderTop: '1px solid var(--line)',
            background: 'var(--panel)',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            fontSize: 10.5,
            color: 'var(--text-3)',
            flexShrink: 0,
            userSelect: 'none',
          }}
        >
          <span>
            Dòng {cursorPos.ln}, Cột {cursorPos.col}
            {cursorPos.selected > 0 && ` (${cursorPos.selected} ký tự chọn)`}
          </span>
          <span className="grow" />
          <span>Dấu cách: 2</span>
          <span>·</span>
          <span>UTF-8</span>
        </div>
      )}

      <SavePartModal
        open={partModalOpen}
        initialHtml={partModalData.html}
        language={partModalData.language}
        source={partModalData.source}
        projectPath={projectPath}
        onClose={() => setPartModalOpen(false)}
        onSaved={(_part) => {
          window.dispatchEvent(new CustomEvent('pm:custom-parts-changed'))
        }}
        onShowToast={(kind, text) => onShowToast?.(kind, text)}
      />
    </div>
  )
}

export default FileViewer
