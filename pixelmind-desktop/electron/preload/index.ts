import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  AppInfo,
  DesignTokens,
  FileContent,
  FileNode,
  GitGraphScope,
  PageFilePreview,
  ProjectDiagnosis,
  ProjectPage,
  ProjectRecord,
  ProjectStat,
  RunLog,
  RunState,
  Settings,
  StoreData,
  TerminalCreateOptions,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
} from '../../shared/types'
import type { PixelMindApi, FileSearchOptions } from '../../shared/api'
import type { A11yScanResult } from '../../shared/a11y'
import type { MockApiConfig, MockApiState } from '../../shared/mockApi'
import type { DeployProvider, DeployState, DeployLog } from '../../shared/deploy'
import type { AuthState, SignInResult } from '../../shared/auth'
import type { CloudRole, CloudSyncReport } from '../../shared/cloud'
import type { AnnotationInput, AnnotationPin } from '../../shared/annotation'
import type { PdfExportParams, PdfExportResult } from '../../shared/pdf'
import type { PrototypeInteraction } from '../../shared/prototype'
import type {
  ArchiveProgress,
  ZipExportOptions,
  ZipExportResult,
  ZipImportOptions,
  ZipImportResult,
  ZipInspection,
} from '../../shared/archive'
import type {
  ImageApplyOptions,
  ImageApplyResult,
  ImageInspectResult,
  ImageOptimizeOptions,
  ImagePreviewResult,
} from '../../shared/imageOptimize'
import type {
  CustomPartDeleteResult,
  CustomPartInput,
  CustomPartListResult,
  CustomPartSaveResult,
  MutationPreview,
  ProjectScanResult,
  ToolboxMutationPayload,
  ToolboxWritePayload,
  ToolboxWriteResult,
} from '../../shared/toolbox'
import type {
  AiApplyChangeRequest,
  AiBridgeKind,
  AiChatEntry,
  AiChatEvent,
  AiChatStartRequest,
  AiCliEvent,
  AiCliRunRequest,
  AiContextRequest,
  AiMcpServerConfig,
  AiSkillSaveRequest,
  AiToolCallRequest,
} from '../../shared/ai'

/* Cầu nối duy nhất giữa renderer và main process. Renderer không có quyền Node. */

const api: PixelMindApi = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),

  store: {
    get: (): Promise<StoreData> => ipcRenderer.invoke('store:get'),
    patch: (patch: Partial<StoreData>): Promise<StoreData> => ipcRenderer.invoke('store:patch', patch),
    updateSettings: (patch: Partial<Settings>): Promise<Settings> =>
      ipcRenderer.invoke('store:update-settings', patch),
    resetSettings: (): Promise<Settings> => ipcRenderer.invoke('store:reset-settings'),
    reset: (): Promise<StoreData> => ipcRenderer.invoke('store:reset'),
    path: (): Promise<string> => ipcRenderer.invoke('store:path'),
  },

  projects: {
    pickFolder: (): Promise<ProjectRecord | null> => ipcRenderer.invoke('project:pick'),
    pickFolderOnly: (): Promise<string | null> => ipcRenderer.invoke('project:pickFolderOnly'),
    createFromTemplate: (options: {
      templateId: string
      parentDir: string
      projectName: string
    }): Promise<{ success: boolean; project?: ProjectRecord; error?: string }> =>
      ipcRenderer.invoke('project:createFromTemplate', options),
    add: (folder: string): Promise<ProjectRecord | null> => ipcRenderer.invoke('project:add', folder),
    list: (): Promise<ProjectRecord[]> => ipcRenderer.invoke('project:list'),
    open: (id: string): Promise<ProjectRecord | null> => ipcRenderer.invoke('project:open', id),
    remove: (id: string): Promise<ProjectRecord[]> => ipcRenderer.invoke('project:remove', id),
    favorite: (id: string): Promise<ProjectRecord[]> => ipcRenderer.invoke('project:favorite', id),
    refresh: (id: string): Promise<ProjectRecord | null> => ipcRenderer.invoke('project:refresh', id),
    addPage: (
      projectId: string,
      page: Omit<ProjectPage, 'id'>,
      options?: { createFile?: boolean },
    ): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('project:add-page', projectId, page, options),
    updatePage: (projectId: string, page: ProjectPage): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('project:update-page', projectId, page),
    removePage: (
      projectId: string,
      pageId: string,
      options?: { deleteFile?: boolean },
    ): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('project:remove-page', projectId, pageId, options),
    duplicatePage: (
      projectId: string,
      pageId: string,
      payload: { route: string; title: string; copyFile?: boolean },
    ): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('project:duplicate-page', projectId, pageId, payload),
    pageFilePreview: (projectId: string, route: string): Promise<PageFilePreview> =>
      ipcRenderer.invoke('project:page-file-preview', projectId, route),
    diagnose: (idOrPath: string): Promise<ProjectDiagnosis> =>
      ipcRenderer.invoke('project:diagnose', idOrPath),
    gitGraph: (projectId: string, scope?: GitGraphScope) =>
      ipcRenderer.invoke('project:git-graph', projectId, scope),
    gitFetch: (projectId: string) => ipcRenderer.invoke('project:git-fetch', projectId),
    gitRollback: (projectId: string, hash: string) =>
      ipcRenderer.invoke('project:git-rollback', projectId, hash),
    gitStatus: (projectId: string) => ipcRenderer.invoke('project:git-status', projectId),
    gitStage: (projectId: string, paths: string[]) =>
      ipcRenderer.invoke('project:git-stage', projectId, paths),
    gitUnstage: (projectId: string, paths: string[]) =>
      ipcRenderer.invoke('project:git-unstage', projectId, paths),
    gitDiscard: (projectId: string, paths: string[]) =>
      ipcRenderer.invoke('project:git-discard', projectId, paths),
    gitCommit: (projectId: string, message: string) =>
      ipcRenderer.invoke('project:git-commit', projectId, message),
    gitBranches: (projectId: string) => ipcRenderer.invoke('project:git-branches', projectId),
    gitCheckout: (projectId: string, branchName: string) =>
      ipcRenderer.invoke('project:git-checkout', projectId, branchName),
    gitCreateBranch: (projectId: string, branchName: string, checkout = true) =>
      ipcRenderer.invoke('project:git-create-branch', projectId, branchName, checkout),
    gitClone: (options: {
      repoUrl: string
      parentDir: string
      folderName?: string
    }) => ipcRenderer.invoke('project:git-clone', options),
    gitSetRemote: (projectId: string, remoteUrl: string, remoteName = 'origin') =>
      ipcRenderer.invoke('project:git-set-remote', projectId, remoteUrl, remoteName),
    gitPush: (projectId: string, setUpstream = false) =>
      ipcRenderer.invoke('project:git-push', projectId, setUpstream),
    gitPull: (projectId: string) => ipcRenderer.invoke('project:git-pull', projectId),
    gitInit: (projectId: string): Promise<boolean> => ipcRenderer.invoke('project:git-init', projectId),
    createIndexHtml: (projectId: string): Promise<boolean> =>
      ipcRenderer.invoke('project:create-index-html', projectId),
    addDevScript: (projectId: string): Promise<boolean> =>
      ipcRenderer.invoke('project:add-dev-script', projectId),
    setCommand: (projectId: string, command: string): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('project:set-command', projectId, command),
    pickZipFile: (): Promise<string | null> => ipcRenderer.invoke('project:zip-pick'),
    inspectZip: (zipPath: string): Promise<ZipInspection> =>
      ipcRenderer.invoke('project:zip-inspect', zipPath),
    importZip: (options: ZipImportOptions): Promise<ZipImportResult> =>
      ipcRenderer.invoke('project:zip-import', options),
    pickZipSavePath: (defaultName: string): Promise<string | null> =>
      ipcRenderer.invoke('project:zip-save-path', defaultName),
    exportZip: (options: ZipExportOptions): Promise<ZipExportResult> =>
      ipcRenderer.invoke('project:zip-export', options),
    onArchiveProgress: (cb: (progress: ArchiveProgress) => void) => {
      const listener = (_e: IpcRendererEvent, progress: ArchiveProgress) => cb(progress)
      ipcRenderer.on('project:archive-progress', listener)
      return () => ipcRenderer.removeListener('project:archive-progress', listener)
    },
  },

  fs: {
    tree: (root: string, showHidden = false): Promise<FileNode[]> =>
      ipcRenderer.invoke('fs:tree', root, showHidden),
    read: (path: string): Promise<FileContent> => ipcRenderer.invoke('fs:read', path),
    write: (path: string, text: string): Promise<boolean> =>
      ipcRenderer.invoke('fs:write', path, text),
    stat: (root: string): Promise<ProjectStat> => ipcRenderer.invoke('fs:stat', root),
    git: (root: string): Promise<string | null> => ipcRenderer.invoke('fs:git', root),
    showInFolder: (path: string): Promise<void> => ipcRenderer.invoke('fs:show', path),
    openPath: (path: string): Promise<string | null> => ipcRenderer.invoke('fs:open', path),
    exists: (path: string): Promise<boolean> => ipcRenderer.invoke('fs:exists', path),
    special: (kind: 'userData' | 'home' | 'documents' | 'desktop'): Promise<string> =>
      ipcRenderer.invoke('fs:special', kind),
    createFile: (path: string, initialContent = ''): Promise<boolean> =>
      ipcRenderer.invoke('fs:create-file', path, initialContent),
    createDir: (path: string): Promise<boolean> => ipcRenderer.invoke('fs:create-dir', path),
    rename: (oldPath: string, newPath: string): Promise<boolean> =>
      ipcRenderer.invoke('fs:rename', oldPath, newPath),
    trash: (path: string): Promise<boolean> => ipcRenderer.invoke('fs:trash', path),
    search: (root: string, query: string, options?: FileSearchOptions) =>
      ipcRenderer.invoke('fs:search', root, query, options),
  },

  assets: {
    add: (
      projectPath: string,
    ): Promise<{
      canceled: boolean
      added: Array<{ source: string; destination: string; copied: boolean }>
      error?: string
    }> => ipcRenderer.invoke('assets:add', projectPath),
    remove: (
      path: string,
    ): Promise<{ success: boolean; backupPath?: string; error?: string }> =>
      ipcRenderer.invoke('assets:remove', path),
    restore: (
      backupPath: string,
      destination: string,
    ): Promise<{ success: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('assets:restore', backupPath, destination),
  },

  images: {
    inspect: (path: string): Promise<ImageInspectResult> =>
      ipcRenderer.invoke('images:inspect', path),
    preview: (options: ImageOptimizeOptions): Promise<ImagePreviewResult> =>
      ipcRenderer.invoke('images:preview', options),
    apply: (options: ImageApplyOptions): Promise<ImageApplyResult> =>
      ipcRenderer.invoke('images:apply', options),
    revert: (
      backupPath: string,
      destination: string,
    ): Promise<{ success: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('images:revert', backupPath, destination),
  },

  run: {
    start: (projectId: string, script: string): Promise<RunState> =>
      ipcRenderer.invoke('run:start', projectId, script),
    install: (projectId: string): Promise<RunState> => ipcRenderer.invoke('run:install', projectId),
    efDatabaseUpdate: (projectId: string): Promise<{ ok: boolean; output?: string; error?: string }> =>
      ipcRenderer.invoke('run:ef-database-update', projectId),
    startCommand: (projectId: string, command: string): Promise<RunState> =>
      ipcRenderer.invoke('run:start-command', projectId, command),
    stop: (runId: string): Promise<boolean> => ipcRenderer.invoke('run:stop', runId),
    stopOfProject: (projectId: string): Promise<boolean> => ipcRenderer.invoke('run:stop-project', projectId),
    stopAll: (): Promise<boolean> => ipcRenderer.invoke('run:stop-all'),
    list: (): Promise<RunState[]> => ipcRenderer.invoke('run:list'),
    ofProject: (projectId: string): Promise<RunState | null> => ipcRenderer.invoke('run:project', projectId),
    onLog: (cb: (log: RunLog) => void) => {
      const listener = (_e: IpcRendererEvent, log: RunLog) => cb(log)
      ipcRenderer.on('run:log', listener)
      return () => ipcRenderer.removeListener('run:log', listener)
    },
    onState: (cb: (state: RunState) => void) => {
      const listener = (_e: IpcRendererEvent, state: RunState) => cb(state)
      ipcRenderer.on('run:state', listener)
      return () => ipcRenderer.removeListener('run:state', listener)
    },
  },

  terminal: {
    create: (options?: TerminalCreateOptions): Promise<TerminalSession> =>
      ipcRenderer.invoke('terminal:create', options),
    write: (sessionId: string, data: string): Promise<boolean> =>
      ipcRenderer.invoke('terminal:write', sessionId, data),
    resize: (sessionId: string, cols: number, rows: number): Promise<boolean> =>
      ipcRenderer.invoke('terminal:resize', sessionId, cols, rows),
    kill: (sessionId: string): Promise<boolean> => ipcRenderer.invoke('terminal:kill', sessionId),
    killAll: (): Promise<boolean> => ipcRenderer.invoke('terminal:kill-all'),
    list: (): Promise<TerminalSession[]> => ipcRenderer.invoke('terminal:list'),
    onData: (cb: (event: TerminalDataEvent) => void) => {
      const listener = (_e: IpcRendererEvent, event: TerminalDataEvent) => cb(event)
      ipcRenderer.on('terminal:data', listener)
      return () => ipcRenderer.removeListener('terminal:data', listener)
    },
    onExit: (cb: (event: TerminalExitEvent) => void) => {
      const listener = (_e: IpcRendererEvent, event: TerminalExitEvent) => cb(event)
      ipcRenderer.on('terminal:exit', listener)
      return () => ipcRenderer.removeListener('terminal:exit', listener)
    },
  },

  system: {
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:external', url),
    onMenuAction: (cb: (action: string) => void) => {
      const listener = (_e: IpcRendererEvent, action: string) => cb(action)
      ipcRenderer.on('menu:action', listener)
      return () => ipcRenderer.removeListener('menu:action', listener)
    },
    popupMenu: (menuIndex: number, x: number, y: number): Promise<boolean> =>
      ipcRenderer.invoke('menu:popup', { menuIndex, x, y }),
    clearCache: (): Promise<boolean> => ipcRenderer.invoke('system:clear-cache'),
  },

  inspect: {
    setMode: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('inspect:set-mode', enabled),
    applyStyle: (payload: { styles?: Record<string, string>; textContent?: string }): Promise<boolean> =>
      ipcRenderer.invoke('inspect:apply-style', payload),
    resetOriginal: (): Promise<boolean> => ipcRenderer.invoke('inspect:reset-original'),
    locateSource: (payload: {
      projectPath: string
      textSnippet?: string
      tagName?: string
      className?: string
      currentPath?: string
      id?: string
      selector?: string
      domPath?: string
      occurrenceIndex?: number
    }) => ipcRenderer.invoke('inspect:locate-source', payload),
    locateRelatedSources: (payload: {
      projectPath: string
      textSnippet?: string
      tagName?: string
      className?: string
      currentPath?: string
      id?: string
      selector?: string
      domPath?: string
      outerHTML?: string
      occurrenceIndex?: number
    }) => ipcRenderer.invoke('inspect:locate-related-sources', payload),
    syncCode: (payload: {
      fullPath: string
      oldText?: string
      newText?: string
      styles?: Record<string, string>
      tagName?: string
      lineNumber?: number
      projectPath?: string
      styleMode?: 'inline' | 'tailwind' | 'auto'
    }) => ipcRenderer.invoke('inspect:sync-code', payload),
    syncNav: (payload: {
      projectPath: string
      currentPath?: string
      targetRoute: string
      action: 'link' | 'unlink'
      textSnippet?: string
      tagName?: string
      className?: string
      id?: string
    }) => ipcRenderer.invoke('inspect:sync-nav', payload),
    onFrameLoadError: (
      cb: (event: { url: string; errorCode: number; errorDescription: string }) => void,
    ) => {
      const listener = (
        _e: IpcRendererEvent,
        payload: { url: string; errorCode: number; errorDescription: string },
      ) => cb(payload)
      ipcRenderer.on('preview:frame-load-error', listener)
      return () => ipcRenderer.removeListener('preview:frame-load-error', listener)
    },
  },
  share: {
    start: (payload: {
      projectPath: string
      projectName?: string
      targetUrl?: string | null
      comments?: Array<{
        id: string
        x: number
        y: number
        text: string
        route: string
        author?: string
        resolved?: boolean
        createdAt?: number
      }>
    }) => ipcRenderer.invoke('share:start', payload),
    stop: () => ipcRenderer.invoke('share:stop'),
    startTunnel: () => ipcRenderer.invoke('share:start-tunnel'),
    syncComments: (payload: {
      projectPath: string
      targetUrl?: string | null
      projectName?: string
      comments?: Array<{
        id: string
        x: number
        y: number
        text: string
        route: string
        author?: string
        resolved?: boolean
        createdAt?: number
      }>
    }) => ipcRenderer.invoke('share:sync-comments', payload),
  },
  a11y: {
    scan: (payload: { axeSource: string; previewUrl?: string | null }): Promise<A11yScanResult> =>
      ipcRenderer.invoke('a11y:scan', payload),
  },
  tokens: {
    get: (projectPath: string) => ipcRenderer.invoke('tokens:get', projectPath),
    save: (payload: { projectPath: string; tokens: DesignTokens; syncTarget?: 'css' | 'tailwind' | 'both' }) =>
      ipcRenderer.invoke('tokens:save', payload),
  },
  toolbox: {
    mutate: (payload: ToolboxMutationPayload): Promise<MutationPreview> =>
      ipcRenderer.invoke('toolbox:mutate', payload),
    writeFile: (payload: ToolboxWritePayload): Promise<ToolboxWriteResult> =>
      ipcRenderer.invoke('toolbox:write-file', payload),
    scan: (projectPath: string): Promise<ProjectScanResult> =>
      ipcRenderer.invoke('toolbox:scan', projectPath),
    listParts: (projectPath?: string): Promise<CustomPartListResult> =>
      ipcRenderer.invoke('toolbox:parts-list', projectPath),
    savePart: (input: CustomPartInput): Promise<CustomPartSaveResult> =>
      ipcRenderer.invoke('toolbox:parts-save', input),
    deletePart: (id: string, projectPath?: string): Promise<CustomPartDeleteResult> =>
      ipcRenderer.invoke('toolbox:parts-delete', id, projectPath),
  },
  mock: {
    load: (projectPath: string): Promise<MockApiConfig | null> =>
      ipcRenderer.invoke('mock:load', projectPath),
    save: (projectPath: string, config: MockApiConfig): Promise<{ success: boolean; errors?: string[] }> =>
      ipcRenderer.invoke('mock:save', projectPath, config),
    start: (projectPath: string, config: MockApiConfig): Promise<MockApiState> =>
      ipcRenderer.invoke('mock:start', projectPath, config),
    stop: (): Promise<MockApiState> => ipcRenderer.invoke('mock:stop'),
    state: (): Promise<MockApiState> => ipcRenderer.invoke('mock:state'),
    onState: (cb: (state: MockApiState) => void) => {
      const listener = (_e: IpcRendererEvent, state: MockApiState) => cb(state)
      ipcRenderer.on('mock:state', listener)
      return () => ipcRenderer.removeListener('mock:state', listener)
    },
  },
  deploy: {
    setToken: (provider: DeployProvider, token: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('deploy:set-token', { provider, token }),
    hasToken: (provider: DeployProvider): Promise<boolean> =>
      ipcRenderer.invoke('deploy:has-token', provider),
    clearToken: (provider: DeployProvider): Promise<boolean> =>
      ipcRenderer.invoke('deploy:clear-token', provider),
    start: (projectId: string): Promise<DeployState> =>
      ipcRenderer.invoke('deploy:start', projectId),
    state: (): Promise<DeployState> =>
      ipcRenderer.invoke('deploy:state'),
    onLog: (cb: (log: DeployLog) => void) => {
      const listener = (_e: IpcRendererEvent, log: DeployLog) => cb(log)
      ipcRenderer.on('deploy:log', listener)
      return () => ipcRenderer.removeListener('deploy:log', listener)
    },
    onState: (cb: (state: DeployState) => void) => {
      const listener = (_e: IpcRendererEvent, state: DeployState) => cb(state)
      ipcRenderer.on('deploy:state', listener)
      return () => ipcRenderer.removeListener('deploy:state', listener)
    },
  },
  auth: {
    state: (): Promise<AuthState> => ipcRenderer.invoke('auth:state'),
    signIn: (email: string, password: string): Promise<SignInResult> =>
      ipcRenderer.invoke('auth:sign-in', email, password),
    signOut: (): Promise<AuthState> => ipcRenderer.invoke('auth:sign-out'),
    onState: (cb: (state: AuthState) => void) => {
      const listener = (_e: IpcRendererEvent, state: AuthState) => cb(state)
      ipcRenderer.on('auth:state', listener)
      return () => ipcRenderer.removeListener('auth:state', listener)
    },
  },
  cloud: {
    sync: (projectPath: string): Promise<CloudSyncReport> =>
      ipcRenderer.invoke('cloud:sync', projectPath),
    members: (): Promise<{ success: boolean; members?: Array<{ email: string; role: CloudRole }>; error?: string }> =>
      ipcRenderer.invoke('cloud:members'),
    invite: (email: string, role: CloudRole): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('cloud:invite', email, role),
    setRole: (email: string, role: CloudRole): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('cloud:set-role', email, role),
  },
  annotations: {
    list: (projectPath: string): Promise<AnnotationPin[]> =>
      ipcRenderer.invoke('annotation:list', projectPath),
    add: (projectPath: string, input: AnnotationInput): Promise<{ ok: boolean; annotation?: AnnotationPin; error?: string }> =>
      ipcRenderer.invoke('annotation:add', projectPath, input),
    update: (projectPath: string, pinId: string, changes: Partial<Pick<AnnotationPin, 'content' | 'resolved' | 'color'>>): Promise<{ ok: boolean; annotation?: AnnotationPin; error?: string }> =>
      ipcRenderer.invoke('annotation:update', projectPath, pinId, changes),
    delete: (projectPath: string, pinId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('annotation:delete', projectPath, pinId),
  },
  capture: {
    savePng: (dataUrl: string, defaultFilename?: string) =>
      ipcRenderer.invoke('capture:savePng', dataUrl, defaultFilename),
    copyPng: (dataUrl: string) =>
      ipcRenderer.invoke('capture:copyPng', dataUrl),
    screenshot: (params: {
      url?: string
      html?: string
      scope: 'viewport' | 'element' | 'fullPage'
      viewport: { width: number; height: number }
      elementRect?: { left: number; top: number; width: number; height: number } | null
    }) => ipcRenderer.invoke('capture:screenshot', params),
  },
  pdf: {
    exportPdf: (params: PdfExportParams): Promise<PdfExportResult> =>
      ipcRenderer.invoke('pdf:export', params),
  },
  prototype: {
    list: (projectPath: string): Promise<PrototypeInteraction[]> =>
      ipcRenderer.invoke('prototype:list', projectPath),
    save: (projectPath: string, interactions: PrototypeInteraction[]): Promise<{ ok: boolean; count: number; error?: string }> =>
      ipcRenderer.invoke('prototype:save', projectPath, interactions),
  },
  ai: {
    status: (projectPath?: string) => ipcRenderer.invoke('ai:status', projectPath),
    models: (projectPath?: string, bridge?: AiBridgeKind) =>
      ipcRenderer.invoke('ai:models', projectPath, bridge),
    test: (projectPath?: string, bridge?: AiBridgeKind) =>
      ipcRenderer.invoke('ai:test', projectPath, bridge),
    chat: (request: AiChatStartRequest) => ipcRenderer.invoke('ai:chat:start', request),
    complete: (payload: {
      prompt: string
      system?: string
      projectPath?: string
      bridge?: AiBridgeKind
      images?: Array<{ name: string; dataUrl: string }>
    }) => ipcRenderer.invoke('ai:complete', payload),
    cancel: (id: string) => ipcRenderer.invoke('ai:cancel', id),
    onChatEvent: (cb: (event: AiChatEvent) => void) => {
      const listener = (_e: IpcRendererEvent, event: AiChatEvent) => cb(event)
      ipcRenderer.on('ai:chat:event', listener)
      return () => ipcRenderer.removeListener('ai:chat:event', listener)
    },
    chats: {
      history: (projectId: string, conversationId?: string) =>
        ipcRenderer.invoke('ai:chats:history', projectId, conversationId),
      conversations: (projectId: string) =>
        ipcRenderer.invoke('ai:chats:conversations', projectId),
      clear: (projectId: string) => ipcRenderer.invoke('ai:chats:clear', projectId),
      rewrite: (projectId: string, entries: AiChatEntry[], conversationId?: string) =>
        ipcRenderer.invoke('ai:chats:rewrite', projectId, entries, conversationId),
      remove: (projectId: string, conversationId: string) =>
        ipcRenderer.invoke('ai:chats:remove', projectId, conversationId),
    },
    context: (request: AiContextRequest) => ipcRenderer.invoke('ai:context', request),
    changes: {
      list: (projectId: string) => ipcRenderer.invoke('ai:changes:list', projectId),
      apply: (request: AiApplyChangeRequest) => ipcRenderer.invoke('ai:changes:apply', request),
      undo: (projectId: string, changeId: string, force?: boolean) =>
        ipcRenderer.invoke('ai:changes:undo', projectId, changeId, force),
      redo: (projectId: string, changeId: string, force?: boolean) =>
        ipcRenderer.invoke('ai:changes:redo', projectId, changeId, force),
      diffStats: (projectPath: string) => ipcRenderer.invoke('ai:changes:diff-stats', projectPath),
      gitRevert: (projectPath: string, files?: string[]) =>
        ipcRenderer.invoke('ai:changes:git-revert', projectPath, files),
    },
    tools: {
      list: () => ipcRenderer.invoke('ai:tools:list'),
      run: (request: AiToolCallRequest) => ipcRenderer.invoke('ai:tools:run', request),
      logs: (projectId?: string) => ipcRenderer.invoke('ai:tools:logs', projectId),
    },
    skills: {
      list: (projectPath?: string) => ipcRenderer.invoke('ai:skills:list', projectPath),
      save: (request: AiSkillSaveRequest) => ipcRenderer.invoke('ai:skills:save', request),
      toggle: (id: string, enabled: boolean, projectPath?: string) =>
        ipcRenderer.invoke('ai:skills:toggle', id, enabled, projectPath),
      remove: (scope: 'project' | 'global', name: string, projectPath?: string) =>
        ipcRenderer.invoke('ai:skills:remove', scope, name, projectPath),
      importFile: (scope: 'project' | 'global', projectPath?: string) =>
        ipcRenderer.invoke('ai:skills:import', scope, projectPath),
      openFolder: (scope: 'project' | 'global', projectPath?: string) =>
        ipcRenderer.invoke('ai:skills:open-folder', scope, projectPath),
    },
    mcp: {
      list: (projectPath?: string) => ipcRenderer.invoke('ai:mcp:list', projectPath),
      save: (scope: 'global' | 'project', servers: AiMcpServerConfig[], projectPath?: string) =>
        ipcRenderer.invoke('ai:mcp:save', scope, servers, projectPath),
    },
    killSwitch: () => ipcRenderer.invoke('ai:kill-switch'),
    saveKey: (key: string, provider?: 'openai' | 'gemini') =>
      ipcRenderer.invoke('ai:key:save', key, provider),
    clearKey: (provider?: 'openai' | 'gemini' | 'all') =>
      ipcRenderer.invoke('ai:key:clear', provider),
    bridges: {
      getActive: () => ipcRenderer.invoke('ai:bridges:getActive'),
      setActive: (kind: AiBridgeKind) => ipcRenderer.invoke('ai:bridges:setActive', kind),
      list: (projectPath?: string) => ipcRenderer.invoke('ai:bridges:list', projectPath),
      ping: (kind: AiBridgeKind, projectPath?: string) =>
        ipcRenderer.invoke('ai:bridges:ping', kind, projectPath),
    },
    audit: {
      list: (projectId?: string) => ipcRenderer.invoke('ai:audit:list', projectId),
      clear: (projectId?: string) => ipcRenderer.invoke('ai:audit:clear', projectId),
    },
    cost: {
      get: (projectId?: string) => ipcRenderer.invoke('ai:cost:get', projectId),
      setBudget: (projectId: string, budgetTokens: number) =>
        ipcRenderer.invoke('ai:cost:setBudget', projectId, budgetTokens),
      reset: (projectId?: string) => ipcRenderer.invoke('ai:cost:reset', projectId),
    },
    cli: {
      run: (request: AiCliRunRequest) => ipcRenderer.invoke('ai:cli:run', request),
      stop: (id: string) => ipcRenderer.invoke('ai:cli:stop', id),
      detect: (force?: boolean) => ipcRenderer.invoke('ai:cli:detect', force),
      models: (id: string) => ipcRenderer.invoke('ai:cli:models', id),
      onEvent: (cb: (event: AiCliEvent) => void) => {
        const listener = (_e: IpcRendererEvent, event: AiCliEvent) => cb(event)
        ipcRenderer.on('ai:cli:event', listener)
        return () => ipcRenderer.removeListener('ai:cli:event', listener)
      },
    },
    ws: {
      send: (message: unknown) => ipcRenderer.invoke('ai:ws:send', message),
      status: () => ipcRenderer.invoke('ai:ws:status'),
      getConfig: () => ipcRenderer.invoke('ai:ws:config'),
      setUrl: (url: string) => ipcRenderer.invoke('ai:ws:set-url', url),
      connect: (projectPath: string, projectId?: string) =>
        ipcRenderer.invoke('ai:ws:connect', projectPath, projectId),
      disconnect: () => ipcRenderer.invoke('ai:ws:disconnect'),
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    setZoomFactor: (factor: number) => webFrame.setZoomFactor(factor),
    getZoomFactor: () => webFrame.getZoomFactor(),
    captureRect: (rect: { x: number; y: number; width: number; height: number }) =>
      ipcRenderer.invoke('window:captureRect', rect),
  },
}

export type PreloadApi = typeof api

contextBridge.exposeInMainWorld('pixelmind', api)
