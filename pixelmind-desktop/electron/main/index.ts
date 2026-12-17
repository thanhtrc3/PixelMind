import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell, safeStorage, clipboard, nativeImage } from 'electron'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { MenuItemConstructorOptions, OpenDialogOptions, WebContents } from 'electron'
import type {
  DesignTokens,
  GitActionResult,
  GitGraphScope,
  GitRollbackResult,
  ProjectPage,
  ProjectRecord,
  Settings,
  StoreData,
  TerminalCreateOptions,
} from '../../shared/types'
import type { CustomPartInput, ToolboxMutationPayload, ToolboxWritePayload } from '../../shared/toolbox'
import type {
  ArchiveProgress,
  ZipExportOptions,
  ZipExportResult,
  ZipImportOptions,
  ZipImportResult,
  ZipInspection,
} from '../../shared/archive'
import type { ImageApplyOptions, ImageOptimizeOptions } from '../../shared/imageOptimize'
import {
  formatPdfFilename,
  getMarginsForPrint,
  normalizePdfOptions,
  calculatePrintScale,
  type PdfExportParams,
  type PdfExportResult,
} from '../../shared/pdf'
import {
  DEFAULT_DESIGN_TOKENS,
  generateVariablesCss,
  generateTailwindTokensConfig,
  generateTailwindThemeCss,
  parseVariablesCss,
} from '../../shared/designTokens'
import { readStore, patchStore, patchProject, appendActivity, updateSettings, resetSettings, resetStore, storeFilePath, requireOpenedProject, requireOpenedProjectId } from './store'
import { startShareServer, stopShareServer, startShareTunnel, syncShareComments } from './shareServer'
import { findRelatedSources, pickCandidateByOccurrence } from './elementSources'
import {
  addDevScriptToPkg,
  createIndexHtmlFile,
  detectProject,
  diagnoseProject,
  gitBranch,
  gitCheckoutBranch,
  gitCloneRepository,
  gitCommitMessage,
  gitCreateNewBranch,
  gitDiscardPaths,
  gitFetch,
  gitPullProject,
  gitPushProject,
  getGitDiffStats,
  gitRevertFiles,
  gitSetRemote,
  gitStagePaths,
  gitUnstagePaths,
  initGit,
  isDirectory,
  listGitBranches,
  readFileContent,
  readGitGraph,
  readGitStatus,
  readTree,
  rollbackGit,
  runEfDatabaseUpdate,
  searchProjectContent,
  statProject,
  writeFileContent,
} from './projects'
import { RunnerManager } from './runner'
import { decideQuit } from './quitGuard'
import {
  normalizeWindowState,
  readWindowStateFile,
  writeWindowStateFile,
  type WindowState,
} from './windowState'
import { TerminalManager } from './terminal'
import {
  copyPageFile,
  normalizePageRoute,
  resolvePageTarget,
  scaffoldPageFile,
  trashPageFile,
} from './pages'
import { runToolboxMutation, scanProjectToolbox, writeToolboxFile } from './toolbox'
import { deleteCustomPart, listCustomParts, saveCustomPart } from './customParts'
import { listAnnotations, addAnnotation, updateAnnotation, deleteAnnotation } from './annotations'
import { listPrototypeInteractions, savePrototypeInteractions } from './prototype'
import type { PrototypeInteraction } from '../../shared/prototype'
import type { AnnotationInput, AnnotationPin } from '../../shared/annotation'
import { MockApiServer, readMockConfig, writeMockConfig } from './mockApi'
import { emptyMockState, normalizeMockConfig } from '../../shared/mockApi'
import type { MockApiConfig } from '../../shared/mockApi'
import { runA11yScan } from './a11y'
import { emptyA11yResult } from '../../shared/a11y'
import type { A11yScanResult } from '../../shared/a11y'
import { exportProjectToZip, inspectZipFile, extractZipSafely } from './archive'
import {
  applyOptimizedImage,
  inspectImage,
  previewImage,
  revertOptimizedImage,
} from './images'
import {
  buildStyleUpdate,
  shouldUseTailwind,
  type StyleSyncMode,
} from './styleSync'
import {
  cancelChat,
  clearApiKey,
  clearChatHistory,
  connectIdeWs,
  disconnectIdeWs,
  getIdeWsConfig,
  rewriteChatHistory,
  getChatHistory,
  getConversations,
  removeConversation,
  getStatus,
  listModels,
  setIdeWsUrl,
  startChat,
  completeAi,
  testConnection,
  getActiveBridge,
  setActiveBridge,
  listBridges,
  pingBridge,
  killSwitch,
  saveApiKey,
} from './ai'
import { listAuditLogs, clearAuditLogs, recordAudit } from './aiAudit'
import { getCostStats, setTokenBudget, resetCostStats } from './aiCost'
import { runCliAgent, stopCliAgent, detectInstalledClis, listAgentModels } from './cliBridge'
import { ideWsBridge } from './ideWsBridge'
import { buildContextPack } from './aiContext'
import { applyDirectChange, listChanges, redoChange, undoChange } from './aiApply'
import { listToolLogs, runTool, TOOL_SCHEMAS } from './aiTools'
import {
  getGlobalSkillsDir,
  getProjectSkillsDir,
  listSkills,
  normalizeSkillName,
  parseSkillMarkdown,
  removeSkill,
  saveSkill,
  toggleSkill,
} from './aiSkills'
import { listMcpConfig, saveMcpConfig } from './agentIntegrations'
import type {
  AiApplyChangeRequest,
  AiBridgeKind,
  AiChatEntry,
  AiChatStartRequest,
  AiCliRunRequest,
  AiContextRequest,
  AiMcpServerConfig,
  AiSkillSaveRequest,
  AiToolCallRequest,
} from '../../shared/ai'
import type { FileSearchOptions } from '../../shared/api'
import { createSecretStore } from './secretStore'
import { runDeployCommand } from './deploy'
import { idleDeployState, sanitizeDeployTokenEnv, type DeployProvider, type DeployState } from '../../shared/deploy'
import { parseEnvText, readSupabaseConfig, type SupabaseConfig } from './supabaseConfig'
import { createAuthService } from './auth'
import { createCloudClient, isValidCloudEmail } from './supabaseCloud'
import { cloudSyncStateKey, syncDocs } from './cloudSync'
import { buildSettingsSnapshot, readSettingsPayload, buildTokensSnapshot, readTokensPayload } from './cloudSnapshots'
import { canWrite, isCloudRole, type CloudDoc, type CloudRole, type CloudSyncReport } from '../../shared/cloud'
import {
  assertMainFrameSender,
  assertPathInsideRoots,
  isAllowedSubframeUrl,
  isBlockedOpenTarget,
  type AssertPathInsideRootsOptions,
} from './ipcGuard'

const isDev = !app.isPackaged

const ASSET_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']
const ASSET_EXTENSION_SET = new Set(ASSET_EXTENSIONS)

/** Thư mục lưu bản sao lưu ảnh đã xoá, phục vụ Undo/Redo trong tab Assets. */
function assetBackupDir(): string {
  // Dùng thư mục tạm: lịch sử undo chỉ tồn tại trong phiên, không cần lưu lâu dài.
  return join(app.getPath('temp'), 'pixelmind-asset-backups')
}

/** Tìm tên tệp chưa tồn tại trong thư mục (thêm hậu tố -1, -2…). */
async function uniqueFilePath(dir: string, fileName: string): Promise<string> {
  const extension = extname(fileName)
  const stem = fileName.slice(0, fileName.length - extension.length) || fileName
  let suffix = 0
  for (;;) {
    const candidate = suffix === 0 ? join(dir, fileName) : join(dir, `${stem}-${suffix}${extension}`)
    try {
      await fs.access(candidate)
      suffix += 1
    } catch {
      return candidate
    }
  }
}

let mainWindow: BrowserWindow | null = null

function assertTrustedIpcSender(event: Electron.IpcMainInvokeEvent): void {
  const mainFrame = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.mainFrame : null
  assertMainFrameSender(event.senderFrame, mainFrame)
}

async function openedProjectRoots(): Promise<string[]> {
  return (await readStore()).projects.map((p) => p.path).filter(Boolean)
}

async function assertPathInOpenedProjects(
  targetPath: string,
  options?: AssertPathInsideRootsOptions,
): Promise<string> {
  return assertPathInsideRoots(targetPath, await openedProjectRoots(), options)
}

async function assertOpenedProjectDir(projectPath: string): Promise<string> {
  if (!projectPath || typeof projectPath !== 'string' || !projectPath.trim()) {
    throw new Error('Thiếu đường dẫn dự án.')
  }
  const project = await requireOpenedProject(projectPath)
  return assertPathInsideRoots(projectPath, [project.path], { allowRoot: true })
}

const mainWebContents = {
  send(channel: string, payload: unknown): void {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const wc = mainWindow.webContents
    if (!wc || wc.isDestroyed()) return
    try {
      wc.send(channel, payload)
    } catch {
      /* Cửa sổ đang đóng — bỏ qua lỗi gửi IPC để không làm gián đoạn quá trình dọn tiến trình */
    }
  },
}

const runner = new RunnerManager(
  (log) => mainWebContents.send('run:log', log),
  (state) => mainWebContents.send('run:state', state),
)

const terminalManager = new TerminalManager(
  (event) => mainWebContents.send('terminal:data', event),
  (event) => mainWebContents.send('terminal:exit', event),
)

const mockApi = new MockApiServer()
mockApi.onChange((state) => mainWebContents.send('mock:state', state))

const deployStores = new Map<string, ReturnType<typeof createSecretStore>>()
function getDeployStore(provider: string) {
  let store = deployStores.get(provider)
  if (!store) {
    const file = join(app.getPath('userData'), `deploy-token-${provider}.json`)
    store = createSecretStore(file, safeStorage)
    deployStores.set(provider, store)
  }
  return store
}
let deployState: DeployState = idleDeployState()
const sendDeploy = () => mainWebContents.send('deploy:state', deployState)

let supabaseConfig: SupabaseConfig | null = null
let authService: ReturnType<typeof createAuthService> | null = null
let authInitPromise: Promise<ReturnType<typeof createAuthService>> | null = null

async function initSupabaseAuth() {
  if (authService) return authService
  if (authInitPromise) return authInitPromise
  authInitPromise = (async () => {
    const envFile = join(app.getAppPath(), '.env')
    const envText = await fs.readFile(envFile, 'utf8').catch(() => '')
    const env = { ...parseEnvText(envText), ...process.env }
    supabaseConfig = readSupabaseConfig(env)
    const sessionStore = createSecretStore(join(app.getPath('userData'), 'supabase-session.json'), safeStorage)
    let memoryRefreshToken: string | null = null
    const service = createAuthService({
      config: supabaseConfig,
      fetchImpl: fetch,
      session: {
        load: async () => ((await sessionStore.isAvailable()) ? sessionStore.load() : memoryRefreshToken),
        save: async (value) => {
          memoryRefreshToken = value
          if (await sessionStore.isAvailable()) await sessionStore.save(value)
        },
      },
    })
    authService = service
    void service.restore().then((state) => {
      mainWindow?.webContents.send('auth:state', state)
    }).catch(() => undefined)
    return service
  })()
  try {
    return await authInitPromise
  } finally {
    if (!authService) authInitPromise = null
  }
}

/* ── Chặn thoát khi dev server còn chạy (Settings → confirmQuitRunning) ── */
let allowWindowClose = false
let quitApproved = false
let quitPromptOpen = false

/** Số tiến trình máy chủ đang chạy hoặc đang khởi động. */
function countRunningProcesses(): number {
  return runner.list().filter((state) => state.status === 'running' || state.status === 'starting').length
}

async function confirmQuitWithUser(runningCount: number): Promise<boolean> {
  const running = runner.list().filter((state) => state.status === 'running' || state.status === 'starting')
  const names = running
    .map((state) => state.script)
    .filter(Boolean)
    .slice(0, 4)
    .join(', ')
  const options = {
    type: 'warning' as const,
    title: 'Máy chủ vẫn đang chạy',
    message: `Còn ${runningCount} tiến trình máy chủ đang chạy`,
    detail:
      `${names ? `Tiến trình: ${names}\n\n` : ''}` +
      'Nếu thoát, PixelMind sẽ dừng các tiến trình này và giải phóng cổng mạng. ' +
      'Chọn “Ở lại” để tiếp tục làm việc mà không dừng máy chủ.',
    buttons: ['Ở lại', 'Thoát và dừng máy chủ'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options)
  // Chỉ nút thứ hai mới đồng ý thoát; Esc / đóng hộp thoại = ở lại.
  return result.response === 1
}

/** Hỏi xác nhận trước khi đóng cửa sổ hoặc thoát ứng dụng. */
async function requestQuitApproval(): Promise<boolean> {
  const decision = await decideQuit({
    readConfirmSetting: async () => (await readStore()).settings.confirmQuitRunning,
    countRunning: countRunningProcesses,
    confirmExit: confirmQuitWithUser,
  })
  if (!decision.allow) {
    // "Ở lại": không dừng runner, không đóng cửa sổ.
    console.info(`[quit] Người dùng chọn ở lại (${decision.reason}).`)
  }
  return decision.allow
}

/** Bắt đầu một lượt xin phép thoát (chống mở nhiều hộp thoại cùng lúc). */
function handleQuitAttempt(): void {
  if (quitPromptOpen) return
  quitPromptOpen = true
  void (async () => {
    try {
      const allow = await requestQuitApproval()
      if (!allow) return
      quitApproved = true
      allowWindowClose = true
      if (mainWindow) mainWindow.close()
      else app.quit()
    } catch (error) {
      console.error('[quit] Không xác nhận được yêu cầu thoát:', error)
    } finally {
      quitPromptOpen = false
    }
  })()
}

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

function sendMenuAction(action: string) {
  mainWindow?.webContents.send('menu:action', action)
}

function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Tệp',
      submenu: [
        {
          label: 'Mở thư mục dự án…',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('open-folder'),
        },
        {
          label: 'Nhập dự án từ ZIP…',
          click: () => sendMenuAction('import-zip'),
        },
        {
          label: 'Xuất dự án ra ZIP…',
          click: () => sendMenuAction('export-zip'),
        },
        { type: 'separator' },
        {
          label: 'Màn hình dự án',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => sendMenuAction('view-projects'),
        },
        {
          label: 'Màn hình làm việc',
          accelerator: 'CmdOrCtrl+Shift+W',
          click: () => sendMenuAction('view-workspace'),
        },
        {
          label: 'Lưu thay đổi mã nguồn',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuAction('save'),
        },
        { type: 'separator' },
        {
          label: 'Cài đặt…',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('settings'),
        },
        { type: 'separator' },
        { role: 'quit', label: 'Thoát' },
      ],
    },
    {
      label: 'Chỉnh sửa',
      submenu: [
        {
          label: 'Hoàn tác (Undo)',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuAction('undo'),
        },
        {
          label: 'Làm lại (Redo)',
          accelerator: 'CmdOrCtrl+Y',
          click: () => sendMenuAction('redo'),
        },
        { type: 'separator' },
        {
          label: 'Bảng lệnh…',
          accelerator: 'CmdOrCtrl+K',
          click: () => sendMenuAction('palette'),
        },
      ],
    },
    {
      label: 'Chạy',
      submenu: [
        { label: 'Chạy dự án', accelerator: 'F5', click: () => sendMenuAction('run') },
        { label: 'Dừng máy chủ', accelerator: 'Shift+F5', click: () => sendMenuAction('stop') },
        { type: 'separator' },
        {
          label: 'Cài đặt / Khôi phục thư viện',
          click: () => sendMenuAction('install-deps'),
        },
        {
          label: 'Báo cáo kiểm tra dự án',
          click: () => sendMenuAction('diagnose'),
        },
        { type: 'separator' },
        { label: 'Tải lại cây tệp', accelerator: 'CmdOrCtrl+R', click: () => sendMenuAction('refresh') },
      ],
    },
    {
      label: 'Xem',
      submenu: [
        {
          label: 'Ẩn / Hiện thanh bên (Sidebar)',
          accelerator: 'CmdOrCtrl+B',
          click: () => sendMenuAction('toggle-sidebar'),
        },
        { type: 'separator' },
        {
          label: 'Cây tệp (Files)',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => sendMenuAction('tab-files'),
        },
        {
          label: 'Cây phân cấp (Layers)',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: () => sendMenuAction('tab-layers'),
        },
        {
          label: 'Danh sách trang (Pages)',
          click: () => sendMenuAction('tab-pages'),
        },
        {
          label: 'Tài nguyên (Assets)',
          click: () => sendMenuAction('tab-assets'),
        },
        {
          label: 'Lịch sử phiên bản (Versions)',
          click: () => sendMenuAction('tab-versions'),
        },
        {
          label: 'Hệ thống thiết kế (Design Tokens)',
          click: () => sendMenuAction('tab-design'),
        },
        {
          label: 'Thư viện linh kiện (Parts)',
          click: () => sendMenuAction('tab-parts'),
        },
        { type: 'separator' },
        {
          label: 'Ẩn / Hiện Nhật ký chạy',
          accelerator: 'CmdOrCtrl+J',
          click: () => sendMenuAction('toggle-logs'),
        },
        {
          label: 'Chế độ tập trung Canvas',
          click: () => sendMenuAction('focus-canvas'),
        },
        { type: 'separator' },
        { role: 'reload', label: 'Tải lại cửa sổ' },
        { role: 'toggleDevTools', label: 'Công cụ nhà phát triển' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Cỡ chữ mặc định' },
        { role: 'zoomIn', label: 'Phóng to' },
        { role: 'zoomOut', label: 'Thu nhỏ' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Toàn màn hình' },
      ],
    },
    {
      label: 'Công cụ',
      submenu: [
        {
          label: 'Soi phần tử trực quan (Inspect)',
          accelerator: 'Alt+I',
          click: () => sendMenuAction('toggle-inspect'),
        },
        {
          label: 'Hệ thống thiết kế (Design Tokens)',
          click: () => sendMenuAction('tokens'),
        },
        {
          label: 'Kiểm tra trợ năng (Accessibility)',
          click: () => sendMenuAction('a11y'),
        },
        {
          label: 'Mock API cho dự án…',
          click: () => sendMenuAction('mock'),
        },
        {
          label: 'Triển khai / Preview URL…',
          click: () => sendMenuAction('deploy'),
        },
        {
          label: 'Tài khoản Supabase…',
          click: () => sendMenuAction('login'),
        },
        {
          label: 'Đồng bộ & Chia sẻ Cloud…',
          click: () => sendMenuAction('cloud'),
        },
        {
          label: 'Mở trang trong trình duyệt ngoài',
          click: () => sendMenuAction('open-browser'),
        },
      ],
    },
    {
      label: 'Trợ giúp',
      submenu: [
        { label: 'Hướng dẫn sử dụng', accelerator: 'F1', click: () => sendMenuAction('guide') },
        { label: 'Bảng lệnh', accelerator: 'CmdOrCtrl+K', click: () => sendMenuAction('palette') },
        { type: 'separator' },
        {
          label: 'Mở thư mục dữ liệu',
          click: () => shell.openPath(app.getPath('userData')),
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** File lưu trạng thái cửa sổ (bounds + maximize) trong thư mục dữ liệu ứng dụng. */
function windowStatePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function createWindow() {
  /* Co cửa sổ theo vùng làm việc thực tế để không bị tràn ra ngoài màn hình
     (máy dùng tỉ lệ hiển thị 125% thường có vùng làm việc nhỏ hơn 1440×900). */
  const { workAreaSize } = screen.getPrimaryDisplay()
  const defaultWidth = Math.min(1440, Math.max(960, workAreaSize.width - 24))
  const defaultHeight = Math.min(900, Math.max(640, workAreaSize.height - 24))

  /* Khôi phục đúng vị trí/kích thước và trạng thái maximize của lần thoát trước. */
  const workAreas = screen.getAllDisplays().map((display) => display.workArea)
  const stateFilePath = windowStatePath()
  const savedState = normalizeWindowState(readWindowStateFile(stateFilePath), workAreas)
  const savedBounds = savedState?.bounds

  const width = savedBounds?.width ?? defaultWidth
  const height = savedBounds?.height ?? defaultHeight

  mainWindow = new BrowserWindow({
    x: savedBounds?.x,
    y: savedBounds?.y,
    width,
    height,
    minWidth: Math.min(1080, width),
    minHeight: Math.min(680, height),
    show: false,
    frame: false,
    icon: join(__dirname, '../../src/assets/icon.png'),
    title: 'PixelMind',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  let stateSaveTimer: ReturnType<typeof setTimeout> | null = null

  /** Chụp trạng thái hiện tại; khi đang maximize vẫn lưu kích thước "bình thường". */
  const captureWindowState = (): WindowState | null => {
    if (!mainWindow || mainWindow.isDestroyed()) return null
    if (mainWindow.isMinimized() || mainWindow.isFullScreen()) return null
    const maximized = mainWindow.isMaximized()
    const rawBounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()
    const normalized = normalizeWindowState(
      { bounds: rawBounds, maximized },
      screen.getAllDisplays().map((display) => display.workArea),
    )
    return normalized ?? { bounds: rawBounds, maximized }
  }

  const persistWindowState = () => {
    const state = captureWindowState()
    if (state) writeWindowStateFile(stateFilePath, state)
  }

  /* Gộp các sự kiện resize/move/maximize liên tiếp thành một lần ghi. */
  const queueWindowStateSave = () => {
    if (stateSaveTimer !== null) clearTimeout(stateSaveTimer)
    stateSaveTimer = setTimeout(() => {
      stateSaveTimer = null
      persistWindowState()
    }, 350)
  }

  mainWindow.on('resize', queueWindowStateSave)
  mainWindow.on('move', queueWindowStateSave)
  mainWindow.on('maximize', queueWindowStateSave)
  mainWindow.on('unmaximize', queueWindowStateSave)

  mainWindow.on('ready-to-show', () => {
    // Áp trạng thái maximize trước khi hiện để tránh nháy từ kích thước thường sang toàn màn hình.
    if (savedState?.maximized) mainWindow?.maximize()
    mainWindow?.show()
  })

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders }
    delete responseHeaders['x-frame-options']
    delete responseHeaders['X-Frame-Options']
    delete responseHeaders['content-security-policy']
    delete responseHeaders['Content-Security-Policy']
    callback({ cancel: false, responseHeaders })
  })

  mainWindow.webContents.on('did-frame-finish-load', (_event, isMainFrame) => {
    if (!isMainFrame) {
      injectInspectorIntoAllFrames(inspectModeActive)
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (!url || typeof url !== 'string') return { action: 'deny' }
      // Không đẩy ra trình duyệt ngoài nếu là url nội bộ hoặc dev server localhost — nhưng tuyệt đối không kế thừa preload
      if (url.includes('localhost') || url.includes('127.0.0.1')) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: {
              preload: undefined,
              nodeIntegration: false,
              contextIsolation: true,
              webSecurity: true,
              sandbox: true,
            },
          },
        }
      }
      if (/^https?:/i.test(url)) {
        const parsed = new URL(url)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          void shell.openExternal(url).catch(() => {})
        }
      }
    } catch {}
    return { action: 'deny' }
  })

  // Chặn iframe xem trước điều hướng sang file:// hoặc trùng origin với renderer của PixelMind
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return
    let rendererOrigin: string | null = null
    try {
      const mainUrl = mainWindow?.webContents.getURL() || process.env['ELECTRON_RENDERER_URL'] || ''
      if (/^https?:/i.test(mainUrl)) {
        rendererOrigin = new URL(mainUrl).origin
      }
    } catch {}
    if (!isAllowedSubframeUrl(details.url, rendererOrigin)) {
      details.preventDefault()
    }
  })

  // Báo cho renderer biết khi một iframe xem trước tải lỗi (thay vì đọc cross-origin chrome-error://)
  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame) return
      // Bỏ qua ERR_ABORTED (-3) do reload/huỷ tải bình thường
      if (errorCode === -3) return
      mainWebContents.send('preview:frame-load-error', {
        url: validatedURL,
        errorCode,
        errorDescription,
      })
    },
  )

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const current = mainWindow?.webContents.getURL() ?? ''
      // Chỉ cho phép Vite HMR dev server của chính ứng dụng desktop
      const rendererUrl = process.env['ELECTRON_RENDERER_URL']
      if (isDev && rendererUrl && url.startsWith(rendererUrl)) {
        return
      }
      // Ngăn chặn tuyệt đối mainWindow bị điều hướng khi người dùng kéo thả hoặc drop URL vào cửa sổ chính
      if (url !== current) {
        event.preventDefault()
        if (/^https?:/i.test(url)) {
          const parsed = new URL(url)
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            void shell.openExternal(url).catch(() => {})
          }
        }
      }
    } catch {
      event.preventDefault()
    }
  })

  mainWindow.on('close', (event) => {
    // Luôn lưu trạng thái cửa sổ trước khi xử lý thoát (kể cả khi người dùng chọn Ở lại).
    if (stateSaveTimer !== null) {
      clearTimeout(stateSaveTimer)
      stateSaveTimer = null
    }
    persistWindowState()

    // Đã xác nhận thoát → cho đóng; ngược lại hỏi trước khi dừng máy chủ.
    if (allowWindowClose) return
    event.preventDefault()
    handleQuitAttempt()
  })

  mainWindow.on('closed', () => {
    if (stateSaveTimer !== null) {
      clearTimeout(stateSaveTimer)
      stateSaveTimer = null
    }
    mainWindow = null
    allowWindowClose = false
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (isDev && devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/* ───────────────────────── IPC: dữ liệu ───────────────────────── */

ipcMain.handle('app:info', () => ({
  appVersion: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  userDataPath: app.getPath('userData'),
  home: app.getPath('home'),
}))

ipcMain.handle('store:get', async (): Promise<StoreData> => readStore())

ipcMain.handle('store:patch', async (_e, patch: Partial<StoreData>): Promise<StoreData> => patchStore(patch))

ipcMain.handle('store:update-settings', async (_e, patch: Partial<Settings>): Promise<Settings> =>
  updateSettings(patch),
)

ipcMain.handle('store:reset-settings', async (): Promise<Settings> => resetSettings())

ipcMain.handle('system:clear-cache', async (): Promise<boolean> => {
  try {
    await session.defaultSession.clearCache()
    await session.defaultSession.clearStorageData()
    return true
  } catch {
    return false
  }
})

ipcMain.handle('store:reset', async (): Promise<StoreData> => {
  runner.stopAll()
  void mockApi.stop()
  return resetStore()
})

import { scaffoldProjectFromTemplate } from './templates'

ipcMain.handle('store:path', () => storeFilePath())

/* ───────────────────────── IPC: dự án ───────────────────────── */

ipcMain.handle('project:pick', async (): Promise<ProjectRecord | null> => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
    title: 'Chọn thư mục dự án hoặc tệp (.sln, .csproj, package.json, index.html)',
    properties: ['openDirectory', 'openFile'],
    filters: [
      { name: 'Dự án được hỗ trợ (*.sln, *.csproj, package.json, *.html)', extensions: ['sln', 'csproj', 'json', 'html', 'htm'] },
      { name: 'Visual Studio Solution (*.sln)', extensions: ['sln'] },
      { name: 'C# Project (*.csproj)', extensions: ['csproj'] },
      { name: 'Web tĩnh (*.html, *.htm)', extensions: ['html', 'htm'] },
      { name: 'Tất cả tệp', extensions: ['*'] },
    ],
    buttonLabel: 'Mở dự án này',
  })
  if (result.canceled || !result.filePaths.length) return null
  return addProject(result.filePaths[0])
})

ipcMain.handle('project:pickFolderOnly', async (): Promise<string | null> => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
    title: 'Chọn thư mục để lưu dự án mới',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Chọn thư mục này',
  })
  if (result.canceled || !result.filePaths.length) return null
  return result.filePaths[0]
})

ipcMain.handle(
  'project:createFromTemplate',
  async (
    _event,
    options: { templateId: string; parentDir: string; projectName: string },
  ): Promise<{ success: boolean; project?: ProjectRecord; error?: string }> => {
    try {
      const scaffoldRes = await scaffoldProjectFromTemplate(options)
      if (!scaffoldRes.success || !scaffoldRes.projectPath) {
        return { success: false, error: scaffoldRes.error || 'Khởi tạo tệp thất bại.' }
      }

      // Khởi tạo git và nạp dự án vào PixelMind
      try {
        await initGit(scaffoldRes.projectPath)
      } catch {}

      const project = await addProject(scaffoldRes.projectPath)
      if (!project) {
        return { success: false, error: 'Không thể đăng ký dự án vào PixelMind.' }
      }

      return { success: true, project }
    } catch (err: any) {
      return { success: false, error: err.message || 'Lỗi không xác định khi tạo dự án.' }
    }
  },
)

/**
 * Tự động khôi phục @RenderBody() cho _Layout.cshtml của dự án ASP.NET Core nếu bị mất
 * (tránh lỗi HTTP 500 trang trắng toàn dự án do thiếu RenderBody).
 */
async function ensureRazorLayoutRenderBody(rootDir: string): Promise<void> {
  if (!rootDir) return
  const candidateRelPaths = [
    'Views/Shared/_Layout.cshtml',
    'Pages/Shared/_Layout.cshtml',
  ]
  try {
    const entries = await fs.readdir(rootDir, { withFileTypes: true })
    for (const e of entries) {
      if (e.isDirectory() && !['node_modules', '.git', 'bin', 'obj', 'wwwroot'].includes(e.name)) {
        candidateRelPaths.push(`${e.name}/Views/Shared/_Layout.cshtml`, `${e.name}/Pages/Shared/_Layout.cshtml`)
      }
    }
  } catch { }

  for (const rel of candidateRelPaths) {
    const full = join(rootDir, rel)
    try {
      const content = await fs.readFile(full, 'utf8')
      if (/@RenderBody\s*\(\s*\)/i.test(content) || /IgnoreBody\s*\(\s*\)/i.test(content)) continue
      let healed = content
      if (/<main\b[^>]*>[\s\S]*?<\/main>/i.test(content)) {
        healed = content.replace(/(<main\b[^>]*>)/i, '$1\n        @RenderBody()')
      } else if (/<footer\b/i.test(content)) {
        healed = content.replace(/(^[ \t]*<footer\b)/im, '    <main>\n        @RenderBody()\n    </main>\n\n$1')
      } else if (/<\/body>/i.test(content)) {
        healed = content.replace(/(<\/body>)/i, '    <main>\n        @RenderBody()\n    </main>\n$1')
      } else {
        healed = `${content}\n<main>\n    @RenderBody()\n</main>\n`
      }
      if (healed !== content) {
        await fs.writeFile(full, healed, 'utf8')
      }
    } catch { }
  }
}

/** Ghép kết quả dò mới vào bản ghi cũ, giữ dữ liệu người dùng đã tạo. */
async function mergeDetected(project: ProjectRecord, fresh: ProjectRecord): Promise<ProjectRecord> {
  await ensureRazorLayoutRenderBody(project.path)
  const merged: ProjectRecord = {
    ...fresh,
    id: project.id,
    addedAt: project.addedAt,
    lastOpenedAt: project.lastOpenedAt,
    favorite: project.favorite,
    meta: {
      ...fresh.meta,
      owner: project.meta.owner || fresh.meta.owner,
      code: project.meta.code || fresh.meta.code,
      repo: project.meta.repo || fresh.meta.repo,
      createdAt: project.meta.createdAt || fresh.meta.createdAt,
      /* Đồng bộ danh sách trang: lấy các trang được quét chuẩn từ fresh.meta.pages,
         đồng thời giữ lại các trang tự thêm/mockup của người dùng */
      pages: (() => {
        if (!fresh.meta.pages.length) return project.meta.pages
        const isDotnet = project.framework?.includes('ASP.NET') || fresh.framework?.includes('ASP.NET') || fresh.packageManager === 'dotnet'
        const normalizeRel = (value?: string) => (value ?? '').replace(/\\/g, '/').toLowerCase()
        const updated = fresh.meta.pages.map((fp) => {
          const matched = project.meta.pages.find((p) => {
            if (p.filePath && fp.filePath && normalizeRel(p.filePath) === normalizeRel(fp.filePath)) {
              return true
            }
            let pRoute = p.route
            if (isDotnet && pRoute.startsWith('/account/')) pRoute = `/Identity/Account/${pRoute.slice(9)}`
            if (isDotnet && pRoute === '/' && fp.route.toLowerCase() === '/home') return true
            return pRoute.toLowerCase() === fp.route.toLowerCase() || p.title.toLowerCase() === fp.title.toLowerCase()
          })
          if (!matched) return fp
          /* Giữ metadata người dùng đã chỉnh, nhưng route/tệp luôn lấy theo lần quét mới. */
          return {
            ...fp,
            id: matched.id,
            title: matched.title || fp.title,
            mockup: matched.mockup,
            software: matched.software,
            frame: matched.frame,
            navLinkSelector: matched.navLinkSelector,
            sampleParams: matched.sampleParams,
            filePath: fp.filePath ?? matched.filePath,
          }
        })
        /* Giữ các trang thủ công (không gắn với tệp thật). Trang đã có tệp mà không còn
           được quét thấy nghĩa là tệp đã bị xoá/đổi tên → loại khỏi danh sách. */
        const hasHomePage = isDotnet && updated.some((u) => u.route.toLowerCase() === '/home')
        const extras = project.meta.pages.filter(
          (p) =>
            !p.filePath &&
            !(hasHomePage && p.route === '/') &&
            !updated.some((u) => u.route.toLowerCase() === p.route.toLowerCase()),
        )
        return [...updated, ...extras]
      })(),
      customCommand: project.meta.customCommand || fresh.meta.customCommand,
      activity: project.meta.activity,
    },
  }
  /* Chẩn đoán lại theo lệnh tự nhập để không báo thiếu script khi đã có lệnh chạy. */
  merged.diagnosis = await diagnoseProject(merged.path, merged.meta.customCommand)
  return merged
}

async function addProject(targetPath: string): Promise<ProjectRecord | null> {
  let folder = targetPath
  try {
    const stat = await fs.stat(targetPath)
    if (!stat.isDirectory()) {
      folder = dirname(targetPath)
    }
  } catch {
    return null
  }
  if (!(await isDirectory(folder))) return null
  const detected = await detectProject(folder)
  const store = await readStore()
  const existing = store.projects.find((p) => samePath(p.path, detected.path))
  if (existing) {
    /* Dò lại để bản ghi cũ nhận được script/preview mới (ví dụ Flutter). */
    const updated = await mergeDetected(existing, detected)
    await patchStore({
      projects: store.projects.map((p) => (p.id === existing.id ? updated : p)),
      lastProjectId: existing.id,
    })
    return updated
  }
  detected.lastOpenedAt = Date.now()
  await patchStore({ projects: [...store.projects, detected], lastProjectId: detected.id })
  return detected
}

ipcMain.handle('project:add', async (_e, folder: string): Promise<ProjectRecord | null> => addProject(folder))

ipcMain.handle('project:list', async (): Promise<ProjectRecord[]> => (await readStore()).projects)

ipcMain.handle('project:open', async (_e, id: string): Promise<ProjectRecord | null> => {
  const store = await readStore()
  const existing = store.projects.find((p) => p.id === id)
  if (!existing) return null

  let project = existing
  if (await isDirectory(existing.path)) {
    /* Dò lại khi mở để cập nhật script mới hoặc nhận diện framework. */
    const fresh = await detectProject(existing.path)
    project = await mergeDetected(existing, fresh)
  }
  project = { ...project, lastOpenedAt: Date.now() }
  await patchStore({
    projects: store.projects.map((p) => (p.id === id ? project : p)),
    lastProjectId: id,
  })
  await appendActivity(id, {
    actor: 'bạn',
    action: `Mở dự án “${project.name}” trong PixelMind`,
    kind: 'người',
    status: 'info',
  })
  const latest = await readStore()
  return latest.projects.find((item) => item.id === id) ?? project
})

ipcMain.handle('project:remove', async (_e, id: string): Promise<ProjectRecord[]> => {
  const store = await readStore()
  const running = runner.stateOfProject(id)
  if (running) runner.stop(running.id)
  const projects = store.projects.filter((p) => p.id !== id)
  await patchStore({
    projects,
    lastProjectId: store.lastProjectId === id ? null : store.lastProjectId,
  })
  return projects
})

ipcMain.handle('project:favorite', async (_e, id: string): Promise<ProjectRecord[]> => {
  const store = await readStore()
  const projects = store.projects.map((p) => (p.id === id ? { ...p, favorite: !p.favorite } : p))
  await patchStore({ projects })
  return projects
})

ipcMain.handle('project:refresh', async (_e, id: string): Promise<ProjectRecord | null> => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return null
  if (!(await isDirectory(project.path))) return null
  const fresh = await detectProject(project.path)
  const updated = await mergeDetected(project, fresh)
  await patchStore({ projects: store.projects.map((p) => (p.id === id ? updated : p)) })
  return updated
})

ipcMain.handle('project:git-graph', async (_e, id: string, scope?: GitGraphScope) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { branch: null, hasRemote: false, commits: [] }
  return readGitGraph(project.path, { scope })
})

ipcMain.handle('project:git-fetch', async (e, id: string) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }
  return gitFetch(project.path)
})

ipcMain.handle(
  'project:git-rollback',
  async (e, id: string, hash: string): Promise<GitRollbackResult> => {
    assertTrustedIpcSender(e)
    const store = await readStore()
    const project = store.projects.find((p) => p.id === id)
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

    const result = await rollbackGit(project.path, hash)
    if (!result.ok) return result

    const fresh = await detectProject(project.path)
    const updated = await mergeDetected(project, fresh)
    await patchStore({
      projects: store.projects.map((p) => (p.id === id ? updated : p)),
    })
    await appendActivity(id, {
      actor: 'bạn',
      action: `Khôi phục mã nguồn về commit ${hash.slice(0, 7)}${result.safetyRef ? ` (backup: ${result.safetyRef})` : ''}`,
      kind: 'người',
      status: 'ok',
    })

    return { ...result, project: updated }
  },
)

ipcMain.handle('project:git-status', async (_e, id: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) {
    return {
      branch: null,
      clean: true,
      staged: [],
      unstaged: [],
      untracked: [],
      ahead: 0,
      behind: 0,
    }
  }
  return readGitStatus(project.path)
})

ipcMain.handle('project:git-stage', async (e, id: string, paths: string[]) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }
  return gitStagePaths(project.path, paths)
})

ipcMain.handle('project:git-unstage', async (e, id: string, paths: string[]) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }
  return gitUnstagePaths(project.path, paths)
})

ipcMain.handle('project:git-discard', async (e, id: string, paths: string[]) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }
  return gitDiscardPaths(project.path, paths)
})

ipcMain.handle('project:git-commit', async (e, id: string, message: string) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

  const res = await gitCommitMessage(project.path, message)
  if (res.ok) {
    await appendActivity(id, {
      actor: 'bạn',
      action: `Tạo commit: ${message.slice(0, 50)}${message.length > 50 ? '…' : ''}`,
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

ipcMain.handle('project:git-branches', async (_e, id: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return []
  return listGitBranches(project.path)
})

ipcMain.handle('project:git-checkout', async (e, id: string, branchName: string) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

  const res = await gitCheckoutBranch(project.path, branchName)
  if (res.ok) {
    const fresh = await detectProject(project.path)
    const updated = await mergeDetected(project, fresh)
    await patchStore({
      projects: store.projects.map((p) => (p.id === id ? updated : p)),
    })
    await appendActivity(id, {
      actor: 'bạn',
      action: `Chuyển sang nhánh “${branchName}”`,
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

ipcMain.handle('project:git-create-branch', async (e, id: string, branchName: string, checkout = true) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

  const res = await gitCreateNewBranch(project.path, branchName, checkout)
  if (res.ok) {
    const fresh = await detectProject(project.path)
    const updated = await mergeDetected(project, fresh)
    await patchStore({
      projects: store.projects.map((p) => (p.id === id ? updated : p)),
    })
    await appendActivity(id, {
      actor: 'bạn',
      action: `Tạo nhánh mới “${branchName}”${checkout ? ' và chuyển sang' : ''}`,
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

ipcMain.handle('project:git-push', async (e, id: string, setUpstream = false) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

  const res = await gitPushProject(project.path, setUpstream)
  if (res.ok) {
    await appendActivity(id, {
      actor: 'bạn',
      action: 'Đẩy mã nguồn lên GitHub (git push)',
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

ipcMain.handle(
  'project:git-set-remote',
  async (
    event,
    projectId: string,
    remoteUrl: string,
    remoteName = 'origin',
  ): Promise<GitActionResult> => {
    assertTrustedIpcSender(event)
    const store = await readStore()
    const project = store.projects.find((p) => p.id === projectId)
    if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

    const res = await gitSetRemote(project.path, remoteUrl, remoteName)
    if (res.ok) {
      await appendActivity(projectId, {
        actor: 'bạn',
        action: `Cấu hình remote repository: ${remoteUrl}`,
        kind: 'người',
        status: 'ok',
      })
    }
    return res
  },
)

ipcMain.handle(
  'project:git-clone',
  async (
    event,
    options: { repoUrl: string; parentDir: string; folderName?: string },
  ): Promise<{ ok: boolean; project?: ProjectRecord; error?: string }> => {
    try {
      assertTrustedIpcSender(event)
      const cloneRes = await gitCloneRepository(
        options.repoUrl,
        options.parentDir,
        options.folderName,
      )
      if (!cloneRes.ok || !cloneRes.projectPath) {
        return { ok: false, error: cloneRes.error || 'Clone mã nguồn thất bại.' }
      }

      const project = await addProject(cloneRes.projectPath)
      if (!project) {
        return { ok: false, error: 'Không thể đăng ký dự án vào PixelMind sau khi clone.' }
      }

      await appendActivity(project.id, {
        actor: 'bạn',
        action: `Clone dự án từ ${options.repoUrl}`,
        kind: 'người',
        status: 'ok',
      })

      return { ok: true, project }
    } catch (err: any) {
      return { ok: false, error: err.message || 'Lỗi không xác định khi clone dự án.' }
    }
  },
)

/* ── Nhập / xuất dự án ZIP (D1-11, D1-13) ── */

/** Gửi tiến trình về renderer, giới hạn tần suất để không làm nghẽn IPC. */
function createArchiveProgressSender(sender: WebContents) {
  let lastSent = 0
  return (progress: ArchiveProgress) => {
    const now = Date.now()
    if (progress.processed < progress.total && now - lastSent < 80) return
    lastSent = now
    if (!sender.isDestroyed()) sender.send('project:archive-progress', progress)
  }
}

ipcMain.handle('project:zip-pick', async (): Promise<string | null> => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
    title: 'Chọn tệp ZIP của dự án',
    properties: ['openFile'],
    filters: [
      { name: 'Dự án ZIP (*.zip)', extensions: ['zip'] },
      { name: 'Tất cả tệp', extensions: ['*'] },
    ],
    buttonLabel: 'Chọn tệp ZIP',
  })
  if (result.canceled || !result.filePaths.length) return null
  return result.filePaths[0]
})

ipcMain.handle('project:zip-inspect', async (_event, zipPath: string): Promise<ZipInspection> => {
  if (!zipPath || typeof zipPath !== 'string') {
    return {
      ok: false,
      error: 'Chưa chọn tệp ZIP.',
      fileCount: 0,
      directoryCount: 0,
      totalBytes: 0,
      compressedBytes: 0,
      entries: [],
      warnings: [],
    }
  }
  return inspectZipFile(resolve(zipPath))
})

ipcMain.handle(
  'project:zip-import',
  async (event, options: ZipImportOptions): Promise<ZipImportResult> => {
    let staging: string | null = null
    try {
      if (!options?.zipPath) {
        return { ok: false, error: 'Chưa chọn tệp ZIP để nhập.' }
      }
      if (!options.parentDir || !String(options.parentDir).trim()) {
        return { ok: false, error: 'Chưa chọn thư mục lưu dự án trên máy.' }
      }
      const zipPath = resolve(options.zipPath)
      const parentDir = resolve(options.parentDir)
      if (!(await isDirectory(parentDir))) {
        return { ok: false, error: 'Thư mục đích không tồn tại hoặc không hợp lệ.' }
      }

      /* Kiểm tra lại ở main process — không tin dữ liệu renderer gửi lên. */
      const inspection = await inspectZipFile(zipPath)
      if (!inspection.ok) {
        return { ok: false, error: inspection.error, warnings: inspection.warnings }
      }

      let projectName = (options.projectName || '').trim()
      if (!projectName) {
        projectName = basename(zipPath, extname(zipPath)).trim()
      }
      if (
        !projectName ||
        projectName === '.' ||
        projectName === '..' ||
        /[/\\:*?"<>|]/.test(projectName) ||
        /[. ]$/.test(projectName) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(projectName)
      ) {
        return {
          ok: false,
          error: 'Tên thư mục dự án không hợp lệ. Không dùng ký tự / \\ : * ? " < > |.',
        }
      }

      const targetPath = resolve(parentDir, projectName)
      const relTarget = relative(parentDir, targetPath)
      if (!relTarget || relTarget.startsWith('..') || isAbsolute(relTarget)) {
        return { ok: false, error: 'Đường dẫn dự án không hợp lệ.' }
      }

      try {
        const existing = await fs.stat(targetPath)
        if (existing.isDirectory()) {
          const items = await fs.readdir(targetPath)
          if (items.length > 0) {
            return {
              ok: false,
              error: `Thư mục “${projectName}” đã tồn tại và không rỗng. Vui lòng chọn tên khác.`,
            }
          }
          await fs.rmdir(targetPath)
        } else {
          return {
            ok: false,
            error: `Đã có tệp trùng tên “${projectName}” tại thư mục đích. Vui lòng chọn tên khác.`,
          }
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          return {
            ok: false,
            error: `Không kiểm tra được thư mục đích: ${(err as Error).message}`,
          }
        }
      }

      /* Giải nén vào thư mục tạm rồi đổi tên — lỗi giữa chừng không để lại dự án dở dang. */
      staging = join(parentDir, `.pixelmind-zip-${randomUUID().slice(0, 8)}`)
      await fs.mkdir(staging, { recursive: true })

      const extracted = await extractZipSafely(zipPath, staging, {
        stripRoot: options.stripRoot !== false,
        onProgress: createArchiveProgressSender(event.sender),
      })
      if (!extracted.ok) {
        return {
          ok: false,
          error: extracted.error,
          warnings: [...inspection.warnings, ...(extracted.warnings ?? [])],
        }
      }

      await fs.rename(staging, targetPath)
      staging = null

      const project = await addProject(targetPath)
      if (!project) {
        return {
          ok: false,
          error: `Đã giải nén vào “${targetPath}” nhưng không đăng ký được dự án vào PixelMind.`,
          warnings: inspection.warnings,
        }
      }

      await appendActivity(project.id, {
        actor: 'bạn',
        action: `Nhập dự án từ ZIP ${basename(zipPath)}`,
        kind: 'người',
        status: 'ok',
      })

      return {
        ok: true,
        project,
        projectPath: targetPath,
        fileCount: extracted.fileCount,
        warnings: [...inspection.warnings, ...(extracted.warnings ?? [])],
      }
    } catch (err) {
      return {
        ok: false,
        error: (err as Error).message || 'Lỗi không xác định khi nhập dự án ZIP.',
      }
    } finally {
      if (staging) {
        await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  },
)

ipcMain.handle('project:zip-save-path', async (_event, defaultName: string): Promise<string | null> => {
  const cleanName = (defaultName || 'du-an').replace(/[/\\:*?"<>|]/g, '-').trim() || 'du-an'
  const withExt = cleanName.toLowerCase().endsWith('.zip') ? cleanName : `${cleanName}.zip`
  const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
    title: 'Xuất dự án ra tệp ZIP',
    defaultPath: join(app.getPath('documents'), withExt),
    filters: [{ name: 'Tệp ZIP (*.zip)', extensions: ['zip'] }],
    buttonLabel: 'Xuất ZIP',
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath.toLowerCase().endsWith('.zip') ? result.filePath : `${result.filePath}.zip`
})

ipcMain.handle(
  'project:zip-export',
  async (event, options: ZipExportOptions): Promise<ZipExportResult> => {
    try {
      if (!options?.projectId) {
        return { ok: false, error: 'Chưa chọn dự án cần xuất ZIP.' }
      }
      if (!options.zipPath) {
        return { ok: false, error: 'Chưa chọn đường dẫn lưu tệp ZIP.' }
      }

      const store = await readStore()
      const project = store.projects.find((item) => item.id === options.projectId)
      if (!project) {
        return { ok: false, error: 'Không tìm thấy dự án cần xuất ZIP.' }
      }
      if (!(await isDirectory(project.path))) {
        return { ok: false, error: 'Thư mục dự án không còn tồn tại trên máy.' }
      }

      const res = await exportProjectToZip({
        root: project.path,
        zipPath: resolve(options.zipPath),
        includeGit: Boolean(options.includeGit),
        onProgress: createArchiveProgressSender(event.sender),
      })

      if (res.ok) {
        await appendActivity(project.id, {
          actor: 'bạn',
          action: `Xuất dự án ra ZIP (${res.fileCount ?? 0} tệp)`,
          kind: 'người',
          status: 'ok',
        })
      }
      return res
    } catch (err) {
      return {
        ok: false,
        error: (err as Error).message || 'Lỗi không xác định khi xuất dự án ZIP.',
      }
    }
  },
)

ipcMain.handle('project:git-pull', async (e, id: string) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án.' }

  const res = await gitPullProject(project.path)
  if (res.ok) {
    const fresh = await detectProject(project.path)
    const updated = await mergeDetected(project, fresh)
    await patchStore({
      projects: store.projects.map((p) => (p.id === id ? updated : p)),
    })
    await appendActivity(id, {
      actor: 'bạn',
      action: 'Cập nhật mã nguồn từ GitHub (git pull)',
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

ipcMain.handle(
  'project:add-page',
  async (
    _e,
    id: string,
    page: Omit<ProjectPage, 'id'>,
    options?: { createFile?: boolean },
  ) => {
    const store = await readStore()
    const project = store.projects.find((p) => p.id === id)
    if (!project) return null

    const route = normalizePageRoute(page.route)
    let filePath: string | undefined
    if (options?.createFile) {
      const target = await resolvePageTarget(project.path, route)
      if (!target.supported) {
        throw new Error(target.reason ?? 'Không hỗ trợ tạo tệp route cho dự án này.')
      }
      if (target.exists) {
        throw new Error(`Tệp ${target.relativePath} đã tồn tại. Hãy chọn route khác.`)
      }
      const created = await scaffoldPageFile(target, page.title)
      filePath = created.relativePath
    }

    const newPage: ProjectPage = { ...page, route, id: randomUUID(), filePath }
    const updated = await patchProject(id, (current) => ({
      ...current,
      meta: { ...current.meta, pages: [...current.meta.pages, newPage] },
    }))
    if (updated) {
      await appendActivity(id, {
        actor: 'bạn',
        action: filePath
          ? `Thêm trang ${route} — ${page.title} (tạo tệp ${filePath})`
          : `Thêm trang ${route} — ${page.title}`,
        kind: 'người',
        status: 'ok',
      })
    }
    return updated
  },
)

ipcMain.handle('project:update-page', async (_e, id: string, page: ProjectPage) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === id)
  const current = project?.meta.pages.find((p) => p.id === page.id)
  if (!project || !current) return null

  const route = normalizePageRoute(page.route)
  if (current.filePath && normalizePageRoute(current.route) !== route) {
    throw new Error(
      `Trang này gắn với tệp ${current.filePath}. Hãy đổi tên/thư mục trong tab Files thay vì sửa route tại đây.`,
    )
  }
  const nextPage: ProjectPage = {
    ...page,
    route,
    filePath: current.filePath ?? page.filePath,
  }

  const updated = await patchProject(id, (target) => ({
    ...target,
    meta: {
      ...target.meta,
      pages: target.meta.pages.map((p) => (p.id === nextPage.id ? nextPage : p)),
    },
  }))
  if (updated) {
    await appendActivity(id, {
      actor: 'bạn',
      action: `Cập nhật trang ${route} — ${page.title}`,
      kind: 'người',
      status: 'ok',
    })
  }
  return updated
})

ipcMain.handle(
  'project:remove-page',
  async (_e, id: string, pageId: string, options?: { deleteFile?: boolean }) => {
    const store = await readStore()
    const project = store.projects.find((p) => p.id === id)
    const removed = project?.meta.pages.find((page) => page.id === pageId)
    if (!project || !removed) return null

    let trashed = false
    if (options?.deleteFile && removed.filePath) {
      trashed = await trashPageFile(project.path, removed.filePath)
    }

    const updated = await patchProject(id, (current) => ({
      ...current,
      meta: {
        ...current.meta,
        pages: current.meta.pages.filter((page) => page.id !== pageId),
      },
    }))
    if (updated) {
      await appendActivity(id, {
        actor: 'bạn',
        action: trashed
          ? `Xoá trang ${removed.route} và chuyển tệp ${removed.filePath} vào Thùng rác`
          : `Xoá trang ${removed.route} khỏi danh sách`,
        kind: 'người',
        status: 'warn',
      })
    }
    return updated
  },
)

ipcMain.handle(
  'project:duplicate-page',
  async (
    _e,
    id: string,
    pageId: string,
    payload: { route: string; title: string; copyFile?: boolean },
  ) => {
    const store = await readStore()
    const project = store.projects.find((p) => p.id === id)
    const source = project?.meta.pages.find((page) => page.id === pageId)
    if (!project || !source) return null

    const route = normalizePageRoute(payload.route || `${source.route}-copy`)
    const title = payload.title.trim() || `${source.title} (bản sao)`
    if (
      project.meta.pages.some(
        (page) => normalizePageRoute(page.route).toLowerCase() === route.toLowerCase(),
      )
    ) {
      throw new Error(`Route ${route} đã có trong danh sách trang.`)
    }

    let filePath: string | undefined
    if (payload.copyFile && source.filePath) {
      const target = await resolvePageTarget(project.path, route)
      if (!target.supported) {
        throw new Error(target.reason ?? 'Không hỗ trợ tạo tệp route cho dự án này.')
      }
      if (target.exists) {
        throw new Error(`Tệp ${target.relativePath} đã tồn tại. Hãy chọn route khác.`)
      }
      const copied = await copyPageFile(project.path, source.filePath, target)
      filePath = copied.relativePath
    }

    const newPage: ProjectPage = {
      ...source,
      id: randomUUID(),
      route,
      title,
      filePath,
      sampleParams: source.sampleParams ? [...source.sampleParams] : undefined,
    }
    const updated = await patchProject(id, (current) => ({
      ...current,
      meta: { ...current.meta, pages: [...current.meta.pages, newPage] },
    }))
    if (updated) {
      await appendActivity(id, {
        actor: 'bạn',
        action: filePath
          ? `Nhân bản trang ${source.route} → ${route} (tạo tệp ${filePath})`
          : `Nhân bản trang ${source.route} → ${route} (chỉ metadata)`,
        kind: 'người',
        status: 'ok',
      })
    }
    return updated
  },
)

ipcMain.handle('project:page-file-preview', async (_e, id: string, route: string) => {
  const project = (await readStore()).projects.find((p) => p.id === id)
  if (!project) {
    return {
      supported: false,
      label: '',
      relativePath: '',
      exists: false,
      reason: 'Không tìm thấy dự án.',
    }
  }
  const target = await resolvePageTarget(project.path, route)
  return {
    supported: target.supported,
    label: target.label,
    relativePath: target.relativePath,
    exists: target.exists,
    reason: target.reason,
    relatedFiles: target.relatedFiles,
  }
})

ipcMain.handle('project:diagnose', async (_e, idOrPath: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === idOrPath)
  const targetPath = project ? project.path : idOrPath
  const diagnosis = await diagnoseProject(targetPath, project?.meta.customCommand ?? '')
  if (project) {
    await patchProject(project.id, (p) => ({ ...p, diagnosis }))
  }
  return diagnosis
})

ipcMain.handle('project:git-init', async (e, projectId: string) => {
  assertTrustedIpcSender(e)
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án.')
  const ok = await initGit(project.path)
  if (ok) {
    const updated = await detectProject(project.path)
    await patchProject(projectId, (p) => ({
      ...p,
      diagnosis: updated.diagnosis,
      meta: { ...p.meta, versions: updated.meta.versions },
    }))
    await appendActivity(projectId, {
      actor: 'bạn',
      action: 'Khởi tạo kho Git (git init)',
      kind: 'người',
      status: 'ok',
    })
  }
  return ok
})

ipcMain.handle('project:set-command', async (_e, id: string, command: string) => {
  const updated = await patchProject(id, (project) => ({
    ...project,
    meta: { ...project.meta, customCommand: command.trim() },
  }))
  if (!updated) return null
  /* Cập nhật lại chẩn đoán để thẻ cảnh báo phản ánh đúng lệnh tự nhập. */
  const diagnosis = await diagnoseProject(updated.path, updated.meta.customCommand)
  return patchProject(id, (project) => ({ ...project, diagnosis }))
})

ipcMain.handle('project:create-index-html', async (_e, projectId: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án.')
  const ok = await createIndexHtmlFile(project.path, project.name)
  if (ok) {
    const updated = await detectProject(project.path)
    await patchProject(projectId, (p) => ({
      ...p,
      hasIndexHtml: true,
      diagnosis: updated.diagnosis,
      meta: { ...p.meta, pages: updated.meta.pages },
    }))
    await appendActivity(projectId, {
      actor: 'PixelMind',
      action: 'Tự động tạo tệp index.html mẫu để xem trước',
      kind: 'hệ thống',
      status: 'ok',
    })
  }
  return ok
})

ipcMain.handle('project:add-dev-script', async (_e, projectId: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án.')
  const ok = await addDevScriptToPkg(project.path)
  if (ok) {
    const updated = await detectProject(project.path)
    await patchProject(projectId, (p) => ({
      ...p,
      scripts: updated.scripts,
      diagnosis: updated.diagnosis,
    }))
    await appendActivity(projectId, {
      actor: 'PixelMind',
      action: 'Thêm script "dev" vào package.json',
      kind: 'hệ thống',
      status: 'ok',
    })
  }
  return ok
})

/* ───────────────────────── IPC: tệp ───────────────────────── */

ipcMain.handle('fs:tree', async (e, root: string, showHidden: boolean) => {
  assertTrustedIpcSender(e)
  const safeRoot = await assertPathInOpenedProjects(root)
  if (!(await isDirectory(safeRoot))) return []
  return readTree(safeRoot, { showHidden })
})

ipcMain.handle('fs:read', async (e, target: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target)
  return readFileContent(safeTarget)
})

ipcMain.handle('fs:write', async (e, target: string, text: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
  await writeFileContent(safeTarget, text)
  return true
})

ipcMain.handle('fs:stat', async (e, root: string) => {
  assertTrustedIpcSender(e)
  const safeRoot = await assertPathInOpenedProjects(root)
  return statProject(safeRoot)
})

ipcMain.handle('fs:git', async (e, root: string) => {
  assertTrustedIpcSender(e)
  const safeRoot = await assertPathInOpenedProjects(root)
  return gitBranch(safeRoot)
})

ipcMain.handle('fs:show', async (e, target: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowedExactFiles: [storeFilePath()] })
  shell.showItemInFolder(safeTarget)
})

ipcMain.handle('fs:open', async (e, target: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowedExactFiles: [storeFilePath()] })
  if (!(await isDirectory(safeTarget)) && isBlockedOpenTarget(safeTarget)) {
    return 'Vì lý do bảo mật, PixelMind không cho phép mở trực tiếp tệp thực thi.'
  }
  const error = await shell.openPath(safeTarget)
  return error || null
})

ipcMain.handle('fs:exists', async (e, target: string) => {
  assertTrustedIpcSender(e)
  try {
    const safeTarget = await assertPathInOpenedProjects(target, { allowedExactFiles: [storeFilePath()] })
    await fs.access(safeTarget)
    return true
  } catch {
    return false
  }
})

ipcMain.handle('fs:special', async (e, kind: 'userData' | 'home' | 'documents' | 'desktop') => {
  assertTrustedIpcSender(e)
  if (kind === 'userData') return app.getPath('userData')
  if (kind === 'home') return app.getPath('home')
  if (kind === 'documents') return app.getPath('documents')
  return app.getPath('desktop')
})

ipcMain.handle('fs:create-file', async (e, target: string, initialContent = '') => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
  await fs.mkdir(dirname(safeTarget), { recursive: true })
  await fs.writeFile(safeTarget, initialContent, { encoding: 'utf8', flag: 'wx' })
  return true
})

ipcMain.handle('fs:create-dir', async (e, target: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
  await fs.mkdir(safeTarget, { recursive: true })
  return true
})

ipcMain.handle('fs:rename', async (e, oldPath: string, newPath: string) => {
  assertTrustedIpcSender(e)
  const safeOld = await assertPathInOpenedProjects(oldPath, { allowRoot: false })
  const safeNew = await assertPathInOpenedProjects(newPath, { allowRoot: false })
  await fs.rename(safeOld, safeNew)
  return true
})

ipcMain.handle('fs:trash', async (e, target: string) => {
  assertTrustedIpcSender(e)
  const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
  await shell.trashItem(safeTarget)
  return true
})

ipcMain.handle(
  'fs:search',
  async (e, root: string, query: string, options?: FileSearchOptions) => {
    assertTrustedIpcSender(e)
    const safeRoot = await assertPathInOpenedProjects(root)
    return searchProjectContent(safeRoot, query, options)
  },
)

/* ───────────────────────── IPC: tài nguyên ảnh ───────────────────────── */

ipcMain.handle('assets:add', async (e, projectPath: string) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    const options: OpenDialogOptions = {
      title: 'Chọn ảnh để thêm vào dự án',
      buttonLabel: 'Thêm ảnh',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Hình ảnh', extensions: ASSET_EXTENSIONS }],
    }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, added: [] as Array<{ source: string; destination: string; copied: boolean }> }
    }

    const targetDir = join(safeProjectPath, 'assets')
    await fs.mkdir(targetDir, { recursive: true })

    const added: Array<{ source: string; destination: string; copied: boolean }> = []
    for (const source of result.filePaths) {
      const sourceName = basename(source)

      // Ảnh đã nằm sẵn trong thư mục assets/ của dự án: không copy, không ghi vào lịch sử undo.
      if (resolve(join(targetDir, sourceName)) === resolve(source)) {
        added.push({ source, destination: source, copied: false })
        continue
      }

      const destination = await uniqueFilePath(targetDir, sourceName)
      await fs.copyFile(source, destination)
      added.push({ source, destination, copied: true })
    }

    return { canceled: false, added }
  } catch (error) {
    return {
      canceled: false,
      added: [] as Array<{ source: string; destination: string; copied: boolean }>,
      error: error instanceof Error ? error.message : String(error),
    }
  }
})

ipcMain.handle('assets:remove', async (e, target: string) => {
  try {
    assertTrustedIpcSender(e)
    const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
    const extension = extname(safeTarget).replace(/^\./, '').toLowerCase()
    if (!ASSET_EXTENSION_SET.has(extension)) {
      return { success: false, error: 'Chỉ có thể xoá tệp ảnh.' }
    }
    const stat = await fs.stat(safeTarget)
    if (!stat.isFile()) {
      return { success: false, error: 'Chỉ có thể xoá tệp ảnh.' }
    }

    // Giữ một bản sao lưu trước khi đưa vào Thùng rác để có thể hoàn tác.
    const backupDir = assetBackupDir()
    await fs.mkdir(backupDir, { recursive: true })
    const backupPath = await uniqueFilePath(backupDir, `${Date.now()}-${basename(safeTarget)}`)
    await fs.copyFile(safeTarget, backupPath)

    await shell.trashItem(safeTarget)
    return { success: true, backupPath }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('assets:restore', async (e, backupPath: string, destination: string) => {
  try {
    assertTrustedIpcSender(e)
    const resolvedBackup = await assertPathInsideRoots(backupPath, [assetBackupDir()], { allowRoot: false })
    const safeDestination = await assertPathInOpenedProjects(destination, { allowRoot: false })
    const destExt = extname(safeDestination).replace(/^\./, '').toLowerCase()
    if (!ASSET_EXTENSION_SET.has(destExt)) {
      return { success: false, error: 'Chỉ có thể khôi phục tệp ảnh hợp lệ vào dự án.' }
    }

    const stat = await fs.stat(resolvedBackup)
    if (!stat.isFile()) {
      return { success: false, error: 'Bản sao lưu không tồn tại.' }
    }

    // Nếu vị trí cũ đã có tệp khác, khôi phục với tên mới để không ghi đè.
    let finalDestination = safeDestination
    try {
      await fs.access(finalDestination)
      finalDestination = await uniqueFilePath(dirname(safeDestination), basename(safeDestination))
    } catch {
      /* Vị trí cũ đang trống: dùng đúng đường dẫn ban đầu. */
    }

    await fs.mkdir(dirname(finalDestination), { recursive: true })
    await fs.copyFile(resolvedBackup, finalDestination)
    return { success: true, path: finalDestination }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
})

/* ───────────────────────── IPC: tối ưu ảnh (D1-14) ───────────────────────── */

ipcMain.handle('images:inspect', async (e, target: string) => {
  try {
    assertTrustedIpcSender(e)
    if (!target || typeof target !== 'string') {
      return { ok: false, error: 'Chưa chọn ảnh để tối ưu.' }
    }
    const safeTarget = await assertPathInOpenedProjects(target, { allowRoot: false })
    return inspectImage(safeTarget)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('images:preview', async (e, options: ImageOptimizeOptions) => {
  try {
    assertTrustedIpcSender(e)
    if (!options?.path) {
      return { ok: false, error: 'Chưa chọn ảnh để xem trước.' }
    }
    const safePath = await assertPathInOpenedProjects(options.path, { allowRoot: false })
    return previewImage({ ...options, path: safePath })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('images:apply', async (e, options: ImageApplyOptions) => {
  try {
    assertTrustedIpcSender(e)
    if (!options?.path) {
      return { ok: false, error: 'Chưa chọn ảnh để tối ưu.' }
    }
    const safePath = await assertPathInOpenedProjects(options.path, { allowRoot: false })
    return applyOptimizedImage({
      ...options,
      path: safePath,
      backupDir: assetBackupDir(),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('images:revert', async (e, backupPath: string, destination: string) => {
  try {
    assertTrustedIpcSender(e)
    if (!backupPath || !destination) {
      return { success: false, error: 'Thiếu thông tin khôi phục ảnh.' }
    }
    const safeBackup = await assertPathInsideRoots(backupPath, [assetBackupDir()], { allowRoot: false })
    const safeDest = await assertPathInOpenedProjects(destination, { allowRoot: false })
    const destExt = extname(safeDest).replace(/^\./, '').toLowerCase()
    if (!ASSET_EXTENSION_SET.has(destExt)) {
      return { success: false, error: 'Chỉ có thể khôi phục tệp ảnh hợp lệ vào dự án.' }
    }
    return revertOptimizedImage(safeBackup, safeDest, assetBackupDir())
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
})

/* ───────────────────────── IPC: chạy dự án ───────────────────────── */

ipcMain.handle('run:start', async (_e, projectId: string, script: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án trong danh sách.')
  await ensureRazorLayoutRenderBody(project.path)
  const entry = project.scripts.find((item) => item.name === script)
  const portOptions = { preferredPort: store.settings.preferredPort }
  const state =
    script === 'static'
      ? await runner.startStatic(project, portOptions)
      : await runner.startScript(project, script, entry?.direct ? entry.command : undefined, portOptions)
  await appendActivity(projectId, {
    actor: 'hệ thống',
    action: `Chạy script “${script}” cho ${project.name}`,
    kind: 'hệ thống',
    status: 'ok',
  })
  return state
})

ipcMain.handle('run:install', async (_e, projectId: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án trong danh sách.')
  const state = await runner.startInstall(project)
  await appendActivity(projectId, {
    actor: 'hệ thống',
    action: `Bắt đầu cài đặt thư viện (${project.packageManager || 'npm'} install)`,
    kind: 'hệ thống',
    status: 'info',
  })
  return state
})

ipcMain.handle('run:start-command', async (_e, projectId: string, command: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Không tìm thấy dự án trong danh sách.')
  await ensureRazorLayoutRenderBody(project.path)
  const clean = command.trim()
  if (!clean) throw new Error('Hãy nhập lệnh chạy trước khi bấm Chạy.')
  /* Lưu lại để lần sau mở dự án vẫn còn lệnh */
  await patchProject(projectId, (item) => ({
    ...item,
    meta: { ...item.meta, customCommand: clean },
  }))
  const state = await runner.startCommand(project, clean, { preferredPort: store.settings.preferredPort })
  await appendActivity(projectId, {
    actor: 'hệ thống',
    action: `Chạy lệnh tự nhập cho ${project.name}: ${clean}`,
    kind: 'hệ thống',
    status: 'ok',
  })
  return state
})

ipcMain.handle('run:stop', async (_e, runId: string) => {
  const state = runner.list().find((item) => item.id === runId)
  const stopped = runner.stop(runId)
  if (state) {
    await appendActivity(state.projectId, {
      actor: 'hệ thống',
      action: `Dừng tiến trình “${state.script}”`,
      kind: 'hệ thống',
      status: 'warn',
    })
  }
  return stopped
})
ipcMain.handle('run:list', () => runner.list())
ipcMain.handle('run:project', (_e, projectId: string) => runner.stateOfProject(projectId))
ipcMain.handle('run:stop-project', async (_e, projectId: string) => {
  runner.stopOfProject(projectId)
  return true
})
ipcMain.handle('run:stop-all', async () => {
  runner.stopAll()
  return true
})

ipcMain.handle('run:ef-database-update', async (_e, projectId: string) => {
  const store = await readStore()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) return { ok: false, error: 'Không tìm thấy dự án trong danh sách.' }

  const res = await runEfDatabaseUpdate(project.path)
  if (res.ok) {
    await appendActivity(projectId, {
      actor: 'bạn',
      action: 'Chạy cập nhật Database (dotnet ef database update)',
      kind: 'người',
      status: 'ok',
    })
  }
  return res
})

/* ───────────────────────── IPC: Terminal tương tác thật (PTY) ───────────────────────── */

ipcMain.handle('terminal:create', async (e, options?: TerminalCreateOptions) => {
  assertTrustedIpcSender(e)
  let safeCwd = options?.cwd
  if (options?.projectId) {
    await requireOpenedProjectId(options.projectId)
  }
  if (safeCwd) {
    safeCwd = await assertPathInOpenedProjects(safeCwd)
  }
  return terminalManager.create(options ? { ...options, cwd: safeCwd } : undefined)
})

ipcMain.handle('terminal:write', (e, sessionId: string, data: string) => {
  assertTrustedIpcSender(e)
  return terminalManager.write(sessionId, data)
})

ipcMain.handle('terminal:resize', (e, sessionId: string, cols: number, rows: number) => {
  assertTrustedIpcSender(e)
  return terminalManager.resize(sessionId, cols, rows)
})

ipcMain.handle('terminal:kill', (e, sessionId: string) => {
  assertTrustedIpcSender(e)
  return terminalManager.kill(sessionId)
})

ipcMain.handle('terminal:kill-all', (e) => {
  assertTrustedIpcSender(e)
  terminalManager.killAll()
  return true
})

ipcMain.handle('terminal:list', (e) => {
  assertTrustedIpcSender(e)
  return terminalManager.list()
})

ipcMain.handle('shell:external', async (_e, url: string) => {
  if (url && typeof url === 'string' && /^https?:/i.test(url)) {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(url)
      }
    } catch {}
  }
  return true
})

ipcMain.handle('menu:popup', async (_e, payload: { menuIndex: number; x: number; y: number }) => {
  const appMenu = Menu.getApplicationMenu()
  if (!appMenu) return false
  const menuItem = appMenu.items[payload.menuIndex]
  if (menuItem && menuItem.submenu) {
    menuItem.submenu.popup({
      window: mainWindow ?? undefined,
      x: Math.round(payload.x),
      y: Math.round(payload.y),
    })
    return true
  }
  return false
})

ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize()
})

ipcMain.handle('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow?.maximize()
  }
})

ipcMain.handle('window:close', () => {
  mainWindow?.close()
})

ipcMain.handle('window:is-maximized', () => {
  return mainWindow?.isMaximized() ?? false
})

ipcMain.handle(
  'window:captureRect',
  async (_event, rect: { x: number; y: number; width: number; height: number }) => {
    if (!mainWindow) return null
    try {
      const contentBounds = mainWindow.getContentBounds()
      const cropX = Math.max(0, Math.min(contentBounds.width - 1, Math.round(rect.x)))
      const cropY = Math.max(0, Math.min(contentBounds.height - 1, Math.round(rect.y)))
      const cropW = Math.max(1, Math.min(contentBounds.width - cropX, Math.round(rect.width)))
      const cropH = Math.max(1, Math.min(contentBounds.height - cropY, Math.round(rect.height)))

      const nativeImg = await mainWindow.webContents.capturePage({
        x: cropX,
        y: cropY,
        width: cropW,
        height: cropH,
      })
      return nativeImg.toDataURL()
    } catch (err) {
      console.error('Failed to captureRect', err)
      return null
    }
  },
)

/* ───────────────────────── IPC: PNG Export (D2-16) ───────────────────────── */

ipcMain.handle('capture:savePng', async (_event, dataUrl: string, defaultFilename?: string) => {
  if (!mainWindow) return { canceled: true, error: 'Không tìm thấy cửa sổ chính' }
  try {
    const filename = defaultFilename || `pixelmind-capture-${Date.now()}.png`
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Lưu ảnh PNG',
      defaultPath: filename,
      filters: [{ name: 'Hình ảnh PNG', extensions: ['png'] }],
    })

    if (saveRes.canceled || !saveRes.filePath) {
      return { canceled: true }
    }

    const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '')
    const buffer = Buffer.from(base64Data, 'base64')
    await fs.writeFile(saveRes.filePath, buffer)
    return { canceled: false, filePath: saveRes.filePath }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Failed to savePng', msg)
    return { canceled: false, error: msg }
  }
})

ipcMain.handle('capture:copyPng', async (_event, dataUrl: string) => {
  try {
    const cb = clipboard as unknown as {
      writeImage?: (image: unknown) => void
      write?: (items: unknown[]) => Promise<void>
    }
    if (typeof cb.writeImage === 'function') {
      const img = nativeImage.createFromDataURL(dataUrl)
      cb.writeImage(img)
    } else {
      const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '')
      const buffer = Buffer.from(base64Data, 'base64')
      const ItemClass = (globalThis as unknown as { ClipboardItem?: new (items: Record<string, unknown>) => unknown }).ClipboardItem
      if (ItemClass && typeof cb.write === 'function') {
        const blob = new Blob([buffer], { type: 'image/png' })
        await cb.write([new ItemClass({ 'image/png': blob })])
      }
    }
    return { success: true }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Failed to copyPng', msg)
    return { success: false, error: msg }
  }
})

ipcMain.handle(
  'capture:screenshot',
  async (
    _event,
    params: {
      url?: string
      html?: string
      scope: 'viewport' | 'element' | 'fullPage'
      viewport: { width: number; height: number }
      elementRect?: { left: number; top: number; width: number; height: number } | null
    }
  ) => {
    if (!mainWindow) return null
    const { url, html, scope, viewport, elementRect } = params
    if (!url && !html) return null

    let shotWindow: BrowserWindow | null = null
    try {
      const vpW = Math.max(320, Math.min(3840, Math.round(viewport.width || 1440)))
      const vpH = Math.max(240, Math.min(2160, Math.round(viewport.height || 900)))

      shotWindow = new BrowserWindow({
        show: false,
        width: vpW,
        height: vpH,
        webPreferences: {
          offscreen: true,
          nodeIntegration: false,
          contextIsolation: true,
        },
      })

      if (url) {
        await shotWindow.loadURL(url)
      } else if (html) {
        await shotWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      }

      // Đợi để layout, webfonts, CSS và hình ảnh nạp hoàn chỉnh
      await new Promise((r) => setTimeout(r, 450))

      if (scope === 'fullPage') {
        const fullHeight = await shotWindow.webContents.executeJavaScript(
          `Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, document.body.offsetHeight, ${vpH})`
        )
        const fullWidth = await shotWindow.webContents.executeJavaScript(
          `Math.max(document.body.scrollWidth, document.documentElement.scrollWidth, document.body.offsetWidth, ${vpW})`
        )
        const targetH = Math.max(vpH, Math.min(10000, Math.round(fullHeight)))
        const targetW = Math.max(vpW, Math.min(3840, Math.round(fullWidth)))
        shotWindow.setContentSize(targetW, targetH)
        await new Promise((r) => setTimeout(r, 200))

        const img = await shotWindow.webContents.capturePage({
          x: 0,
          y: 0,
          width: targetW,
          height: targetH,
        })
        return img.toDataURL()
      }

      if (scope === 'element' && elementRect && elementRect.width > 0 && elementRect.height > 0) {
        const cropX = Math.max(0, Math.min(vpW - 1, Math.round(elementRect.left)))
        const cropY = Math.max(0, Math.min(vpH - 1, Math.round(elementRect.top)))
        const cropW = Math.max(1, Math.min(vpW - cropX, Math.round(elementRect.width)))
        const cropH = Math.max(1, Math.min(vpH - cropY, Math.round(elementRect.height)))
        const img = await shotWindow.webContents.capturePage({
          x: cropX,
          y: cropY,
          width: cropW,
          height: cropH,
        })
        return img.toDataURL()
      }

      // Mặc định: Chụp toàn bộ viewport sạch sẽ của trang
      const img = await shotWindow.webContents.capturePage({
        x: 0,
        y: 0,
        width: vpW,
        height: vpH,
      })
      return img.toDataURL()
    } catch (err) {
      console.error('Failed to capture screenshot:', err)
      return null
    } finally {
      if (shotWindow) {
        shotWindow.destroy()
      }
    }
  }
)

/* ───────────────────────── IPC: PDF Export (D2-17) ───────────────────────── */

ipcMain.handle('pdf:export', async (_event, params: PdfExportParams): Promise<PdfExportResult> => {
  if (!mainWindow) return { canceled: true, error: 'Không tìm thấy cửa sổ chính' }
  const { url, html, projectName, route, options } = params
  if (!url && !html) {
    return { canceled: false, error: 'Thiếu đường dẫn hoặc nội dung HTML để xuất PDF' }
  }

  const norm = normalizePdfOptions(options)
  const defaultFilename = formatPdfFilename(projectName, route, norm.pageSize, norm.landscape)

  const saveRes = await dialog.showSaveDialog(mainWindow, {
    title: 'Xuất giao diện ra tệp PDF',
    defaultPath: defaultFilename,
    filters: [{ name: 'Tài liệu PDF', extensions: ['pdf'] }],
  })

  if (saveRes.canceled || !saveRes.filePath) {
    return { canceled: true }
  }

  let printWindow: BrowserWindow | null = null
  try {
    printWindow = new BrowserWindow({
      show: false,
      width: norm.landscape ? 1440 : 1024,
      height: norm.landscape ? 1024 : 1440,
      webPreferences: {
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    })

    if (url) {
      await printWindow.loadURL(url)
    } else if (html) {
      await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    }

    // Đợi 500ms để CSS, fonts và layout render hoàn tất
    await new Promise((r) => setTimeout(r, 500))

    // Tiêm CSS in để chống tràn ngang và đảm bảo màu sắc trung thực
    await printWindow.webContents.insertCSS(`
      @media print {
        html, body {
          width: 100% !important;
          min-width: 0 !important;
          overflow-x: hidden !important;
        }
        body {
          margin: 0 !important;
          padding: 0 !important;
        }
        .container, .container-fluid, header, nav, main {
          max-width: 100% !important;
        }
      }
    `)

    // Đo độ rộng nội dung trang thực tế để tự động co tỷ lệ (Scale-to-fit)
    const contentWidth = await printWindow.webContents.executeJavaScript(
      `Math.max(document.body.scrollWidth, document.documentElement.scrollWidth, document.body.offsetWidth, 1200)`
    )

    // Tự động tính toán scale vừa vặn khổ giấy, chống cắt mất phần tử góc phải (như nút Đăng Ký)
    const effectiveScale = calculatePrintScale(
      norm.pageSize,
      norm.landscape,
      norm.marginType,
      contentWidth,
      norm.scale
    )

    const margins = getMarginsForPrint(norm.marginType)
    const pdfBuffer = await printWindow.webContents.printToPDF({
      pageSize: norm.pageSize,
      landscape: norm.landscape,
      printBackground: norm.printBackground,
      margins,
      scale: effectiveScale,
      preferCSSPageSize: false,
    })

    await fs.writeFile(saveRes.filePath, pdfBuffer)
    return {
      canceled: false,
      filePath: saveRes.filePath,
      bytes: pdfBuffer.byteLength,
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Failed to export PDF:', msg)
    return {
      canceled: false,
      error: `Không thể ghi tệp PDF: ${msg}`,
    }
  } finally {
    if (printWindow) {
      printWindow.destroy()
    }
  }
})

/* ───────────────────────── IPC: Inspector & Live DOM Bridge ───────────────────────── */

let inspectModeActive = false

function getInspectorScript(isActive: boolean) {
  return `
  (function() {
    window.__PM_INSPECT_ACTIVE = ${isActive ? 'true' : 'false'};
    if (document.documentElement) {
      document.documentElement.style.cursor = window.__PM_INSPECT_ACTIVE ? 'crosshair' : '';
      if (window.__PM_INSPECT_ACTIVE) {
        document.documentElement.setAttribute('data-pm-inspect', '1');
        try {
          var initSel = window.getSelection && window.getSelection();
          if (initSel && !initSel.isCollapsed) initSel.removeAllRanges();
        } catch(e) {}
      } else {
        document.documentElement.removeAttribute('data-pm-inspect');
      }
    }
    // Ngăn chặn việc gắn lặp lại hàng loạt event listeners (mouseover, drop, keydown, click...)
    if (window.__PM_INSPECT_INITIALIZED) {
      return;
    }
    window.__PM_INSPECT_INITIALIZED = true;

    // Mỗi tài liệu (lần tải trang) có một docId riêng. Renderer dùng docId để
    // phát hiện iframe vừa hot-reload và tránh áp dụng lại thao tác DOM khi Undo.
    window.__PM_DOC_ID = window.__PM_DOC_ID || ('pmdoc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));

    if (window.__PM_INSPECT_CLEANUP) {
      try { window.__PM_INSPECT_CLEANUP(); } catch(e) {}
    }

    // Tự động giữ kích thước & tạo khung viền trực quan cho các cột hoặc container rỗng khi bị kéo con ra ngoài
    var styleId = '__pm_empty_drop_zones';
    var existingStyle = document.getElementById(styleId);
    if (!existingStyle && document.head) {
      existingStyle = document.createElement('style');
      existingStyle.id = styleId;
      existingStyle.textContent = '' +
        '[class*="col-"]:empty, .row > div:empty, div[class*="col"]:empty, section:empty, div[class*="grid"]:empty {' +
        '  min-height: 84px !important;' +
        '  outline: 2px dashed rgba(99, 102, 241, 0.6) !important;' +
        '  outline-offset: -2px !important;' +
        '  background: rgba(99, 102, 241, 0.08) !important;' +
        '  border-radius: 6px !important;' +
        '  display: flex !important;' +
        '  align-items: center !important;' +
        '  justify-content: center !important;' +
        '  position: relative !important;' +
        '  box-sizing: border-box !important;' +
        '  cursor: pointer !important;' +
        '}' +
        '[class*="col-"]:empty::after, .row > div:empty::after, div[class*="col"]:empty::after {' +
        '  content: "📥 Thả phần tử vào đây (" attr(class) ")";' +
        '  font-size: 11px !important;' +
        '  font-weight: 600 !important;' +
        '  color: #6366f1 !important;' +
        '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;' +
        '  pointer-events: none !important;' +
        '  padding: 4px 10px !important;' +
        '  background: rgba(255, 255, 255, 0.9) !important;' +
        '  border-radius: 4px !important;' +
        '  box-shadow: 0 1px 4px rgba(0,0,0,0.12) !important;' +
        '}';
      document.head.appendChild(existingStyle);
    }

    var lastSelected = null;

    /* ── CHỌN NHIỀU PHẦN TỬ (MARQUEE + SHIFT + CLICK) & KÉO TRỰC TIẾP ── */
    var multiSelected = [];
    var suppressClickOnce = false;
    var marqueeState = null;
    var pendingDrag = null;
    var activeDirectMove = false;

    function clearTextSelection() {
      try {
        var sel = window.getSelection && window.getSelection();
        if (sel && !sel.isCollapsed) sel.removeAllRanges();
      } catch(err) {}
    }

    function ensureMultiStyle() {
      if (document.getElementById('__pm_multi_style') || !document.head) return;
      var st = document.createElement('style');
      st.id = '__pm_multi_style';
      st.textContent =
        'html[data-pm-inspect="1"],html[data-pm-inspect="1"] *{-webkit-user-select:none !important;user-select:none !important;}' +
        '[data-pm-multi]{outline:1.5px solid #2b7cd3 !important;outline-offset:-1.5px !important;cursor:move !important;}' +
        '[data-pm-marquee]{position:fixed;z-index:2147483000;border:1.5px solid #2b7cd3;' +
        'background:rgba(43,124,211,0.12);border-radius:2px;pointer-events:none;}' +
        'html[data-pm-xray="1"] body *{outline:1px dashed rgba(14,165,233,0.68) !important;outline-offset:-1px !important;}' +
        'html[data-pm-xray="1"] body *:hover{outline:1.5px solid rgba(245,158,11,0.95) !important;outline-offset:-1px !important;}' +
        '[data-pm-hidden="1"]{display:none !important;}' +
        '@keyframes __pmFlashRing{0%{box-shadow:0 0 0 0 rgba(245,158,11,0.85);outline:2.5px solid #f59e0b;}65%{box-shadow:0 0 0 12px rgba(245,158,11,0);outline:2.5px solid #f59e0b;}100%{box-shadow:0 0 0 0 rgba(245,158,11,0);outline:2px solid transparent;}}' +
        '[data-pm-flash="1"]{animation:__pmFlashRing 1.15s ease-out !important;outline-offset:2px !important;}';
      document.head.appendChild(st);
    }
    ensureMultiStyle();

    function sortDomOrder(els) {
      return els.slice().sort(function(a, b) {
        if (a === b) return 0;
        var pos = a.compareDocumentPosition(b);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
        if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
        return 0;
      });
    }

    function pruneNested(els) {
      var unique = [];
      for (var i = 0; i < els.length; i++) {
        if (els[i] && unique.indexOf(els[i]) === -1) unique.push(els[i]);
      }
      return unique.filter(function(el) {
        return !unique.some(function(other) {
          return other !== el && other.contains(el);
        });
      });
    }

    function postMultiSelection(primaryEl) {
      var items = [];
      for (var i = 0; i < multiSelected.length; i++) {
        if (!multiSelected[i].isConnected) continue;
        items.push(extractElementInfo(multiSelected[i]));
      }
      var primary = null;
      if (primaryEl && primaryEl.isConnected && multiSelected.indexOf(primaryEl) !== -1) {
        primary = extractElementInfo(primaryEl);
      } else if (items.length > 0) {
        primary = items[items.length - 1];
      }
      window.parent.postMessage({
        type: 'PM_SELECTION_CHANGED',
        payload: {
          count: items.length,
          items: items,
          primary: primary
        }
      }, '*');
    }

    function setMultiSelected(els, silent, primaryEl) {
      for (var i = 0; i < multiSelected.length; i++) {
        var old = multiSelected[i];
        if (old && old.removeAttribute) old.removeAttribute('data-pm-multi');
      }
      multiSelected = pruneNested(sortDomOrder(els || []));
      ensureMultiStyle();
      for (var j = 0; j < multiSelected.length; j++) {
        try { multiSelected[j].setAttribute('data-pm-multi', '1'); } catch(err) {}
      }
      if (!silent) postMultiSelection(primaryEl);
      return multiSelected;
    }

    function rectIntersects(rect, box) {
      if (rect.width < 1 || rect.height < 1) return false;
      return rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
    }

    function collectMarqueeHits(box) {
      var hits = [];
      if (!document.body) return hits;
      var nodes = document.body.querySelectorAll('*');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (el === document.body || el === document.documentElement) continue;
        var tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'META' || tag === 'NOSCRIPT' || tag === 'BR' || tag === 'TEMPLATE') continue;
        if (el.hasAttribute('data-pm-marquee') || el.id === '__pm_multi_style') continue;
        var cs = window.getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        var rect = el.getBoundingClientRect();
        if (rectIntersects(rect, box)) hits.push(el);
      }
      return hits;
    }

    function isDirectDraggableLeaf(el) {
      if (!el || el === document.body || el === document.documentElement) return false;
      var tag = el.tagName ? el.tagName.toUpperCase() : '';
      if (
        tag === 'SECTION' || tag === 'MAIN' || tag === 'HEADER' || tag === 'FOOTER' ||
        tag === 'NAV' || tag === 'ARTICLE' || tag === 'ASIDE' || tag === 'FORM' ||
        tag === 'UL' || tag === 'OL'
      ) {
        return false;
      }
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      if (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.45) return false;
      if (el.children.length === 0) return true;
      return (
        tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' ||
        tag === 'TEXTAREA' || tag === 'LABEL' || tag === 'IMG' || tag === 'SVG' ||
        tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6' ||
        tag === 'P' || tag === 'SPAN' || tag === 'LI'
      );
    }

    function findSelectedHit(target) {
      if (!target || target === document.body || target === document.documentElement) return null;
      for (var i = 0; i < multiSelected.length; i++) {
        var m = multiSelected[i];
        if (m && m.isConnected && (m === target || m.contains(target))) {
          return { el: m, inMulti: true };
        }
      }
      if (lastSelected && lastSelected.isConnected && (lastSelected === target || lastSelected.contains(target))) {
        return { el: lastSelected, inMulti: false };
      }
      return null;
    }

    document.addEventListener('mousedown', function(e) {
      window.parent.postMessage({ type: 'PM_IFRAME_MOUSEDOWN', button: e.button }, '*');
      if (!window.__PM_INSPECT_ACTIVE || e.button !== 0) return;
      // Không preventDefault ở mousedown để giữ focus phím tắt cho iframe;
      // chặn bôi đen chữ bằng user-select: none + selectstart + xoá selection cũ.
      clearTextSelection();
      suppressClickOnce = false;
      pendingDrag = null;
      marqueeState = null;
      activeDirectMove = false;

      // Alt+Click dùng để nhảy thẳng tới mã nguồn: không khởi tạo kéo thả hay khoanh vùng marquee
      if (e.altKey) return;

      if (!e.altKey && !e.shiftKey) {
        var hit = findSelectedHit(e.target);
        if (hit) {
          pendingDrag = {
            sx: e.clientX,
            sy: e.clientY,
            target: hit.el,
            isMulti: hit.inMulti && multiSelected.length > 1,
          };
          return;
        }
        if (isDirectDraggableLeaf(e.target)) {
          pendingDrag = {
            sx: e.clientX,
            sy: e.clientY,
            target: e.target,
            isMulti: false,
          };
          return;
        }
      }

      marqueeState = { sx: e.clientX, sy: e.clientY, active: false, boxEl: null };
    }, true);

    document.addEventListener('mousemove', function(e) {
      if (activeDirectMove) {
        if (e.preventDefault) e.preventDefault();
        // Nếu người dùng đã thả nút trái chuột ngoài cửa sổ rồi rê chuột quay lại
        if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
          activeDirectMove = false;
          suppressClickOnce = true;
          window.parent.postMessage({
            type: 'PM_DIRECT_MOVE_END',
            payload: {
              clientX: e.clientX,
              clientY: e.clientY,
              shiftKey: e.shiftKey,
              altKey: e.altKey,
              ctrlKey: e.ctrlKey,
            }
          }, '*');
          return;
        }
        window.parent.postMessage({
          type: 'PM_DIRECT_MOVE_UPDATE',
          payload: {
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
          }
        }, '*');
        return;
      }

      if (pendingDrag) {
        var pdx = e.clientX - pendingDrag.sx;
        var pdy = e.clientY - pendingDrag.sy;
        if (Math.abs(pdx) < 4 && Math.abs(pdy) < 4) return;
        var drag = pendingDrag;
        pendingDrag = null;
        suppressClickOnce = true;
        if (e.preventDefault) e.preventDefault();

        if (drag.isMulti) {
          var liveItems = [];
          for (var mi = 0; mi < multiSelected.length; mi++) {
            var mel = multiSelected[mi];
            if (!mel || !mel.isConnected) continue;
            if (!mel.__PM_ORIGINAL) {
              mel.__PM_ORIGINAL = { cssText: mel.style.cssText, innerHTML: mel.innerHTML };
            }
            liveItems.push(extractElementInfo(mel));
          }
          if (liveItems.length >= 2) {
            activeDirectMove = true;
            window.parent.postMessage({
              type: 'PM_START_DIRECT_MOVE',
              payload: {
                isMulti: true,
                info: extractElementInfo(drag.target),
                items: liveItems,
                startClientX: drag.sx,
                startClientY: drag.sy,
                clientX: e.clientX,
                clientY: e.clientY,
                shiftKey: e.shiftKey,
                altKey: e.altKey,
                ctrlKey: e.ctrlKey,
              }
            }, '*');
            return;
          }
        }

        setMultiSelected([], true);
        lastSelected = drag.target;
        if (!drag.target.__PM_ORIGINAL) {
          drag.target.__PM_ORIGINAL = {
            cssText: drag.target.style.cssText,
            innerHTML: drag.target.innerHTML,
          };
        }
        activeDirectMove = true;
        window.parent.postMessage({
          type: 'PM_START_DIRECT_MOVE',
          payload: {
            isMulti: false,
            info: extractElementInfo(drag.target),
            startClientX: drag.sx,
            startClientY: drag.sy,
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
          }
        }, '*');
        return;
      }

      if (!marqueeState) return;
      var dx = e.clientX - marqueeState.sx;
      var dy = e.clientY - marqueeState.sy;
      if (!marqueeState.active) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        marqueeState.active = true;
        var boxEl = document.createElement('div');
        boxEl.setAttribute('data-pm-marquee', '1');
        (document.body || document.documentElement).appendChild(boxEl);
        marqueeState.boxEl = boxEl;
      }
      if (e.preventDefault) e.preventDefault();
      var b = marqueeState.boxEl;
      if (!b) return;
      b.style.left = Math.min(marqueeState.sx, e.clientX) + 'px';
      b.style.top = Math.min(marqueeState.sy, e.clientY) + 'px';
      b.style.width = Math.abs(e.clientX - marqueeState.sx) + 'px';
      b.style.height = Math.abs(e.clientY - marqueeState.sy) + 'px';
    }, true);

    document.addEventListener('mouseup', function(e) {
      if (activeDirectMove) {
        activeDirectMove = false;
        suppressClickOnce = true;
        if (e.preventDefault) e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
        window.parent.postMessage({
          type: 'PM_DIRECT_MOVE_END',
          payload: {
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
          }
        }, '*');
        return;
      }
      if (pendingDrag) {
        pendingDrag = null;
        return;
      }
      if (!marqueeState) return;
      var state = marqueeState;
      marqueeState = null;
      if (!state.active) return;
      suppressClickOnce = true;
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
      if (state.boxEl && state.boxEl.parentNode) state.boxEl.parentNode.removeChild(state.boxEl);

      var box = {
        left: Math.min(state.sx, e.clientX),
        top: Math.min(state.sy, e.clientY),
        right: Math.max(state.sx, e.clientX),
        bottom: Math.max(state.sy, e.clientY)
      };
      var boxW = box.right - box.left;
      var boxH = box.bottom - box.top;
      var boxArea = boxW * boxH;
      var hits = collectMarqueeHits(box);
      if (hits.length === 0) {
        setMultiSelected([], false, null);
        lastSelected = null;
        return;
      }

      // 1. Loại bỏ các thẻ layout / container quá lớn bao trùm toàn bộ trang
      // nếu chúng có phần tử con cụ thể hơn cũng nằm trong vùng kéo
      var nonContainers = hits.filter(function(el) {
        var r = el.getBoundingClientRect();
        var elArea = r.width * r.height;
        var tag = el.tagName.toUpperCase();
        var isBigWrapper = (tag === 'SECTION' || tag === 'MAIN' || tag === 'ARTICLE' || tag === 'DIV' || tag === 'FORM' || tag === 'NAV');
        if (isBigWrapper && elArea > boxArea * 2.2 && (r.width > boxW + 40 || r.height > boxH + 40)) {
          for (var c = 0; c < hits.length; c++) {
            if (hits[c] !== el && el.contains(hits[c])) {
              return false;
            }
          }
        }
        return true;
      });

      var candidates = nonContainers.length > 0 ? nonContainers : hits;

      // 2. Lấy các phần tử giao với vùng kéo (không bắt buộc 100% lọt lòng)
      var validHits = candidates.filter(function(el) {
        var r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        var cx = (r.left + r.right) / 2;
        var cy = (r.top + r.bottom) / 2;
        if (cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom) return true;
        var ix = Math.max(0, Math.min(r.right, box.right) - Math.max(r.left, box.left));
        var iy = Math.max(0, Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top));
        var inter = ix * iy;
        return inter > 0 && (inter / (r.width * r.height) >= 0.15 || inter / boxArea >= 0.05);
      });

      if (validHits.length === 0) validHits = candidates;

      // 3. Chọn các phần tử có nội dung thực tế (h1..h6, p, a, button, input, span, v.v.)
      var picked = [];
      for (var f = 0; f < validHits.length; f++) {
        var el = validHits[f];
        var tag = el.tagName.toUpperCase();
        var isTextOrControl = (tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6' ||
          tag === 'P' || tag === 'BUTTON' || tag === 'A' || tag === 'SPAN' || tag === 'INPUT' || tag === 'LABEL' ||
          tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'LI' || tag === 'IMG' || tag === 'SVG' || tag === 'I' || tag === 'B' || tag === 'STRONG');

        if (isTextOrControl) {
          picked.push(el);
        } else {
          // Với thẻ div / khác: chỉ chọn nếu nó không chứa thẻ con nào khác trong validHits
          var hasChild = false;
          for (var k = 0; k < validHits.length; k++) {
            if (validHits[k] !== el && el.contains(validHits[k])) {
              hasChild = true;
              break;
            }
          }
          if (!hasChild) picked.push(el);
        }
      }

      if (picked.length === 0) picked = validHits;

      var next = setMultiSelected(picked, false, null);
      lastSelected = next.length > 0 ? next[next.length - 1] : null;
    }, true);

    window.addEventListener('blur', function() {
      if (activeDirectMove) {
        activeDirectMove = false;
        window.parent.postMessage({
          type: 'PM_DIRECT_MOVE_END',
          payload: { canceled: true }
        }, '*');
      }
    });

    document.addEventListener('selectstart', function(e) {
      if (window.__PM_INSPECT_ACTIVE) e.preventDefault();
    }, true);

    document.addEventListener('dragstart', function(e) {
      if (window.__PM_INSPECT_ACTIVE) e.preventDefault();
    }, true);

    function getUniqueSelector(el) {
      if (!el || el === document.body || el === document.documentElement) return '';
      if (el.id) {
        try {
          return '#' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id);
        } catch(e) {
          return '#' + el.id;
        }
      }
      var parent = el.parentElement;
      if (!parent) return el.tagName.toLowerCase();
      var siblings = Array.prototype.filter.call(parent.children, function(c) {
        return c.tagName === el.tagName;
      });
      var index = Array.prototype.indexOf.call(siblings, el) + 1;
      var part = el.tagName.toLowerCase() + ':nth-of-type(' + index + ')';
      var parentSel = getUniqueSelector(parent);
      return parentSel ? parentSel + ' > ' + part : part;
    }

    function getBreadcrumb(el) {
      var curr = el;
      var parts = [];
      while (curr && curr !== document.body && curr !== document.documentElement && parts.length < 5) {
        var seg = curr.tagName.toLowerCase();
        if (curr.id) {
          seg += '#' + curr.id;
        } else if (curr.className && typeof curr.className === 'string') {
          var first = curr.className.trim().split(/\\s+/)[0];
          if (first) seg += '.' + first;
        }
        parts.unshift(seg);
        curr = curr.parentElement;
      }
      return parts.join(' > ');
    }

    function extractElementInfo(el) {
      if (!el.getAttribute('data-pm-uid')) {
        el.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
      }
      var uid = el.getAttribute('data-pm-uid');
      var rect = el.getBoundingClientRect();
      var style = window.getComputedStyle(el);
      var isLeaf = el.children.length === 0;
      var rawText = (el.innerText || el.textContent || '').trim();
      if (!rawText && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) {
        rawText = el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('type') || el.value || '';
      }
      var snippet = rawText.length > 80 ? rawText.slice(0, 80) + '…' : rawText;
      var normClass = typeof el.className === 'string' ? el.className.trim() : '';
      var occurrenceIndex = 0;
      try {
        var sameTags = document.body ? document.body.getElementsByTagName(el.tagName) : [];
        var occ = 0;
        for (var oi = 0; oi < sameTags.length; oi++) {
          var cand = sameTags[oi];
          if (cand === el) {
            occurrenceIndex = occ;
            break;
          }
          if (rawText) {
            var candTxt = (cand.innerText || cand.textContent || '').trim();
            if (candTxt === rawText) occ++;
          } else if (normClass) {
            var candCls = typeof cand.className === 'string' ? cand.className.trim() : '';
            if (candCls === normClass) occ++;
          } else if (cand.parentElement === el.parentElement) {
            occ++;
          }
        }
      } catch (err) {}

      return {
        uid: uid,
        selector: getUniqueSelector(el),
        occurrenceIndex: occurrenceIndex,
        tagName: el.tagName.toLowerCase(),
        id: el.id || '',
        className: normClass,
        outerHTML: el.outerHTML,
        isLeaf: isLeaf,
        childrenCount: el.children.length,
        currentPath: window.location.pathname || '/',
        currentUrl: window.location.href || '',
        pageTitle: document.title || '',
        rect: {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        },
        computedStyles: {
          display: style.display || 'block',
          position: style.position || 'static',
          flexDirection: style.flexDirection || 'row',
          alignItems: style.alignItems || 'stretch',
          justifyContent: style.justifyContent || 'flex-start',
          justifyItems: style.justifyItems || 'normal',
          gap: style.gap || '0px',
          rowGap: style.rowGap || '0px',
          columnGap: style.columnGap || '0px',
          flexWrap: style.flexWrap || 'nowrap',
          gridTemplateColumns: style.gridTemplateColumns || 'none',
          gridTemplateRows: style.gridTemplateRows || 'none',
          gridAutoFlow: style.gridAutoFlow || 'row',
          color: style.color || '',
          backgroundColor: style.backgroundColor || '',
          backgroundImage: style.backgroundImage || '',
          fontSize: style.fontSize || '',
          fontWeight: style.fontWeight || '',
          fontFamily: (style.fontFamily || '').split(',')[0].replace(/['"]/g, ''),
          lineHeight: style.lineHeight || 'normal',
          letterSpacing: style.letterSpacing || 'normal',
          textAlign: style.textAlign || 'left',
          textDecoration: style.textDecorationLine || style.textDecoration || 'none',
          textTransform: style.textTransform || 'none',
          padding: (style.paddingTop || '0px') + ' ' + (style.paddingRight || '0px') + ' ' + (style.paddingBottom || '0px') + ' ' + (style.paddingLeft || '0px'),
          paddingTop: style.paddingTop || '0px',
          paddingRight: style.paddingRight || '0px',
          paddingBottom: style.paddingBottom || '0px',
          paddingLeft: style.paddingLeft || '0px',
          margin: (style.marginTop || '0px') + ' ' + (style.marginRight || '0px') + ' ' + (style.marginBottom || '0px') + ' ' + (style.marginLeft || '0px'),
          marginTop: style.marginTop || '0px',
          marginRight: style.marginRight || '0px',
          marginBottom: style.marginBottom || '0px',
          marginLeft: style.marginLeft || '0px',
          borderRadius: style.borderRadius || '0px',
          borderWidth: style.borderWidth || '0px',
          borderStyle: style.borderStyle || 'none',
          borderColor: style.borderColor || '',
          boxShadow: style.boxShadow || 'none',
          opacity: style.opacity || '1',
          top: style.top !== 'auto' ? style.top : '0px',
          left: style.left !== 'auto' ? style.left : '0px',
          width: Math.round(rect.width) + 'px',
          height: Math.round(rect.height) + 'px',
        },
        domPath: getBreadcrumb(el),
        ancestors: (function() {
          var chain = [];
          var curr = el;
          while (curr && curr !== document.body && curr !== document.documentElement && chain.length < 10) {
            if (!curr.getAttribute('data-pm-uid')) {
              curr.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
            }
            var cCls = typeof curr.className === 'string' && curr.className.trim() ? curr.className.trim().split(/\\s+/)[0] : '';
            var cTag = curr.tagName.toLowerCase();
            chain.unshift({
              uid: curr.getAttribute('data-pm-uid'),
              tagName: cTag,
              id: curr.id || '',
              className: typeof curr.className === 'string' ? curr.className : '',
              label: cTag + (curr.id ? '#' + curr.id : (cCls ? '.' + cCls : ''))
            });
            curr = curr.parentElement;
          }
          return chain;
        })(),
        textSnippet: snippet,
        parent: (function() {
          var p = el.parentElement;
          if (!p || p === document.documentElement || p === document.body) return null;
          var pr = p.getBoundingClientRect();
          if (!p.getAttribute('data-pm-uid')) {
            p.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
          }
          var pCls = typeof p.className === 'string' && p.className.trim() ? p.className.trim().split(/\\s+/)[0] : '';
          var pTag = p.tagName.toLowerCase() + (p.id ? '#' + p.id : (pCls ? '.' + pCls : ''));
          return {
            uid: p.getAttribute('data-pm-uid'),
            tagName: p.tagName.toLowerCase(),
            id: p.id || '',
            className: typeof p.className === 'string' ? p.className : '',
            tag: pTag,
            rect: {
              top: pr.top,
              left: pr.left,
              width: pr.width,
              height: pr.height,
            }
          };
        })(),
        siblingContainers: (function() {
          var p = el.parentElement;
          if (!p) return [];
          var containerTags = {
            DIV: 1, NAV: 1, HEADER: 1, FOOTER: 1, MAIN: 1, SECTION: 1,
            ASIDE: 1, ARTICLE: 1, UL: 1, OL: 1, FORM: 1, FIGURE: 1,
            FIELDSET: 1, DIALOG: 1, TD: 1, TH: 1
          };
          var out = [];
          for (var si = 0; si < p.children.length; si++) {
            var sib = p.children[si];
            if (sib === el) continue;
            if (!containerTags[sib.tagName]) continue;
            var sr = sib.getBoundingClientRect();
            if (sr.width <= 0 || sr.height <= 0) continue;
            out.push({ top: sr.top, left: sr.left, width: sr.width, height: sr.height });
          }
          return out;
        })(),
      };
    }

    function describeNodeForReparent(node) {
      if (!node || node.nodeType !== 1) return null;
      return {
        tagName: node.tagName.toLowerCase(),
        id: node.id || '',
        className: typeof node.className === 'string' ? node.className.trim() : '',
        uid: ensureUid(node),
        textSnippet: (node.innerText || node.textContent || '').trim().slice(0, 80),
      };
    }

    function findTargetElement(target) {
      if (!target) return null;
      // 1. Tìm bằng pmUid (chuẩn xác nhất trong cùng phiên làm việc)
      if (target.uid) {
        try {
          var byUid = document.querySelector('[data-pm-uid="' + target.uid + '"]');
          if (byUid) return byUid;
        } catch (e) {}
      }
      // 2. Tìm bằng ID
      if (target.id) {
        var byId = document.getElementById(target.id);
        if (byId) return byId;
      }
      // 3. Tìm bằng unique selector (:nth-of-type)
      if (target.selector) {
        try {
          var bySel = document.querySelector(target.selector);
          if (bySel) return bySel;
        } catch (e) {}
      }
      // 4. Tìm bằng domPath (nếu là CSS selector hợp lệ và đúng tagName)
      if (target.domPath) {
        try {
          var byPath = document.querySelector(target.domPath);
          if (byPath && target.tagName && byPath.tagName.toLowerCase() === target.tagName.toLowerCase()) {
            return byPath;
          }
        } catch (e) {}
      }
      // 5. Quét toàn bộ thẻ tagName khớp breadcrumb hoặc text
      if (target.tagName) {
        var candidates = document.getElementsByTagName(target.tagName);
        for (var i = 0; i < candidates.length; i++) {
          if (getBreadcrumb(candidates[i]) === target.domPath) {
            return candidates[i];
          }
        }
        if (target.textSnippet) {
          for (var j = 0; j < candidates.length; j++) {
            var txt = (candidates[j].textContent || '').trim();
            if (txt && txt.indexOf(target.textSnippet.slice(0, 15)) !== -1) {
              return candidates[j];
            }
          }
        }
      }
      // 6. TUYỆT ĐỐI chỉ dùng lastSelected nếu có cùng tagName
      if (lastSelected && target.tagName && lastSelected.tagName.toLowerCase() === target.tagName.toLowerCase()) {
        return lastSelected;
      }
      return null;
    }

    /* ── Hộp công cụ: tiện ích DOM ── */

    function ensureUid(el) {
      if (!el || el.nodeType !== 1) return '';
      if (!el.getAttribute('data-pm-uid')) {
        el.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
      }
      return el.getAttribute('data-pm-uid');
    }

    function uidElements(root) {
      var uids = [ensureUid(root)];
      if (root.querySelectorAll) {
        var all = root.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) ensureUid(all[i]);
      }
      return uids;
    }

    function insertHtmlNodes(html, targetUid, placement) {
      var target = targetUid ? document.querySelector('[data-pm-uid="' + targetUid + '"]') : null;
      var isRoot = !target || target === document.body || target === document.documentElement;
      var wrapper = document.createElement('div');
      wrapper.innerHTML = html;
      var nodes = Array.prototype.slice.call(wrapper.childNodes);
      var parent = target;
      var reference = null;

      if (isRoot) {
        parent = document.body || document.documentElement;
        reference = placement === 'before' ? parent.firstChild : null;
      } else if (placement === 'before') {
        parent = target.parentNode || document.body;
        reference = target;
      } else if (placement === 'inside') {
        parent = target;
        reference = null;
      } else {
        parent = target.parentNode || document.body;
        reference = target.nextSibling;
      }

      var index = Array.prototype.indexOf.call(parent.childNodes, reference);
      if (index < 0) index = parent.childNodes.length;
      var uids = [];
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        parent.insertBefore(node, reference);
        if (node.nodeType === 1) {
          if (node.tagName && node.tagName.toLowerCase() === 'script') {
            try {
              var s = document.createElement('script');
              for (var a = 0; a < node.attributes.length; a++) {
                s.setAttribute(node.attributes[a].name, node.attributes[a].value);
              }
              s.textContent = node.textContent;
              parent.replaceChild(s, node);
              node = s;
            } catch(e) {}
          }
          uids = uids.concat(uidElements(node));
        }
      }
      return { uids: uids, parentUid: ensureUid(parent), index: index };
    }

    function insertHtmlAtIndex(html, parentUid, index) {
      var parent = null;
      if (parentUid) {
        parent = document.querySelector('[data-pm-uid="' + parentUid + '"]');
        if (!parent && parentUid === 'pm_body') parent = document.body;
      } else {
        parent = document.body;
      }
      // Không tìm thấy khung cha (uid đã cũ vì trang đã được tải lại).
      // Tuyệt đối không chèn vào body để tránh tạo bản sao trùng lặp của cả khối UI.
      if (!parent) {
        return { uids: [], parentUid: parentUid, index: index, missingParent: true };
      }
      var wrapper = document.createElement('div');
      wrapper.innerHTML = html;
      var nodes = Array.prototype.slice.call(wrapper.childNodes);
      var reference = parent.childNodes[index] || null;
      var uids = [];
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        parent.insertBefore(node, reference);
        if (node.nodeType === 1) {
          if (node.tagName && node.tagName.toLowerCase() === 'script') {
            try {
              var s = document.createElement('script');
              for (var a = 0; a < node.attributes.length; a++) {
                s.setAttribute(node.attributes[a].name, node.attributes[a].value);
              }
              s.textContent = node.textContent;
              parent.replaceChild(s, node);
              node = s;
            } catch(e) {}
          }
          uids = uids.concat(uidElements(node));
        }
      }
      return { uids: uids, parentUid: ensureUid(parent), index: index };
    }

    function removeByUid(uid) {
      var el = uid ? document.querySelector('[data-pm-uid="' + uid + '"]') : lastSelected;
      if (!el || el === document.body || el === document.documentElement) return null;
      var parent = el.parentElement;
      if (!parent) return null;
      var index = Array.prototype.indexOf.call(parent.childNodes, el);
      // Không lưu lại dấu chọn nhiều vào HTML để tránh viền tím khi hoàn tác
      var html = el.outerHTML.replace(/\sdata-pm-multi(?:="[^"]*")?/g, '');
      var parentUid = ensureUid(parent);
      parent.removeChild(el);
      return { parentUid: parentUid, index: index, html: html };
    }

    function applyElementAttrs(uid, attributes, text) {
      var el = uid ? document.querySelector('[data-pm-uid="' + uid + '"]') : lastSelected;
      if (!el) return null;
      if (attributes) {
        for (var key in attributes) {
          if (!Object.prototype.hasOwnProperty.call(attributes, key)) continue;
          var value = attributes[key];
          if (value === null || value === undefined || value === '') {
            el.removeAttribute(key);
          } else {
            el.setAttribute(key, value);
          }
        }
      }
      if (typeof text === 'string' && el.children.length === 0) {
        el.textContent = text;
      }
      return extractElementInfo(el);
    }

    function computeDropPlacement(el, x, y) {
      var rect = el.getBoundingClientRect();
      var tag = el.tagName.toUpperCase();
      var leaf = ['IMG','INPUT','BUTTON','A','H1','H2','H3','H4','H5','H6','P','SPAN','LI','TD','TH','LABEL','TEXTAREA','SELECT'].indexOf(tag) !== -1;
      if (leaf || el.children.length === 0) {
        return y > rect.top + rect.height / 2 ? 'after' : 'before';
      }
      if (y < rect.top + rect.height * 0.25) return 'before';
      if (y > rect.top + rect.height * 0.75) return 'after';
      return 'inside';
    }

    function hasToolboxDrag(dt) {
      // Chromium thường ẩn các custom MIME type khi kéo qua biên giới iframe trong sự kiện dragover.
      // Luôn trả về true để preventDefault() kích hoạt và cho phép thả phần tử chính xác vào DOM.
      return true;
    }

    function dropElementAt(x, y) {
      var el = document.elementFromPoint(x, y);
      if (!el || el === document.documentElement) el = document.body;
      return el;
    }

    window.addEventListener('mouseover', function(e) {
      if (!window.__PM_INSPECT_ACTIVE) return;
      var target = e.target;
      if (!target || target === document.body || target === document.documentElement) return;
      var rect = target.getBoundingClientRect();
      if (!target.getAttribute('data-pm-uid')) {
        target.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
      }
      var uid = target.getAttribute('data-pm-uid');
      window.parent.postMessage({
        type: 'PM_HOVER_ELEMENT',
        payload: {
          uid: uid,
          tagName: target.tagName.toLowerCase(),
          className: typeof target.className === 'string' ? target.className : '',
          rect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }
        }
      }, '*');
    }, true);

    window.addEventListener('mouseout', function(e) {
      if (!window.__PM_INSPECT_ACTIVE) return;
      window.parent.postMessage({
        type: 'PM_HOVER_ELEMENT',
        payload: null
      }, '*');
    }, true);

    window.addEventListener('click', function(e) {
      if (!window.__PM_INSPECT_ACTIVE) return;
      if (suppressClickOnce) {
        suppressClickOnce = false;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      var target = e.target;
      if (!target || target === document.body || target === document.documentElement) return;

      // Shift + Click: cộng/trừ phần tử khỏi vùng chọn nhiều (gộp luôn lastSelected ở lần đầu)
      if (e.shiftKey) {
        var base = multiSelected.length > 0
          ? multiSelected
          : (lastSelected && lastSelected.isConnected && lastSelected !== document.body && lastSelected !== document.documentElement
              ? [lastSelected]
              : []);
        var next;
        if (base.indexOf(target) !== -1) {
          next = setMultiSelected(base.filter(function(el) { return el !== target; }), false, null);
        } else {
          next = setMultiSelected(base.concat([target]), false, target);
        }
        lastSelected = next.length > 0 ? (next.indexOf(target) !== -1 ? target : next[next.length - 1]) : null;
        return;
      }

      setMultiSelected([], true);
      lastSelected = target;
      if (!target.__PM_ORIGINAL) {
        target.__PM_ORIGINAL = {
          cssText: target.style.cssText,
          innerHTML: target.innerHTML,
        };
      }

      var info = extractElementInfo(target);
      window.parent.postMessage({
        type: 'PM_SELECT_ELEMENT',
        source: e.altKey ? 'alt-click' : 'click',
        payload: info
      }, '*');
    }, true);

    window.addEventListener('dblclick', function(e) {
      if (!window.__PM_INSPECT_ACTIVE) return;
      var target = e.target;
      if (!target || target === document.body || target === document.documentElement) return;
      e.preventDefault();
      e.stopPropagation();
      lastSelected = target;
      if (!target.__PM_ORIGINAL) {
        target.__PM_ORIGINAL = {
          cssText: target.style.cssText,
          innerHTML: target.innerHTML,
        };
      }
      window.parent.postMessage({
        type: 'PM_ELEMENT_DBLCLICK',
        payload: extractElementInfo(target)
      }, '*');
    }, true);

    window.addEventListener('contextmenu', function(e) {
      if (e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      var target = e.target;
      if (!target || target === document.documentElement) target = document.body;
      var hit = findSelectedHit(target);
      var inMulti = Boolean(hit && hit.inMulti && multiSelected.length > 1);
      if (inMulti) {
        target = hit.el;
      } else {
        setMultiSelected([], true);
      }
      lastSelected = target;
      if (!target.__PM_ORIGINAL) {
        target.__PM_ORIGINAL = {
          cssText: target.style.cssText,
          innerHTML: target.innerHTML,
        };
      }
      var info = extractElementInfo(target);
      window.parent.postMessage({
        type: 'PM_ELEMENT_CONTEXTMENU',
        payload: {
          info: info,
          inMultiSelection: inMulti,
          clientX: e.clientX,
          clientY: e.clientY
        }
      }, '*');
    }, true);

    window.addEventListener('message', function(e) {
      if (!e.data) return;
      if (e.data.type === 'PM_SET_INSPECT_MODE') {
        window.__PM_INSPECT_ACTIVE = !!e.data.enabled;
        if (document.documentElement) {
          document.documentElement.style.cursor = window.__PM_INSPECT_ACTIVE ? 'crosshair' : '';
          if (window.__PM_INSPECT_ACTIVE) {
            document.documentElement.setAttribute('data-pm-inspect', '1');
          } else {
            document.documentElement.removeAttribute('data-pm-inspect');
          }
        }
        if (!window.__PM_INSPECT_ACTIVE) {
          marqueeState = null;
          pendingDrag = null;
          activeDirectMove = false;
          setMultiSelected([], true);
        } else {
          ensureMultiStyle();
          clearTextSelection();
        }
      } else if (e.data.type === 'PM_DIRECT_MOVE_DONE') {
        activeDirectMove = false;
        pendingDrag = null;
      } else if (e.data.type === 'PM_CLEAR_MULTI_SELECTION') {
        setMultiSelected([], true);
        if (!e.data.keepLastSelected) lastSelected = null;
      } else if (e.data.type === 'PM_RESET_ORIGINAL' && lastSelected) {
        if (lastSelected.__PM_ORIGINAL) {
          lastSelected.style.cssText = lastSelected.__PM_ORIGINAL.cssText;
          if (typeof lastSelected.__PM_ORIGINAL.innerHTML === 'string') {
            lastSelected.innerHTML = lastSelected.__PM_ORIGINAL.innerHTML;
          }
        } else {
          lastSelected.removeAttribute('style');
        }
        var updated = extractElementInfo(lastSelected);
        window.parent.postMessage({
          type: 'PM_SELECT_ELEMENT',
          payload: updated,
          isReset: true
        }, '*');
      } else if (e.data.type === 'PM_APPLY_STYLE') {
        var payload = e.data.payload || {};
        var styles = payload.styles;
        var textContent = payload.textContent;
        var targetEl = null;
        if (payload.target) {
          targetEl = findTargetElement(payload.target);
        }
        if (!targetEl && lastSelected && payload.target && payload.target.tagName && lastSelected.tagName.toLowerCase() === payload.target.tagName.toLowerCase()) {
          targetEl = lastSelected;
        }
        if (!targetEl && !payload.target) {
          targetEl = lastSelected;
        }
        if (!targetEl) {
          console.warn('[PixelMind] Không tìm thấy phần tử mục tiêu:', payload.target);
          return; // TUYỆT ĐỐI DỪNG LẠI, KHÔNG GÁN NHẦM LÊN PHẦN TỬ KHÁC!
        }
        if (!payload.silent) {
          lastSelected = targetEl;
        }

        if (styles) {
          // Nếu phần tử đang là inline, tự động đổi sang inline-block để nhận width, height
          if (styles.width || styles.height) {
            var curDisplay = window.getComputedStyle(targetEl).display;
            if (curDisplay === 'inline') {
              targetEl.style.display = 'inline-block';
            }
          }
          // Nếu đang di chuyển tọa độ left/top, đảm bảo có position relative
          if (styles.left !== undefined || styles.top !== undefined) {
            var curPos = window.getComputedStyle(targetEl).position;
            if (curPos === 'static') {
              targetEl.style.position = 'relative';
            }
          }
          for (var k in styles) {
            var val = styles[k];
            if (val === '' || val === null || val === undefined) {
              if (k.startsWith('--')) {
                targetEl.style.removeProperty(k);
              } else {
                targetEl.style.removeProperty(k.replace(/([A-Z])/g, '-$1').toLowerCase());
              }
            } else {
              if (k.startsWith('--')) {
                targetEl.style.setProperty(k, String(val));
              } else {
                targetEl.style[k] = val;
              }
            }
          }
        }
        if (typeof textContent === 'string') {
          // Chỉ gán textContent nếu phần tử KHÔNG có phần tử con (leaf element)
          if (targetEl.children.length === 0) {
            targetEl.textContent = textContent;
          }
        }
        if (!payload.silent) {
          var updated = extractElementInfo(targetEl);
          window.parent.postMessage({
            type: 'PM_SELECT_ELEMENT',
            payload: updated
          }, '*');
        }
      } else if (e.data.type === 'PM_GET_DOM_TREE') {
        sendDomTree();
      } else if (e.data.type === 'PM_SELECT_BY_UID') {
        var selUid = e.data.uid;
        var selEl = selUid ? document.querySelector('[data-pm-uid="' + selUid + '"]') : null;
        if (!selEl && e.data.selector) {
          try { selEl = document.querySelector(e.data.selector); } catch(err) {}
        }
        if (selEl) {
          setMultiSelected([], true);
          lastSelected = selEl;
          try { selEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch(err) {}
          var info = extractElementInfo(selEl);
          window.parent.postMessage({
            type: 'PM_SELECT_ELEMENT',
            source: 'click',
            payload: info
          }, '*');
          setTimeout(function() {
            if (lastSelected === selEl && selEl.isConnected) {
              window.parent.postMessage({
                type: 'PM_SELECT_ELEMENT',
                payload: extractElementInfo(selEl)
              }, '*');
            }
          }, 260);
        }
      } else if (e.data.type === 'PM_SET_XRAY') {
        ensureMultiStyle();
        if (document.documentElement) {
          if (e.data.enabled) document.documentElement.setAttribute('data-pm-xray', '1');
          else document.documentElement.removeAttribute('data-pm-xray');
        }
      } else if (e.data.type === 'PM_SET_HIDDEN') {
        ensureMultiStyle();
        var hideUids = Array.isArray(e.data.uids) ? e.data.uids : (e.data.uid ? [e.data.uid] : []);
        var hideFlag = !!e.data.hidden;
        for (var hi = 0; hi < hideUids.length; hi++) {
          var hTarget = document.querySelector('[data-pm-uid="' + hideUids[hi] + '"]');
          if (!hTarget) continue;
          if (hideFlag) hTarget.setAttribute('data-pm-hidden', '1');
          else hTarget.removeAttribute('data-pm-hidden');
        }
        if (hideFlag) {
          setMultiSelected([], true);
          if (lastSelected && lastSelected.getAttribute('data-pm-hidden') === '1') {
            lastSelected = null;
          }
        }
        var hiddenNodes = document.querySelectorAll('[data-pm-hidden="1"]');
        var hiddenList = [];
        for (var hli = 0; hli < hiddenNodes.length; hli++) {
          var hn = hiddenNodes[hli];
          var hCls = typeof hn.className === 'string' && hn.className.trim() ? hn.className.trim().split(/\\s+/)[0] : '';
          hiddenList.push({
            uid: ensureUid(hn),
            label: hn.tagName.toLowerCase() + (hn.id ? '#' + hn.id : (hCls ? '.' + hCls : ''))
          });
        }
        window.parent.postMessage({ type: 'PM_HIDDEN_LIST', payload: hiddenList }, '*');
      } else if (e.data.type === 'PM_UNHIDE_ALL') {
        var allHidden = document.querySelectorAll('[data-pm-hidden="1"]');
        for (var uhi = 0; uhi < allHidden.length; uhi++) {
          allHidden[uhi].removeAttribute('data-pm-hidden');
        }
        window.parent.postMessage({ type: 'PM_HIDDEN_LIST', payload: [] }, '*');
      } else if (e.data.type === 'PM_LOCATE_ELEMENT') {
        ensureMultiStyle();
        var hint = e.data.hint || {};
        var matchedEl = null;
        var totalMatches = 0;
        if (hint.kind === 'css' && hint.cssSelector) {
          try {
            var cssNodes = document.querySelectorAll(hint.cssSelector);
            for (var ci = 0; ci < cssNodes.length; ci++) {
              var cn = cssNodes[ci];
              if (!document.body || !document.body.contains(cn)) continue;
              if (cn.tagName === 'SCRIPT' || cn.tagName === 'STYLE') continue;
              totalMatches++;
              if (!matchedEl) matchedEl = cn;
            }
          } catch(err) {}
        } else if (hint.kind === 'html' && hint.tagName && document.body) {
          var tagNodes = document.body.getElementsByTagName(hint.tagName);
          var bestScore = 0;
          var wantClasses = Array.isArray(hint.classes) ? hint.classes : [];
          var wantText = typeof hint.text === 'string' ? hint.text.trim().replace(/\\s+/g, ' ').toLowerCase() : '';
          for (var ti = 0; ti < tagNodes.length; ti++) {
            var tn = tagNodes[ti];
            if (tn.tagName === 'SCRIPT' || tn.tagName === 'STYLE') continue;
            var score = 0;
            if (hint.id && tn.id === hint.id) score += 120;
            if (wantClasses.length > 0 && tn.classList) {
              var clsHits = 0;
              for (var wci = 0; wci < wantClasses.length; wci++) {
                if (tn.classList.contains(wantClasses[wci])) clsHits++;
              }
              score += clsHits * 20;
            }
            if (wantText) {
              var tnText = (tn.innerText || tn.textContent || '').trim().replace(/\\s+/g, ' ').toLowerCase();
              if (tnText === wantText) score += 80;
              else if (tnText && tnText.indexOf(wantText) !== -1) score += 30;
            }
            if (score === 0 && !hint.id && wantClasses.length === 0 && !wantText) {
              score = 5;
            }
            if (score > 0) totalMatches++;
            if (score > bestScore) {
              bestScore = score;
              matchedEl = tn;
            }
          }
        }
        if (matchedEl) {
          ensureUid(matchedEl);
          setMultiSelected([], true);
          lastSelected = matchedEl;
          window.__PM_INSPECT_ACTIVE = true;
          if (document.documentElement) {
            document.documentElement.style.cursor = 'crosshair';
            document.documentElement.setAttribute('data-pm-inspect', '1');
          }
          try { matchedEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); } catch(err) {}
          matchedEl.removeAttribute('data-pm-flash');
          void matchedEl.offsetWidth;
          matchedEl.setAttribute('data-pm-flash', '1');
          setTimeout(function() {
            if (matchedEl && matchedEl.isConnected) matchedEl.removeAttribute('data-pm-flash');
          }, 1250);
          var locatedInfo = extractElementInfo(matchedEl);
          window.parent.postMessage({
            type: 'PM_LOCATE_RESULT',
            seq: e.data.seq,
            found: true,
            totalMatches: totalMatches,
            info: locatedInfo
          }, '*');
          setTimeout(function() {
            if (lastSelected === matchedEl && matchedEl.isConnected) {
              window.parent.postMessage({
                type: 'PM_SELECT_ELEMENT',
                payload: extractElementInfo(matchedEl)
              }, '*');
            }
          }, 340);
        } else {
          window.parent.postMessage({
            type: 'PM_LOCATE_RESULT',
            seq: e.data.seq,
            found: false,
            totalMatches: 0
          }, '*');
        }
      } else if (e.data.type === 'PM_HOVER_BY_UID') {
        var hUid = e.data.uid;
        if (!hUid) {
          window.parent.postMessage({ type: 'PM_HOVER_ELEMENT', payload: null }, '*');
        } else {
          var hEl = document.querySelector('[data-pm-uid="' + hUid + '"]');
          if (hEl) {
            var hr = hEl.getBoundingClientRect();
            window.parent.postMessage({
              type: 'PM_HOVER_ELEMENT',
              payload: {
                uid: hUid,
                tagName: hEl.tagName.toLowerCase(),
                className: typeof hEl.className === 'string' ? hEl.className : '',
                rect: {
                  top: hr.top,
                  left: hr.left,
                  width: hr.width,
                  height: hr.height,
                }
              }
            }, '*');
          }
        }
      } else if (e.data.type === 'PM_RESET_POSITION') {
        var targetToReset = lastSelected;
        if (!targetToReset && e.data.uid) {
          targetToReset = document.querySelector('[data-pm-uid="' + e.data.uid + '"]');
        }
        if (targetToReset) {
          targetToReset.style.removeProperty('top');
          targetToReset.style.removeProperty('left');
          targetToReset.style.removeProperty('right');
          targetToReset.style.removeProperty('bottom');
          var curPos = targetToReset.style.position;
          if (curPos === 'relative' || curPos === 'absolute') {
            targetToReset.style.removeProperty('position');
          }
          sendDomTree();
          var resInfo = extractElementInfo(targetToReset);
          window.parent.postMessage({
            type: 'PM_SELECT_ELEMENT',
            payload: resInfo
          }, '*');
        }
      } else if (e.data.type === 'PM_MOVE_DOM_NODE') {
        var targetToMove = lastSelected;
        if (!targetToMove && e.data.uid) {
          targetToMove = document.querySelector('[data-pm-uid="' + e.data.uid + '"]');
        }
        if (targetToMove && targetToMove.parentElement) {
          var pNode = targetToMove.parentElement;
          var oldParentUid = ensureUid(pNode);
          var oldIndex = Array.prototype.indexOf.call(pNode.childNodes, targetToMove);
          var act = e.data.action;
          if (act === 'up' && targetToMove.previousElementSibling) {
            pNode.insertBefore(targetToMove, targetToMove.previousElementSibling);
          } else if (act === 'down' && targetToMove.nextElementSibling) {
            pNode.insertBefore(targetToMove, targetToMove.nextElementSibling.nextElementSibling);
          } else if (act === 'outdent' && pNode.parentElement && pNode !== document.body) {
            // Đưa phần tử ra ngoài thẻ cha, làm anh em kế tiếp của thẻ cha
            pNode.parentElement.insertBefore(targetToMove, pNode.nextSibling);
            targetToMove.style.removeProperty('top');
            targetToMove.style.removeProperty('left');
            if (targetToMove.style.position === 'relative') targetToMove.style.removeProperty('position');
          } else if (act === 'indent' && targetToMove.previousElementSibling) {
            // Đưa phần tử vào làm con của thẻ anh em liền trước
            targetToMove.previousElementSibling.appendChild(targetToMove);
            targetToMove.style.removeProperty('top');
            targetToMove.style.removeProperty('left');
            if (targetToMove.style.position === 'relative') targetToMove.style.removeProperty('position');
          } else if (act === 'into' && e.data.targetUid) {
            // Đưa phần tử trực tiếp vào làm con của thẻ mục tiêu (Target Container)
            var destTarget = document.querySelector('[data-pm-uid="' + e.data.targetUid + '"]');
            if (destTarget && destTarget !== targetToMove && !targetToMove.contains(destTarget)) {
              destTarget.appendChild(targetToMove);
              targetToMove.style.removeProperty('top');
              targetToMove.style.removeProperty('left');
              if (targetToMove.style.position === 'relative') targetToMove.style.removeProperty('position');
            }
          }
          sendDomTree();
          var movedInfo = extractElementInfo(targetToMove);
          window.parent.postMessage({
            type: 'PM_SELECT_ELEMENT',
            payload: movedInfo
          }, '*');

          var finalParent = targetToMove.parentElement;
          var finalNewParentUid = finalParent ? ensureUid(finalParent) : null;
          var finalNewIndex = finalParent ? Array.prototype.indexOf.call(finalParent.childNodes, targetToMove) : -1;
          window.parent.postMessage({
            type: 'PM_REPARENT_NOTIFY',
            message: 'Đã cập nhật phân cấp phần tử <' + targetToMove.tagName.toLowerCase() + '>!',
            uid: ensureUid(targetToMove),
            tagName: targetToMove.tagName,
            oldParentUid: oldParentUid,
            oldIndex: oldIndex,
            newParentUid: finalNewParentUid,
            newIndex: finalNewIndex,
            elementInfo: describeNodeForReparent(targetToMove),
            newParentInfo: describeNodeForReparent(finalParent),
            prevSiblingInfo: describeNodeForReparent(targetToMove.previousElementSibling),
            nextSiblingInfo: describeNodeForReparent(targetToMove.nextElementSibling),
          }, '*');
        }
      } else if (e.data.type === 'PM_DRAG_OVER') {
        var dragUid = e.data.dragUid;
        var dragEl = dragUid ? document.querySelector('[data-pm-uid="' + dragUid + '"]') : null;
        if (!dragEl) return;

        var prevVis = dragEl.style.visibility;
        dragEl.style.visibility = 'hidden';
        var hovered = document.elementFromPoint(e.data.x, e.data.y);
        dragEl.style.visibility = prevVis;

        if (hovered && hovered !== dragEl && !dragEl.contains(hovered)) {
          var targetContainer = hovered;
          if (['SPAN', 'SMALL', 'B', 'I', 'STRONG', 'EM'].indexOf(targetContainer.tagName) !== -1 && targetContainer.parentElement) {
            targetContainer = targetContainer.parentElement;
          }
          var cr = targetContainer.getBoundingClientRect();
          var firstCls = (typeof targetContainer.className === 'string' && targetContainer.className.trim())
            ? targetContainer.className.trim().split(/\s+/)[0]
            : '';
          var tagLabel = targetContainer.tagName.toLowerCase() + (targetContainer.id ? '#' + targetContainer.id : (firstCls ? '.' + firstCls : ''));
          window.parent.postMessage({
            type: 'PM_DROP_TARGET_HOVER',
            payload: {
              uid: targetContainer.getAttribute('data-pm-uid') || '',
              tagName: targetContainer.tagName.toLowerCase(),
              tag: tagLabel,
              rect: {
                top: cr.top,
                left: cr.left,
                width: cr.width,
                height: cr.height
              }
            }
          }, '*');
        } else {
          window.parent.postMessage({ type: 'PM_DROP_TARGET_HOVER', payload: null }, '*');
        }
      } else if (e.data.type === 'PM_DROP_REPARENT') {
        var dragUid = e.data.uid;
        var dragEl = dragUid ? document.querySelector('[data-pm-uid="' + dragUid + '"]') : null;
        if (!dragEl) return;
        var dragStyle = window.getComputedStyle(dragEl);
        if (dragStyle.position === 'absolute' || dragStyle.position === 'fixed') return;

        var oldParent = dragEl.parentElement;
        if (!oldParent) return;
        var oldParentUid = ensureUid(oldParent);
        var oldIndex = Array.prototype.indexOf.call(oldParent.childNodes, dragEl);
        var prevVis = dragEl.style.visibility;
        dragEl.style.visibility = 'hidden';
        var dropTarget = document.elementFromPoint(e.data.x, e.data.y);
        dragEl.style.visibility = prevVis;

        var reparented = false;
        var newParentTag = '';

        if (dropTarget && dropTarget !== dragEl && !dragEl.contains(dropTarget)) {
          if (dropTarget !== oldParent) {
            var isLeaf = ['H1','H2','H3','H4','H5','H6','P','BUTTON','A','IMG','INPUT'].indexOf(dropTarget.tagName) !== -1;
            if (isLeaf && dropTarget.parentElement && dropTarget.parentElement !== dragEl) {
              var r = dropTarget.getBoundingClientRect();
              var isAfter = e.data.y > (r.top + r.height / 2);
              if (isAfter) {
                dropTarget.parentElement.insertBefore(dragEl, dropTarget.nextSibling);
              } else {
                dropTarget.parentElement.insertBefore(dragEl, dropTarget);
              }
              reparented = true;
              newParentTag = dropTarget.parentElement.tagName.toLowerCase();
            } else {
              dropTarget.appendChild(dragEl);
              reparented = true;
              newParentTag = dropTarget.tagName.toLowerCase();
            }
          } else {
            // Drop trong cùng thẻ cha: kiểm tra đổi thứ tự anh em (reorder)
            var siblings = Array.prototype.slice.call(oldParent.children);
            for (var si = 0; si < siblings.length; si++) {
              var sib = siblings[si];
              if (sib === dragEl) continue;
              var sr = sib.getBoundingClientRect();
              if (e.data.y >= sr.top && e.data.y <= sr.bottom && e.data.x >= sr.left && e.data.x <= sr.right) {
                if (e.data.y > (sr.top + sr.height / 2)) {
                  oldParent.insertBefore(dragEl, sib.nextSibling);
                } else {
                  oldParent.insertBefore(dragEl, sib);
                }
                reparented = true;
                newParentTag = oldParent.tagName.toLowerCase();
                break;
              }
            }
          }
        }

        if (reparented) {
          dragEl.style.removeProperty('top');
          dragEl.style.removeProperty('left');
          dragEl.style.removeProperty('right');
          dragEl.style.removeProperty('bottom');
          if (dragEl.style.position === 'relative') {
            dragEl.style.removeProperty('position');
          }
          var checkParent = dragEl.parentElement;
          var checkParentUid = checkParent ? ensureUid(checkParent) : null;
          var checkIndex = checkParent ? Array.prototype.indexOf.call(checkParent.childNodes, dragEl) : -1;
          if (oldParentUid === checkParentUid && oldIndex === checkIndex) {
            reparented = false;
          }
        }

        sendDomTree();
        var finalInfo = extractElementInfo(dragEl);
        lastSelected = dragEl;
        window.parent.postMessage({
          type: 'PM_SELECT_ELEMENT',
          payload: finalInfo
        }, '*');

        if (reparented) {
          var finalParent = dragEl.parentElement;
          var finalNewParentUid = finalParent ? ensureUid(finalParent) : null;
          var finalNewIndex = finalParent ? Array.prototype.indexOf.call(finalParent.childNodes, dragEl) : -1;
          window.parent.postMessage({
            type: 'PM_REPARENT_NOTIFY',
            message: 'Đã chuyển <' + dragEl.tagName.toLowerCase() + '> vào <' + newParentTag + '>, phân cấp phần tử đã cập nhật!',
            uid: dragUid,
            tagName: dragEl.tagName,
            oldParentUid: oldParentUid,
            oldIndex: oldIndex,
            newParentUid: finalNewParentUid,
            newIndex: finalNewIndex,
            elementInfo: describeNodeForReparent(dragEl),
            newParentInfo: describeNodeForReparent(finalParent),
            prevSiblingInfo: describeNodeForReparent(dragEl.previousElementSibling),
            nextSiblingInfo: describeNodeForReparent(dragEl.nextElementSibling),
          }, '*');
        }
      } else if (e.data.type === 'PM_TOOLBOX_INSERT') {
        var insertPayload = e.data.payload || e.data || {};
        var insertHtml = insertPayload.html || e.data.html || '';
        var insertTargetUid = insertPayload.targetUid || e.data.targetUid;
        var insertPlacement = insertPayload.placement || e.data.placement || 'after';
        var insertResult = insertHtmlNodes(
          insertHtml,
          insertTargetUid,
          insertPlacement
        );
        sendDomTree();
        if (insertResult && insertResult.uids && insertResult.uids[0]) {
          var firstNew = document.querySelector('[data-pm-uid="' + insertResult.uids[0] + '"]');
          if (firstNew) {
            lastSelected = firstNew;
            try { firstNew.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch(err) {}
            window.parent.postMessage({
              type: 'PM_SELECT_ELEMENT',
              payload: extractElementInfo(firstNew)
            }, '*');
          }
        }
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'insert',
          result: insertResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_DELETE') {
        var deleteResult = removeByUid(e.data.uid);
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'delete',
          result: deleteResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_DUPLICATE') {
        var dupEl = e.data.uid ? document.querySelector('[data-pm-uid="' + e.data.uid + '"]') : lastSelected;
        var dupResult = null;
        if (dupEl && dupEl.parentNode) {
          var clone = dupEl.cloneNode(true);
          clone.removeAttribute('data-pm-uid');
          var dupUids = uidElements(clone);
          dupEl.parentNode.insertBefore(clone, dupEl.nextSibling);
          dupResult = {
            uids: dupUids,
            parentUid: ensureUid(dupEl.parentNode),
            index: Array.prototype.indexOf.call(dupEl.parentNode.childNodes, clone),
            html: clone.outerHTML
          };
        }
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'duplicate',
          result: dupResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_WRAP') {
        var wrapEl = e.data.uid ? document.querySelector('[data-pm-uid="' + e.data.uid + '"]') : lastSelected;
        var wrapResult = null;
        if (wrapEl && wrapEl.parentNode && wrapEl !== document.body && wrapEl !== document.documentElement) {
          var rawWTag = String(e.data.tagName || 'div').trim().toLowerCase();
          var safeWTag = /^[a-z][a-z0-9-]*$/.test(rawWTag) ? rawWTag : 'div';
          var wrapper = document.createElement(safeWTag);
          if (e.data.wrapperUid) wrapper.setAttribute('data-pm-uid', String(e.data.wrapperUid));
          var wUid = ensureUid(wrapper);
          var tUid = ensureUid(wrapEl);
          wrapEl.parentNode.insertBefore(wrapper, wrapEl);
          wrapper.appendChild(wrapEl);
          lastSelected = wrapEl;
          wrapResult = { wrapperUid: wUid, targetUid: tUid, info: extractElementInfo(wrapEl) };
        }
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'wrap',
          result: wrapResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_UNWRAP') {
        var unwrapNode = e.data.wrapperUid ? document.querySelector('[data-pm-uid="' + e.data.wrapperUid + '"]') : null;
        var unwrapResult = null;
        if (unwrapNode && unwrapNode.parentNode && unwrapNode !== document.body && unwrapNode !== document.documentElement) {
          var pNode = unwrapNode.parentNode;
          var firstChildEl = unwrapNode.firstElementChild;
          while (unwrapNode.firstChild) {
            pNode.insertBefore(unwrapNode.firstChild, unwrapNode);
          }
          pNode.removeChild(unwrapNode);
          if (firstChildEl) {
            lastSelected = firstChildEl;
            unwrapResult = { targetUid: ensureUid(firstChildEl), info: extractElementInfo(firstChildEl) };
          }
        }
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'unwrap',
          result: unwrapResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_ATTRS' || e.data.type === 'PM_TOOLBOX_DOM_ATTRS') {
        var attrInfo = applyElementAttrs(e.data.uid, e.data.attributes, e.data.text);
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'attributes',
          info: attrInfo
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_DOM_INSERT') {
        var reinsertResult = insertHtmlAtIndex(e.data.html || '', e.data.parentUid, e.data.index);
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'dom-insert',
          result: reinsertResult
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_DOM_REMOVE') {
        var removeUids = e.data.uids || [];
        for (var ri = 0; ri < removeUids.length; ri++) {
          removeByUid(removeUids[ri]);
        }
        sendDomTree();
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'dom-remove'
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_DOM_MOVE') {
        var moveUid = e.data.uid;
        var moveEl = moveUid ? document.querySelector('[data-pm-uid="' + moveUid + '"]') : null;
        var targetParentUid = e.data.parentUid;
        var targetParent = null;
        if (targetParentUid) {
          targetParent = document.querySelector('[data-pm-uid="' + targetParentUid + '"]');
          if (!targetParent && (targetParentUid === 'pm_body' || (document.body && targetParentUid === document.body.getAttribute('data-pm-uid')))) {
            targetParent = document.body;
          }
        } else {
          targetParent = document.body;
        }
        var targetIndex = typeof e.data.index === 'number' ? e.data.index : -1;
        var moveSuccess = false;
        if (moveEl && targetParent && moveEl !== targetParent && !moveEl.contains(targetParent)) {
          try {
            var siblings = Array.prototype.filter.call(targetParent.childNodes, function(n) { return n !== moveEl; });
            var targetRef = (targetIndex >= 0 && targetIndex < siblings.length) ? siblings[targetIndex] : null;
            targetParent.insertBefore(moveEl, targetRef);
            moveEl.style.removeProperty('top');
            moveEl.style.removeProperty('left');
            moveEl.style.removeProperty('right');
            moveEl.style.removeProperty('bottom');
            if (moveEl.style.position === 'relative') {
              moveEl.style.removeProperty('position');
            }
            moveSuccess = true;
            sendDomTree();
            var updatedInfo = extractElementInfo(moveEl);
            lastSelected = moveEl;
            window.parent.postMessage({
              type: 'PM_SELECT_ELEMENT',
              payload: updatedInfo
            }, '*');
          } catch (err) {
            console.error('[PM_TOOLBOX_DOM_MOVE] Error moving node:', err);
          }
        }
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'dom-move',
          result: { success: moveSuccess }
        }, '*');
      } else if (e.data.type === 'PM_TOOLBOX_GET_INFO') {
        var infoEl = e.data.uid ? document.querySelector('[data-pm-uid="' + e.data.uid + '"]') : document.body;
        window.parent.postMessage({
          type: 'PM_TOOLBOX_DOM_RESULT',
          requestId: e.data.requestId,
          action: 'info',
          info: infoEl ? extractElementInfo(infoEl) : null
        }, '*');
      } else if (e.data.type === 'PM_SET_PREVIEW_CSS') {
        try {
          var cssId = String(e.data.styleId || 'pm-canvas-project-theme');
          var cssText = String(e.data.css || '');
          if (document.head) {
            var stEl = document.getElementById(cssId);
            if (!stEl) {
              stEl = document.createElement('style');
              stEl.id = cssId;
              document.head.appendChild(stEl);
            }
            stEl.textContent = cssText;
          }
        } catch (err) {}
      } else if (e.data.type === 'PM_CLEAR_PREVIEW_CSS') {
        try {
          var clrId = String(e.data.styleId || 'pm-canvas-project-theme');
          var rmEl = document.getElementById(clrId);
          if (rmEl) rmEl.remove();
        } catch (err) {}
      } else if (e.data.type === 'PM_ENABLE_SCROLL_SYNC') {
        scrollSyncEnabled = !!e.data.enabled;
      } else if (e.data.type === 'PM_SET_SCROLL_RATIO') {
        try {
          var docEl = document.documentElement || document.body;
          if (docEl) {
            var maxY = docEl.scrollHeight - window.innerHeight;
            var maxX = docEl.scrollWidth - window.innerWidth;
            var ty = maxY > 0 ? Math.round(Number(e.data.ratioY || 0) * maxY) : 0;
            var tx = maxX > 0 ? Math.round(Number(e.data.ratioX || 0) * maxX) : 0;
            ignoreScrollSyncUntil = Date.now() + 90;
            window.scrollTo({ top: ty, left: tx, behavior: 'instant' });
          }
        } catch (err) {}
      } else if (e.data.type === 'PM_APPLY_MULTI_STYLE') {
        var styleItems = Array.isArray(e.data.items) ? e.data.items : [];
        for (var si = 0; si < styleItems.length; si++) {
          var item = styleItems[si];
          if (!item || !item.styles) continue;
          var mEl = item.uid
            ? document.querySelector('[data-pm-uid="' + item.uid + '"]')
            : (item.domPath ? document.querySelector(item.domPath) : null);
          if (!mEl) continue;
          for (var sk in item.styles) {
            var sv = item.styles[sk];
            var cssProp = sk.indexOf('--') === 0 ? sk : sk.replace(/([A-Z])/g, '-$1').toLowerCase();
            if (sv === '' || sv === null || sv === undefined) mEl.style.removeProperty(cssProp);
            else mEl.style.setProperty(cssProp, String(sv));
          }
        }
      } else if (e.data.type === 'PM_SET_CSS_VAR') {
        try {
          var cvEl = findByUidOrSelector(e.data.uid, e.data.selector);
          if (cvEl && e.data.varName) {
            if (e.data.isDelete) cvEl.style.removeProperty(String(e.data.varName));
            else cvEl.style.setProperty(String(e.data.varName), String(e.data.value || ''));
          }
        } catch (err) {}
      } else if (e.data.type === 'PM_RESTORE_PSEUDO_STATE') {
        restoreSavedPseudoState();
      } else if (e.data.type === 'PM_MPC_CONFIGURE') {
        configureMpc(e.data);
      } else if (e.data.type === 'PM_MPC_SET_POINTER_TRACK') {
        mpcState.trackPointer = !!e.data.enabled;
      } else if (e.data.type === 'PM_MPC_UPDATE_HREF') {
        try {
          var uhEl = (e.data.anchorKey && mpcMatched[e.data.anchorKey]) ? mpcMatched[e.data.anchorKey].el : null;
          if (!uhEl && e.data.elementId) uhEl = document.getElementById(String(e.data.elementId));
          if (uhEl) {
            if (e.data.href !== undefined) uhEl.setAttribute('href', String(e.data.href));
            if (e.data.dataRoute === null) uhEl.removeAttribute('data-route');
            else if (e.data.dataRoute !== undefined) uhEl.setAttribute('data-route', String(e.data.dataRoute));
          }
        } catch (err) {}
      } else if (e.data.type === 'PM_MPC_PULSE_TARGET') {
        try {
          var pEl = findMpcProtoElement(e.data);
          if (pEl) {
            var prevTr = pEl.style.transition;
            var prevOl = pEl.style.outline;
            var prevOo = pEl.style.outlineOffset;
            var prevTf = pEl.style.transform;
            pEl.style.transition = 'outline 0.2s ease, transform 0.2s ease';
            pEl.style.outline = '3px solid #a855f7';
            pEl.style.outlineOffset = '3px';
            pEl.style.transform = 'scale(1.04)';
            setTimeout(function() {
              pEl.style.outline = prevOl;
              pEl.style.outlineOffset = prevOo;
              pEl.style.transform = prevTf;
              pEl.style.transition = prevTr;
            }, 650);
          }
        } catch (err) {}
      } else if (e.data.type === 'PM_MPC_RELOAD') {
        try { window.location.reload(); } catch (err) {}
      } else if (e.data.type === 'PM_MPC_SCROLL_TOP') {
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) {}
      } else if (e.data.type === 'PM_RPC_REQ' && e.data.requestId) {
        var rpcId = e.data.requestId;
        var rpcMethod = e.data.method;
        var rpcPayload = e.data.payload || {};
        try {
          var rpcResult = handlePmRpc(rpcMethod, rpcPayload);
          window.parent.postMessage({ type: 'PM_RPC_RES', requestId: rpcId, ok: true, result: rpcResult }, '*');
        } catch (err) {
          window.parent.postMessage({
            type: 'PM_RPC_RES',
            requestId: rpcId,
            ok: false,
            error: err && err.message ? err.message : String(err)
          }, '*');
        }
      }
    });

    /* ── Cầu nối RPC & MultiPage/MultiViewport/Annotation/Pseudo-state an toàn cross-origin ── */
    var scrollSyncEnabled = false;
    var ignoreScrollSyncUntil = 0;
    var savedPseudoState = null;
    var protoHistory = [];
    var mpcState = {
      active: false,
      winId: '',
      connectMode: false,
      prototypeRunning: false,
      trackPointer: false,
      interactions: [],
      protoCleanups: [],
      scrollRaf: 0
    };
    var mpcMatched = {};

    function findByUidOrSelector(uid, selector) {
      var el = null;
      if (uid) {
        try { el = document.querySelector('[data-pm-uid="' + uid + '"]'); } catch (err) {}
      }
      if (!el && selector) {
        try { el = document.querySelector(selector); } catch (err) {}
      }
      return el;
    }

    function restoreSavedPseudoState() {
      if (!savedPseudoState) return;
      try {
        var el = findByUidOrSelector(savedPseudoState.uid, savedPseudoState.selector);
        if (el) {
          el.style.cssText = savedPseudoState.inlineCssText || '';
          try { el.blur(); } catch (err) {}
          if (!savedPseudoState.hadDisabledAttr) el.removeAttribute('disabled');
        }
      } catch (err) {}
      savedPseudoState = null;
    }

    function extractPseudoRulesForEl(el, state) {
      var extracted = {};
      if (!el || state === 'default') return extracted;
      var pseudoSel = ':' + state;
      try {
        for (var i = 0; i < document.styleSheets.length; i++) {
          var rules = null;
          try { rules = document.styleSheets[i].cssRules || document.styleSheets[i].rules; } catch (err) { continue; }
          if (!rules) continue;
          for (var j = 0; j < rules.length; j++) {
            var rule = rules[j];
            if (!rule || !rule.selectorText || !rule.style || rule.selectorText.indexOf(pseudoSel) === -1) continue;
            var subs = rule.selectorText.split(',');
            for (var s = 0; s < subs.length; s++) {
              var trimmed = subs[s].trim();
              if (trimmed.indexOf(pseudoSel) === -1) continue;
              var baseSel = trimmed.split(pseudoSel).join('').trim();
              var hit = false;
              try {
                if (!baseSel || baseSel === '*' || el.matches(baseSel)) hit = true;
              } catch (err) {
                try {
                  if (typeof CSS !== 'undefined' && CSS.escape && el.matches(CSS.escape(baseSel))) hit = true;
                } catch (err2) {}
              }
              if (hit) {
                for (var p = 0; p < rule.style.length; p++) {
                  var prop = rule.style[p];
                  var val = rule.style.getPropertyValue(prop);
                  if (val) extracted[prop] = val;
                }
              }
            }
          }
        }
      } catch (err) {}
      if (Object.keys(extracted).length === 0) {
        if (state === 'hover') extracted['filter'] = 'brightness(1.12)';
        else if (state === 'focus') { extracted['outline'] = '2px solid #6366f1'; extracted['outline-offset'] = '2px'; }
        else if (state === 'active') { extracted['transform'] = 'scale(0.97)'; extracted['filter'] = 'brightness(0.92)'; }
        else if (state === 'disabled') { extracted['opacity'] = '0.45'; extracted['cursor'] = 'not-allowed'; extracted['pointer-events'] = 'none'; }
      }
      return extracted;
    }

    function computeEnclosingHtml(nodes) {
      if (!nodes || nodes.length < 2) return '';
      var ancestor = nodes[0].parentElement;
      while (ancestor) {
        var allIn = true;
        for (var i = 0; i < nodes.length; i++) {
          if (!ancestor.contains(nodes[i])) { allIn = false; break; }
        }
        if (allIn) break;
        ancestor = ancestor.parentElement;
      }
      if (!ancestor || ancestor === document.body || ancestor === document.documentElement) return '';
      function prune(el) {
        var clone = el.cloneNode(false);
        for (var c = 0; c < el.childNodes.length; c++) {
          var child = el.childNodes[c];
          if (nodes.indexOf(child) !== -1) {
            clone.appendChild(child.cloneNode(true));
          } else if (child.nodeType === 1) {
            var inner = prune(child);
            if (inner) clone.appendChild(inner);
          }
        }
        return clone.childNodes.length > 0 ? clone : null;
      }
      var res = prune(ancestor);
      return res ? res.outerHTML : '';
    }

    function miniElInfo(el) {
      if (!el || el.nodeType !== 1) return null;
      return {
        tagName: el.tagName ? el.tagName.toLowerCase() : 'div',
        id: el.id || '',
        className: typeof el.className === 'string' ? el.className : '',
        uid: el.getAttribute('data-pm-uid') || '',
        textSnippet: (el.textContent || '').trim().slice(0, 80)
      };
    }

    function handlePmRpc(method, payload) {
      if (method === 'getDocMetrics') {
        var de = document.documentElement;
        return {
          href: window.location.href || '',
          pathname: window.location.pathname || '/',
          scrollWidth: Math.max(de ? de.scrollWidth : 0, document.body ? document.body.scrollWidth : 0, window.innerWidth || 0),
          scrollHeight: Math.max(de ? de.scrollHeight : 0, document.body ? document.body.scrollHeight : 0, window.innerHeight || 0)
        };
      }
      if (method === 'getOuterHtml') {
        return {
          href: window.location.href || '',
          outerHTML: document.documentElement ? document.documentElement.outerHTML : ''
        };
      }
      if (method === 'annotationResolvePins') {
        var pins = Array.isArray(payload.pins) ? payload.pins : [];
        var vpW = window.innerWidth || 10000;
        var vpH = window.innerHeight || 10000;
        var sx = window.scrollX || window.pageXOffset || 0;
        var sy = window.scrollY || window.pageYOffset || 0;
        var positions = {};
        for (var pi = 0; pi < pins.length; pi++) {
          var pin = pins[pi];
          var tEl = findByUidOrSelector(pin.targetUid, pin.targetSelector);
          if (tEl) {
            var r = tEl.getBoundingClientRect();
            var offX = typeof pin.elementOffsetX === 'number' ? pin.elementOffsetX : 50;
            var offY = typeof pin.elementOffsetY === 'number' ? pin.elementOffsetY : 50;
            var px = r.left + (r.width * offX) / 100;
            var py = r.top + (r.height * offY) / 100;
            var vis = r.bottom > 0 && r.top < vpH && r.right > 0 && r.left < vpW;
            positions[pin.id] = { left: px, top: py, isVisible: vis, anchored: true };
          }
        }
        return { vpWidth: vpW, vpHeight: vpH, scrollX: sx, scrollY: sy, pathname: window.location.pathname || '/', positions: positions };
      }
      if (method === 'annotationHitTest') {
        var hx = Number(payload.x || 0);
        var hy = Number(payload.y || 0);
        var hit = document.elementFromPoint(hx, hy);
        var res = {
          pathname: window.location.pathname || '/',
          scrollX: window.scrollX || window.pageXOffset || 0,
          scrollY: window.scrollY || window.pageYOffset || 0,
          targetUid: undefined,
          targetSelector: undefined,
          elementOffsetX: undefined,
          elementOffsetY: undefined
        };
        if (hit && hit !== document.body && hit !== document.documentElement) {
          var huid = hit.getAttribute('data-pm-uid');
          if (!huid) {
            huid = 'pm_' + Math.random().toString(36).slice(2, 9);
            hit.setAttribute('data-pm-uid', huid);
          }
          res.targetUid = huid;
          res.targetSelector = getUniqueSelector(hit);
          var hr = hit.getBoundingClientRect();
          if (hr.width > 0 && hr.height > 0) {
            res.elementOffsetX = Math.round((Math.max(0, Math.min(hr.width, hx - hr.left)) / hr.width) * 1000) / 10;
            res.elementOffsetY = Math.round((Math.max(0, Math.min(hr.height, hy - hr.top)) / hr.height) * 1000) / 10;
          }
        }
        return res;
      }
      if (method === 'prototypeAction') {
        var act = payload.action;
        if (act === 'resetAll') {
          while (protoHistory.length > 0) {
            var oldItem = protoHistory.pop();
            if (oldItem && oldItem.el) {
              try {
                oldItem.el.style.display = oldItem.prevDisplay;
                oldItem.el.style.visibility = oldItem.prevVisibility;
                oldItem.el.style.opacity = oldItem.prevOpacity;
                oldItem.el.className = oldItem.prevClass;
              } catch (err) {}
            }
          }
          return { ok: true, remaining: 0 };
        }
        if (act === 'restore') {
          var prev = protoHistory.pop();
          if (!prev || !prev.el) return { ok: false, empty: true };
          prev.el.style.display = prev.prevDisplay;
          prev.el.style.visibility = prev.prevVisibility;
          prev.el.style.opacity = prev.prevOpacity;
          prev.el.className = prev.prevClass;
          return { ok: true, remaining: protoHistory.length };
        }
        if (!payload.target) return { ok: false, error: 'Thiếu selector mục tiêu' };
        var pTarget = document.querySelector(String(payload.target));
        if (!pTarget) return { ok: false, error: 'Target lỗi: Không tìm thấy selector "' + payload.target + '" trên DOM' };
        protoHistory.push({
          el: pTarget,
          prevDisplay: pTarget.style.display,
          prevVisibility: pTarget.style.visibility,
          prevOpacity: pTarget.style.opacity,
          prevClass: pTarget.className
        });
        if (act === 'modal') {
          if (pTarget.classList.contains('hidden')) pTarget.classList.remove('hidden');
          pTarget.classList.add('is-open', 'active', 'show');
          if (window.getComputedStyle(pTarget).display === 'none') {
            pTarget.style.display = 'block';
          }
          return { ok: true, remaining: protoHistory.length };
        }
        if (act === 'toggle_state') {
          var cls = String(payload.stateClass || 'is-active');
          var toggled = pTarget.classList.toggle(cls);
          return { ok: true, toggled: toggled, stateClass: cls, remaining: protoHistory.length };
        }
        return { ok: false };
      }
      if (method === 'capturePartData') {
        var uids = Array.isArray(payload.uids) ? payload.uids : [];
        var enclosing = '';
        if (uids.length > 1) {
          var nodes = [];
          for (var ni = 0; ni < uids.length; ni++) {
            var nd = document.querySelector('[data-pm-uid="' + uids[ni] + '"]');
            if (nd) nodes.push(nd);
          }
          if (nodes.length === uids.length) enclosing = computeEnclosingHtml(nodes);
        }
        var singleOuterHtml = '';
        if (payload.singleUid || payload.singleSelector) {
          var sNode = findByUidOrSelector(payload.singleUid, payload.singleSelector);
          if (sNode) singleOuterHtml = sNode.outerHTML || '';
        }
        var stylesheets = [];
        var links = document.querySelectorAll('link[rel="stylesheet"]');
        for (var li = 0; li < links.length; li++) {
          if (links[li].href) stylesheets.push(links[li].href);
        }
        var inlineStyles = [];
        var styles = document.querySelectorAll('style');
        for (var sti = 0; sti < styles.length; sti++) {
          if (styles[sti].textContent) inlineStyles.push(styles[sti].textContent);
        }
        var sheetRules = [];
        for (var shi = 0; shi < document.styleSheets.length && sheetRules.length < 4000; shi++) {
          try {
            var sRules = document.styleSheets[shi].cssRules || document.styleSheets[shi].rules;
            if (!sRules) continue;
            for (var rj = 0; rj < sRules.length && sheetRules.length < 4000; rj++) {
              var sr = sRules[rj];
              if (sr && sr.selectorText && sr.cssText) {
                sheetRules.push({ selectorText: sr.selectorText, cssText: sr.cssText });
              }
            }
          } catch (err) {}
        }
        var inlineScripts = [];
        var scripts = document.querySelectorAll('script');
        for (var sci = 0; sci < scripts.length; sci++) {
          if (scripts[sci].textContent) inlineScripts.push(scripts[sci].textContent);
        }
        return { enclosingHtml: enclosing, singleOuterHtml: singleOuterHtml, stylesheets: stylesheets, inlineStyles: inlineStyles, inlineScripts: inlineScripts, sheetRules: sheetRules };
      }
      if (method === 'getDomParentMeta') {
        var gEl = payload.uid ? document.querySelector('[data-pm-uid="' + payload.uid + '"]') : null;
        if (!gEl || !gEl.parentElement) return null;
        var gParent = gEl.parentElement;
        if (!gParent.getAttribute('data-pm-uid')) {
          gParent.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
        }
        var idx = Array.prototype.indexOf.call(gParent.childNodes, gEl);
        return {
          parentUid: gParent.getAttribute('data-pm-uid') || '',
          index: idx,
          elementInfo: miniElInfo(gEl),
          parentInfo: miniElInfo(gParent),
          prevSiblingInfo: miniElInfo(gEl.previousElementSibling),
          nextSiblingInfo: miniElInfo(gEl.nextElementSibling)
        };
      }
      if (method === 'getCssVariables') {
        var vEl = findByUidOrSelector(payload.uid, payload.selector);
        if (!vEl) return [];
        var varsMap = {};
        var comp = window.getComputedStyle(vEl);
        try {
          for (var vi = 0; vi < vEl.style.length; vi++) {
            var vp = vEl.style[vi];
            if (vp && vp.indexOf('--') === 0) {
              var rawV = vEl.style.getPropertyValue(vp).trim();
              varsMap[vp] = { name: vp, value: rawV, computedValue: comp.getPropertyValue(vp).trim() || rawV, isInline: true, isInherited: false, sourceSelector: 'inline' };
            }
          }
        } catch (err) {}
        try {
          for (var ci = 0; ci < comp.length; ci++) {
            var cp = comp[ci];
            if (cp && cp.indexOf('--') === 0 && !varsMap[cp]) {
              var cv = comp.getPropertyValue(cp).trim();
              if (cv) varsMap[cp] = { name: cp, value: cv, computedValue: cv, isInline: false, isInherited: true, sourceSelector: 'inherited' };
            }
          }
        } catch (err) {}
        try {
          for (var vs = 0; vs < document.styleSheets.length; vs++) {
            var vRules = null;
            try { vRules = document.styleSheets[vs].cssRules || document.styleSheets[vs].rules; } catch (err) { continue; }
            if (!vRules) continue;
            for (var vr = 0; vr < vRules.length; vr++) {
              var rule = vRules[vr];
              if (!rule || !rule.style || !rule.selectorText) continue;
              var sel = rule.selectorText.trim();
              var isRoot = sel === ':root' || sel === 'html' || sel === 'body';
              var matched = isRoot;
              if (!matched && typeof vEl.matches === 'function') {
                try { matched = vEl.matches(sel); } catch (err) { matched = false; }
              }
              if (matched) {
                for (var rp = 0; rp < rule.style.length; rp++) {
                  var rprop = rule.style[rp];
                  if (rprop && rprop.indexOf('--') === 0) {
                    var rv = rule.style.getPropertyValue(rprop).trim();
                    var cv2 = comp.getPropertyValue(rprop).trim() || rv;
                    if (!varsMap[rprop]) {
                      varsMap[rprop] = { name: rprop, value: rv, computedValue: cv2, isInline: false, isInherited: isRoot, sourceSelector: sel };
                    } else if (!varsMap[rprop].isInline && varsMap[rprop].sourceSelector === 'inherited') {
                      varsMap[rprop].sourceSelector = sel;
                      varsMap[rprop].isInherited = isRoot;
                    }
                  }
                }
              }
            }
          }
        } catch (err) {}
        var list = Object.keys(varsMap).map(function(k) { return varsMap[k]; });
        list.sort(function(a, b) {
          if (a.isInline && !b.isInline) return -1;
          if (!a.isInline && b.isInline) return 1;
          return a.name.localeCompare(b.name);
        });
        return list;
      }
      if (method === 'getSnapRects') {
        var sEl = payload.uid ? document.querySelector('[data-pm-uid="' + payload.uid + '"]') : null;
        var siblings = [];
        var domOldParentUid = '';
        var domOldIndex = -1;
        var liveParentRect = null;
        if (sEl && sEl.parentElement) {
          var par = sEl.parentElement;
          if (!par.getAttribute('data-pm-uid')) {
            par.setAttribute('data-pm-uid', par === document.body ? 'pm_body' : ('pm_' + Math.random().toString(36).slice(2, 9)));
          }
          domOldParentUid = par.getAttribute('data-pm-uid') || '';
          domOldIndex = Array.prototype.indexOf.call(par.childNodes, sEl);
          var pr = par.getBoundingClientRect();
          liveParentRect = { top: pr.top, left: pr.left, width: pr.width, height: pr.height };
          for (var si2 = 0; si2 < par.children.length; si2++) {
            var sib = par.children[si2];
            if (sib !== sEl) {
              var sr2 = sib.getBoundingClientRect();
              if (sr2.width >= 4 && sr2.height >= 4) {
                siblings.push({
                  left: Math.round(sr2.left),
                  top: Math.round(sr2.top),
                  width: Math.round(sr2.width),
                  height: Math.round(sr2.height),
                  label: sib.tagName ? sib.tagName.toLowerCase() : 'el'
                });
              }
            }
          }
        }
        return { siblings: siblings, domOldParentUid: domOldParentUid, domOldIndex: domOldIndex, liveParentRect: liveParentRect };
      }
      if (method === 'getAlignRects') {
        var aUids = Array.isArray(payload.uids) ? payload.uids : [];
        var out = [];
        for (var ai = 0; ai < aUids.length; ai++) {
          var aEl = document.querySelector('[data-pm-uid="' + aUids[ai] + '"]');
          if (!aEl) continue;
          var ar = aEl.getBoundingClientRect();
          var ac = window.getComputedStyle(aEl);
          var isAbs = ac.position === 'absolute' || ac.position === 'fixed';
          var pEl2 = (isAbs ? aEl.offsetParent : null) || aEl.parentElement || document.body;
          var pr2 = pEl2 ? pEl2.getBoundingClientRect() : null;
          var directParent = aEl.parentElement;
          var parentContentWidth = 0;
          var parentContentBox = null;
          if (directParent) {
            var pcs = window.getComputedStyle(directParent);
            var padL = parseFloat(pcs.paddingLeft) || 0;
            var padR = parseFloat(pcs.paddingRight) || 0;
            var padT = parseFloat(pcs.paddingTop) || 0;
            var padB = parseFloat(pcs.paddingBottom) || 0;
            var borL = parseFloat(pcs.borderLeftWidth) || 0;
            var borR = parseFloat(pcs.borderRightWidth) || 0;
            var borT = parseFloat(pcs.borderTopWidth) || 0;
            var borB = parseFloat(pcs.borderBottomWidth) || 0;
            parentContentWidth = Math.max(0, directParent.clientWidth - padL - padR);
            var dpr = directParent.getBoundingClientRect();
            parentContentBox = {
              left: dpr.left + borL + padL,
              top: dpr.top + borT + padT,
              width: Math.max(0, dpr.width - borL - borR - padL - padR),
              height: Math.max(0, dpr.height - borT - borB - padT - padB)
            };
          }
          out.push({
            uid: aUids[ai],
            rect: { left: ar.left, top: ar.top, right: ar.right, bottom: ar.bottom, width: ar.width, height: ar.height },
            curLeft: parseFloat(ac.left) || 0,
            curTop: parseFloat(ac.top) || 0,
            position: ac.position,
            display: ac.display,
            flexDirection: ac.flexDirection || 'row',
            isAbsolute: isAbs,
            parentRect: pr2 ? { left: pr2.left, top: pr2.top, right: pr2.right, bottom: pr2.bottom, width: pr2.width, height: pr2.height } : null,
            parentClientWidth: pEl2 ? pEl2.clientWidth : 0,
            parentClientHeight: pEl2 ? pEl2.clientHeight : 0,
            parentContentWidth: parentContentWidth,
            parentContentBox: parentContentBox
          });
        }
        return out;
      }
      if (method === 'togglePseudoState') {
        var targetState = String(payload.state || 'default');
        restoreSavedPseudoState();
        if (targetState === 'default') return { state: 'default', pseudoStyles: {} };
        var psEl = findByUidOrSelector(payload.uid, payload.selector);
        if (!psEl) return null;
        savedPseudoState = {
          uid: payload.uid,
          selector: payload.selector,
          inlineCssText: psEl.style.cssText,
          hadDisabledAttr: psEl.hasAttribute('disabled')
        };
        var pStyles = extractPseudoRulesForEl(psEl, targetState);
        if (targetState === 'focus') {
          try { psEl.focus({ preventScroll: true }); } catch (err) {}
        } else if (targetState === 'disabled') {
          psEl.setAttribute('disabled', 'true');
        }
        for (var pk in pStyles) {
          psEl.style.setProperty(pk, pStyles[pk], 'important');
        }
        return { state: targetState, pseudoStyles: pStyles };
      }
      return null;
    }

    function normalizeMpcRoute(r) {
      if (!r) return '/';
      var clean = String(r).split('?')[0].split('#')[0].trim();
      if (!clean) return '/';
      if (clean.charAt(0) !== '/') clean = '/' + clean;
      if (clean.length > 1 && clean.charAt(clean.length - 1) === '/') clean = clean.slice(0, -1);
      return clean;
    }

    function findMpcProtoElement(spec) {
      if (!spec) return null;
      if (spec.anchorKey && mpcMatched[spec.anchorKey] && mpcMatched[spec.anchorKey].el) {
        return mpcMatched[spec.anchorKey].el;
      }
      if (spec.elementId) {
        var byId = document.getElementById(String(spec.elementId));
        if (byId) return byId;
      }
      if (spec.sourceSelector) {
        try {
          var bySel = document.querySelector(spec.sourceSelector);
          if (bySel) return bySel;
        } catch (err) {}
      }
      if (spec.sourceText) {
        var q = String(spec.sourceText).trim().toLowerCase();
        var els = document.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"], [data-route], [onclick]');
        for (var i = 0; i < els.length; i++) {
          if ((els[i].textContent || '').trim().toLowerCase() === q) return els[i];
        }
      }
      return null;
    }

    function emitMpcAnchors() {
      if (!mpcState.active || !mpcState.winId) return;
      var anchors = [];
      for (var key in mpcMatched) {
        var entry = mpcMatched[key];
        if (!entry || !entry.el || !entry.el.isConnected) continue;
        var rect = entry.el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        anchors.push({
          key: key,
          childId: entry.childId,
          rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
          source: {
            text: (entry.el.textContent || '').trim().slice(0, 30),
            tagName: entry.el.tagName ? entry.el.tagName.toLowerCase() : 'a',
            className: typeof entry.el.className === 'string' ? entry.el.className : '',
            elementId: entry.el.id || ''
          }
        });
      }
      window.parent.postMessage({
        type: 'PM_MPC_ANCHORS',
        winId: mpcState.winId,
        anchors: anchors
      }, '*');
    }

    function bindMpcProtoListeners() {
      for (var i = 0; i < mpcState.protoCleanups.length; i++) {
        try { mpcState.protoCleanups[i](); } catch (err) {}
      }
      mpcState.protoCleanups = [];
      if (!mpcState.active || !mpcState.prototypeRunning) return;
      var list = mpcState.interactions || [];
      for (var j = 0; j < list.length; j++) {
        (function(inter) {
          if (!inter || inter.trigger === 'click' || inter.trigger === 'timer') return;
          var fire = function() {
            if (!mpcState.prototypeRunning || mpcState.connectMode) return;
            window.parent.postMessage({ type: 'PM_MPC_PROTO_TRIGGER', winId: mpcState.winId, interactionId: inter.id }, '*');
          };
          if (inter.trigger === 'keypress') {
            var expectedKey = String(inter.triggerKey || 'Enter').trim().toLowerCase();
            var onKeyDown = function(e) {
              if (!mpcState.prototypeRunning || mpcState.connectMode) return;
              if (e.key && e.key.toLowerCase() === expectedKey) fire();
            };
            document.addEventListener('keydown', onKeyDown);
            mpcState.protoCleanups.push(function() { document.removeEventListener('keydown', onKeyDown); });
            return;
          }
          var el = findMpcProtoElement(inter);
          if (!el) return;
          if (inter.trigger === 'hover') {
            var lastFired = 0;
            var onEnter = function() {
              var now = Date.now();
              if (now - lastFired < 350) return;
              lastFired = now;
              fire();
            };
            el.addEventListener('mouseenter', onEnter);
            mpcState.protoCleanups.push(function() { el.removeEventListener('mouseenter', onEnter); });
            return;
          }
          if (inter.trigger === 'mouseleave') {
            el.addEventListener('mouseleave', fire);
            mpcState.protoCleanups.push(function() { el.removeEventListener('mouseleave', fire); });
            return;
          }
          if (inter.trigger === 'dblclick') {
            var onDbl = function(e) { e.preventDefault(); e.stopPropagation(); fire(); };
            el.addEventListener('dblclick', onDbl);
            mpcState.protoCleanups.push(function() { el.removeEventListener('dblclick', onDbl); });
            return;
          }
          if (inter.trigger === 'contextmenu') {
            var onCtx = function(e) { e.preventDefault(); e.stopPropagation(); fire(); };
            el.addEventListener('contextmenu', onCtx);
            mpcState.protoCleanups.push(function() { el.removeEventListener('contextmenu', onCtx); });
            return;
          }
          if (inter.trigger === 'longpress') {
            var holdTimer = null;
            var clearHold = function() { if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; } };
            var onDown = function() { clearHold(); holdTimer = setTimeout(function() { holdTimer = null; fire(); }, 500); };
            el.addEventListener('mousedown', onDown);
            el.addEventListener('mouseup', clearHold);
            el.addEventListener('mouseleave', clearHold);
            mpcState.protoCleanups.push(function() {
              clearHold();
              el.removeEventListener('mousedown', onDown);
              el.removeEventListener('mouseup', clearHold);
              el.removeEventListener('mouseleave', clearHold);
            });
            return;
          }
          if (inter.trigger === 'focus') {
            el.addEventListener('focus', fire);
            mpcState.protoCleanups.push(function() { el.removeEventListener('focus', fire); });
            return;
          }
          if (inter.trigger === 'blur') {
            el.addEventListener('blur', fire);
            mpcState.protoCleanups.push(function() { el.removeEventListener('blur', fire); });
            return;
          }
          if (typeof IntersectionObserver !== 'undefined') {
            var initRect = el.getBoundingClientRect();
            var wasVisible = initRect.top < (window.innerHeight || 0) && initRect.bottom > 0;
            var obs = new IntersectionObserver(function(entries) {
              for (var k = 0; k < entries.length; k++) {
                if (entries[k].isIntersecting) {
                  if (!wasVisible) { wasVisible = true; fire(); }
                } else {
                  wasVisible = false;
                }
              }
            }, { threshold: 0.5 });
            obs.observe(el);
            mpcState.protoCleanups.push(function() { obs.disconnect(); });
          }
        })(list[j]);
      }
    }

    function configureMpc(cfg) {
      mpcState.active = true;
      mpcState.winId = String(cfg.winId || '');
      mpcState.connectMode = !!cfg.connectMode;
      mpcState.prototypeRunning = !!cfg.prototypeRunning;
      mpcState.interactions = Array.isArray(cfg.interactions) ? cfg.interactions : [];
      var myChildren = Array.isArray(cfg.myChildren) ? cfg.myChildren : [];
      var maxPerTarget = Number(cfg.maxAnchorsPerTarget || 3);

      mpcMatched = {};
      if (myChildren.length > 0) {
        var rawCandidates = document.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"], [data-route]');
        var allCandidates = [];
        for (var ci = 0; ci < rawCandidates.length; ci++) {
          var cel = rawCandidates[ci];
          if (cel.querySelectorAll('a, button').length > 0) continue;
          var cr = cel.getBoundingClientRect();
          if (cr.width > 6 && cr.height > 6) allCandidates.push(cel);
        }
        var scores = [];
        for (var chIdx = 0; chIdx < myChildren.length; chIdx++) {
          var child = myChildren[chIdx];
          var childNorm = normalizeMpcRoute(child.route).toLowerCase();
          var childTitle = String(child.title || '').toLowerCase();
          var segs = childNorm.split('/').filter(Boolean);
          var lastSeg = segs.length > 0 ? segs[segs.length - 1] : '';
          for (var ei = 0; ei < allCandidates.length; ei++) {
            var el = allCandidates[ei];
            var href = (el.getAttribute('href') || el.getAttribute('data-route') || '').toLowerCase().trim();
            var text = (el.textContent || '').toLowerCase().trim();
            var id = (el.id || '').toLowerCase();
            var cls = (typeof el.className === 'string' ? el.className : '').toLowerCase();
            var score = 0;
            if (href && href !== '#' && href !== '/') {
              var nh = normalizeMpcRoute(href.replace(/^https?:\\/\\/[^/]+/, ''));
              if (nh === childNorm) score += 150;
              else if (lastSeg && (nh.slice(-lastSeg.length) === lastSeg || nh.indexOf(lastSeg) !== -1)) score += 110;
              else if (nh.indexOf(childNorm) !== -1 || childNorm.indexOf(nh) !== -1) score += 80;
            }
            if (text) {
              if (text === childTitle) score += 100;
              else if (text.length >= 2 && (childTitle.indexOf(text) !== -1 || text.indexOf(childTitle) !== -1)) score += 70;
              else if (lastSeg && text.indexOf(lastSeg) !== -1) score += 60;
            }
            if (lastSeg === 'create' && (text.indexOf('thêm') !== -1 || text.indexOf('tạo') !== -1 || text.indexOf('create') !== -1 || text.indexOf('new') !== -1)) score += 85;
            if (lastSeg === 'delete' && (text.indexOf('xóa') !== -1 || text.indexOf('delete') !== -1 || text.indexOf('remove') !== -1)) score += 85;
            if (lastSeg === 'edit' && (text.indexOf('sửa') !== -1 || text.indexOf('chỉnh') !== -1 || text.indexOf('edit') !== -1 || text.indexOf('update') !== -1)) score += 85;
            if (lastSeg === 'details' && (text.indexOf('chi tiết') !== -1 || text.indexOf('details') !== -1 || text.indexOf('xem') !== -1)) score += 85;
            if (lastSeg === 'checkout' && (text.indexOf('thanh toán') !== -1 || text.indexOf('checkout') !== -1 || text.indexOf('đặt hàng') !== -1)) score += 85;
            if (childNorm.indexOf('leaderboard') !== -1 && (text.indexOf('xếp hạng') !== -1 || text.indexOf('leaderboard') !== -1 || text.indexOf('rank') !== -1)) score += 85;
            if (childNorm.indexOf('lobby') !== -1 && (text.indexOf('sảnh') !== -1 || text.indexOf('chờ') !== -1 || text.indexOf('lobby') !== -1)) score += 85;
            if (childNorm.indexOf('profile') !== -1 && (text.indexOf('hồ sơ') !== -1 || text.indexOf('profile') !== -1)) score += 85;
            if ((childNorm.indexOf('login') !== -1 || childNorm.indexOf('account') !== -1) && (text.indexOf('đăng nhập') !== -1 || text.indexOf('tài khoản') !== -1 || id.indexOf('auth') !== -1 || cls.indexOf('auth') !== -1)) score += 85;
            if (id.indexOf('brand') !== -1 || cls.indexOf('brand') !== -1) score -= 100;
            if (score > 35) scores.push({ childId: child.id, el: el, score: score });
          }
        }
        scores.sort(function(a, b) { return b.score - a.score; });
        var claimed = [];
        var byChild = {};
        for (var si3 = 0; si3 < scores.length; si3++) {
          var m = scores[si3];
          if (claimed.indexOf(m.el) !== -1) continue;
          var used = byChild[m.childId] || 0;
          if (used >= maxPerTarget) continue;
          byChild[m.childId] = used + 1;
          claimed.push(m.el);
          mpcMatched[m.childId + '#' + used] = { childId: m.childId, el: m.el };
        }
      }
      emitMpcAnchors();
      bindMpcProtoListeners();
    }

    document.addEventListener('click', function(e) {
      if (!mpcState.active) return;
      if (mpcState.connectMode) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      var target = e.target && e.target.closest
        ? e.target.closest('a, button, [role="button"], input[type="button"], input[type="submit"], [data-route]')
        : null;
      if (!target) return;

      var clickInteractionId = null;
      if (mpcState.prototypeRunning) {
        for (var i = 0; i < mpcState.interactions.length; i++) {
          var inter = mpcState.interactions[i];
          if (inter.trigger !== 'click') continue;
          var pel = findMpcProtoElement(inter);
          if (pel && (pel === target || pel.contains(target) || target.contains(pel))) {
            clickInteractionId = inter.id;
            break;
          }
        }
        if (clickInteractionId) {
          e.preventDefault();
          e.stopPropagation();
          window.parent.postMessage({ type: 'PM_MPC_PROTO_TRIGGER', winId: mpcState.winId, interactionId: clickInteractionId }, '*');
          return;
        }
      }

      var rawHref = (target.getAttribute('href') || target.getAttribute('data-route') || '').trim();
      if (rawHref.charAt(0) === '#' && rawHref.length > 1) return;
      e.preventDefault();
      e.stopPropagation();

      var anchorKey = undefined;
      for (var k in mpcMatched) {
        var v = mpcMatched[k];
        if (!v || !v.el) continue;
        if (v.el === target || v.el.contains(target) || (target.tagName.toLowerCase() === 'a' && v.el.closest('a') === target)) {
          anchorKey = k;
          break;
        }
      }
      window.parent.postMessage({
        type: 'PM_MPC_CLICK',
        winId: mpcState.winId,
        rawHref: rawHref,
        text: (target.textContent || '').trim(),
        targetId: (target.id || '').trim(),
        anchorKey: anchorKey
      }, '*');
    }, true);

    document.addEventListener('pointerdown', function(e) {
      if (!mpcState.active || !mpcState.connectMode || e.button !== 0) return;
      var target = e.target && e.target.closest
        ? e.target.closest('a, button, [role="button"], input[type="button"], input[type="submit"], [data-route], [onclick]')
        : null;
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      var rect = target.getBoundingClientRect();
      var anchorKey = undefined;
      for (var k in mpcMatched) {
        var v = mpcMatched[k];
        if (v && v.el && (v.el === target || v.el.contains(target) || target.contains(v.el))) {
          anchorKey = k;
          break;
        }
      }
      window.parent.postMessage({
        type: 'PM_MPC_CONNECT_START',
        winId: mpcState.winId,
        anchorKey: anchorKey,
        relX: Math.round(rect.left + rect.width / 2),
        relY: Math.round(rect.top + rect.height / 2),
        source: {
          text: (target.textContent || '').trim().slice(0, 30),
          tagName: target.tagName.toLowerCase(),
          className: target.getAttribute('class') || '',
          elementId: target.id || ''
        }
      }, '*');
    }, true);

    function forwardMpcPointer(type, e) {
      if (!mpcState.active || !mpcState.trackPointer) return;
      window.parent.postMessage({
        type: type,
        winId: mpcState.winId,
        clientX: e.clientX,
        clientY: e.clientY,
        innerWidth: window.innerWidth || 1,
        innerHeight: window.innerHeight || 1
      }, '*');
    }
    window.addEventListener('pointermove', function(e) { forwardMpcPointer('PM_MPC_POINTER_MOVE', e); }, true);
    window.addEventListener('mousemove', function(e) { forwardMpcPointer('PM_MPC_POINTER_MOVE', e); }, true);
    window.addEventListener('pointerup', function(e) { forwardMpcPointer('PM_MPC_POINTER_UP', e); }, true);
    window.addEventListener('mouseup', function(e) { forwardMpcPointer('PM_MPC_POINTER_UP', e); }, true);

    function emitScrollAndSelectionRect() {
      var selectedRect = null;
      var selectedUid = null;
      if (lastSelected && lastSelected.isConnected) {
        var r = lastSelected.getBoundingClientRect();
        selectedUid = lastSelected.getAttribute('data-pm-uid') || null;
        selectedRect = {
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
        };
      }
      window.parent.postMessage({
        type: 'PM_SCROLL',
        scrollX: window.scrollX || window.pageXOffset || 0,
        scrollY: window.scrollY || window.pageYOffset || 0,
        selectedUid: selectedUid,
        selectedRect: selectedRect,
      }, '*');
      if (scrollSyncEnabled && Date.now() >= ignoreScrollSyncUntil) {
        var docEl2 = document.documentElement || document.body;
        if (docEl2) {
          var maxY2 = docEl2.scrollHeight - window.innerHeight;
          var maxX2 = docEl2.scrollWidth - window.innerWidth;
          window.parent.postMessage({
            type: 'PM_VIEWPORT_SCROLL',
            ratioY: maxY2 > 0 ? Math.max(0, Math.min(1, (window.scrollY || 0) / maxY2)) : 0,
            ratioX: maxX2 > 0 ? Math.max(0, Math.min(1, (window.scrollX || 0) / maxX2)) : 0
          }, '*');
        }
      }
      if (mpcState.active && !mpcState.scrollRaf) {
        mpcState.scrollRaf = requestAnimationFrame(function() {
          mpcState.scrollRaf = 0;
          emitMpcAnchors();
        });
      }
    }

    // capture: true để bắt cả sự kiện cuộn của container con (overflow: auto), không chỉ window.
    window.addEventListener('scroll', emitScrollAndSelectionRect, { passive: true, capture: true });
    window.addEventListener('resize', emitScrollAndSelectionRect, { passive: true });

    function getReadableLabel(el) {
      if (!el) return '';
      var tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'body') return 'Khung trang · ' + (document.title || 'Body');

      var text = '';
      for (var i = 0; i < el.childNodes.length; i++) {
        if (el.childNodes[i].nodeType === 3) {
          var t = (el.childNodes[i].textContent || '').trim();
          if (t) { text = t; break; }
        }
      }
      if (!text && el.children.length === 0) {
        text = (el.innerText || el.textContent || '').trim();
      }
      if (text) {
        if (text.length > 35) text = text.slice(0, 35) + '…';
        return text;
      }

      if (el.id) return '#' + el.id;
      if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');
      if (el.getAttribute('title')) return el.getAttribute('title');
      if (el.getAttribute('placeholder')) return 'Ô nhập: ' + el.getAttribute('placeholder');
      if (el.getAttribute('alt')) return 'Ảnh: ' + el.getAttribute('alt');

      if (tag === 'header') return 'Thanh điều hướng Header';
      if (tag === 'nav') return 'Menu điều hướng (nav)';
      if (tag === 'main') return 'Vùng nội dung chính (main)';
      if (tag === 'footer') return 'Chân trang Footer';
      if (tag === 'section') return 'Khối phân vùng (section)';
      if (tag === 'article') return 'Khối bài viết (article)';
      if (tag === 'aside') return 'Thanh bên (aside)';
      if (tag === 'form') return 'Biểu mẫu nhập liệu (form)';
      if (tag === 'table') return 'Bảng dữ liệu (table)';
      if (tag === 'thead') return 'Đầu bảng (thead)';
      if (tag === 'tbody') return 'Thân bảng (tbody)';
      if (tag === 'tr') return 'Hàng bảng (tr)';
      if (tag === 'th') return 'Tiêu đề cột (th)';
      if (tag === 'td') return 'Ô dữ liệu (td)';
      if (tag === 'ul' || tag === 'ol') return 'Danh sách (list)';
      if (tag === 'li') return 'Mục danh sách (item)';
      if (tag === 'button') return 'Nút bấm (button)';
      if (tag === 'input') return 'Ô nhập (' + (el.type || 'text') + ')';
      if (tag === 'img') return 'Hình ảnh (img)';
      if (/^h[1-6]$/.test(tag)) return 'Tiêu đề ' + tag.toUpperCase();
      if (tag === 'p') return 'Đoạn văn bản';
      if (tag === 'a') return 'Đường dẫn liên kết';

      if (el.className && typeof el.className === 'string') {
        var firstCls = el.className.trim().split(/\\s+/)[0];
        if (firstCls) return '.' + firstCls;
      }
      return tag;
    }

    function scanLayers(root, depth, maxDepth, result) {
      if (!root || depth > maxDepth) return;
      var skipTags = ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'BR', 'HR', 'SVG', 'PATH', 'SOURCE'];
      for (var i = 0; i < root.children.length; i++) {
        var child = root.children[i];
        if (skipTags.indexOf(child.tagName) !== -1) continue;

        var rect = child.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0 && child.children.length === 0) continue;

        if (!child.getAttribute('data-pm-uid')) {
          child.setAttribute('data-pm-uid', 'pm_' + Math.random().toString(36).slice(2, 9));
        }
        var uid = child.getAttribute('data-pm-uid');
        var tag = child.tagName.toLowerCase();
        var firstClass = (typeof child.className === 'string' && child.className.trim())
          ? child.className.trim().split(/\\s+/)[0]
          : '';
        var tagLabel = tag + (child.id ? '#' + child.id : (firstClass ? '.' + firstClass : ''));

        result.push({
          id: uid,
          uid: uid,
          label: getReadableLabel(child),
          tag: tagLabel,
          tagName: tag,
          depth: depth,
          selector: getUniqueSelector(child),
          childrenCount: child.children.length,
          rect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }
        });

        if (child.children.length > 0 && depth < 6) {
          scanLayers(child, depth + 1, maxDepth, result);
        }
      }
    }

    function sendDomTree() {
      if (!document.body) return;
      var layers = [];
      if (!document.body.getAttribute('data-pm-uid')) {
        document.body.setAttribute('data-pm-uid', 'pm_body');
      }
      var bodyRect = document.body.getBoundingClientRect();
      layers.push({
        id: 'pm_body',
        uid: 'pm_body',
        label: 'Khung trang · ' + (document.title || 'Body'),
        tag: 'body',
        tagName: 'body',
        depth: 0,
        selector: 'body',
        childrenCount: document.body.children.length,
        rect: {
          top: bodyRect.top,
          left: bodyRect.left,
          width: bodyRect.width,
          height: bodyRect.height
        }
      });
      scanLayers(document.body, 1, 6, layers);
      try {
        window.parent.postMessage({
          type: 'PM_DOM_TREE',
          payload: layers
        }, '*');
      } catch (err) {}
    }

    /* ── Hộp công cụ: nhận kéo-thả từ panel bên trái ── */

    document.addEventListener('dragover', function(e) {
      if (!hasToolboxDrag(e.dataTransfer)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
      var el = dropElementAt(e.clientX, e.clientY);
      var rect = el.getBoundingClientRect();
      var firstCls = (typeof el.className === 'string' && el.className.trim())
        ? el.className.trim().split(/\s+/)[0]
        : '';
      window.parent.postMessage({
        type: 'PM_TOOLBOX_DROP_HOVER',
        payload: {
          uid: ensureUid(el),
          tagName: el.tagName.toLowerCase(),
          tag: el.tagName.toLowerCase() + (el.id ? '#' + el.id : (firstCls ? '.' + firstCls : '')),
          placement: computeDropPlacement(el, e.clientX, e.clientY),
          rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
        }
      }, '*');
    }, true);

    document.addEventListener('dragleave', function(e) {
      if (!hasToolboxDrag(e.dataTransfer)) return;
      if (e.relatedTarget) return;
      window.parent.postMessage({ type: 'PM_TOOLBOX_DROP_HOVER', payload: null }, '*');
    }, true);

    document.addEventListener('drop', function(e) {
      if (!hasToolboxDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      var el = dropElementAt(e.clientX, e.clientY);
      window.parent.postMessage({
        type: 'PM_TOOLBOX_DROP',
        payload: {
          targetUid: ensureUid(el),
          targetTag: el.tagName.toLowerCase(),
          placement: computeDropPlacement(el, e.clientX, e.clientY)
        }
      }, '*');
      window.parent.postMessage({ type: 'PM_TOOLBOX_DROP_HOVER', payload: null }, '*');
    }, true);

    // Chuyển tiếp phím tắt Ctrl+Z (Undo), Ctrl+Y (Redo), Ctrl+S (Save) từ iframe lên PixelMind
    window.addEventListener('keydown', function(e) {
      var isZ = e.key === 'z' || e.key === 'Z';
      var isY = e.key === 'y' || e.key === 'Y';
      var isS = e.key === 's' || e.key === 'S';
      var isD = e.key === 'd' || e.key === 'D';
      var isC = e.key === 'c' || e.key === 'C';
      var isV = e.key === 'v' || e.key === 'V';
      var isDelete = e.key === 'Delete' || e.key === 'Backspace';
      var isArrow = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      var target = e.target;
      var isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (isInput) return;
      var clipboardShortcut = (isC || isV) && window.__PM_INSPECT_ACTIVE;
      if ((e.ctrlKey || e.metaKey) && (isZ || isY || isS || isD || clipboardShortcut)) {
        e.preventDefault();
        window.parent.postMessage({
          type: 'PM_KEYBOARD_SHORTCUT',
          payload: {
            key: e.key.toLowerCase(),
            ctrlKey: e.ctrlKey || e.metaKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey
          }
        }, '*');
      } else if (isArrow && !e.ctrlKey && !e.metaKey && !e.altKey && window.__PM_INSPECT_ACTIVE && (lastSelected || multiSelected.length > 0)) {
        e.preventDefault();
        window.parent.postMessage({
          type: 'PM_KEYBOARD_SHORTCUT',
          payload: {
            key: e.key.toLowerCase(),
            ctrlKey: false,
            shiftKey: e.shiftKey,
            altKey: false
          }
        }, '*');
      } else if (isDelete && !e.ctrlKey && !e.metaKey && window.__PM_INSPECT_ACTIVE) {
        e.preventDefault();
        window.parent.postMessage({
          type: 'PM_KEYBOARD_SHORTCUT',
          payload: {
            key: e.key.toLowerCase(),
            ctrlKey: false,
            shiftKey: e.shiftKey
          }
        }, '*');
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^(v|h|r|t|c|m|f|i|escape)$/i.test(e.key)) {
        if (e.key === 'Escape' && window.__PM_INSPECT_ACTIVE && multiSelected.length > 0) {
          setMultiSelected([], false, null);
          lastSelected = null;
        }
        window.parent.postMessage({
          type: 'PM_KEYBOARD_SHORTCUT',
          payload: {
            key: e.key.toLowerCase(),
            ctrlKey: false,
            shiftKey: e.shiftKey
          }
        }, '*');
      }
    });

    function reportUrl() {
      try {
        var href = window.location.href || '';
        if (!/^https?:/i.test(href)) return;
        var path = window.location.pathname || '/';
        window.parent.postMessage({
          type: 'PM_LOCATION_CHANGE',
          payload: {
            pathname: path,
            href: href,
            search: window.location.search || '',
            title: document.title || '',
            docId: window.__PM_DOC_ID || ''
          }
        }, '*');
      } catch(e) {}
    }
    reportUrl();
    setTimeout(sendDomTree, 200);
    try {
      window.parent.postMessage({ type: 'PM_FRAME_READY', href: window.location.href }, '*');
    } catch (err) {}

    // Bắt điều hướng popstate, hashchange, load
    window.addEventListener('popstate', function() {
      reportUrl();
      setTimeout(sendDomTree, 150);
    });
    window.addEventListener('hashchange', function() {
      reportUrl();
      setTimeout(sendDomTree, 150);
    });
    window.addEventListener('load', function() {
      reportUrl();
      setTimeout(sendDomTree, 150);
    });

    // Bắt sự kiện click vào các thẻ liên kết <a> trên thanh menu/navbar
    window.addEventListener('click', function(e) {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (a && a.href && !window.__PM_INSPECT_ACTIVE) {
        setTimeout(reportUrl, 80);
        setTimeout(reportUrl, 300);
        setTimeout(sendDomTree, 350);
      }
    }, false);

    // Hook SPA pushState/replaceState
    try {
      var origPush = history.pushState;
      if (origPush) {
        history.pushState = function() {
          var res = origPush.apply(this, arguments);
          reportUrl();
          setTimeout(sendDomTree, 150);
          return res;
        };
      }
      var origReplace = history.replaceState;
      if (origReplace) {
        history.replaceState = function() {
          var res = origReplace.apply(this, arguments);
          reportUrl();
          setTimeout(sendDomTree, 150);
          return res;
        };
      }
    } catch(err) {}
  })();
  `;
}

function getAllWebFrames(frame: Electron.WebFrameMain): Electron.WebFrameMain[] {
  const result: Electron.WebFrameMain[] = [frame]
  for (const child of frame.frames) {
    result.push(...getAllWebFrames(child))
  }
  return result
}

/** Chỉ lấy các frame con hợp lệ (http/https, chưa bị huỷ) — tránh chọc vào chrome-error:// hoặc frame đã dispose. */
function getInjectableChildFrames(): Electron.WebFrameMain[] {
  if (!mainWindow || mainWindow.isDestroyed()) return []
  const mainFrame = mainWindow.webContents.mainFrame
  return getAllWebFrames(mainFrame).filter((frame) => {
    if (frame === mainFrame || frame.isDestroyed()) return false
    try {
      const frameUrl = frame.url || ''
      return frameUrl.startsWith('http://') || frameUrl.startsWith('https://')
    } catch {
      return false
    }
  })
}

function injectInspectorIntoAllFrames(enabled: boolean) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const script = getInspectorScript(enabled)
  try {
    for (const frame of getInjectableChildFrames()) {
      frame.executeJavaScript(script).catch(() => {})
    }
  } catch {
    // Frame có thể đang bận hoặc hủy
  }
}

ipcMain.handle(
  'a11y:scan',
  async (
    _e,
    { axeSource, previewUrl }: { axeSource: string; previewUrl?: string | null },
  ): Promise<A11yScanResult> => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return emptyA11yResult('no-frame', 'Cửa sổ ứng dụng chưa sẵn sàng.')
    }
    const frames = getInjectableChildFrames().map((frame) => ({
      url: frame.url,
      executeJavaScript: (code: string) => frame.executeJavaScript(code),
    }))
    return runA11yScan(frames, String(axeSource || ''), previewUrl ?? null)
  },
)

ipcMain.handle('inspect:set-mode', (_e, enabled: boolean) => {
  inspectModeActive = enabled
  injectInspectorIntoAllFrames(enabled)
  return true
})

ipcMain.handle('inspect:reset-original', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  const script = `
    window.postMessage({
      type: 'PM_RESET_ORIGINAL'
    }, '*');
  `;
  try {
    for (const frame of getInjectableChildFrames()) {
      frame.executeJavaScript(script).catch(() => {})
    }
  } catch {}
  return true
})

ipcMain.handle(
  'inspect:apply-style',
  (_e, payload: { styles?: Record<string, string>; textContent?: string }) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false
    const script = `
      window.postMessage({
        type: 'PM_APPLY_STYLE',
        payload: ${JSON.stringify(payload)}
      }, '*');
    `;
    try {
      for (const frame of getInjectableChildFrames()) {
        frame.executeJavaScript(script).catch(() => {})
      }
    } catch {}
    return true
  },
)


/* ───────────────────────── IPC: Code Sync Engine (Ghi ngược vào mã nguồn thật) ───────────────────────── */

const GENERIC_CSS_CLASSES: Record<string, true> = {
  btn: true, button: true, row: true, col: true, container: true, 'container-fluid': true, 'd-flex': true, flex: true, grid: true,
  card: true, 'card-body': true, 'card-footer': true, 'card-header': true, 'card-title': true, 'card-text': true, 'card-subtitle': true,
  'p-0': true, 'p-1': true, 'p-2': true, 'p-3': true, 'p-4': true, 'p-5': true,
  'm-0': true, 'm-1': true, 'm-2': true, 'm-3': true, 'm-4': true, 'm-5': true,
  'mt-1': true, 'mt-2': true, 'mt-3': true, 'mt-4': true, 'mt-5': true,
  'mb-1': true, 'mb-2': true, 'mb-3': true, 'mb-4': true, 'mb-5': true,
  'my-1': true, 'my-2': true, 'my-3': true, 'mx-1': true, 'mx-2': true, 'mx-3': true, 'mx-auto': true,
  'text-center': true, 'text-left': true, 'text-right': true, 'text-muted': true, 'text-dark': true, 'text-light': true, 'text-white': true,
  'w-100': true, 'h-100': true, 'w-full': true, 'h-full': true,
  active: true, show: true, fade: true, collapse: true, hidden: true, block: true, 'inline-block': true,
  relative: true, absolute: true, fixed: true, small: true, 'fs-1': true, 'fs-2': true, 'fs-3': true, 'fs-4': true, 'fs-5': true, 'fs-6': true,
  'form-control': true, 'form-label': true, 'form-select': true, 'form-check': true, 'form-check-input': true,
  'fw-bold': true, 'fw-normal': true, 'fw-semibold': true, 'fw-bolder': true,
  'shadow-sm': true, shadow: true, 'shadow-lg': true, 'shadow-none': true,
  'border-0': true, border: true, rounded: true, 'rounded-1': true, 'rounded-2': true, 'rounded-3': true, 'rounded-pill': true, 'rounded-circle': true,
}

async function scanProjectForSource(
  rootDir: string,
  textSnippet?: string,
  tagName?: string,
  className?: string,
  currentPath?: string,
  id?: string,
  selector?: string,
  domPath?: string,
  occurrenceIndex?: number
): Promise<{ filePath: string; fullPath: string; lineNumber: number; lineContent: string } | null> {
  const exts = [
    '.cshtml', '.razor',
    '.tsx', '.jsx', '.ts', '.js',
    '.vue', '.svelte',
    '.html', '.htm', '.xhtml', '.ejs', '.hbs',
    '.php',
    '.jinja', '.jinja2', '.py',
    '.dart',
    '.xaml', '.xml',
    '.css', '.scss', '.sass', '.less',
  ]
  const ignoreDirs = [
    'node_modules', '.git', 'bin', 'obj', 'dist', 'build', '.vs', '.vscode',
    '.next', '.nuxt', 'out', 'release', '.dart_tool', '__pycache__', 'venv', '.venv'
  ]

  const routeTokens = (currentPath || '')
    .toLowerCase()
    .split(/[\/\\]/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !['http:', 'https:', 'localhost'].includes(t))

  const rawClasses = (className || '').trim().split(/\s+/).filter(Boolean)
  const specificClasses = rawClasses.filter((c) => !GENERIC_CSS_CLASSES[c.toLowerCase()] && c.length > 2)
  const lowerDomPath = (domPath || '').toLowerCase()
  const domInHeader = /\bheader\b/.test(lowerDomPath) && !/\bmain\b/.test(lowerDomPath)
  const domInFooter = /\bfooter\b/.test(lowerDomPath) && !/\bmain\b/.test(lowerDomPath)
  const domInNav = /\bnav\b/.test(lowerDomPath) && !/\bmain\b/.test(lowerDomPath)
  const domInLayoutShell = domInHeader || domInFooter || domInNav
  const domInMain = /\bmain\b/.test(lowerDomPath) && (tagName || '').toLowerCase() !== 'main'

  // Nhận diện loại dự án (ASP.NET, React/Vue/Svelte, PHP...) để ưu tiên đúng tệp view thật
  // thay vì bắt nhầm tệp index.html tĩnh/shell nằm ở thư mục gốc.
  let preferredViewExts: string[] = []
  try {
    const rootEntries = await fs.readdir(rootDir)
    const lowerRoot = rootEntries.map((e) => e.toLowerCase())
    if (lowerRoot.some((e) => e.endsWith('.csproj') || e.endsWith('.sln')) || lowerRoot.includes('views') || lowerRoot.includes('pages')) {
      preferredViewExts = ['.cshtml', '.razor']
    } else if (lowerRoot.includes('artisan') || lowerRoot.includes('composer.json') || lowerRoot.includes('index.php')) {
      preferredViewExts = ['.blade.php', '.php']
    } else if (lowerRoot.includes('package.json')) {
      preferredViewExts = ['.tsx', '.jsx', '.vue', '.svelte']
    }
  } catch { }

  // Chuẩn bị ngữ cảnh thẻ mở / thẻ cha / nội dung con cho thẻ trần không có id/class (vd: <nav>, <header>, <footer>, <main>, <section>, <div>)
  const escapedTag = (tagName || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const openTagPattern = escapedTag ? new RegExp(`<${escapedTag}(?:\\s|>|$)`, 'i') : null
  const isLandmarkTag = /^(nav|header|footer|main|aside|form)$/i.test((tagName || '').trim())
  const domSegments = (domPath || '')
    .split('>')
    .map((s) => s.trim())
    .filter(Boolean)
  const parentSegment = domSegments.length >= 2 ? domSegments[domSegments.length - 2] : ''
  const parentIdMatch = parentSegment.match(/#([a-zA-Z0-9_-]+)/)
  const parentId = parentIdMatch ? parentIdMatch[1] : ''
  const parentClasses = Array.from(parentSegment.matchAll(/\.([a-zA-Z0-9_-]+)/g))
    .map((m) => m[1])
    .filter((c) => c.length > 2 && !GENERIC_CSS_CLASSES[c.toLowerCase()])
  const parentTagMatch = parentSegment.match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)
  const parentTag = parentTagMatch ? parentTagMatch[1].toLowerCase() : ''
  const parentLandmarkPattern =
    parentTag && /^(header|footer|nav|main|aside|section|form)$/i.test(parentTag)
      ? new RegExp(`<${parentTag}(?:\\s|>|$)`, 'i')
      : null
  const childTextChunks = (textSnippet || '')
    .trim()
    .split(/\s{2,}|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
  const childTextWords = (textSnippet || '')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3)
  const firstChildPhrase = childTextWords.slice(0, 2).join(' ')

  const candidates: Array<{
    filePath: string
    fullPath: string
    lineNumber: number
    lineContent: string
    score: number
  }> = []

  async function walk(dir: string): Promise<void> {
    let entries: string[] = []
    try {
      entries = await fs.readdir(dir)
    } catch {
      return
    }

    for (const entry of entries) {
      if (ignoreDirs.includes(entry)) continue
      const full = join(dir, entry)
      try {
        const stat = await fs.stat(full)
        if (stat.isDirectory()) {
          await walk(full)
        } else if (stat.isFile() && exts.some((ext) => entry.toLowerCase().endsWith(ext))) {
          const content = await fs.readFile(full, 'utf8')
          const relPath = full.replace(rootDir, '').replace(/^[\\/]/, '').replace(/\\/g, '/')
          const lowerRel = relPath.toLowerCase()

          // Bỏ qua các tệp import / directive / layout wrapper hệ thống và tệp stylesheet khi đang dò phần tử HTML/JSX
          const isStylesheet = /\.(css|scss|sass|less)$/.test(lowerRel)
          if (
            (isStylesheet && Boolean(tagName)) ||
            lowerRel.includes('_viewimports') ||
            lowerRel.includes('_viewstart') ||
            lowerRel.includes('_validationscriptspartial') ||
            lowerRel.endsWith('.bak')
          ) {
            continue
          }

          // 1. Điểm tương thích Route / Đường dẫn tệp
          const isLayoutFile =
            lowerRel.includes('_layout') ||
            lowerRel.includes('shared') ||
            lowerRel.includes('components') ||
            lowerRel.includes('layout') ||
            lowerRel.includes('header') ||
            lowerRel.includes('footer') ||
            lowerRel.includes('nav')
          const isHomeIndexFile = /(?:^|\/)(?:index|home|page)\.[a-z]+$/i.test(lowerRel)
          let routeScore = 0
          if (preferredViewExts.length > 0) {
            if (preferredViewExts.some((ext) => lowerRel.endsWith(ext))) {
              routeScore += 60
            } else if (lowerRel.endsWith('.html') || lowerRel.endsWith('.htm')) {
              routeScore -= 40
            }
          }
          if (domInLayoutShell && isLayoutFile) {
            routeScore += 110
          } else if (routeTokens.length > 0) {
            const matchesRoute = routeTokens.some((t) => lowerRel.includes(t))
            if (matchesRoute) {
              routeScore += 80
            } else if (isLayoutFile) {
              routeScore += domInMain ? -40 : 25
            } else {
              routeScore -= 40 // Trừ điểm nặng đối với view thuộc trang khác
            }
          } else if (domInMain) {
            // Phần tử nằm trong <main> ở trang chủ (/): ưu tiên tệp trang nội dung, tránh bắt nhầm _Layout
            if (isLayoutFile) {
              routeScore -= 50
            } else {
              routeScore += isHomeIndexFile ? 105 : 80
            }
          }

          const lines = content.split(/\r?\n/)
          let inStyleBlock = false
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]
            if (/<style\b/i.test(line)) inStyleBlock = true
            if (inStyleBlock) {
              if (/<\/style>/i.test(line)) inStyleBlock = false
              if (tagName && tagName.toLowerCase() !== 'style') continue
            }
            let lineScore = routeScore
            let matched = false
            let actualLineNumber = i + 1

            // 2. Khớp ID thuộc tính (độ tin cậy cao nhất)
            if (id && (line.includes(`id="${id}"`) || line.includes(`id='${id}'`) || line.includes(`id=${id}`))) {
              lineScore += 160
              matched = true
            }

            // 3. Khớp Text Snippet (chuỗi hiển thị trên phần tử)
            if (textSnippet && textSnippet.length >= 2 && line.includes(textSnippet)) {
              lineScore += 70
              matched = true

              if (tagName) {
                const tagPattern = new RegExp(`<${tagName}(\\s|>|$)`, 'i')
                if (tagPattern.test(line)) {
                  lineScore += 80
                } else {
                  for (let j = i - 1; j >= 0 && j >= i - 15; j--) {
                    if (tagPattern.test(lines[j])) {
                      actualLineNumber = j + 1
                      lineScore += 60
                      break
                    }
                  }
                }
              }
            }

            // 4. Khớp Class đặc trưng (loại trừ generic utility classes)
            if (specificClasses.length > 0) {
              let matchedSpecific = 0
              for (const sc of specificClasses) {
                if (line.includes(sc)) matchedSpecific++
              }
              if (matchedSpecific > 0) {
                lineScore += 40 + (matchedSpecific - 1) * 20
                if (openTagPattern && openTagPattern.test(line)) {
                  lineScore += 40
                }
                matched = true
              }
            }

            // 5. Nếu chỉ có generic classes, chỉ chấp nhận khi có >=2 generic classes và routeScore > 0
            if (!matched && specificClasses.length === 0 && rawClasses.length >= 2 && routeScore > 0) {
              const matchedGeneric = rawClasses.filter((gc) => line.includes(gc)).length
              if (matchedGeneric >= 2) {
                lineScore += 15
                matched = true
              }
            }

            // 6. Khớp thẻ trần / container không có id/class (vd: <nav>, <header>, <footer>, <main>, <section>, <div>)
            if (
              !matched &&
              openTagPattern &&
              !/\.(css|scss|sass|less)$/.test(lowerRel) &&
              openTagPattern.test(line)
            ) {
              const lookahead = lines.slice(i, Math.min(lines.length, i + 12)).join(' ')
              const lookbehind = lines.slice(Math.max(0, i - 12), i).join('\n')
              let containerBoost = 0

              if (firstChildPhrase.length >= 3 && lookahead.includes(firstChildPhrase)) {
                containerBoost += 65
              } else if (childTextChunks.some((chunk) => lookahead.includes(chunk))) {
                containerBoost += 55
              }

              if (parentId && (lookbehind.includes(`id="${parentId}"`) || lookbehind.includes(`id='${parentId}'`))) {
                containerBoost += 65
              } else if (parentClasses.length > 0 && parentClasses.some((pc) => lookbehind.includes(pc))) {
                containerBoost += 55
              } else if (parentLandmarkPattern && parentLandmarkPattern.test(lookbehind)) {
                containerBoost += 40
              }

              if (containerBoost === 0 && isLandmarkTag && routeScore >= 0) {
                containerBoost += 45
              }

              if (containerBoost > 0) {
                lineScore += containerBoost
                matched = true
              }
            }

            if (matched && domInLayoutShell) {
              const ctxWindow = lines.slice(Math.max(0, actualLineNumber - 25), actualLineNumber).join('\n').toLowerCase()
              if (domInHeader && /<header\b/.test(ctxWindow)) lineScore += 90
              else if (domInFooter && /<footer\b/.test(ctxWindow)) lineScore += 90
              else if (domInNav && /<nav\b/.test(ctxWindow)) lineScore += 90
            }

            if (matched && lineScore >= 40) {
              candidates.push({
                filePath: relPath,
                fullPath: full,
                lineNumber: actualLineNumber,
                lineContent: lines[actualLineNumber - 1].trim(),
                score: lineScore,
              })
            }
          }
        }
      } catch {
        // Bỏ qua lỗi đọc file
      }
    }
  }

  await walk(rootDir)
  if (candidates.length === 0) return null
  const best = pickCandidateByOccurrence(candidates, occurrenceIndex, selector)
  return best && best.score >= 40 ? best : null
}

ipcMain.handle(
  'inspect:locate-source',
  async (e, { projectPath, textSnippet, tagName, className, currentPath, id, selector, domPath, occurrenceIndex }) => {
    assertTrustedIpcSender(e)
    if (!projectPath) return null
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    return await scanProjectForSource(safeProjectPath, textSnippet, tagName, className, currentPath, id, selector, domPath, occurrenceIndex)
  }
)

ipcMain.handle(
  'inspect:locate-related-sources',
  async (e, { projectPath, textSnippet, tagName, className, currentPath, id, selector, domPath, outerHTML, occurrenceIndex }) => {
    assertTrustedIpcSender(e)
    if (!projectPath) return []
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    const primary = await scanProjectForSource(
      safeProjectPath,
      textSnippet,
      tagName,
      className,
      currentPath,
      id,
      selector,
      domPath,
      occurrenceIndex
    )
    return await findRelatedSources(
      safeProjectPath,
      { textSnippet, tagName, className, currentPath, id, selector, domPath, outerHTML, occurrenceIndex },
      primary
    )
  }
)

/* ───────────────────────── IPC: Chia sẻ Web (Chỉ xem & Ghi chú) ───────────────────────── */

ipcMain.handle('share:start', async (e, payload) => {
  assertTrustedIpcSender(e)
  if (payload?.projectPath) {
    await assertOpenedProjectDir(payload.projectPath)
  }
  return await startShareServer(payload || {})
})

ipcMain.handle('share:stop', async (e) => {
  assertTrustedIpcSender(e)
  return await stopShareServer()
})

ipcMain.handle('share:start-tunnel', async (e) => {
  assertTrustedIpcSender(e)
  return await startShareTunnel()
})

ipcMain.handle('share:sync-comments', async (e, payload) => {
  assertTrustedIpcSender(e)
  if (payload?.projectPath) {
    await assertOpenedProjectDir(payload.projectPath)
  }
  return await syncShareComments(payload || {})
})

/* ───────────────────────── IPC: Toolbox (Hộp công cụ) ───────────────────────── */

ipcMain.handle('toolbox:mutate', async (e, payload: ToolboxMutationPayload) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(payload?.projectPath)
    return await runToolboxMutation({ ...payload, projectPath: safeProjectPath })
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
})

ipcMain.handle('toolbox:write-file', async (e, payload: ToolboxWritePayload) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(payload?.projectPath)
    const safeFullPath = await assertPathInsideRoots(payload.fullPath, [safeProjectPath], { allowRoot: false })
    return await writeToolboxFile({ ...payload, projectPath: safeProjectPath, fullPath: safeFullPath })
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
})

ipcMain.handle('toolbox:scan', async (e, projectPath: string) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    return await scanProjectToolbox(safeProjectPath)
  } catch (error) {
    return {
      success: false,
      error: (error as Error).message,
      framework: 'unknown',
      components: [],
      classes: [],
      assets: [],
      routes: [],
    }
  }
})

ipcMain.handle('toolbox:parts-list', async (e, projectPath?: string) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = projectPath ? await assertOpenedProjectDir(projectPath) : undefined
  return await listCustomParts(app.getPath('userData'), safeProjectPath)
})

ipcMain.handle('toolbox:parts-save', async (e, input: CustomPartInput) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = input?.projectPath ? await assertOpenedProjectDir(input.projectPath) : undefined
  return await saveCustomPart(app.getPath('userData'), { ...input, projectPath: safeProjectPath })
})

ipcMain.handle('toolbox:parts-delete', async (e, id: string, projectPath?: string) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = projectPath ? await assertOpenedProjectDir(projectPath) : undefined
  return await deleteCustomPart(app.getPath('userData'), id, safeProjectPath)
})

/* ───────────────────────── IPC: Annotation Pins (D2-15) ───────────────────────── */

ipcMain.handle('annotation:list', async (e, projectPath: string) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  return await listAnnotations(safeProjectPath)
})

ipcMain.handle('annotation:add', async (e, projectPath: string, input: AnnotationInput) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    return await addAnnotation(safeProjectPath, input)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle(
  'annotation:update',
  async (
    e,
    projectPath: string,
    pinId: string,
    changes: Partial<Pick<AnnotationPin, 'content' | 'resolved' | 'color'>>
  ) => {
    try {
      assertTrustedIpcSender(e)
      const safeProjectPath = await assertOpenedProjectDir(projectPath)
      return await updateAnnotation(safeProjectPath, pinId, changes)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
)

ipcMain.handle('annotation:delete', async (e, projectPath: string, pinId: string) => {
  try {
    assertTrustedIpcSender(e)
    const safeProjectPath = await assertOpenedProjectDir(projectPath)
    return await deleteAnnotation(safeProjectPath, pinId)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

/* ───────────────────────── IPC: Prototype Interactions (D2-20) ───────────────────────── */

ipcMain.handle('prototype:list', async (e, projectPath: string) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  return await listPrototypeInteractions(safeProjectPath)
})

ipcMain.handle(
  'prototype:save',
  async (e, projectPath: string, interactions: PrototypeInteraction[]) => {
    try {
      assertTrustedIpcSender(e)
      const safeProjectPath = await assertOpenedProjectDir(projectPath)
      return await savePrototypeInteractions(safeProjectPath, interactions)
    } catch (error) {
      return { ok: false, count: 0, error: error instanceof Error ? error.message : String(error) }
    }
  }
)

/* ───────────────────────── IPC: Mock API ───────────────────────── */

ipcMain.handle('mock:load', async (e, projectPath: string) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  return readMockConfig(safeProjectPath)
})

ipcMain.handle('mock:save', async (e, projectPath: string, config: MockApiConfig) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  const { errors } = normalizeMockConfig(config)
  if (errors.length > 0) return { success: false, errors }
  await writeMockConfig(safeProjectPath, config)
  return { success: true }
})

ipcMain.handle('mock:start', async (e, projectPath: string, config: MockApiConfig) => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  const { config: safe, errors } = normalizeMockConfig(config)
  if (errors.length > 0) return { ...emptyMockState(), projectPath: safeProjectPath, error: errors.join(' ') }
  const state = await mockApi.start(safe, safeProjectPath)
  if (state.running) await writeMockConfig(safeProjectPath, safe).catch(() => undefined)
  return state
})

ipcMain.handle('mock:stop', async () => mockApi.stop())

ipcMain.handle('mock:state', async () => mockApi.state())

/* ───────────────────────── IPC: Triển khai / Deploy (D1-26) ───────────────────────── */

ipcMain.handle('deploy:set-token', async (_e, { provider, token }: { provider: DeployProvider; token: string }) => {
  const store = getDeployStore(provider)
  if (!store.available) {
    return {
      success: false,
      error: 'Hệ điều hành không hỗ trợ lưu mã hoá. Hãy đặt token trong biến môi trường khi chạy ứng dụng.',
    }
  }
  const trimmed = (token || '').trim()
  if (!trimmed) {
    return { success: false, error: 'Token không được để trống.' }
  }
  await store.save(trimmed)
  return { success: true }
})

ipcMain.handle('deploy:has-token', async (_e, provider: DeployProvider) => {
  const store = getDeployStore(provider)
  const val = await store.load()
  return val !== null
})

ipcMain.handle('deploy:clear-token', async (_e, provider: DeployProvider) => {
  const store = getDeployStore(provider)
  await store.save(null)
  return true
})

ipcMain.handle('deploy:state', async () => deployState)

ipcMain.handle('deploy:start', async (_e, projectId: string) => {
  if (deployState.status === 'running') {
    return { ...deployState, error: 'Đang có một lượt triển khai chạy.' }
  }
  const storeData = await readStore()
  const project = storeData.projects.find((p) => p.id === projectId)
  if (!project) {
    return { status: 'error', url: null, phase: '', error: 'Không tìm thấy dự án.' }
  }
  const settings = storeData.settings
  const provider = settings.deployProvider || 'vercel'
  const defaultCommand =
    provider === 'vercel'
      ? 'vercel deploy --prod --yes'
      : provider === 'netlify'
        ? 'netlify deploy --prod'
        : ''
  const command = (settings.deployCommand || '').trim() || defaultCommand
  if (!command) {
    return {
      status: 'error',
      url: null,
      phase: '',
      error: 'Chưa cấu hình lệnh triển khai (Cài đặt → Triển khai).',
    }
  }
  const store = getDeployStore(provider)
  const token = await store.load()
  const envName = sanitizeDeployTokenEnv(settings.deployTokenEnv, provider)
  const env: Record<string, string> = token ? { [envName]: token } : {}
  const secrets = token ? [token] : []

  deployState = { status: 'running', url: null, phase: 'Đang chạy lệnh triển khai…' }
  sendDeploy()

  try {
    const result = await runDeployCommand({
      command,
      cwd: project.path,
      env,
      secrets,
      onLog: (log) => mainWindow?.webContents.send('deploy:log', log),
    })

    if (result.ok) {
      deployState = { status: 'success', url: result.url, phase: 'Hoàn tất' }
      await patchProject(project.id, (p) => ({
        ...p,
        meta: {
          ...p.meta,
          deployUrl: result.url ?? p.meta.deployUrl,
          deployAt: Date.now(),
          deployProvider: provider,
        },
      }))
    } else {
      deployState = { status: 'error', url: null, phase: '', error: result.error }
    }
  } catch (err) {
    deployState = {
      status: 'error',
      url: null,
      phase: '',
      error: (err as Error).message || String(err),
    }
  }

  sendDeploy()
  return deployState
})

/* ───────────────────────── IPC: Supabase Auth & Cloud (D1-23, D1-24, D1-25) ───────────────────────── */

ipcMain.handle('auth:state', async () => {
  const a = await initSupabaseAuth()
  return a.state()
})

ipcMain.handle('auth:sign-in', async (_e, email: string, password: string) => {
  const a = await initSupabaseAuth()
  const res = await a.signIn(email, password)
  mainWindow?.webContents.send('auth:state', res.state)
  return res
})

ipcMain.handle('auth:sign-out', async () => {
  const a = await initSupabaseAuth()
  const state = await a.signOut()
  mainWindow?.webContents.send('auth:state', state)
  return state
})

ipcMain.handle('cloud:sync', async (_e, projectPath: string): Promise<CloudSyncReport> => {
  const empty: CloudSyncReport = { ok: false, pushed: [], pulled: [], conflicts: [], skipped: [] }
  const a = await initSupabaseAuth()
  if (!supabaseConfig) return { ...empty, error: 'Chưa cấu hình Supabase (SUPABASE_URL / SUPABASE_ANON_KEY).' }
  if (!a.accessToken()) {
    await a.refresh()
    if (!a.accessToken()) return { ...empty, error: a.state().error || 'Bạn cần đăng nhập để đồng bộ.' }
  }
  const store = await readStore()
  const workspaceId = (store.settings.cloudWorkspaceId || '').trim()
  const email = a.userEmail()
  if (!workspaceId) return { ...empty, error: 'Chưa nhập Workspace ID trong Cài đặt → Dữ liệu → Cloud.' }
  if (!email) return { ...empty, error: 'Không xác định được email phiên đăng nhập.' }

  const client = createCloudClient({
    baseUrl: supabaseConfig.url,
    anonKey: supabaseConfig.anonKey,
    accessToken: () => a.accessToken(),
    fetchImpl: fetch,
  })
  let role: CloudRole | null = null
  try {
    role = await client.role(workspaceId, email)
  } catch (error: any) {
    return { ...empty, error: `Không kiểm tra được quyền: ${error?.message || error}` }
  }
  if (!role) return { ...empty, error: 'Tài khoản này không phải thành viên của workspace.' }

  const local: Array<{ doc: CloudDoc; payload: unknown }> = [
    { doc: 'settings', payload: buildSettingsSnapshot(store.settings) },
  ]
  if (projectPath) {
    const tokensFile = join(projectPath, '.pixelmind', 'tokens.json')
    try {
      const rawTokens = JSON.parse(await fs.readFile(tokensFile, 'utf8')) as DesignTokens
      if (rawTokens && Array.isArray(rawTokens.colors)) {
        local.push({ doc: 'designTokens', payload: buildTokensSnapshot(rawTokens) })
      } else {
        local.push({ doc: 'designTokens', payload: null })
      }
    } catch {
      // Dự án mới chưa có tokens.json: truyền null để vẫn kéo được designTokens từ Cloud
      local.push({ doc: 'designTokens', payload: null })
    }
  }

  const syncFile = join(app.getPath('userData'), 'cloud-sync.json')
  const syncState = (await fs.readFile(syncFile, 'utf8').then((t) => JSON.parse(t)).catch(() => ({}))) as {
    scoped?: Record<string, string>
    docs?: Record<string, string>
  }
  const scopedMap: Record<string, string> = { ...(syncState.scoped ?? {}) }
  const settingsKey = cloudSyncStateKey(workspaceId, 'settings')
  const tokensKey = cloudSyncStateKey(workspaceId, 'designTokens', projectPath)
  const legacyDocs = !syncState.scoped && syncState.docs ? syncState.docs : {}
  const resolvedLastSynced: Record<string, string> = {}
  if (scopedMap[settingsKey] || legacyDocs.settings) {
    resolvedLastSynced.settings = scopedMap[settingsKey] ?? legacyDocs.settings
  }
  if (scopedMap[tokensKey] || legacyDocs.designTokens) {
    resolvedLastSynced.designTokens = scopedMap[tokensKey] ?? legacyDocs.designTokens
  }

  const adapter = {
    pull: (doc: CloudDoc) => client.pull(workspaceId, doc),
    push: async (doc: CloudDoc, payload: unknown) => {
      if (!canWrite(role)) throw new Error('Bạn là Viewer: chỉ được xem workspace, không được ghi dữ liệu.')
      await client.push(workspaceId, doc, payload)
    },
  }

  const hooks = {
    lastSynced: resolvedLastSynced,
    onPull: async (doc: CloudDoc, payload: unknown) => {
      if (doc === 'settings') {
        const incoming = readSettingsPayload(payload)
        if (!incoming) throw new Error('Payload Settings không hợp lệ hoặc sai phiên bản schema.')
        await updateSettings(incoming)
      } else {
        const incoming = readTokensPayload(payload)
        if (!incoming) throw new Error('Payload Design Tokens không hợp lệ hoặc sai phiên bản schema.')
        if (projectPath) {
          // Sinh CSS trước khi ghi đĩa để nếu payload có lỗi vẫn không làm hỏng tokens.json
          const cssContent = generateVariablesCss(incoming)
          const dir = join(projectPath, '.pixelmind')
          await fs.mkdir(dir, { recursive: true })
          await fs.copyFile(join(dir, 'tokens.json'), join(dir, `tokens.backup-${Date.now()}.json`)).catch(() => undefined)
          await fs.writeFile(join(dir, 'tokens.json'), JSON.stringify(incoming, null, 2), 'utf8')
          const cssDir = await findProjectCssDir(projectPath)
          await fs.mkdir(cssDir, { recursive: true })
          await fs.writeFile(join(cssDir, 'variables.css'), cssContent, 'utf8')
          if (cssDir !== projectPath) {
            await fs.writeFile(join(projectPath, 'variables.css'), cssContent, 'utf8').catch(() => undefined)
          }
        }
      }
    },
    onPush: async (doc: CloudDoc, hash: string) => {
      const key = doc === 'settings' ? settingsKey : tokensKey
      scopedMap[key] = hash
      const payloadText = JSON.stringify({ scoped: scopedMap }, null, 2)
      const tmp = `${syncFile}.${process.pid}.${Date.now()}.tmp`
      try {
        await fs.writeFile(tmp, payloadText, 'utf8')
        await fs.rename(tmp, syncFile)
      } catch {
        await fs.writeFile(syncFile, payloadText, 'utf8')
        await fs.unlink(tmp).catch(() => {})
      }
    },
    onConflict: async (doc: CloudDoc, localPayload: unknown) => {
      const dir = join(app.getPath('userData'), 'cloud-conflicts')
      await fs.mkdir(dir, { recursive: true })
      const file = join(dir, `${doc}-${Date.now()}.json`)
      await fs.writeFile(file, JSON.stringify(localPayload, null, 2), 'utf8')
      return file
    },
  }

  const result = await syncDocs(adapter, local, hooks)
  return result
})

ipcMain.handle('cloud:members', async () => {
  const a = await initSupabaseAuth()
  if (!supabaseConfig) return { success: false, error: 'Chưa cấu hình Supabase.' }
  if (!a.accessToken()) {
    await a.refresh()
    if (!a.accessToken()) return { success: false, error: a.state().error || 'Bạn cần đăng nhập.' }
  }
  const store = await readStore()
  const workspaceId = (store.settings.cloudWorkspaceId || '').trim()
  if (!workspaceId) return { success: false, error: 'Chưa nhập Workspace ID.' }
  try {
    const client = createCloudClient({
      baseUrl: supabaseConfig.url,
      anonKey: supabaseConfig.anonKey,
      accessToken: () => a.accessToken(),
      fetchImpl: fetch,
    })
    const members = await client.members(workspaceId)
    return { success: true, members }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
})

ipcMain.handle('cloud:invite', async (_e, email: string, role: CloudRole) => {
  if (!isValidCloudEmail(email)) return { success: false, error: 'Email thành viên không hợp lệ.' }
  if (!isCloudRole(role)) return { success: false, error: 'Vai trò thành viên không hợp lệ.' }
  const a = await initSupabaseAuth()
  if (!supabaseConfig) return { success: false, error: 'Chưa cấu hình Supabase.' }
  if (!a.accessToken()) {
    await a.refresh()
    if (!a.accessToken()) return { success: false, error: a.state().error || 'Bạn cần đăng nhập.' }
  }
  const store = await readStore()
  const workspaceId = (store.settings.cloudWorkspaceId || '').trim()
  if (!workspaceId) return { success: false, error: 'Chưa nhập Workspace ID.' }
  const myEmail = a.userEmail()
  if (!myEmail) return { success: false, error: 'Không xác định được email phiên đăng nhập.' }
  try {
    const client = createCloudClient({
      baseUrl: supabaseConfig.url,
      anonKey: supabaseConfig.anonKey,
      accessToken: () => a.accessToken(),
      fetchImpl: fetch,
    })
    const myRole = await client.role(workspaceId, myEmail)
    if (myRole !== 'owner') {
      return { success: false, error: 'Chỉ Owner mới được chia sẻ workspace.' }
    }
    const targetEmail = email.trim().toLowerCase()
    if (role !== 'owner') {
      const members = await client.members(workspaceId)
      const owners = members.filter((m) => m.role === 'owner')
      if (owners.length <= 1 && owners.some((m) => m.email.toLowerCase() === targetEmail)) {
        return { success: false, error: 'Không thể hạ quyền Owner cuối cùng của workspace.' }
      }
    }
    await client.invite(workspaceId, targetEmail, role)
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
})

ipcMain.handle('cloud:set-role', async (_e, email: string, role: CloudRole) => {
  if (!isValidCloudEmail(email)) return { success: false, error: 'Email thành viên không hợp lệ.' }
  if (!isCloudRole(role)) return { success: false, error: 'Vai trò thành viên không hợp lệ.' }
  const a = await initSupabaseAuth()
  if (!supabaseConfig) return { success: false, error: 'Chưa cấu hình Supabase.' }
  if (!a.accessToken()) {
    await a.refresh()
    if (!a.accessToken()) return { success: false, error: a.state().error || 'Bạn cần đăng nhập.' }
  }
  const store = await readStore()
  const workspaceId = (store.settings.cloudWorkspaceId || '').trim()
  if (!workspaceId) return { success: false, error: 'Chưa nhập Workspace ID.' }
  const myEmail = a.userEmail()
  if (!myEmail) return { success: false, error: 'Không xác định được email phiên đăng nhập.' }
  try {
    const client = createCloudClient({
      baseUrl: supabaseConfig.url,
      anonKey: supabaseConfig.anonKey,
      accessToken: () => a.accessToken(),
      fetchImpl: fetch,
    })
    const myRole = await client.role(workspaceId, myEmail)
    if (myRole !== 'owner') {
      return { success: false, error: 'Chỉ Owner mới được chia sẻ workspace.' }
    }
    const targetEmail = email.trim().toLowerCase()
    if (role !== 'owner') {
      const members = await client.members(workspaceId)
      const owners = members.filter((m) => m.role === 'owner')
      if (owners.length <= 1 && owners.some((m) => m.email.toLowerCase() === targetEmail)) {
        return { success: false, error: 'Không thể hạ quyền Owner cuối cùng của workspace.' }
      }
    }
    await client.setRole(workspaceId, targetEmail, role)
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
})

/* ───────────────────────── IPC: AI ───────────────────────── */

ipcMain.handle('ai:status', async (_e, projectPath?: string) => {
  try {
    return await getStatus(projectPath)
  } catch (error) {
    return {
      provider: 'openai',
      baseUrl: '',
      model: '',
      temperature: 0.2,
      maxTokens: 2048,
      configured: false,
      key: { present: false, source: 'none', masked: '' },
      error: (error as Error).message,
    }
  }
})

ipcMain.handle('ai:models', async (_e, projectPath?: string, bridge?: AiBridgeKind) => {
  try {
    return await listModels(projectPath, bridge)
  } catch {
    return []
  }
})

ipcMain.handle('ai:test', async (_e, projectPath?: string, bridge?: AiBridgeKind) => {
  try {
    return await testConnection(projectPath, bridge)
  } catch (error) {
    return {
      ok: false,
      message: (error as Error).message,
      latencyMs: 0,
      error: (error as Error).message,
    }
  }
})

ipcMain.handle('ai:chat:start', async (event, request: AiChatStartRequest) => {
  assertTrustedIpcSender(event)
  if (!request.projectPath) throw new Error('Thiếu thư mục dự án để chạy AI.')
  await requireOpenedProject(request.projectPath)
  return startChat(request, (chatEvent) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('ai:chat:event', chatEvent)
    }
  })
})

ipcMain.handle(
  'ai:complete',
  async (
    _e,
    payload: {
      prompt: string
      system?: string
      projectPath?: string
      bridge?: AiBridgeKind
      images?: Array<{ name: string; dataUrl: string }>
    },
  ) => completeAi(payload.prompt, payload.system, payload.projectPath, payload.images, payload.bridge),
)

ipcMain.handle('ai:cancel', async (_e, id: string) => cancelChat(id))

ipcMain.handle('ai:chats:history', async (_e, projectId: string, conversationId?: string) =>
  getChatHistory(projectId, conversationId),
)

ipcMain.handle('ai:chats:conversations', async (_e, projectId: string) =>
  getConversations(projectId),
)

ipcMain.handle('ai:chats:clear', async (_e, projectId: string) => clearChatHistory(projectId))

ipcMain.handle(
  'ai:chats:rewrite',
  async (_e, projectId: string, entries: AiChatEntry[], conversationId?: string) =>
    rewriteChatHistory(projectId, entries, conversationId),
)

ipcMain.handle('ai:chats:remove', async (_e, projectId: string, conversationId: string) =>
  removeConversation(projectId, conversationId),
)

ipcMain.handle('ai:context', async (_e, request: AiContextRequest) => {
  if (!request.projectPath) throw new Error('Thiếu thư mục dự án để đọc ngữ cảnh AI.')
  await requireOpenedProject(request.projectPath)
  return buildContextPack(request)
})

ipcMain.handle('ai:changes:list', async (_e, projectId: string) => listChanges(projectId))

ipcMain.handle('ai:changes:apply', async (event, request: AiApplyChangeRequest) => {
  assertTrustedIpcSender(event)
  await requireOpenedProject(request.projectPath)
  return applyDirectChange(request)
})

ipcMain.handle('ai:changes:undo', async (event, projectId: string, changeId: string, force = false) => {
  assertTrustedIpcSender(event)
  await requireOpenedProjectId(projectId)
  return undoChange(projectId, changeId, force)
})

ipcMain.handle('ai:changes:redo', async (event, projectId: string, changeId: string, force = false) => {
  assertTrustedIpcSender(event)
  await requireOpenedProjectId(projectId)
  return redoChange(projectId, changeId, force)
})

ipcMain.handle('ai:changes:diff-stats', async (_e, projectPath: string) => {
  return getGitDiffStats(projectPath)
})

ipcMain.handle('ai:changes:git-revert', async (event, projectPath: string, files?: string[]) => {
  assertTrustedIpcSender(event)
  await requireOpenedProject(projectPath)
  return gitRevertFiles(projectPath, files)
})

ipcMain.handle('ai:tools:list', async () => TOOL_SCHEMAS)

ipcMain.handle('ai:tools:run', async (event, request: AiToolCallRequest) => {
  assertTrustedIpcSender(event)
  return runTool(request)
})

ipcMain.handle('ai:tools:logs', async (_e, projectId?: string) => listToolLogs(projectId))

/* ── Skills (Global & Project — Antigravity Progressive Disclosure) ── */
ipcMain.handle('ai:skills:list', async (_e, projectPath?: string) => {
  const store = await readStore().catch(() => null)
  const discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
  return listSkills(projectPath, { discoverExternal })
})

ipcMain.handle('ai:skills:save', async (event, request: AiSkillSaveRequest) => {
  assertTrustedIpcSender(event)
  if (request.scope === 'project') {
    if (!request.projectPath) throw new Error('Chưa mở dự án để lưu Project Skill.')
    await requireOpenedProject(request.projectPath)
  }
  const store = await readStore().catch(() => null)
  const discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
  const list = await saveSkill(request, { discoverExternal })
  void recordAudit({
    type: 'skill',
    summary: `Lưu skill "${request.name}" (${request.scope === 'project' ? 'Dự án' : 'Toàn cục'})`,
    ok: true,
  })
  return list
})

ipcMain.handle('ai:skills:toggle', async (event, id: string, enabled: boolean, projectPath?: string) => {
  assertTrustedIpcSender(event)
  const store = await readStore().catch(() => null)
  const discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
  return toggleSkill(id, enabled, projectPath, { discoverExternal })
})

ipcMain.handle(
  'ai:skills:remove',
  async (event, scope: 'project' | 'global', name: string, projectPath?: string) => {
    assertTrustedIpcSender(event)
    if (scope === 'project') {
      if (!projectPath) throw new Error('Chưa mở dự án để xoá Project Skill.')
      await requireOpenedProject(projectPath)
    }
    const store = await readStore().catch(() => null)
    const discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
    const list = await removeSkill(scope, name, projectPath, { discoverExternal })
    void recordAudit({
      type: 'skill',
      summary: `Xoá skill "${name}" (${scope === 'project' ? 'Dự án' : 'Toàn cục'})`,
      ok: true,
    })
    return list
  },
)

ipcMain.handle(
  'ai:skills:import',
  async (event, scope: 'project' | 'global', projectPath?: string) => {
    assertTrustedIpcSender(event)
    if (scope === 'project') {
      if (!projectPath) throw new Error('Chưa mở dự án để nhập Project Skill.')
      await requireOpenedProject(projectPath)
    }
    const win = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
    const pickOpts: OpenDialogOptions = {
      title: 'Chọn tệp SKILL.md hoặc Markdown để nhập làm Skill',
      properties: ['openFile'],
      filters: [{ name: 'Markdown Skill', extensions: ['md', 'markdown', 'txt'] }],
    }
    const res = win ? await dialog.showOpenDialog(win, pickOpts) : await dialog.showOpenDialog(pickOpts)
    if (res.canceled || !res.filePaths.length) return { canceled: true }

    try {
      const pickedFile = res.filePaths[0]
      const raw = await fs.readFile(pickedFile, 'utf8')
      const base = basename(pickedFile, extname(pickedFile))
      const fallback = base.toLowerCase() === 'skill' ? basename(dirname(pickedFile)) : base
      const parsed = parseSkillMarkdown(raw, fallback)
      const safeName = normalizeSkillName(parsed.name || fallback)
      const store = await readStore().catch(() => null)
      const discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
      const skills = await saveSkill(
        {
          scope,
          projectPath,
          name: safeName,
          description: parsed.description,
          content: parsed.content,
          enabled: true,
        },
        { discoverExternal },
      )
      void recordAudit({
        type: 'skill',
        summary: `Nhập skill "${safeName}" từ tệp (${scope === 'project' ? 'Dự án' : 'Toàn cục'})`,
        ok: true,
        detail: pickedFile,
      })
      return { canceled: false, skills, importedName: safeName }
    } catch (error) {
      return { canceled: false, error: (error as Error).message }
    }
  },
)

ipcMain.handle(
  'ai:skills:open-folder',
  async (event, scope: 'project' | 'global', projectPath?: string) => {
    assertTrustedIpcSender(event)
    let dir: string
    if (scope === 'project') {
      if (!projectPath) return false
      await requireOpenedProject(projectPath)
      dir = await getProjectSkillsDir(projectPath)
    } else {
      dir = await getGlobalSkillsDir()
    }
    await fs.mkdir(dir, { recursive: true })
    await shell.openPath(dir)
    return true
  },
)

/* ── MCP Servers (Global & Project) ── */
ipcMain.handle('ai:mcp:list', async (_e, projectPath?: string) => listMcpConfig(projectPath))

ipcMain.handle(
  'ai:mcp:save',
  async (
    event,
    scope: 'global' | 'project',
    servers: AiMcpServerConfig[],
    projectPath?: string,
  ) => {
    assertTrustedIpcSender(event)
    if (scope === 'project') {
      if (!projectPath) throw new Error('Chưa mở dự án để lưu MCP dự án.')
      await requireOpenedProject(projectPath)
    }
    const res = await saveMcpConfig(scope, servers, projectPath)
    void recordAudit({
      type: 'bridge',
      summary: `Cập nhật ${servers.length} MCP server (${scope === 'project' ? 'Dự án' : 'Toàn cục'})`,
      ok: true,
    })
    return res
  },
)

/* ── Agent / Bridges & Kill-Switch ── */
ipcMain.handle('ai:kill-switch', async () => killSwitch())

ipcMain.handle('ai:bridges:getActive', async () => getActiveBridge())

ipcMain.handle('ai:bridges:setActive', async (_e, kind: AiBridgeKind) => setActiveBridge(kind))

ipcMain.handle('ai:bridges:list', async (_e, projectPath?: string) => listBridges(projectPath))

ipcMain.handle('ai:bridges:ping', async (_e, kind: AiBridgeKind, projectPath?: string) =>
  pingBridge(kind, projectPath),
)

ipcMain.handle('ai:audit:list', async (_e, projectId?: string) => listAuditLogs(projectId))

ipcMain.handle('ai:audit:clear', async (_e, projectId?: string) => clearAuditLogs(projectId))

ipcMain.handle('ai:cost:get', async (_e, projectId?: string) => getCostStats(projectId))

ipcMain.handle('ai:cost:setBudget', async (_e, projectId: string, budgetTokens: number) =>
  setTokenBudget(projectId, budgetTokens),
)

ipcMain.handle('ai:cost:reset', async (_e, projectId?: string) => resetCostStats(projectId))

ipcMain.handle('ai:cli:run', async (event, request: AiCliRunRequest) => {
  assertTrustedIpcSender(event)
  await requireOpenedProject(request.projectPath)
  return runCliAgent(request, (cliEvent) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('ai:cli:event', cliEvent)
    }
  })
})

ipcMain.handle('ai:cli:stop', async (event, id: string) => {
  assertTrustedIpcSender(event)
  return stopCliAgent(id)
})

ipcMain.handle('ai:cli:detect', async (_e, force?: boolean) => detectInstalledClis(force))

ipcMain.handle('ai:cli:models', async (_e, id: string) => listAgentModels(id))

ipcMain.handle('ai:key:save', async (event, key: string, provider?: 'openai' | 'gemini') => {
  assertTrustedIpcSender(event)
  return saveApiKey(key, provider)
})

ipcMain.handle('ai:key:clear', async (event, provider?: 'openai' | 'gemini' | 'all') => {
  assertTrustedIpcSender(event)
  return clearApiKey(provider)
})

ipcMain.handle('ai:ws:send', async (event, message: unknown) => {
  assertTrustedIpcSender(event)
  return ideWsBridge.send(message as never)
})

ipcMain.handle('ai:ws:status', async () => ideWsBridge.ping())

ipcMain.handle('ai:ws:config', async () => getIdeWsConfig())

ipcMain.handle('ai:ws:set-url', async (event, url: string) => {
  assertTrustedIpcSender(event)
  return setIdeWsUrl(url)
})

ipcMain.handle('ai:ws:connect', async (event, projectPath: string, projectId?: string) => {
  assertTrustedIpcSender(event)
  await requireOpenedProject(projectPath)
  return connectIdeWs(projectPath, projectId)
})

ipcMain.handle('ai:ws:disconnect', async (event) => {
  assertTrustedIpcSender(event)
  return disconnectIdeWs()
})

async function fileExists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/** Đọc tokens của dự án: ưu tiên .pixelmind/tokens.json, sau đó variables.css. */
async function readProjectDesignTokens(projectPath: string): Promise<DesignTokens> {
  if (!projectPath) return DEFAULT_DESIGN_TOKENS
  try {
    const metaPath = join(projectPath, '.pixelmind', 'tokens.json')
    try {
      const data = JSON.parse(await fs.readFile(metaPath, 'utf8')) as DesignTokens
      if (data && Array.isArray(data.colors)) return data
    } catch {}

    const cssDir = await findProjectCssDir(projectPath)
    const candidates = [join(cssDir, 'variables.css'), join(projectPath, 'variables.css')]
    for (const candidate of candidates) {
      try {
        const text = await fs.readFile(candidate, 'utf8')
        const parsed = parseVariablesCss(text)
        if (parsed.colors && parsed.colors.length > 0) {
          return { ...DEFAULT_DESIGN_TOKENS, ...parsed }
        }
      } catch {}
    }
  } catch {}
  return DEFAULT_DESIGN_TOKENS
}

/** Tìm thư mục gốc dự án từ đường dẫn file nguồn (nếu renderer không truyền projectPath). */
async function resolveProjectRoot(fullPath: string, explicit?: string): Promise<string | null> {
  if (explicit) return explicit
  let dir = dirname(fullPath)
  for (let i = 0; i < 12; i += 1) {
    const markers = [
      join(dir, 'package.json'),
      join(dir, '.pixelmind'),
      join(dir, 'tailwind.config.js'),
      join(dir, 'tailwind.config.cjs'),
      join(dir, 'tailwind.config.mjs'),
      join(dir, 'tailwind.config.ts'),
    ]
    for (const marker of markers) {
      if (await fileExists(marker)) return dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/** Nhận diện dự án có Tailwind không và đang dùng v3 hay v4. */
async function detectTailwindVersion(root: string | null): Promise<'v3' | 'v4' | null> {
  if (!root) return null

  let major = 0
  try {
    const pkg = JSON.parse(await fs.readFile(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const version = pkg.dependencies?.['tailwindcss'] ?? pkg.devDependencies?.['tailwindcss']
    if (version) {
      const match = version.match(/(\d+)/)
      major = match ? Number(match[1]) : 0
    }
  } catch {}

  if (major >= 4) return 'v4'
  if (major >= 3) return 'v3'

  const configFiles = [
    'tailwind.config.js',
    'tailwind.config.cjs',
    'tailwind.config.mjs',
    'tailwind.config.ts',
  ]
  for (const name of configFiles) {
    if (await fileExists(join(root, name))) return 'v3'
  }

  const cssDirs = [await findProjectCssDir(root).catch(() => root), root]
  const cssNames = ['global.css', 'globals.css', 'app.css', 'index.css', 'site.css', 'main.css', 'styles.css', 'tailwind.css']
  const contents: string[] = []
  for (const dir of cssDirs) {
    for (const name of cssNames) {
      try {
        contents.push(await fs.readFile(join(dir, name), 'utf8'))
      } catch {}
    }
  }
  const joined = contents.join('\n')
  if (/@import\s+["']tailwindcss["']|@theme\b/.test(joined)) return 'v4'
  if (/@tailwind\s+(base|components|utilities)/.test(joined)) return 'v3'
  return null
}

ipcMain.handle(
  'inspect:sync-code',
  async (
    e,
    {
      fullPath,
      oldText,
      newText,
      styles,
      tagName,
      lineNumber,
      projectPath,
      styleMode = 'auto',
    }: {
      fullPath: string
      oldText?: string
      newText?: string
      styles?: Record<string, string>
      tagName?: string
      lineNumber?: number
      projectPath?: string
      styleMode?: 'inline' | 'tailwind' | 'auto'
    }
  ) => {
    try {
      assertTrustedIpcSender(e)
      if (!fullPath) return { success: false, error: 'Không có đường dẫn tệp nguồn' }
      const safeProjectPath = projectPath ? await assertOpenedProjectDir(projectPath) : undefined
      fullPath = safeProjectPath
        ? await assertPathInsideRoots(fullPath, [safeProjectPath], { allowRoot: false })
        : await assertPathInOpenedProjects(fullPath, { allowRoot: false })
      projectPath = safeProjectPath
      let content = await fs.readFile(fullPath, 'utf8')
      const isJsx = fullPath.endsWith('.tsx') || fullPath.endsWith('.jsx')
      const lines = content.split(/\r?\n/)
      let targetLineIdx = -1

      if (typeof lineNumber === 'number' && lineNumber > 0 && lineNumber <= lines.length) {
        targetLineIdx = lineNumber - 1
      } else if (oldText) {
        targetLineIdx = lines.findIndex((l) => l.includes(oldText))
      }

      // Chuẩn hóa phổ quát cho mọi loại dự án (HTML, React JSX/TSX, Vue, Svelte, PHP, ASP.NET):
      const finalStyles: Record<string, string> = { ...(styles || {}) }

      // Quy chuẩn CSS W3C phổ quát: Nếu có tọa độ left hoặc top, bắt buộc phải có position (relative hoặc absolute)
      if ((finalStyles.left !== undefined || finalStyles.top !== undefined) && (!finalStyles.position || finalStyles.position === 'static')) {
        finalStyles.position = 'relative'
      }

      // Quy chuẩn CSS W3C phổ quát: Nếu co giãn width/height trên thẻ inline phổ thông, tự động chuyển sang inline-block
      const inlineTags = ['a', 'span', 'strong', 'em', 'b', 'i', 'label', 'small']
      if ((finalStyles.width !== undefined || finalStyles.height !== undefined) && inlineTags.includes((tagName || '').toLowerCase())) {
        if (!finalStyles.display) {
          finalStyles.display = 'inline-block'
        }
      }

      const styleEntries = Object.entries(finalStyles).filter(([_, v]) => Boolean(v))
      const tagStr = (tagName || '[a-zA-Z0-9_-]+').toLowerCase()
      const tagRegex = new RegExp(`(<${tagStr})(\\s|>|$)`, 'i')

      // 1. Tìm dòng mở thẻ <tagName
      let tagLineIdx = -1
      if (targetLineIdx !== -1) {
        if (tagRegex.test(lines[targetLineIdx])) {
          tagLineIdx = targetLineIdx
        } else {
          // Quét ngược lên trên tối đa 30 dòng để tìm thẻ mở
          for (let j = targetLineIdx - 1; j >= 0 && j >= targetLineIdx - 30; j--) {
            if (tagRegex.test(lines[j])) {
              tagLineIdx = j
              break
            }
          }
          // Nếu không thấy thì quét xuôi xuống dưới tối đa 10 dòng
          if (tagLineIdx === -1) {
            for (let j = targetLineIdx + 1; j < lines.length && j <= targetLineIdx + 10; j++) {
              if (tagRegex.test(lines[j])) {
                tagLineIdx = j
                break
              }
            }
          }
        }
      } else {
        tagLineIdx = lines.findIndex((l) => tagRegex.test(l))
      }

      // 2. Cập nhật thuộc tính vào thẻ mở.
      //    - Dự án có Tailwind: ghi className/class + giữ inline style cho phần chưa chuyển được.
      //    - Còn lại (hoặc gặp attribute động): ghi inline style như cũ.
      let modified = false
      let appliedClasses: string[] = []
      let residualStyles: Record<string, string> = {}
      let appliedMode: 'inline' | 'tailwind' = 'inline'
      let tailwindVersion: 'v3' | 'v4' | null = null

      if (styleEntries.length > 0 && tagLineIdx !== -1) {
        let line = lines[tagLineIdx]

        const mode = (styleMode || 'auto') as StyleSyncMode
        const projectRoot = await resolveProjectRoot(fullPath, projectPath)
        const detected = projectRoot ? await detectTailwindVersion(projectRoot) : null
        tailwindVersion = detected ?? null
        const allowTailwind = Boolean(projectRoot) && shouldUseTailwind(mode, detected)
        const tokens = projectRoot ? await readProjectDesignTokens(projectRoot) : { ...DEFAULT_DESIGN_TOKENS }
        const update = buildStyleUpdate({
          line,
          isJsx,
          tagName,
          styles: finalStyles,
          tokens,
          allowTailwind,
        })
        line = update.line
        appliedMode = update.mode
        appliedClasses = update.appliedClasses
        residualStyles = update.residualStyles
        modified = update.modified
        if (update.unsafe) {
          return {
            success: false,
            error: 'Phần tử dùng className/style động nên không ghi class an toàn được. Hãy sửa trực tiếp trong mã nguồn.',
          }
        }

        lines[tagLineIdx] = line
      }

      // 3. Cập nhật nội dung văn bản nếu có
      if (oldText && newText && oldText !== newText) {
        let textLineIdx = -1
        if (targetLineIdx !== -1 && lines[targetLineIdx]?.includes(oldText)) {
          textLineIdx = targetLineIdx
        } else if (tagLineIdx !== -1) {
          for (let k = tagLineIdx; k < lines.length && k <= tagLineIdx + 20; k++) {
            if (lines[k].includes(oldText)) {
              textLineIdx = k
              break
            }
          }
        } else {
          textLineIdx = lines.findIndex((l) => l.includes(oldText))
        }

        if (textLineIdx !== -1) {
          lines[textLineIdx] = lines[textLineIdx].replace(oldText, newText)
          modified = true
        }
      }

      if (modified) {
        content = lines.join('\n')
        await fs.writeFile(fullPath, content, 'utf8')
        return {
          success: true,
          updatedLine: tagLineIdx !== -1 ? lines[tagLineIdx] : undefined,
          mode: appliedMode,
          tailwindVersion: tailwindVersion ?? undefined,
          appliedClasses,
          residualStyles,
        }
      }

      if (oldText && newText && oldText !== newText && content.includes(oldText)) {
        content = content.replace(oldText, newText)
        await fs.writeFile(fullPath, content, 'utf8')
        return {
          success: true,
          mode: appliedMode,
          tailwindVersion: tailwindVersion ?? undefined,
          appliedClasses,
          residualStyles,
        }
      }

      if (tagLineIdx !== -1) {
        return {
          success: true,
          updatedLine: lines[tagLineIdx],
          mode: appliedMode,
          tailwindVersion: tailwindVersion ?? undefined,
          appliedClasses,
          residualStyles,
        }
      }

      return { success: false, error: 'Không tìm thấy phần tử tương ứng trong tệp mã nguồn' }
    } catch (err: unknown) {
      return { success: false, error: String(err) }
    }
  }
)

/* ───────────────────────── IPC: Đồng bộ logic nối trang vào mã nguồn ───────────────────────── */

interface SourceTagSpan {
  start: number
  end: number
  name: string
  attrsStart: number
  attrsEnd: number
}

const NAV_SOURCE_TAGS = [
  'a',
  'button',
  'link',
  'navlink',
  'routerlink',
  'router-link',
  'nuxt-link',
  'input',
  'li',
  'div',
  'span',
]

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function parseOpeningTagAt(content: string, start: number): SourceTagSpan | null {
  const match = /^<([A-Za-z][\w.:-]*)/.exec(content.slice(start, start + 80))
  if (!match) return null
  let i = start + match[0].length
  const attrsStart = i
  let quote: string | null = null
  let brace = 0
  while (i < content.length) {
    const ch = content[i]
    if (quote) {
      if (ch === quote && content[i - 1] !== '\\') quote = null
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      brace++
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1)
    } else if (ch === '>' && brace === 0) {
      return { start, end: i + 1, name: match[1], attrsStart, attrsEnd: i }
    }
    i++
  }
  return null
}

function collectSourceTags(content: string): SourceTagSpan[] {
  const tags: SourceTagSpan[] = []
  const re = new RegExp(`<(${NAV_SOURCE_TAGS.join('|')})\\b`, 'gi')
  let match: RegExpExecArray | null
  while ((match = re.exec(content)) !== null) {
    const span = parseOpeningTagAt(content, match.index)
    if (span) tags.push(span)
  }
  return tags
}

function pickSourceTag(
  content: string,
  tags: SourceTagSpan[],
  payload: { textSnippet?: string; tagName?: string; className?: string; id?: string },
  lineHint?: number
): SourceTagSpan | null {
  const snippet = (payload.textSnippet || '').trim().slice(0, 30)
  const classes = (payload.className || '')
    .split(/\s+/)
    .filter((c) => c.length > 2 && !GENERIC_CSS_CLASSES[c.toLowerCase()])
  const wantedTag = (payload.tagName || '').toLowerCase()

  let best: SourceTagSpan | null = null
  let bestScore = -1

  for (const tag of tags) {
    const attrs = content.slice(tag.attrsStart, tag.attrsEnd)
    const after = content.slice(tag.end, Math.min(content.length, tag.end + 600))
    const closeIdx = after.search(new RegExp(`</${escapeRegExp(tag.name)}\\b`, 'i'))
    const ownHtml = closeIdx >= 0 ? after.slice(0, closeIdx) : after.slice(0, 200)
    const ownText = ownHtml.replace(/<[^>]*>/g, '')
    let score = 0

    // Chỉ ưu tiên text nằm BÊN TRONG thẻ, tránh nhận nhầm thẻ đứng trước
    if (snippet && (attrs.includes(snippet) || ownText.includes(snippet))) score += 90
    else if (snippet && after.slice(0, 90).includes(snippet)) score += 10
    if (snippet && ownText.includes(snippet)) score += 20
    if (
      payload.id &&
      new RegExp(`\\bid\\s*=\\s*["']${escapeRegExp(payload.id)}["']`, 'i').test(attrs)
    ) {
      score += 120
    }
    for (const cls of classes) {
      if (attrs.includes(cls)) score += 40
    }
    if (wantedTag && wantedTag === tag.name.toLowerCase()) score += 30
    if (['a', 'button', 'link', 'navlink'].includes(tag.name.toLowerCase())) score += 15
    else score -= 15

    if (lineHint) {
      const line = content.slice(0, tag.start).split('\n').length
      if (Math.abs(line - lineHint) <= 30) score += 25
    }

    if (score > bestScore) {
      bestScore = score
      best = tag
    }
  }

  return bestScore >= 40 ? best : null
}

interface AttrMatch {
  fullStart: number
  fullEnd: number
  value: string
}

function findStaticAttr(attrs: string, name: string): AttrMatch | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i')
  const m = re.exec(attrs)
  if (!m) return null
  return { fullStart: m.index, fullEnd: m.index + m[0].length, value: m[2] }
}

function findBracedAttr(attrs: string, name: string): AttrMatch | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*\\{`, 'i')
  const m = re.exec(attrs)
  if (!m) return null
  let i = m.index + m[0].length
  let depth = 1
  let quote: string | null = null
  while (i < attrs.length) {
    const ch = attrs[i]
    if (quote) {
      if (ch === quote && attrs[i - 1] !== '\\') quote = null
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return {
          fullStart: m.index,
          fullEnd: i + 1,
          value: attrs.slice(m.index + m[0].length, i),
        }
      }
    }
    i++
  }
  return null
}

function setStaticAttr(attrs: string, name: string, value: string): string | null {
  const found = findStaticAttr(attrs, name)
  if (!found) return null
  return `${attrs.slice(0, found.fullStart)}${name}="${value}"${attrs.slice(found.fullEnd)}`
}

function upsertStaticAttr(attrs: string, name: string, value: string): string {
  const updated = setStaticAttr(attrs, name, value)
  if (updated !== null) return updated
  return `${attrs.trimEnd()} ${name}="${value}"`
}

function removeStaticAttr(attrs: string, name: string): string {
  const found = findStaticAttr(attrs, name)
  if (!found) return attrs
  return attrs.slice(0, found.fullStart) + attrs.slice(found.fullEnd)
}

/** Tách route kiểu ASP.NET MVC (/Home/Profile hoặc /Profile) thành controller/action/id. */
function routeToAspAction(route: string): { controller: string; action: string; id?: string } {
  const parts = routeCore(route).split('/').filter(Boolean)
  if (parts.length === 0) return { controller: 'Home', action: 'Index' }
  if (parts.length === 1) {
    const single = parts[0]
    if (single.toLowerCase() === 'home') return { controller: 'Home', action: 'Index' }
    // Với các route tầng 1 như /Lobby, /Leaderboard, /Profile, /Privacy, /Room -> controller mặc định là Home
    return { controller: 'Home', action: single }
  }
  return { controller: parts[0], action: parts[1], id: parts[2] }
}

function hasAspNavigation(attrs: string): boolean {
  return /\basp-(action|controller|area|route-[\w-]+)\s*=/i.test(attrs)
}

/** Ghi đè điều hướng ASP.NET Tag Helper (asp-controller/asp-action). */
function setAspNavigation(attrs: string, route: string): string {
  const { controller, action, id } = routeToAspAction(route)
  let result = attrs
  result = removeStaticAttr(result, 'asp-action')
  result = removeStaticAttr(result, 'asp-controller')
  result = removeStaticAttr(result, 'asp-area')
  result = removeStaticAttr(result, 'href')
  result = result.replace(/\s*asp-route-[\w-]+\s*=\s*(["'])[\s\S]*?\1/gi, '')
  result = upsertStaticAttr(result, 'asp-area', '')
  result = upsertStaticAttr(result, 'asp-controller', controller)
  result = upsertStaticAttr(result, 'asp-action', action)
  if (id) result = upsertStaticAttr(result, 'asp-route-id', id)
  return result
}

/** Xoá điều hướng ASP.NET nếu nó đang trỏ tới route cần ngắt. */
function removeAspNavigation(attrs: string, route: string): string {
  const { controller, action } = routeToAspAction(route)
  const routeParts = routeCore(route).toLowerCase().split('/').filter(Boolean)
  const targetActionName = routeParts.pop() || action.toLowerCase()

  const aspAction = findStaticAttr(attrs, 'asp-action')
  if (!aspAction) return attrs

  const currentAction = aspAction.value.trim().toLowerCase()
  const matchesAction =
    currentAction === action.toLowerCase() ||
    currentAction === targetActionName ||
    (routeParts.length > 0 && routeParts.includes(currentAction))

  if (!matchesAction) return attrs

  const aspController = findStaticAttr(attrs, 'asp-controller')
  if (aspController && controller && controller.toLowerCase() !== 'home') {
    if (aspController.value.trim().toLowerCase() !== controller.toLowerCase()) {
      return attrs
    }
  }

  let result = attrs
  result = removeStaticAttr(result, 'asp-action')
  result = removeStaticAttr(result, 'asp-controller')
  result = removeStaticAttr(result, 'asp-area')
  result = result.replace(/\s*asp-route-[\w-]+\s*=\s*(["'])[\s\S]*?\1/gi, '')
  // Không để lại href trỏ tới trang cũ
  const href = findStaticAttr(result, 'href')
  if (href) result = setStaticAttr(result, 'href', '#') ?? result
  else result = `${result.trimEnd()} href="#"`
  return result
}

function routeCore(route: string): string {
  const clean = (route || '').split(/[?#]/)[0].trim()
  return clean.length > 1 ? clean.replace(/\/+$/, '') : '/'
}

function handlerPointsTo(handler: string, route: string): boolean {
  const core = routeCore(route).toLowerCase()
  const lower = handler.toLowerCase()
  if (core === '/') return lower.includes("'/'") || lower.includes('"/"')
  const last = core.split('/').filter(Boolean).pop() || ''
  return lower.includes(core) || (last.length >= 2 && lower.includes(last))
}

function handlerHasNavigation(handler: string): boolean {
  return /navigate\s*\(|history\.(push|replace)\s*\(|location\.(href|assign|replace)|router\.(push|replace)|routerLink/i.test(
    handler
  )
}

function replaceRouteInHandler(handler: string, route: string): string | null {
  const re = /(["'`])(\/[^"'`]*|#[^"'`]*)\1/
  if (!re.test(handler)) return null
  return handler.replace(re, (_m, quote: string) => `${quote}${route}${quote}`)
}

type SourceFlavor = 'jsx' | 'html' | 'vue' | 'svelte' | 'razor'

function detectFlavor(fullPath: string): SourceFlavor {
  const lower = fullPath.toLowerCase()
  if (lower.endsWith('.cshtml') || lower.endsWith('.razor')) return 'razor'
  if (lower.endsWith('.vue')) return 'vue'
  if (lower.endsWith('.svelte')) return 'svelte'
  if (lower.endsWith('.tsx') || lower.endsWith('.jsx') || lower.endsWith('.ts') || lower.endsWith('.js')) return 'jsx'
  return 'html'
}

function addNavigation(attrs: string, tagName: string, route: string, flavor: SourceFlavor): string {
  // Dự án ASP.NET MVC/Razor (.cshtml, .razor) hoặc đã có Tag Helper asp-*
  if (flavor === 'razor' || hasAspNavigation(attrs)) {
    return setAspNavigation(attrs, route)
  }

  const lower = tagName.toLowerCase()
  const preferredAttr =
    ['link', 'navlink', 'routerlink', 'router-link', 'nuxt-link'].includes(lower)
      ? 'to'
      : lower === 'a'
        ? 'href'
        : null

  if (preferredAttr) {
    const set = setStaticAttr(attrs, preferredAttr, route)
    if (set !== null) return set
    for (const name of ['href', 'to', 'data-route']) {
      const existing = setStaticAttr(attrs, name, route)
      if (existing !== null) return existing
      const braced = findBracedAttr(attrs, name)
      if (braced) {
        return `${attrs.slice(0, braced.fullStart)}${name}="${route}"${attrs.slice(braced.fullEnd)}`
      }
    }
    return `${attrs} ${preferredAttr}="${route}"`
  }

  // Nút bấm / phần tử không có thuộc tính điều hướng: gắn handler chuyển trang
  const jsxHandler = flavor === 'jsx' || flavor === 'svelte'
  const clickAttr = flavor === 'jsx' ? 'onClick' : flavor === 'vue' ? '@click' : flavor === 'svelte' ? 'on:click' : 'onclick'

  const braced = findBracedAttr(attrs, clickAttr)
  if (braced) {
    const replaced = replaceRouteInHandler(braced.value, route)
    const nextValue =
      replaced !== null ? replaced : `${braced.value.replace(/\s*$/, '')}; window.location.href = '${route}'`
    return `${attrs.slice(0, braced.fullStart)}${clickAttr}={${nextValue}}${attrs.slice(braced.fullEnd)}`
  }

  const staticH = findStaticAttr(attrs, clickAttr)
  if (staticH) {
    const replaced = replaceRouteInHandler(staticH.value, route)
    const nextValue =
      replaced !== null ? replaced : `${staticH.value.replace(/\s*;?\s*$/, '')};window.location.href='${route}'`
    return `${attrs.slice(0, staticH.fullStart)}${clickAttr}="${nextValue}"${attrs.slice(staticH.fullEnd)}`
  }

  if (jsxHandler) {
    return `${attrs} ${clickAttr}={() => { window.location.href = '${route}' }}`
  }
  if (flavor === 'vue') {
    return `${attrs} @click="window.location.href = '${route}'"`
  }
  return `${attrs} onclick="window.location.href='${route}'"`
}

function removeNavigation(attrs: string, route: string): string {
  let result = attrs

  // Dự án ASP.NET MVC/Razor: gỡ Tag Helper đang trỏ tới trang này
  result = removeAspNavigation(result, route)

  const handlerNames = ['onClick', 'onclick', '@click', 'on:click', 'v-on:click']

  for (const name of handlerNames) {
    const braced = findBracedAttr(result, name)
    if (braced && handlerHasNavigation(braced.value) && handlerPointsTo(braced.value, route)) {
      result = result.slice(0, braced.fullStart) + result.slice(braced.fullEnd)
      continue
    }
    const staticH = findStaticAttr(result, name)
    if (staticH && handlerHasNavigation(staticH.value) && handlerPointsTo(staticH.value, route)) {
      result = result.slice(0, staticH.fullStart) + result.slice(staticH.fullEnd)
    }
  }

  for (const name of ['href', 'to', 'data-route']) {
    const found = findStaticAttr(result, name)
    if (found && routeCore(found.value).toLowerCase() === routeCore(route).toLowerCase()) {
      result = `${result.slice(0, found.fullStart)}${name}="#"${result.slice(found.fullEnd)}`
    }
  }

  // Dọn khoảng trắng thừa sau khi bỏ thuộc tính
  return result.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')
}

ipcMain.handle(
  'inspect:sync-nav',
  async (
    e,
    payload: {
      projectPath: string
      currentPath?: string
      targetRoute: string
      action: 'link' | 'unlink'
      textSnippet?: string
      tagName?: string
      className?: string
      id?: string
    }
  ) => {
    try {
      assertTrustedIpcSender(e)
      if (!payload?.projectPath || !payload.targetRoute) {
        return { success: false, error: 'Thiếu thông tin dự án hoặc trang đích' }
      }
      const safeProjectPath = await assertOpenedProjectDir(payload.projectPath)

      const loc = await scanProjectForSource(
        safeProjectPath,
        payload.textSnippet,
        payload.tagName,
        payload.className,
        payload.currentPath,
        payload.id
      )
      if (!loc) {
        return { success: false, error: 'Không tìm thấy tệp mã nguồn chứa nút bấm' }
      }
      const safeFullPath = await assertPathInsideRoots(loc.fullPath, [safeProjectPath], { allowRoot: false })
      loc.fullPath = safeFullPath

      const content = await fs.readFile(loc.fullPath, 'utf8')
      const tags = collectSourceTags(content)
      const tag = pickSourceTag(content, tags, payload, loc.lineNumber)
      if (!tag) {
        return { success: false, error: 'Không xác định được thẻ chứa nút bấm trong mã nguồn' }
      }

      const flavor = detectFlavor(loc.fullPath)
      const attrs = content.slice(tag.attrsStart, tag.attrsEnd)
      const nextAttrs =
        payload.action === 'link'
          ? addNavigation(attrs, tag.name, payload.targetRoute, flavor)
          : removeNavigation(attrs, payload.targetRoute)

      let finalAttrs = nextAttrs
      if (finalAttrs === attrs && payload.action === 'unlink') {
        // Fallback dứt điểm cho thao tác xoá dây: gỡ mọi liên kết điều hướng dù cú pháp biến thể
        let forced = removeStaticAttr(attrs, 'asp-action')
        forced = removeStaticAttr(forced, 'asp-controller')
        forced = removeStaticAttr(forced, 'asp-area')
        const href = findStaticAttr(forced, 'href')
        if (href) forced = setStaticAttr(forced, 'href', '#') ?? forced
        else forced = `${forced.trimEnd()} href="#"`
        if (forced !== attrs) {
          finalAttrs = forced
        }
      }

      if (finalAttrs === attrs) {
        return {
          success: false,
          error:
            payload.action === 'link'
              ? 'Nút bấm đã trỏ tới trang này rồi'
              : 'Không tìm thấy logic nối trang tương ứng trong mã nguồn',
        }
      }

      const nextTag = `<${tag.name}${finalAttrs}>`
      const updated = content.slice(0, tag.start) + nextTag + content.slice(tag.end)
      await fs.writeFile(loc.fullPath, updated, 'utf8')

      const lineNumber = updated.slice(0, tag.start).split('\n').length
      return {
        success: true,
        filePath: loc.filePath,
        lineNumber,
        oldLine: content.split('\n')[lineNumber - 1]?.trim(),
        newLine: nextTag.trim(),
      }
    } catch (err: unknown) {
      return { success: false, error: String(err) }
    }
  }
)

/* ───────────────────────── IPC: Design Tokens & Theme Manager (Phân hệ 3) ───────────────────────── */

async function findProjectCssDir(rootDir: string): Promise<string> {
  const directCandidates = [
    join(rootDir, 'wwwroot', 'css'),
    join(rootDir, 'src', 'styles'),
    join(rootDir, 'styles'),
    join(rootDir, 'css'),
    join(rootDir, 'assets', 'css'),
  ]
  for (const d of directCandidates) {
    if (await isDirectory(d)) return d
  }

  // Quét các thư mục con (ví dụ Solution/WebProject/wwwroot/css trong dự án .NET hoặc monorepo)
  try {
    const entries = await fs.readdir(rootDir)
    for (const e of entries) {
      if (['node_modules', '.git', 'bin', 'obj', '.vs', '.vscode', 'dist', 'build', '.pixelmind'].includes(e)) continue
      const sub = join(rootDir, e)
      if (await isDirectory(sub)) {
        const subCandidates = [
          join(sub, 'wwwroot', 'css'),
          join(sub, 'src', 'styles'),
          join(sub, 'styles'),
          join(sub, 'css'),
          join(sub, 'assets', 'css'),
        ]
        for (const sd of subCandidates) {
          if (await isDirectory(sd)) return sd
        }
      }
    }
  } catch {}

  return rootDir
}

ipcMain.handle('tokens:get', async (e, projectPath: string): Promise<DesignTokens> => {
  assertTrustedIpcSender(e)
  const safeProjectPath = await assertOpenedProjectDir(projectPath)
  return readProjectDesignTokens(safeProjectPath)
})

ipcMain.handle(
  'tokens:save',
  async (
    e,
    {
      projectPath,
      tokens,
      syncTarget = 'both',
    }: {
      projectPath: string
      tokens: DesignTokens
      syncTarget?: 'css' | 'tailwind' | 'both'
    }
  ): Promise<{ success: boolean; filePath?: string; tailwindPath?: string; error?: string }> => {
    if (!projectPath) return { success: false, error: 'Chưa có đường dẫn dự án' }
    try {
      assertTrustedIpcSender(e)
      projectPath = await assertOpenedProjectDir(projectPath)
      // 1. Lưu metadata trọn vẹn vào .pixelmind/tokens.json
      const metaDir = join(projectPath, '.pixelmind')
      await fs.mkdir(metaDir, { recursive: true })
      await fs.writeFile(join(metaDir, 'tokens.json'), JSON.stringify(tokens, null, 2), 'utf8')

      // 2. Xác định vị trí lưu variables.css chuẩn xác theo cấu trúc dự án (kể cả Solution lồng nhiều cấp)
      const cssDir = await findProjectCssDir(projectPath)
      await fs.mkdir(cssDir, { recursive: true })
      const targetCssPath = join(cssDir, 'variables.css')

      const cssContent = generateVariablesCss(tokens)
      await fs.writeFile(targetCssPath, cssContent, 'utf8')

      // Tự động kiểm tra file CSS chính (site.css, main.css, style.css...) để nhúng @import nếu chưa có
      const mainCssNames = ['site.css', 'main.css', 'app.css', 'style.css', 'global.css', 'globals.css', 'index.css']
      for (const name of mainCssNames) {
        const fullMain = join(cssDir, name)
        try {
          const stat = await fs.stat(fullMain)
          if (stat.isFile()) {
            let raw = await fs.readFile(fullMain, 'utf8')
            if (!raw.includes('variables.css')) {
              raw = `@import './variables.css';\n\n${raw}`
              await fs.writeFile(fullMain, raw, 'utf8')
            }
            break
          }
        } catch {}
      }

      // Lưu thêm 1 bản dự phòng ở root nếu cssDir khác projectPath
      if (cssDir !== projectPath) {
        await fs.writeFile(join(projectPath, 'variables.css'), cssContent, 'utf8').catch(() => {})
      }

      // 3. Nếu đồng bộ với Tailwind
      let tailwindPath: string | undefined = undefined
      if (syncTarget === 'tailwind' || syncTarget === 'both') {
        const twFile = join(projectPath, 'tailwind.tokens.js')
        const twContent = generateTailwindTokensConfig(tokens)
        await fs.writeFile(twFile, twContent, 'utf8')
        tailwindPath = twFile.replace(projectPath, '').replace(/^[\\/]/, '').replace(/\\/g, '/')

        // Tailwind v4 dùng cấu hình CSS-first: sinh thêm @theme và tự import nếu tìm thấy file CSS chính.
        const tailwindVersion = await detectTailwindVersion(projectPath)
        if (tailwindVersion === 'v4') {
          const themeFile = join(cssDir, 'tailwind.tokens.css')
          await fs.writeFile(themeFile, generateTailwindThemeCss(tokens), 'utf8')
          for (const name of mainCssNames) {
            const fullMain = join(cssDir, name)
            try {
              const stat = await fs.stat(fullMain)
              if (!stat.isFile()) continue
              let raw = await fs.readFile(fullMain, 'utf8')
              if (!raw.includes('tailwind.tokens.css')) {
                if (raw.includes('variables.css')) {
                  raw = raw.replace(
                    /(@import\s+['"]\.\/variables\.css['"];?)/,
                    `$1\n@import './tailwind.tokens.css';`
                  )
                } else {
                  raw = `@import './tailwind.tokens.css';\n\n${raw}`
                }
                await fs.writeFile(fullMain, raw, 'utf8')
              }
              break
            } catch {}
          }
        }
      }

      // 4. Áp dụng CSS variables ngay lập tức vào iframe xem trước (Live Reflection)
      if (mainWindow && !mainWindow.isDestroyed()) {
        const liveScript = `
          (function() {
            var el = document.getElementById('pm-design-tokens-live');
            if (!el) {
              el = document.createElement('style');
              el.id = 'pm-design-tokens-live';
              document.head.appendChild(el);
            }
            el.textContent = ${JSON.stringify(cssContent)};
          })();
        `
        for (const frame of getInjectableChildFrames()) {
          frame.executeJavaScript(liveScript).catch(() => {})
        }
      }

      return {
        success: true,
        filePath: targetCssPath.replace(projectPath, '').replace(/^[\\/]/, '').replace(/\\/g, '/'),
        tailwindPath,
      }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  }
)

/* ───────────────────────── Vòng đời ứng dụng ───────────────────────── */

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    if (url.startsWith('https://localhost') || url.startsWith('https://127.0.0.1')) {
      event.preventDefault()
      callback(true)
      return
    }
    callback(false)
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('com.pixelmind.desktop')

    /* Gỡ bỏ triệt để X-Frame-Options, frame-ancestors và các hạn chế chính sách nhúng
       (COOP, COEP, CORP) của các dev server (ASP.NET Core Identity, Razor, Vite...)
       để khung iframe xem trước PreviewPane hiển thị mọi trang nội bộ mượt mà */
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const responseHeaders = { ...details.responseHeaders }
      for (const key of Object.keys(responseHeaders)) {
        const lower = key.toLowerCase()
        if (
          lower === 'x-frame-options' ||
          lower === 'cross-origin-opener-policy' ||
          lower === 'cross-origin-embedder-policy' ||
          lower === 'cross-origin-resource-policy'
        ) {
          delete responseHeaders[key]
        } else if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
          const list = responseHeaders[key]
          if (Array.isArray(list)) {
            responseHeaders[key] = list.map((csp) =>
              csp
                .split(';')
                .filter((part) => !part.trim().toLowerCase().startsWith('frame-ancestors'))
                .join('; '),
            )
          }
        }
      }
      callback({ cancel: false, responseHeaders })
    })

    buildMenu()
    createWindow()
    void initSupabaseAuth()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    runner.stopAll()
    terminalManager.killAll()
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', (event) => {
    // Thoát bằng menu/⌘Q/Ctrl+Q khi chưa xác nhận → hỏi trước, giữ nguyên server nếu ở lại.
    if (!quitApproved) {
      event.preventDefault()
      handleQuitAttempt()
      return
    }
    runner.stopAll()
    terminalManager.killAll()
    void mockApi.stop()
  })

  app.on('will-quit', () => {
    runner.stopAll()
    terminalManager.killAll()
    void mockApi.stop()
  })

  process.on('exit', () => {
    runner.stopAll()
    terminalManager.killAll()
    void mockApi.stop()
  })
  process.on('SIGINT', () => {
    runner.stopAll()
    terminalManager.killAll()
    void mockApi.stop()
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    runner.stopAll()
    terminalManager.killAll()
    void mockApi.stop()
    process.exit(0)
  })
}
