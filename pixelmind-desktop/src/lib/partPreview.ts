/* ══════════════════════════════════════════════════════════════
   Tạo tài liệu xem trước trực tiếp (HTML + CSS thật) cho Part
   - Chạy trong <iframe sandbox=""> (cấm JS, cấm truy cập parent)
   - Kèm CSP chặn mọi request mạng ngoài (tránh treo/rò dữ liệu)
   - Tự nhận diện nền sáng/tối và bề rộng ảo phù hợp để thu phóng gọn
   ══════════════════════════════════════════════════════════════ */

const MAX_HTML_CHARS = 24_000
const MAX_CSS_CHARS = 24_000

export type PartPreviewTheme = 'dark' | 'light'
export type PartPreviewLayout = 'inline' | 'card' | 'wide'

export interface PartPreviewDecisionInput {
  html?: string
  preview?: string
  isCustom?: boolean
  hasVariantOverride?: boolean
}

const RASTER_DATA_URI_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif);/i

/**
 * Quyết định dùng live HTML+CSS hay giữ nguyên ảnh <img>.
 * - Built-in parts: luôn chạy HTML+CSS thật (preview.png gốc chỉ là khung minh hoạ giả).
 * - Custom parts: ưu tiên ảnh chụp thật từ Canvas / ảnh tải lên (PNG/JPG/WebP) để giữ
 *   đúng style framework ngoài (Bootstrap/Tailwind), trừ khi người dùng đổi biến thể
 *   hoặc part chỉ có ảnh SVG fallback.
 */
export function shouldUseLivePartPreview(input: PartPreviewDecisionInput): boolean {
  if (!input.html || !input.html.trim()) return false
  if (!input.isCustom) return true
  if (input.hasVariantOverride) return true
  if (input.preview && RASTER_DATA_URI_RE.test(input.preview.trim())) return false
  return true
}

/** Nhận diện part thiết kế cho nền tối hay nền sáng để chọn nền khung xem trước dễ nhìn. */
export function detectPartTheme(html: string, css: string): PartPreviewTheme {
  const src = `${css}\n${html}`
  const hasDarkSurface =
    /(?:background(?:-color)?\s*:\s*[^;]*(?:#09090b|#0f172a|#111827|#18181b|#1e1b4b|#0b0d12|rgba?\(\s*(?:9|15|17|18|24)\s*,))|linear-gradient\([^)]*(?:#09090b|#111827|#1e1b4b|#4f46e5|#7c3aed)/i.test(
      src,
    )
  const hasLightText = /color\s*:\s*(?:#f8fafc|#f4f4f5|#e2e8f0|#e4e4e7|#cbd5e1|rgba\(\s*255\s*,\s*255\s*,\s*255)/i.test(
    src,
  )
  if (hasDarkSurface || hasLightText) return 'dark'
  return 'light'
}

/** Ước lượng bố cục & bề rộng ảo của part để khi thu nhỏ vào ô 120px vẫn đọc rõ, không bị vỡ cột. */
export function detectPartLayout(html: string, css: string): { layout: PartPreviewLayout; width: number } {
  const combined = `${css}\n${html}`

  const isWide =
    /grid-template-columns\s*:\s*[^;]*(?:repeat\(\s*[3-9]\s*,|[\d.]+fr\s+[\d.]+fr\s+[\d.]+fr|1\.2fr\s+0\.8fr)/i.test(
      css,
    ) ||
    /<(?:nav|footer|table)\b/i.test(html) ||
    /\b(?:pm-nav-bar|pm-hero|pm-pricing|pm-footer|pm-stats|pm-cta-banner|pm-newsletter|pm-feature-grid|pt-card-feature|pt-table-pricing)\b/i.test(
      combined,
    )
  if (isWide) return { layout: 'wide', width: 920 }

  const hasCardContainer =
    /<form\b/i.test(html) ||
    /(?:^|[;{\s])(?:max-)?width\s*:\s*(?:2[6-9]\d|[3-6]\d\d)px/i.test(css)
  const isInline =
    !hasCardContainer &&
    (/display\s*:\s*inline-flex/i.test(css) ||
      /\b(?:pt-button-cta|pt-avatar-stack|pt-tabs-pill|pt-breadcrumb|pt-searchbox-inline)\b/i.test(combined))
  if (isInline) return { layout: 'inline', width: 460 }

  return { layout: 'card', width: 640 }
}

/** Gỡ bỏ script, iframe lồng và @import mạng ngoài trước khi đưa vào srcDoc. */
export function sanitizePreviewMarkup(html: string, css = ''): { html: string; css: string } {
  const safeHtml = (html || '')
    .slice(0, MAX_HTML_CHARS)
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<iframe\b[^>]*\/?>/gi, '')
    .replace(/<(?:object|embed|applet)\b[\s\S]*?(?:<\/(?:object|embed|applet)>|\/>|>)/gi, '')
    .trim()

  const safeCss = (css || '')
    .slice(0, MAX_CSS_CHARS)
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/<\/style/gi, '<\\/style')
    .trim()

  return { html: safeHtml, css: safeCss }
}

export interface PartPreviewDocument {
  srcDoc: string
  virtualWidth: number
  theme: PartPreviewTheme
  layout: PartPreviewLayout
}

/** Dựng HTML hoàn chỉnh cho <iframe sandbox="" srcDoc={...}>. */
export function buildPartPreviewDocument(html: string, css = ''): PartPreviewDocument {
  const { html: safeHtml, css: safeCss } = sanitizePreviewMarkup(html, css)
  const theme = detectPartTheme(safeHtml, safeCss)
  const { layout, width: virtualWidth } = detectPartLayout(safeHtml, safeCss)

  const stageBg = theme === 'dark' ? '#0b0d12' : '#f4f5f8'
  const stageColor = theme === 'dark' ? '#f4f4f5' : '#1e293b'
  const stageCss =
    layout === 'inline'
      ? '.pm-pv-stage { width: 100%; display: flex; justify-content: center; align-items: center; }'
      : '.pm-pv-stage { width: 100%; } .pm-pv-stage > * { margin-inline: auto; }'

  const srcDoc = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;" />
<style>
:root {
  --accent: #6d5df5;
  --accent-hover: #5b4ce0;
  --accent-muted: rgba(109, 93, 245, 0.14);
  --text-on-accent: #ffffff;
  --font-ui: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
  --radius-md: 10px;
  --pt-radius: 14px;
  --color-success: #22c55e;
  --color-success-muted: rgba(34, 197, 94, 0.14);
  --color-warning: #eab308;
  --color-warning-muted: rgba(234, 179, 8, 0.14);
  --color-error: #ef4444;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: ${stageBg};
  color: ${stageColor};
  font-family: var(--font-ui);
  -webkit-font-smoothing: antialiased;
}
body {
  display: flex;
  align-items: safe center;
  justify-content: safe center;
  padding: 18px;
}
${stageCss}
/* Ngắt animation vô hạn để khung xem trước nhẹ GPU/CPU */
*, *::before, *::after {
  animation-duration: 0s !important;
  transition-duration: 0s !important;
}
${safeCss}
</style>
</head>
<body>
<div class="pm-pv-stage">${safeHtml}</div>
</body>
</html>`

  return { srcDoc, virtualWidth, theme, layout }
}
