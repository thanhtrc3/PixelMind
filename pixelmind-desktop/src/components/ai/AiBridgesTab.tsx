import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Cloud,
  Copy,
  Cpu,
  Key,
  Plug,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react'
import type {
  AiBridgeKind,
  AiBridgeStatus,
  AiIdeWsConfig,
  AiMcpListResult,
  AiMcpServerConfig,
  AiModel,
  AiStatus,
  AiTestResult,
  DetectedCli,
} from '@shared/ai'
import { api } from '../../lib/bridge'

interface AiBridgesTabProps {
  projectId?: string
  projectPath?: string
  activeBridge: AiBridgeKind
  bridges: AiBridgeStatus[]
  status: AiStatus | null
  detectedClis: DetectedCli[]
  scanningClis: boolean
  selectedCli: { id: string; model?: string } | null
  cliModels: string[]
  loadingCliModels: boolean
  onSelectBridge: (kind: AiBridgeKind) => Promise<void>
  onRefreshAll: () => Promise<void>
  onScanClis: () => Promise<void>
  onSelectCli: (cli: DetectedCli) => Promise<void>
  onSelectCliModel: (model: string | undefined) => void
  onNotify: (kind: 'ok' | 'info' | 'err', text: string) => void
}

const PROVIDER_PRESETS = {
  openai: {
    label: 'OpenAI-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    placeholderKey: 'sk-...',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    placeholderKey: 'AIza... hoặc AQ....',
  },
} as const

export const AiBridgesTab = ({
  projectId,
  projectPath,
  activeBridge,
  bridges,
  status,
  detectedClis,
  scanningClis,
  selectedCli,
  cliModels,
  loadingCliModels,
  onSelectBridge,
  onRefreshAll,
  onScanClis,
  onSelectCli,
  onSelectCliModel,
  onNotify,
}: AiBridgesTabProps) => {
  const [viewBridge, setViewBridge] = useState<AiBridgeKind>(activeBridge)

  // API Cloud state
  const [cloudProvider, setCloudProvider] = useState<'openai' | 'gemini'>(
    status?.provider === 'gemini' ? 'gemini' : 'openai',
  )
  const [baseUrl, setBaseUrl] = useState(status?.baseUrl || PROVIDER_PRESETS.openai.baseUrl)
  const [model, setModel] = useState(status?.model || PROVIDER_PRESETS.openai.defaultModel)
  const [temperature, setTemperature] = useState(status?.temperature ?? 0.2)
  const [maxTokens, setMaxTokens] = useState(status?.maxTokens ?? 8192)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [cloudModels, setCloudModels] = useState<AiModel[]>([])
  const [loadingCloudModels, setLoadingCloudModels] = useState(false)
  const [testResult, setTestResult] = useState<AiTestResult | null>(null)
  const [testing, setTesting] = useState(false)

  // Theo dõi bản nháp theo từng provider & cờ dirty để không bị refresh nền ghi đè khi đang nhập
  const cloudDirtyRef = useRef(false)
  const cloudSaveTimerRef = useRef<number | null>(null)
  const providerDraftsRef = useRef<{
    openai: { baseUrl: string; model: string }
    gemini: { baseUrl: string; model: string }
  }>({
    openai: {
      baseUrl: status?.providerConfigs?.openai?.baseUrl || PROVIDER_PRESETS.openai.baseUrl,
      model: status?.providerConfigs?.openai?.model || PROVIDER_PRESETS.openai.defaultModel,
    },
    gemini: {
      baseUrl: status?.providerConfigs?.gemini?.baseUrl || PROVIDER_PRESETS.gemini.baseUrl,
      model: status?.providerConfigs?.gemini?.model || PROVIDER_PRESETS.gemini.defaultModel,
    },
  })
  const latestCloudRef = useRef({ cloudProvider, baseUrl, model, temperature, maxTokens })
  latestCloudRef.current = { cloudProvider, baseUrl, model, temperature, maxTokens }

  // Ollama state
  const [ollamaUrl, setOllamaUrl] = useState(status?.ollamaUrl || 'http://localhost:11434')
  const [ollamaModel, setOllamaModel] = useState(status?.ollamaModel || 'qwen2.5-coder')
  const [ollamaModels, setOllamaModels] = useState<AiModel[]>([])
  const [loadingOllama, setLoadingOllama] = useState(false)

  // IDE WebSocket state
  const [wsConfig, setWsConfig] = useState<AiIdeWsConfig | null>(null)
  const [wsUrlInput, setWsUrlInput] = useState('ws://127.0.0.1:45678')
  const [wsBusy, setWsBusy] = useState(false)
  const [copiedTokenPath, setCopiedTokenPath] = useState(false)

  // MCP state
  const [mcpData, setMcpData] = useState<AiMcpListResult | null>(null)
  const [mcpScope, setMcpScope] = useState<'global' | 'project'>('global')
  const [mcpName, setMcpName] = useState('')
  const [mcpCmd, setMcpCmd] = useState('')
  const [mcpArgs, setMcpArgs] = useState('')
  const [savingMcp, setSavingMcp] = useState(false)

  useEffect(() => {
    setViewBridge(activeBridge)
  }, [activeBridge])

  useEffect(() => {
    if (!status) return
    if (status.providerConfigs) {
      if (!cloudDirtyRef.current || cloudProvider !== 'openai') {
        providerDraftsRef.current.openai = { ...status.providerConfigs.openai }
      }
      if (!cloudDirtyRef.current || cloudProvider !== 'gemini') {
        providerDraftsRef.current.gemini = { ...status.providerConfigs.gemini }
      }
    }
    if (!cloudDirtyRef.current) {
      if (status.provider === 'gemini' || status.provider === 'openai') {
        setCloudProvider(status.provider)
        setBaseUrl(status.baseUrl)
        setModel(status.model)
      }
      setTemperature(status.temperature)
      setMaxTokens(status.maxTokens)
    }
    if (status.ollamaUrl) setOllamaUrl(status.ollamaUrl)
    if (status.ollamaModel) setOllamaModel(status.ollamaModel)
  }, [status, cloudProvider])

  const buildCloudPatch = useCallback(
    (
      provider: 'openai' | 'gemini',
      nextBaseUrl: string,
      nextModel: string,
      nextTemp: number,
      nextMaxTokens: number,
    ) => {
      const cleanUrl = nextBaseUrl.trim() || PROVIDER_PRESETS[provider].baseUrl
      const cleanModel = nextModel.trim() || PROVIDER_PRESETS[provider].defaultModel
      providerDraftsRef.current[provider] = { baseUrl: cleanUrl, model: cleanModel }
      return {
        aiProvider: provider,
        aiBaseUrl: cleanUrl,
        aiModel: cleanModel,
        ...(provider === 'gemini'
          ? { aiGeminiBaseUrl: cleanUrl, aiGeminiModel: cleanModel }
          : { aiOpenaiBaseUrl: cleanUrl, aiOpenaiModel: cleanModel }),
        aiTemperature: nextTemp,
        aiMaxTokens: nextMaxTokens,
      }
    },
    [],
  )

  const scheduleCloudAutoSave = useCallback(
    (
      provider: 'openai' | 'gemini',
      nextBaseUrl: string,
      nextModel: string,
      nextTemp: number,
      nextMaxTokens: number,
    ) => {
      cloudDirtyRef.current = true
      if (cloudSaveTimerRef.current !== null) window.clearTimeout(cloudSaveTimerRef.current)
      cloudSaveTimerRef.current = window.setTimeout(() => {
        cloudSaveTimerRef.current = null
        const patch = buildCloudPatch(provider, nextBaseUrl, nextModel, nextTemp, nextMaxTokens)
        void api.store
          .updateSettings(patch)
          .then(() => {
            cloudDirtyRef.current = false
            return onRefreshAll()
          })
          .catch(() => {})
      }, 450)
    },
    [buildCloudPatch, onRefreshAll],
  )

  // Flush tự động khi rời tab Cầu nối nếu người dùng vừa gõ tên model mà chưa bấm Lưu
  useEffect(
    () => () => {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current)
        cloudSaveTimerRef.current = null
      }
      if (cloudDirtyRef.current) {
        const { cloudProvider: p, baseUrl: u, model: m, temperature: t, maxTokens: mt } =
          latestCloudRef.current
        cloudDirtyRef.current = false
        void api.store.updateSettings(buildCloudPatch(p, u, m, t, mt)).catch(() => {})
      }
    },
    [buildCloudPatch],
  )

  const loadWsAndMcp = useCallback(async () => {
    try {
      const [wsCfg, mcp] = await Promise.all([
        api.ai.ws.getConfig(),
        api.ai.mcp.list(projectPath),
      ])
      setWsConfig(wsCfg)
      setWsUrlInput(wsCfg.url)
      setMcpData(mcp)
    } catch {}
  }, [projectPath])

  const fetchOllamaModels = useCallback(async () => {
    setLoadingOllama(true)
    try {
      const list = await api.ai.models(projectPath, 'ollama')
      setOllamaModels(list || [])
    } catch {
      setOllamaModels([])
    } finally {
      setLoadingOllama(false)
    }
  }, [projectPath])

  const fetchCloudModels = useCallback(async () => {
    setLoadingCloudModels(true)
    try {
      const list = await api.ai.models(projectPath, 'api')
      setCloudModels(list || [])
    } catch {
      setCloudModels([])
    } finally {
      setLoadingCloudModels(false)
    }
  }, [projectPath])

  useEffect(() => {
    void loadWsAndMcp()
  }, [loadWsAndMcp])

  useEffect(() => {
    if (viewBridge === 'ollama') void fetchOllamaModels()
  }, [viewBridge, fetchOllamaModels])

  const handleChooseProvider = async (next: 'openai' | 'gemini') => {
    // Đang chọn đúng provider này rồi → tuyệt đối KHÔNG reset model tuỳ chỉnh (vd: gemini-4-hydrogen)!
    if (next === cloudProvider) return

    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current)
      cloudSaveTimerRef.current = null
    }

    // Lưu giữ model hiện tại vào khe của provider vừa rời đi trước khi chuyển
    const prevUrl = baseUrl.trim() || PROVIDER_PRESETS[cloudProvider].baseUrl
    const prevModel = model.trim() || PROVIDER_PRESETS[cloudProvider].defaultModel
    providerDraftsRef.current[cloudProvider] = { baseUrl: prevUrl, model: prevModel }

    // Khôi phục đúng model & Base URL đã lưu của provider đích (không ép về mặc định)
    const savedTarget =
      providerDraftsRef.current[next] ??
      status?.providerConfigs?.[next] ?? {
        baseUrl: PROVIDER_PRESETS[next].baseUrl,
        model: PROVIDER_PRESETS[next].defaultModel,
      }

    setCloudProvider(next)
    setBaseUrl(savedTarget.baseUrl)
    setModel(savedTarget.model)
    cloudDirtyRef.current = false
    setTestResult(null)
    setCloudModels([])
    try {
      await api.store.updateSettings({
        ...(cloudProvider === 'gemini'
          ? { aiGeminiBaseUrl: prevUrl, aiGeminiModel: prevModel }
          : { aiOpenaiBaseUrl: prevUrl, aiOpenaiModel: prevModel }),
        aiProvider: next,
        aiBaseUrl: savedTarget.baseUrl,
        aiModel: savedTarget.model,
        ...(next === 'gemini'
          ? { aiGeminiBaseUrl: savedTarget.baseUrl, aiGeminiModel: savedTarget.model }
          : { aiOpenaiBaseUrl: savedTarget.baseUrl, aiOpenaiModel: savedTarget.model }),
      })
      await onRefreshAll()
    } catch (err) {
      onNotify('err', (err as Error).message)
    }
  }

  const handleSaveCloudSettings = async (silent = false) => {
    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current)
      cloudSaveTimerRef.current = null
    }
    const patch = buildCloudPatch(cloudProvider, baseUrl, model, temperature, maxTokens)
    try {
      await api.store.updateSettings(patch)
      cloudDirtyRef.current = false
      await onRefreshAll()
      if (!silent) {
        onNotify('ok', `Đã lưu cấu hình ${PROVIDER_PRESETS[cloudProvider].label} (${patch.aiModel}).`)
      }
    } catch (err) {
      onNotify('err', `Lỗi lưu cấu hình: ${(err as Error).message}`)
    }
  }

  const handleSaveKey = async () => {
    const trimmed = apiKeyInput.trim()
    if (!trimmed) return
    setSavingKey(true)
    try {
      const res = await api.ai.saveKey(trimmed, cloudProvider)
      setApiKeyInput('')
      if (res.provider !== cloudProvider) {
        const savedTarget =
          providerDraftsRef.current[res.provider] ??
          status?.providerConfigs?.[res.provider] ?? {
            baseUrl: PROVIDER_PRESETS[res.provider].baseUrl,
            model: PROVIDER_PRESETS[res.provider].defaultModel,
          }
        setCloudProvider(res.provider)
        setBaseUrl(savedTarget.baseUrl)
        setModel(savedTarget.model)
        cloudDirtyRef.current = false
        await api.store.updateSettings(
          buildCloudPatch(res.provider, savedTarget.baseUrl, savedTarget.model, temperature, maxTokens),
        )
      }
      await onRefreshAll()
      onNotify('ok', `Đã lưu khoá ${res.provider === 'gemini' ? 'Gemini' : 'OpenAI'} (${res.masked}).`)
      void fetchCloudModels()
    } catch (err) {
      onNotify('err', (err as Error).message)
    } finally {
      setSavingKey(false)
    }
  }

  const handleClearKey = async () => {
    try {
      await api.ai.clearKey(cloudProvider)
      setCloudModels([])
      setTestResult(null)
      await onRefreshAll()
      onNotify('info', `Đã xoá khoá API cho ${cloudProvider === 'gemini' ? 'Google Gemini' : 'OpenAI'}.`)
    } catch (err) {
      onNotify('err', (err as Error).message)
    }
  }

  const handleTestCloud = async () => {
    setTesting(true)
    setTestResult(null)
    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current)
      cloudSaveTimerRef.current = null
    }
    try {
      await api.store.updateSettings(
        buildCloudPatch(cloudProvider, baseUrl, model, temperature, maxTokens),
      )
      cloudDirtyRef.current = false
      const res = await api.ai.test(projectPath, 'api')
      setTestResult(res)
      if (res.ok && res.models?.length) {
        setCloudModels(res.models.map((id) => ({ id, name: id })))
      }
      await onRefreshAll()
    } catch (err) {
      setTestResult({
        ok: false,
        message: (err as Error).message,
        latencyMs: 0,
      })
    } finally {
      setTesting(false)
    }
  }

  const handleSaveOllama = async (nextModel?: string) => {
    const cleanUrl = ollamaUrl.trim() || 'http://localhost:11434'
    const chosenModel = (nextModel ?? ollamaModel).trim() || 'qwen2.5-coder'
    setOllamaModel(chosenModel)
    try {
      await api.store.updateSettings({
        aiOllamaUrl: cleanUrl,
        aiOllamaModel: chosenModel,
      })
      await onRefreshAll()
      onNotify('ok', `Ollama Local: ${chosenModel} @ ${cleanUrl}`)
    } catch (err) {
      onNotify('err', (err as Error).message)
    }
  }

  const handleSaveWsUrl = async () => {
    setWsBusy(true)
    try {
      const next = await api.ai.ws.setUrl(wsUrlInput.trim())
      setWsConfig(next)
      await onRefreshAll()
      onNotify('ok', `Đã lưu địa chỉ IDE WebSocket: ${next.url}`)
    } catch (err) {
      onNotify('err', (err as Error).message)
    } finally {
      setWsBusy(false)
    }
  }

  const handleWsConnect = async () => {
    if (!projectPath) {
      onNotify('err', 'Hãy mở dự án trước khi kết nối IDE WebSocket.')
      return
    }
    setWsBusy(true)
    try {
      const res = await api.ai.ws.connect(projectPath, projectId)
      const nextCfg = await api.ai.ws.getConfig()
      setWsConfig(nextCfg)
      await onRefreshAll()
      if (res.ok) onNotify('ok', 'Đã kết nối & xác thực HMAC với IDE WebSocket!')
      else onNotify('err', res.error || 'Không thể kết nối IDE WebSocket.')
    } catch (err) {
      onNotify('err', (err as Error).message)
    } finally {
      setWsBusy(false)
    }
  }

  const handleWsDisconnect = async () => {
    await api.ai.ws.disconnect()
    setWsConfig(await api.ai.ws.getConfig())
    await onRefreshAll()
    onNotify('info', 'Đã ngắt kết nối IDE WebSocket.')
  }

  const handleAddMcp = async () => {
    const name = mcpName.trim()
    const command = mcpCmd.trim()
    if (!name || !command) {
      onNotify('err', 'Cần nhập tên và lệnh khởi chạy MCP server.')
      return
    }
    if (mcpScope === 'project' && !projectPath) {
      onNotify('err', 'Chưa mở dự án để lưu MCP dự án.')
      return
    }
    const existing = mcpScope === 'project' ? mcpData?.project ?? [] : mcpData?.global ?? []
    const parsedArgs = mcpArgs.trim() ? mcpArgs.trim().split(/\s+/) : []
    const nextServers: AiMcpServerConfig[] = [
      ...existing.filter((s) => s.name !== name),
      { name, command, ...(parsedArgs.length ? { args: parsedArgs } : {}) },
    ]
    setSavingMcp(true)
    try {
      const updated = await api.ai.mcp.save(mcpScope, nextServers, projectPath)
      setMcpData(updated)
      setMcpName('')
      setMcpCmd('')
      setMcpArgs('')
      onNotify('ok', `Đã thêm MCP server "${name}" (${mcpScope === 'project' ? 'Dự án' : 'Toàn cục'}).`)
    } catch (err) {
      onNotify('err', (err as Error).message)
    } finally {
      setSavingMcp(false)
    }
  }

  const handleRemoveMcp = async (scope: 'global' | 'project', name: string) => {
    const existing = scope === 'project' ? mcpData?.project ?? [] : mcpData?.global ?? []
    const next = existing.filter((s) => s.name !== name)
    try {
      const updated = await api.ai.mcp.save(scope, next, projectPath)
      setMcpData(updated)
      onNotify('info', `Đã xoá MCP server "${name}".`)
    } catch (err) {
      onNotify('err', (err as Error).message)
    }
  }

  const bridgeCards: Array<{ kind: AiBridgeKind; title: string; icon: typeof Cloud }> = [
    { kind: 'api', title: 'API Cloud', icon: Cloud },
    { kind: 'ollama', title: 'Ollama Local', icon: Cpu },
    { kind: 'cli', title: 'CLI Agents', icon: Terminal },
    { kind: 'ide', title: 'IDE WebSocket', icon: Plug },
  ]

  const currentProviderKey =
    cloudProvider === 'gemini' ? status?.keys?.gemini : status?.keys?.openai
  const currentBridgeObj = bridges.find((b) => b.kind === viewBridge)

  return (
    <div className="pm-ai-list">
      <div className="pm-ai-list__hd">
        <span>Cầu nối AI &amp; MCP</span>
        <button
          type="button"
          className="btn xs ghost"
          onClick={() => {
            void onRefreshAll()
            void loadWsAndMcp()
          }}
          title="Kiểm tra lại toàn bộ cầu nối"
        >
          <RefreshCw size={11} /> Kiểm tra lại
        </button>
      </div>

      {/* Lưới 4 cầu nối */}
      <div className="pm-ai-bridge-grid">
        {bridgeCards.map(({ kind, title, icon: Icon }) => {
          const info = bridges.find((b) => b.kind === kind)
          const isCurrentActive = activeBridge === kind
          const isViewing = viewBridge === kind
          return (
            <button
              key={kind}
              type="button"
              className={`pm-ai-bridge-card ${isViewing ? 'is-viewing' : ''} ${isCurrentActive ? 'is-active' : ''}`}
              onClick={() => setViewBridge(kind)}
            >
              <div className="pm-ai-bridge-card__top">
                <Icon size={13} />
                <span className={`pm-ai-dot is-${info?.status || 'offline'}`} />
              </div>
              <b>{title}</b>
              <span className="pm-ai-bridge-card__sub">
                {isCurrentActive
                  ? 'Đang dùng'
                  : info?.status === 'online'
                    ? info.latencyMs
                      ? `${info.latencyMs}ms`
                      : 'Sẵn sàng'
                    : info?.status === 'local'
                      ? 'Cục bộ'
                      : 'Ngoại tuyến'}
              </span>
            </button>
          )
        })}
      </div>

      {/* Nút chọn cầu nối này làm cầu nối đang hoạt động */}
      <div className="pm-ai-bridge-active-bar">
        <div className="pm-ai-bridge-active-bar__info">
          <span className={`pm-ai-dot is-${currentBridgeObj?.status || 'offline'}`} />
          <span>{currentBridgeObj?.detail || 'Chưa kiểm tra'}</span>
        </div>
        {activeBridge === viewBridge ? (
          <span className="pm-ai-badge is-done">
            <Check size={10} /> Đang kích hoạt
          </span>
        ) : (
          <button
            type="button"
            className="btn xs primary"
            onClick={() => void onSelectBridge(viewBridge)}
          >
            <Zap size={10} /> Dùng cầu nối này
          </button>
        )}
      </div>

      {/* ══════════════════════ 1. API CLOUD ══════════════════════ */}
      {viewBridge === 'api' && (
        <div className="pm-ai-card-box">
          <div className="pm-ai-form-row">
            <label>Nhà cung cấp Cloud</label>
            <div className="pm-ai-seg" style={{ width: '100%' }}>
              <button
                type="button"
                className={cloudProvider === 'openai' ? 'is-active' : ''}
                onClick={() => void handleChooseProvider('openai')}
                style={{ flex: 1 }}
              >
                OpenAI / Tương thích
              </button>
              <button
                type="button"
                className={cloudProvider === 'gemini' ? 'is-active' : ''}
                onClick={() => void handleChooseProvider('gemini')}
                style={{ flex: 1 }}
              >
                Google Gemini
              </button>
            </div>
          </div>

          <div className="pm-ai-form-row">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <Key size={10} style={{ marginRight: 4 }} />
                Khoá API ({PROVIDER_PRESETS[cloudProvider].label})
              </span>
              {currentProviderKey?.present ? (
                <span className="pm-ai-key-ok">✓ {currentProviderKey.masked}</span>
              ) : (
                <span className="pm-ai-muted">Chưa có khoá</span>
              )}
            </label>
            <div className="pm-ai-inline-row">
              <input
                type="password"
                className="pm-ai-field"
                placeholder={
                  currentProviderKey?.present
                    ? 'Nhập khoá mới để thay thế...'
                    : PROVIDER_PRESETS[cloudProvider].placeholderKey
                }
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveKey()
                }}
              />
              <button
                type="button"
                className="btn xs primary"
                disabled={savingKey || !apiKeyInput.trim()}
                onClick={() => void handleSaveKey()}
              >
                {savingKey ? '…' : 'Lưu'}
              </button>
              {currentProviderKey?.present && (
                <button
                  type="button"
                  className="btn xs ghost is-danger"
                  onClick={() => void handleClearKey()}
                  title="Xoá khoá API này"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
            <span className="pm-ai-hint">
              Khoá OpenAI và Gemini được lưu riêng trong <code>pixelmind.env</code>, không ghi đè chéo nhau.
            </span>
          </div>

          <div className="pm-ai-form-row">
            <label>Base URL</label>
            <input
              type="text"
              className="pm-ai-field pm-ai-field--mono"
              value={baseUrl}
              onChange={(e) => {
                const next = e.target.value
                setBaseUrl(next)
                scheduleCloudAutoSave(cloudProvider, next, model, temperature, maxTokens)
              }}
              onBlur={() => void handleSaveCloudSettings(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveCloudSettings()
              }}
              placeholder={PROVIDER_PRESETS[cloudProvider].baseUrl}
            />
          </div>

          <div className="pm-ai-form-row">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Model</span>
              <button
                type="button"
                className="btn xs ghost"
                disabled={loadingCloudModels}
                onClick={() => void fetchCloudModels()}
              >
                <RefreshCw size={10} className={loadingCloudModels ? 'pm-spin' : ''} /> Tải danh sách
              </button>
            </label>
            <input
              type="text"
              className="pm-ai-field pm-ai-field--mono"
              value={model}
              onChange={(e) => {
                const next = e.target.value
                setModel(next)
                scheduleCloudAutoSave(cloudProvider, baseUrl, next, temperature, maxTokens)
              }}
              onBlur={() => void handleSaveCloudSettings(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveCloudSettings()
              }}
              placeholder={PROVIDER_PRESETS[cloudProvider].defaultModel}
              list="pm-ai-cloud-models"
            />
            {cloudModels.length > 0 && (
              <select
                className="pm-ai-field"
                value={cloudModels.some((m) => m.id === model) ? model : ''}
                onChange={(e) => {
                  const chosen = e.target.value
                  if (!chosen) return
                  setModel(chosen)
                  cloudDirtyRef.current = false
                  void api.store
                    .updateSettings(buildCloudPatch(cloudProvider, baseUrl, chosen, temperature, maxTokens))
                    .then(() => onRefreshAll())
                }}
              >
                <option value="">— Chọn nhanh từ {cloudModels.length} model khả dụng —</option>
                {cloudModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="pm-ai-grid-2">
            <div className="pm-ai-form-row">
              <label>Temperature ({temperature.toFixed(2)})</label>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={temperature}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setTemperature(next)
                  scheduleCloudAutoSave(cloudProvider, baseUrl, model, next, maxTokens)
                }}
                onMouseUp={() => void handleSaveCloudSettings(true)}
              />
            </div>
            <div className="pm-ai-form-row">
              <label>Max Tokens</label>
              <input
                type="number"
                className="pm-ai-field"
                min={512}
                max={32768}
                step={512}
                value={maxTokens}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setMaxTokens(next)
                  scheduleCloudAutoSave(cloudProvider, baseUrl, model, temperature, next)
                }}
                onBlur={() => void handleSaveCloudSettings(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveCloudSettings()
                }}
              />
            </div>
          </div>

          <div className="pm-ai-inline-row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <button type="button" className="btn xs" onClick={() => void handleSaveCloudSettings()}>
              Lưu cấu hình
            </button>
            <button
              type="button"
              className="btn xs primary"
              disabled={testing}
              onClick={() => void handleTestCloud()}
            >
              <RefreshCw size={10} className={testing ? 'pm-spin' : ''} />{' '}
              {testing ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
            </button>
          </div>

          {testResult && (
            <div className={`pm-ai-test-result is-${testResult.ok ? 'ok' : 'err'}`}>
              <b>{testResult.ok ? `✓ Kết nối tốt (${testResult.latencyMs}ms)` : '✗ Kết nối thất bại'}</b>
              <span>{testResult.message}</span>
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════ 2. OLLAMA LOCAL ══════════════════════ */}
      {viewBridge === 'ollama' && (
        <div className="pm-ai-card-box">
          <div className="pm-ai-form-row">
            <label>Địa chỉ Ollama Host</label>
            <div className="pm-ai-inline-row">
              <input
                type="text"
                className="pm-ai-field pm-ai-field--mono"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://localhost:11434"
              />
              <button
                type="button"
                className="btn xs primary"
                onClick={() => {
                  void handleSaveOllama().then(() => fetchOllamaModels())
                }}
              >
                Lưu &amp; Quét
              </button>
            </div>
          </div>

          <div className="pm-ai-form-row">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Model Ollama đang chọn</span>
              <button
                type="button"
                className="btn xs ghost"
                disabled={loadingOllama}
                onClick={() => void fetchOllamaModels()}
              >
                <RefreshCw size={10} className={loadingOllama ? 'pm-spin' : ''} /> Quét model
              </button>
            </label>
            <input
              type="text"
              className="pm-ai-field pm-ai-field--mono"
              value={ollamaModel}
              onChange={(e) => setOllamaModel(e.target.value)}
              onBlur={() => void handleSaveOllama()}
              placeholder="qwen2.5-coder"
            />
          </div>

          {ollamaModels.length > 0 ? (
            <div className="pm-ai-model-chips">
              {ollamaModels.map((m) => {
                const gb = m.size ? `${(m.size / 1e9).toFixed(1)} GB` : ''
                const isPicked = ollamaModel === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`pm-ai-model-chip ${isPicked ? 'is-on' : ''}`}
                    onClick={() => void handleSaveOllama(m.id)}
                  >
                    <span>{m.id}</span>
                    {gb && <em>{gb}</em>}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="pm-ai-hint">
              {loadingOllama
                ? 'Đang kết nối Ollama tại /api/tags…'
                : 'Chưa thấy model Ollama nào. Hãy chạy `ollama serve` và kéo model (vd: `ollama pull qwen2.5-coder`).'}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════ 3. CLI AGENTS & MCP ══════════════════════ */}
      {viewBridge === 'cli' && (
        <>
          <div className="pm-ai-card-box">
            <div className="pm-ai-card-box__hd">
              <span>
                <Terminal size={12} /> CLI Agents trên máy (
                {detectedClis.filter((c) => c.installed && c.supportsRun).length} chạy được)
              </span>
              <button
                type="button"
                className="btn xs ghost"
                disabled={scanningClis}
                onClick={() => void onScanClis()}
              >
                <RefreshCw size={10} className={scanningClis ? 'pm-spin' : ''} /> Quét lại
              </button>
            </div>

            <div className="pm-ai-cli-list">
              {detectedClis.map((cli) => {
                const runnable = cli.installed && cli.supportsRun
                const isSelected = selectedCli?.id === cli.id && activeBridge === 'cli'
                return (
                  <button
                    key={cli.id}
                    type="button"
                    className={`pm-ai-cli-row ${isSelected ? 'is-active' : ''} ${runnable ? '' : 'is-dim'}`}
                    disabled={!runnable}
                    onClick={() => void onSelectCli(cli)}
                    title={cli.path || cli.description}
                  >
                    <span className={`pm-ai-dot is-${runnable ? 'local' : 'offline'}`} />
                    <span className="pm-ai-cli-row__main">
                      <b>{cli.name}</b>
                      <span>
                        {cli.installed
                          ? [
                              cli.version ? `v${cli.version}` : 'Đã cài',
                              cli.auth === 'ok'
                                ? 'đã đăng nhập'
                                : cli.auth === 'missing'
                                  ? 'chưa đăng nhập'
                                  : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : cli.note || 'Chưa cài đặt'}
                      </span>
                    </span>
                    {isSelected ? (
                      <Check size={12} />
                    ) : (
                      cli.installed && (
                        <span className="pm-ai-badge">{runnable ? 'Chọn' : 'Chỉ quét'}</span>
                      )
                    )}
                  </button>
                )
              })}
            </div>

            {selectedCli && (
              <div className="pm-ai-form-row" style={{ marginTop: 8 }}>
                <label>
                  Model cho <code>{selectedCli.id}</code>{' '}
                  {loadingCliModels && <span className="pm-ai-muted">(đang tải…)</span>}
                </label>
                <select
                  className="pm-ai-field"
                  value={selectedCli.model ?? ''}
                  onChange={(e) => onSelectCliModel(e.target.value || undefined)}
                >
                  <option value="">Mặc định của CLI</option>
                  {cliModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* MCP Servers */}
          <div className="pm-ai-card-box">
            <div className="pm-ai-card-box__hd">
              <span>
                <Server size={12} /> MCP Servers (cho CLI Agents)
              </span>
              <div className="pm-ai-seg">
                <button
                  type="button"
                  className={mcpScope === 'global' ? 'is-active' : ''}
                  onClick={() => setMcpScope('global')}
                >
                  Toàn cục ({mcpData?.global.length ?? 0})
                </button>
                <button
                  type="button"
                  className={mcpScope === 'project' ? 'is-active' : ''}
                  onClick={() => setMcpScope('project')}
                  disabled={!projectPath}
                >
                  Dự án ({mcpData?.project.length ?? 0})
                </button>
              </div>
            </div>

            {mcpScope === 'project' && mcpData?.projectHasFile && (
              <div className="pm-ai-hint" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <ShieldCheck size={11} style={{ color: mcpData.projectTrusted ? 'var(--ok)' : 'var(--warn)' }} />
                <span>
                  {mcpData.projectTrusted
                    ? 'Tệp .pixelmind/mcp.json đã được xác thực tin cậy (SHA-256).'
                    : 'Tệp .pixelmind/mcp.json chưa được tin cậy — sẽ hỏi xác nhận trước khi nạp.'}
                </span>
              </div>
            )}

            <div className="pm-ai-mcp-list">
              {(mcpScope === 'project' ? mcpData?.project ?? [] : mcpData?.global ?? []).map((srv) => (
                <div key={srv.name} className="pm-ai-mcp-row">
                  <div className="pm-ai-mcp-row__main">
                    <b>{srv.name}</b>
                    <code>{[srv.command, ...(srv.args ?? [])].join(' ')}</code>
                  </div>
                  <button
                    type="button"
                    className="btn xs ghost is-danger"
                    onClick={() => void handleRemoveMcp(mcpScope, srv.name)}
                    title="Xoá MCP server này"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
              {(mcpScope === 'project' ? mcpData?.project ?? [] : mcpData?.global ?? []).length === 0 && (
                <div className="pm-ai-hint">Chưa cấu hình MCP server nào ở phạm vi này.</div>
              )}
            </div>

            <div className="pm-ai-mcp-add">
              <input
                type="text"
                className="pm-ai-field"
                placeholder="Tên (vd: github)"
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
              />
              <input
                type="text"
                className="pm-ai-field pm-ai-field--mono"
                placeholder="Lệnh (vd: npx)"
                value={mcpCmd}
                onChange={(e) => setMcpCmd(e.target.value)}
              />
              <input
                type="text"
                className="pm-ai-field pm-ai-field--mono"
                placeholder="Tham số (vd: -y @mcp/server)"
                value={mcpArgs}
                onChange={(e) => setMcpArgs(e.target.value)}
              />
              <button
                type="button"
                className="btn xs primary"
                disabled={savingMcp || !mcpName.trim() || !mcpCmd.trim()}
                onClick={() => void handleAddMcp()}
              >
                <Plus size={10} /> Thêm MCP
              </button>
            </div>
          </div>
        </>
      )}

      {/* ══════════════════════ 4. IDE WEBSOCKET ══════════════════════ */}
      {viewBridge === 'ide' && (
        <div className="pm-ai-card-box">
          <div className="pm-ai-card-box__hd">
            <span>
              <Plug size={12} /> IDE WebSocket Bridge (Loopback + HMAC)
            </span>
            <span className={`pm-ai-badge ${wsConfig?.connected ? 'is-done' : ''}`}>
              {wsConfig?.connected ? 'Đã kết nối' : 'Chưa kết nối'}
            </span>
          </div>

          <div className="pm-ai-form-row">
            <label>Địa chỉ WebSocket cục bộ (chỉ 127.0.0.1 / localhost)</label>
            <div className="pm-ai-inline-row">
              <input
                type="text"
                className="pm-ai-field pm-ai-field--mono"
                value={wsUrlInput}
                onChange={(e) => setWsUrlInput(e.target.value)}
                placeholder="ws://127.0.0.1:45678"
              />
              <button type="button" className="btn xs" disabled={wsBusy} onClick={() => void handleSaveWsUrl()}>
                Lưu
              </button>
            </div>
          </div>

          <div className="pm-ai-inline-row" style={{ gap: 6 }}>
            {!wsConfig?.connected ? (
              <button
                type="button"
                className="btn xs primary"
                disabled={wsBusy || !projectPath}
                onClick={() => void handleWsConnect()}
              >
                <Wifi size={11} /> {wsBusy ? 'Đang kết nối…' : 'Kết nối & Xác thực'}
              </button>
            ) : (
              <button
                type="button"
                className="btn xs is-danger-soft"
                onClick={() => void handleWsDisconnect()}
              >
                <WifiOff size={11} /> Ngắt kết nối
              </button>
            )}
          </div>

          {wsConfig?.tokenFilePath && (
            <div className="pm-ai-form-row" style={{ marginTop: 8 }}>
              <label>Tệp Token xác thực HMAC (mode 0600)</label>
              <div className="pm-ai-inline-row">
                <input
                  type="text"
                  readOnly
                  className="pm-ai-field pm-ai-field--mono"
                  value={wsConfig.tokenFilePath}
                />
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => {
                    void navigator.clipboard.writeText(wsConfig.tokenFilePath)
                    setCopiedTokenPath(true)
                    window.setTimeout(() => setCopiedTokenPath(false), 1800)
                  }}
                >
                  {copiedTokenPath ? <Check size={10} /> : <Copy size={10} />}
                </button>
              </div>
              <span className="pm-ai-hint">
                Plugin IDE đọc token này để ký <code>HMAC-SHA256(token, nonce)</code> khi bắt tay. PixelMind chỉ cho phép tool chỉ-đọc qua cầu nối này.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
