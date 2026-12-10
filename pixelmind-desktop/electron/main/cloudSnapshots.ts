/* ══════════════════════════════════════════════════════════════
   D1-24: CLOUD SNAPSHOTS BUILDER & PARSER (MAIN PROCESS)
   Module thuần đóng gói/giải mã snapshot với schemaVersion.
   ══════════════════════════════════════════════════════════════ */

import type {
  BreakpointToken,
  ColorToken,
  CustomCssVarToken,
  DesignTokens,
  RadiusToken,
  Settings,
  SpacingToken,
  TypographyToken,
} from '../../shared/types.ts'

export const CLOUD_SCHEMA_VERSION = 1

/** Strict allowlist các trường giao diện/soạn thảo an toàn được phép đồng bộ Cloud.
 *  Tuyệt đối loại trừ deploy*, ai*, defaultScript, preferredPort, cloudWorkspaceId. */
export const SYNCABLE_SETTINGS_KEYS = [
  'theme',
  'accent',
  'fontSize',
  'windowZoom',
  'reducedMotion',
  'editorFontFamily',
  'editorFontSize',
  'canvasGrid',
  'smartGuides',
  'syncCanvasToTree',
  'hoverOutline',
  'canvasStyleSync',
  'autoSave',
  'autoPreview',
  'previewMode',
  'confirmDelete',
  'confirmQuitRunning',
  'showHidden',
  'openLastProject',
  'clearConsoleOnRun',
  'maxLogLines',
] as const satisfies ReadonlyArray<keyof Settings>

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const FONT_FAMILY_RE = /^[A-Za-z0-9 _-]{1,64}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function sanitizeSyncableSettings(raw: Record<string, unknown>): Partial<Settings> {
  const out: Partial<Settings> = {}
  const pick = (key: (typeof SYNCABLE_SETTINGS_KEYS)[number]): unknown =>
    Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined

  const theme = pick('theme')
  if (theme === 'dark' || theme === 'light' || theme === 'system') out.theme = theme

  const accent = pick('accent')
  if (typeof accent === 'string' && HEX_COLOR_RE.test(accent)) out.accent = accent

  const fontSize = pick('fontSize')
  if (isIntInRange(fontSize, 10, 24)) out.fontSize = fontSize

  const windowZoom = pick('windowZoom')
  if (typeof windowZoom === 'number' && Number.isFinite(windowZoom) && windowZoom >= 50 && windowZoom <= 200) {
    out.windowZoom = windowZoom
  }

  const editorFontFamily = pick('editorFontFamily')
  if (typeof editorFontFamily === 'string') {
    const trimmed = editorFontFamily.trim()
    if (FONT_FAMILY_RE.test(trimmed)) out.editorFontFamily = trimmed
  }

  const editorFontSize = pick('editorFontSize')
  if (isIntInRange(editorFontSize, 10, 28)) out.editorFontSize = editorFontSize

  const canvasStyleSync = pick('canvasStyleSync')
  if (canvasStyleSync === 'auto' || canvasStyleSync === 'inline' || canvasStyleSync === 'tailwind') {
    out.canvasStyleSync = canvasStyleSync
  }

  const previewMode = pick('previewMode')
  if (previewMode === 'embedded' || previewMode === 'browser') out.previewMode = previewMode

  const maxLogLines = pick('maxLogLines')
  if (isIntInRange(maxLogLines, 100, 20000)) out.maxLogLines = maxLogLines

  const boolKeys = [
    'reducedMotion',
    'canvasGrid',
    'smartGuides',
    'syncCanvasToTree',
    'hoverOutline',
    'autoSave',
    'autoPreview',
    'confirmDelete',
    'confirmQuitRunning',
    'showHidden',
    'openLastProject',
    'clearConsoleOnRun',
  ] as const
  for (const key of boolKeys) {
    const val = pick(key)
    if (typeof val === 'boolean') out[key] = val
  }

  return out
}

export function buildSettingsSnapshot(settings: Settings): { schemaVersion: number; settings: Partial<Settings> } {
  return {
    schemaVersion: CLOUD_SCHEMA_VERSION,
    settings: sanitizeSyncableSettings(settings as unknown as Record<string, unknown>),
  }
}

export function readSettingsPayload(payload: unknown): Partial<Settings> | null {
  if (!isPlainObject(payload)) return null
  if (payload.schemaVersion !== CLOUD_SCHEMA_VERSION) return null
  if (!isPlainObject(payload.settings)) return null

  const clean = sanitizeSyncableSettings(payload.settings)
  if (Object.keys(clean).length === 0) return null
  return clean
}

export function buildTokensSnapshot(tokens: DesignTokens): { schemaVersion: number; tokens: DesignTokens } {
  return {
    schemaVersion: CLOUD_SCHEMA_VERSION,
    tokens,
  }
}

const COLOR_CATEGORIES = new Set(['brand', 'background', 'status', 'neutral'])
const BREAKPOINT_ICONS = new Set(['mobile', 'tablet', 'desktop', 'wide'])
const CUSTOM_VAR_CATEGORIES = new Set(['layout', 'effect', 'z-index', 'color', 'other'])

function isNonEmptyStr(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function parseArray<T>(raw: unknown, parseItem: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw)) return null
  const out: T[] = []
  for (const item of raw) {
    const parsed = parseItem(item)
    if (!parsed) return null
    out.push(parsed)
  }
  return out
}

function parseColorToken(raw: unknown): ColorToken | null {
  if (!isPlainObject(raw)) return null
  if (!isNonEmptyStr(raw.id) || typeof raw.name !== 'string' || !isNonEmptyStr(raw.value)) return null
  if (typeof raw.category !== 'string' || !COLOR_CATEGORIES.has(raw.category)) return null
  return { id: raw.id, name: raw.name, value: raw.value, category: raw.category as ColorToken['category'] }
}

function parseTypographyToken(raw: unknown): TypographyToken | null {
  if (!isPlainObject(raw)) return null
  if (!isNonEmptyStr(raw.id) || typeof raw.name !== 'string' || !isNonEmptyStr(raw.fontSize) || !isNonEmptyStr(raw.lineHeight)) {
    return null
  }
  if (raw.fontWeight !== undefined && typeof raw.fontWeight !== 'string') return null
  const out: TypographyToken = { id: raw.id, name: raw.name, fontSize: raw.fontSize, lineHeight: raw.lineHeight }
  if (raw.fontWeight !== undefined) out.fontWeight = raw.fontWeight
  return out
}

function parseValueToken(raw: unknown): SpacingToken | null {
  if (!isPlainObject(raw)) return null
  if (!isNonEmptyStr(raw.id) || typeof raw.name !== 'string' || !isNonEmptyStr(raw.value)) return null
  return { id: raw.id, name: raw.name, value: raw.value }
}

function parseBreakpointToken(raw: unknown): BreakpointToken | null {
  if (!isPlainObject(raw)) return null
  if (!isNonEmptyStr(raw.id) || typeof raw.name !== 'string') return null
  if (typeof raw.minWidth !== 'number' || !Number.isFinite(raw.minWidth) || raw.minWidth < 0) return null
  if (raw.maxWidth !== undefined && (typeof raw.maxWidth !== 'number' || !Number.isFinite(raw.maxWidth) || raw.maxWidth < 0)) {
    return null
  }
  if (raw.icon !== undefined && (typeof raw.icon !== 'string' || !BREAKPOINT_ICONS.has(raw.icon))) return null
  if (raw.description !== undefined && typeof raw.description !== 'string') return null
  const out: BreakpointToken = { id: raw.id, name: raw.name, minWidth: raw.minWidth }
  if (raw.maxWidth !== undefined) out.maxWidth = raw.maxWidth
  if (raw.icon !== undefined) out.icon = raw.icon as BreakpointToken['icon']
  if (raw.description !== undefined) out.description = raw.description
  return out
}

function parseCustomCssVarToken(raw: unknown): CustomCssVarToken | null {
  if (!isPlainObject(raw)) return null
  if (!isNonEmptyStr(raw.id) || !isNonEmptyStr(raw.name) || typeof raw.value !== 'string') return null
  if (raw.category !== undefined && (typeof raw.category !== 'string' || !CUSTOM_VAR_CATEGORIES.has(raw.category))) return null
  if (raw.scope !== undefined && typeof raw.scope !== 'string') return null
  if (raw.description !== undefined && typeof raw.description !== 'string') return null
  const out: CustomCssVarToken = { id: raw.id, name: raw.name, value: raw.value }
  if (raw.category !== undefined) out.category = raw.category as CustomCssVarToken['category']
  if (raw.scope !== undefined) out.scope = raw.scope
  if (raw.description !== undefined) out.description = raw.description
  return out
}

export function readTokensPayload(payload: unknown): DesignTokens | null {
  if (!isPlainObject(payload)) return null
  if (payload.schemaVersion !== CLOUD_SCHEMA_VERSION) return null
  if (!isPlainObject(payload.tokens)) return null

  const t = payload.tokens
  const colors = parseArray(t.colors, parseColorToken)
  const typography = parseArray(t.typography, parseTypographyToken)
  const spacing = parseArray(t.spacing, parseValueToken)
  const radius = parseArray(t.radius, parseValueToken) as RadiusToken[] | null
  if (!colors || !typography || !spacing || !radius) return null

  const clean: DesignTokens = { colors, typography, spacing, radius }
  if (t.breakpoints !== undefined) {
    const breakpoints = parseArray(t.breakpoints, parseBreakpointToken)
    if (!breakpoints) return null
    clean.breakpoints = breakpoints
  }
  if (t.customVars !== undefined) {
    const customVars = parseArray(t.customVars, parseCustomCssVarToken)
    if (!customVars) return null
    clean.customVars = customVars
  }
  if (t.updatedAt !== undefined && typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt)) {
    clean.updatedAt = t.updatedAt
  }

  return clean
}
