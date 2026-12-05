/* Ghi nhớ trạng thái bố cục giao diện giữa các lần mở app.
   Chỉ lưu cờ bật/tắt của các panel — không lưu trạng thái canvas/máy chủ chạy. */

export const LAYOUT_KEYS = {
  sidebar: 'pm.layout.v2.sidebar',
  bottomPanel: 'pm.layout.v2.bottomPanel',
  rightPanel: 'pm.layout.v2.rightPanel',
  aiPanel: 'pm.layout.v2.aiPanel',
  logCollapsed: 'pm.layout.v2.logCollapsed',
  searchInclude: 'pm.search.includeGlobs',
  searchExclude: 'pm.search.excludeGlobs',
} as const

/** Đọc cờ bật/tắt đã lưu; giá trị lỗi hoặc chưa có thì dùng mặc định. */
export const readStoredFlag = (key: string, fallback: boolean): boolean => {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return fallback
    return raw === '1'
  } catch {
    return fallback
  }
}

export const persistFlag = (key: string, value: boolean): void => {
  try {
    window.localStorage.setItem(key, value ? '1' : '0')
  } catch {
    /* localStorage không khả dụng — bỏ qua */
  }
}

/** Đọc chuỗi tuỳ chọn đã lưu (ví dụ bộ lọc glob); lỗi hoặc chưa có thì dùng mặc định. */
export const readStoredText = (key: string, fallback = ''): string => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? fallback : raw
  } catch {
    return fallback
  }
}

export const persistText = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* localStorage không khả dụng — bỏ qua */
  }
}

/* ────────────── Kích thước các panel Workspace (theo từng dự án) ────────────── */

export type PanelSizeKey = 'sidebar' | 'rightPanel' | 'bottomPanel' | 'aiPanel'

export interface PanelSizeLimits {
  min: number
  max: number
}

/** Giới hạn px cho từng panel; dùng chung với prop minSize/maxSize của react-resizable-panels. */
export const PANEL_SIZE_LIMITS: Record<PanelSizeKey, PanelSizeLimits> = {
  sidebar: { min: 220, max: 520 },
  rightPanel: { min: 220, max: 460 },
  bottomPanel: { min: 60, max: 900 },
  aiPanel: { min: 220, max: 860 },
}

/** Kích thước mặc định gọn cho lần chạy đầu tiên và làm dự phòng khi dữ liệu lưu bị hỏng. */
export const PANEL_SIZE_DEFAULTS: Record<PanelSizeKey, number> = {
  sidebar: 248,
  rightPanel: 260,
  bottomPanel: 200,
  aiPanel: 330,
}

export interface FloatingRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenBox {
  left: number
  top: number
  right: number
  bottom: number
}

export const PROP_WINDOW_LIMITS = {
  defaultWidth: 360,
  defaultHeight: 520,
  minWidth: 300,
  maxWidth: 580,
  minHeight: 300,
  maxHeight: 760,
} as const

/** Giữ cửa sổ Thuộc tính nổi luôn nằm gọn trong vùng nhìn thấy được của màn hình. */
export function clampFloatingRect(
  rect: FloatingRect,
  viewportW: number,
  viewportH: number,
): FloatingRect {
  const maxW = Math.max(PROP_WINDOW_LIMITS.minWidth, Math.min(PROP_WINDOW_LIMITS.maxWidth, viewportW - 24))
  const maxH = Math.max(PROP_WINDOW_LIMITS.minHeight, Math.min(PROP_WINDOW_LIMITS.maxHeight, viewportH - 64))
  const width = Math.max(PROP_WINDOW_LIMITS.minWidth, Math.min(maxW, Math.round(rect.width)))
  const height = Math.max(PROP_WINDOW_LIMITS.minHeight, Math.min(maxH, Math.round(rect.height)))
  const maxX = Math.max(8, viewportW - width - 8)
  const maxY = Math.max(40, viewportH - height - 32)
  return {
    x: Math.max(8, Math.min(maxX, Math.round(rect.x))),
    y: Math.max(40, Math.min(maxY, Math.round(rect.y))),
    width,
    height,
  }
}

function overlapArea(a: ScreenBox, b: ScreenBox): number {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  return w * h
}

function rectToScreenBox(r: FloatingRect): ScreenBox {
  return { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height }
}

/**
 * Tự động dời cửa sổ Thuộc tính nổi sang vị trí không che phần tử đang chọn
 * (ưu tiên né sang trái → phải → dưới → trên → góc đối diện).
 * Nếu vị trí hiện tại không đè lên phần tử thì giữ nguyên.
 */
export function positionFloatingAvoidingTarget(
  current: FloatingRect,
  target: ScreenBox,
  viewportW: number,
  viewportH: number,
  gap = 18,
): FloatingRect {
  const clamped = clampFloatingRect(current, viewportW, viewportH)
  const paddedTarget: ScreenBox = {
    left: target.left - gap,
    top: target.top - gap,
    right: target.right + gap,
    bottom: target.bottom + gap,
  }

  let best = clamped
  let bestOverlap = overlapArea(rectToScreenBox(clamped), paddedTarget)
  if (bestOverlap === 0) return clamped

  const { width, height } = clamped
  const comfortableY = Math.max(56, Math.min(clamped.y, Math.round(target.top - 12)))
  const candidates: FloatingRect[] = [
    clampFloatingRect({ x: target.left - width - gap, y: comfortableY, width, height }, viewportW, viewportH),
    clampFloatingRect({ x: target.right + gap, y: comfortableY, width, height }, viewportW, viewportH),
    clampFloatingRect({ x: clamped.x, y: target.bottom + gap, width, height }, viewportW, viewportH),
    clampFloatingRect({ x: clamped.x, y: target.top - height - gap, width, height }, viewportW, viewportH),
    clampFloatingRect({ x: 16, y: 88, width, height }, viewportW, viewportH),
    clampFloatingRect({ x: viewportW - width - 52, y: 88, width, height }, viewportW, viewportH),
  ]

  for (const candidate of candidates) {
    const area = overlapArea(rectToScreenBox(candidate), paddedTarget)
    if (area < bestOverlap) {
      best = candidate
      bestOverlap = area
      if (bestOverlap === 0) return best
    }
  }

  return best
}

export type PanelSizeMap = Partial<Record<PanelSizeKey, number>>

const panelSizesKey = (projectId: string): string => `pm.panels.v2.${projectId}`

/**
 * Chuẩn hoá kích thước panel: giá trị không phải số/dương → dùng mặc định,
 * giá trị ngoài giới hạn → kẹp về [min, max]. Nhờ vậy localStorage hỏng không
 * làm vỡ bố cục.
 */
export function sanitizePanelPixels(
  value: unknown,
  limits: PanelSizeLimits,
  fallback: number,
): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback
  return Math.min(limits.max, Math.max(limits.min, Math.round(numeric)))
}

const isPanelSizeKey = (key: string): key is PanelSizeKey =>
  Object.prototype.hasOwnProperty.call(PANEL_SIZE_LIMITS, key)

/** Đọc kích thước đã lưu của một dự án; dữ liệu lỗi được bỏ qua / kẹp về giới hạn. */
export function readPanelSizes(projectId?: string | null): PanelSizeMap {
  if (!projectId) return {}
  try {
    const raw = window.localStorage.getItem(panelSizesKey(projectId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const source = parsed as Record<string, unknown>
    const sizes: PanelSizeMap = {}
    for (const key of Object.keys(source)) {
      if (!isPanelSizeKey(key)) continue
      const value = source[key]
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      sizes[key] = sanitizePanelPixels(value, PANEL_SIZE_LIMITS[key], PANEL_SIZE_DEFAULTS[key])
    }
    return sizes
  } catch {
    return {}
  }
}

/** Ghi kích thước các panel của một dự án (đã chuẩn hoá trước khi lưu). */
export function persistPanelSizes(projectId: string | null | undefined, sizes: PanelSizeMap): void {
  if (!projectId) return
  const safe: PanelSizeMap = {}
  for (const key of Object.keys(sizes)) {
    if (!isPanelSizeKey(key)) continue
    const value = sizes[key]
    if (typeof value !== 'number') continue
    safe[key] = sanitizePanelPixels(value, PANEL_SIZE_LIMITS[key], PANEL_SIZE_DEFAULTS[key])
  }
  try {
    window.localStorage.setItem(panelSizesKey(projectId), JSON.stringify(safe))
  } catch {
    /* localStorage không khả dụng — bỏ qua */
  }
}
