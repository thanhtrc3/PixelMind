/**
 * Các hàm thuần (không phụ thuộc DOM/Electron) phục vụ tiện ích nhanh trên Canvas (Gói 2 QoL):
 * 1. Tăng/giảm & kéo chuột ngang (scrubbing) cho ô giá trị CSS dạng số.
 * 2. Phân tích & rút gọn shorthand 4 cạnh cho sơ đồ Box Model (margin / border / padding).
 * 3. Trích xuất style có nghĩa & định dạng block CSS gọn khi Sao chép / Dán Style hoặc Copy CSS.
 * 4. Tính bước dịch chuyển tinh bằng phím mũi tên (1px / 10px).
 * 5. Trích xuất thông tin phần tử từ dòng code (HTML/JSX/Razor/CSS) để soi ngược trên Canvas.
 */

export type BoxSide = 'top' | 'right' | 'bottom' | 'left'

export interface FourSides {
  top: string
  right: string
  bottom: string
  left: string
}

export interface CanvasAncestorInfo {
  uid: string
  tagName: string
  id: string
  className: string
  label: string
}

export interface CanvasElementLocateHint {
  kind: 'html' | 'css'
  tagName?: string
  id?: string
  classes?: string[]
  text?: string
  cssSelector?: string
  occurrenceIndex?: number
  filePath?: string
  lineNumber: number
}

/* ─────────────────── 1. CSS Numeric Stepping & Scrubbing ─────────────────── */

const NUMERIC_CSS_PROPS = new Set([
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'opacity',
  'width',
  'height',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'gap',
  'rowGap',
  'columnGap',
  'left',
  'top',
  'right',
  'bottom',
  'borderWidth',
  'borderRadius',
])

const ALLOW_NEGATIVE_PROPS = new Set([
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'left',
  'top',
  'right',
  'bottom',
  'letterSpacing',
])

const UNITLESS_DEFAULT_PROPS = new Set(['opacity', 'lineHeight', 'zIndex', 'flexGrow', 'flexShrink'])

const SINGLE_NUMERIC_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%]*)$/i

export function isNumericCssProperty(propKey: string): boolean {
  return NUMERIC_CSS_PROPS.has(propKey)
}

function roundClean(value: number, decimals = 3): number {
  const factor = Math.pow(10, decimals)
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

function defaultSeedForProp(propKey: string): { value: number; unit: string } | null {
  if (propKey === 'opacity') return { value: 1, unit: '' }
  if (propKey === 'lineHeight') return { value: 1.2, unit: '' }
  if (propKey === 'fontSize') return { value: 16, unit: 'px' }
  if (isNumericCssProperty(propKey)) return { value: 0, unit: 'px' }
  return null
}

/**
 * Tính giá trị CSS mới khi tăng/giảm `deltaSteps` bước.
 * - Bình thường: ±1 (opacity: ±0.05, rem/em: ±0.1, lineHeight không đơn vị: ±0.1)
 * - Giữ Shift: ±10 (opacity: ±0.1, rem/em: ±1, lineHeight không đơn vị: ±0.5)
 * - Giữ Alt: ±0.1 (opacity: ±0.01, rem/em: ±0.05, lineHeight không đơn vị: ±0.05)
 * Trả về `null` nếu giá trị là shorthand nhiều cạnh (vd `8px 16px`) hoặc từ khoá không phải số (`fit-content`).
 */
export function stepCssNumericValue(
  raw: string,
  deltaSteps: number,
  propKey: string,
  modifiers: { shift?: boolean; alt?: boolean } = {},
): string | null {
  if (!isNumericCssProperty(propKey) || !Number.isFinite(deltaSteps) || deltaSteps === 0) {
    return null
  }
  const trimmed = (raw || '').trim()
  let value: number
  let unit: string

  if (!trimmed || trimmed === 'normal' || trimmed === 'auto') {
    const seed = defaultSeedForProp(propKey)
    if (!seed) return null
    value = seed.value
    unit = seed.unit
  } else {
    const m = SINGLE_NUMERIC_RE.exec(trimmed)
    if (!m) return null
    value = Number(m[1])
    if (!Number.isFinite(value)) return null
    unit = m[2] || (UNITLESS_DEFAULT_PROPS.has(propKey) ? '' : 'px')
  }

  const lowerUnit = unit.toLowerCase()
  let step = 1
  if (propKey === 'opacity') {
    step = modifiers.shift ? 0.1 : modifiers.alt ? 0.01 : 0.05
  } else if (propKey === 'lineHeight' && !lowerUnit) {
    step = modifiers.shift ? 0.5 : modifiers.alt ? 0.05 : 0.1
  } else if (lowerUnit === 'rem' || lowerUnit === 'em') {
    step = modifiers.shift ? 1 : modifiers.alt ? 0.05 : 0.1
  } else {
    step = modifiers.shift ? 10 : modifiers.alt ? 0.1 : 1
  }

  let next = roundClean(value + deltaSteps * step, 4)
  if (propKey === 'opacity') {
    next = Math.min(1, Math.max(0, next))
  } else if (!ALLOW_NEGATIVE_PROPS.has(propKey)) {
    next = Math.max(0, next)
  }

  return `${next}${unit}`
}

/* ─────────────────── 2. Box Model 4-Side Shorthand ─────────────────── */

function normalizeSideToken(token: string | undefined, fallback = '0px'): string {
  const clean = (token || '').trim()
  if (!clean || clean === 'none') return fallback
  if (clean === 'auto') return 'auto'
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(clean)) {
    return `${clean}px`
  }
  return clean
}

export function parseFourSideShorthand(raw?: string | null, fallbackSides?: Partial<FourSides>): FourSides {
  const trimmed = (raw || '').trim()
  if (trimmed) {
    const parts = trimmed.split(/\s+/).filter(Boolean)
    if (parts.length === 1) {
      const v = normalizeSideToken(parts[0])
      return { top: v, right: v, bottom: v, left: v }
    }
    if (parts.length === 2) {
      const tb = normalizeSideToken(parts[0])
      const lr = normalizeSideToken(parts[1])
      return { top: tb, right: lr, bottom: tb, left: lr }
    }
    if (parts.length === 3) {
      const lr = normalizeSideToken(parts[1])
      return {
        top: normalizeSideToken(parts[0]),
        right: lr,
        bottom: normalizeSideToken(parts[2]),
        left: lr,
      }
    }
    if (parts.length >= 4) {
      return {
        top: normalizeSideToken(parts[0]),
        right: normalizeSideToken(parts[1]),
        bottom: normalizeSideToken(parts[2]),
        left: normalizeSideToken(parts[3]),
      }
    }
  }
  return {
    top: normalizeSideToken(fallbackSides?.top),
    right: normalizeSideToken(fallbackSides?.right),
    bottom: normalizeSideToken(fallbackSides?.bottom),
    left: normalizeSideToken(fallbackSides?.left),
  }
}

export function formatFourSideShorthand(sides: FourSides): string {
  const t = normalizeSideToken(sides.top)
  const r = normalizeSideToken(sides.right)
  const b = normalizeSideToken(sides.bottom)
  const l = normalizeSideToken(sides.left)
  if (t === r && r === b && b === l) return t
  if (t === b && r === l) return `${t} ${r}`
  if (r === l) return `${t} ${r} ${b}`
  return `${t} ${r} ${b} ${l}`
}

export function updateFourSideShorthand(
  current: FourSides,
  side: BoxSide,
  nextRaw: string,
): string {
  return formatFourSideShorthand({
    ...current,
    [side]: normalizeSideToken(nextRaw, '0px'),
  })
}

export function formatBoxSideDisplay(raw: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed || trimmed === '0px' || trimmed === '0') return '0'
  if (trimmed === 'auto') return 'auto'
  return trimmed.replace(/\.0+px$/i, '').replace(/px$/i, '')
}

/* ─────────────────── 3. Copy CSS & Copy/Paste Styles ─────────────────── */

/**
 * Các thuộc tính giao diện được sao chép khi dùng "Sao chép Style" (Ctrl+Alt+C).
 * Cố ý LOẠI TRỪ `position`, `top`, `left`, `width`, `height` để dán style sang phần tử khác
 * không làm phần tử đích bị dịch chuyển/nhảy đè lên phần tử nguồn.
 */
export const COPYABLE_STYLE_KEYS = [
  'color',
  'backgroundColor',
  'backgroundImage',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'textDecoration',
  'textTransform',
  'padding',
  'borderWidth',
  'borderStyle',
  'borderColor',
  'borderRadius',
  'boxShadow',
  'opacity',
  'display',
  'flexDirection',
  'justifyContent',
  'alignItems',
  'gap',
] as const

const ZERO_OR_EMPTY_DEFAULTS: Record<string, Set<string>> = {
  backgroundColor: new Set(['', 'transparent', 'rgba(0, 0, 0, 0)', 'rgba(0,0,0,0)']),
  backgroundImage: new Set(['', 'none']),
  lineHeight: new Set(['', 'normal']),
  letterSpacing: new Set(['', 'normal', '0px']),
  textDecoration: new Set(['', 'none']),
  textTransform: new Set(['', 'none']),
  padding: new Set(['', '0px', '0px 0px', '0px 0px 0px 0px']),
  borderWidth: new Set(['', '0px', '0px 0px 0px 0px']),
  borderStyle: new Set(['', 'none', 'none none none none']),
  borderRadius: new Set(['', '0px', '0px 0px 0px 0px']),
  boxShadow: new Set(['', 'none']),
  opacity: new Set(['', '1']),
  flexDirection: new Set(['', 'row']),
  justifyContent: new Set(['', 'normal', 'flex-start']),
  alignItems: new Set(['', 'normal', 'stretch']),
  gap: new Set(['', 'normal', '0px', '0px 0px']),
}

function isBorderVisible(merged: Record<string, string>): boolean {
  const style = (merged.borderStyle || 'none').trim().toLowerCase()
  const width = (merged.borderWidth || '0px').trim().toLowerCase()
  if (!style || style === 'none' || style === 'none none none none') return false
  if (!width || width === '0px' || width === '0' || width === '0px 0px 0px 0px') return false
  return true
}

export function extractCopyableStyles(
  computedStyles: Record<string, string> | undefined,
  modifiedStyles?: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {
    ...(computedStyles || {}),
    ...(modifiedStyles || {}),
  }
  const hasBorder = isBorderVisible(merged)
  const display = (merged.display || '').trim().toLowerCase()
  const isFlexOrGrid =
    display === 'flex' || display === 'inline-flex' || display === 'grid' || display === 'inline-grid'

  const result: Record<string, string> = {}
  for (const key of COPYABLE_STYLE_KEYS) {
    const raw = merged[key]
    if (typeof raw !== 'string') continue
    const val = raw.trim()
    if (!val) continue

    const isExplicitlyModified = Boolean(
      modifiedStyles && Object.prototype.hasOwnProperty.call(modifiedStyles, key),
    )

    if ((key === 'borderWidth' || key === 'borderStyle' || key === 'borderColor') && !hasBorder && !isExplicitlyModified) {
      continue
    }
    if ((key === 'flexDirection' || key === 'justifyContent' || key === 'alignItems' || key === 'gap') && !isFlexOrGrid && !isExplicitlyModified) {
      continue
    }
    if (key === 'display' && (val === 'block' || val === 'inline') && !isExplicitlyModified) {
      continue
    }
    if (key === 'padding' || key === 'borderWidth' || key === 'borderRadius') {
      const compact = formatFourSideShorthand(parseFourSideShorthand(val))
      if (!isExplicitlyModified && (compact === '0px' || compact === '0')) continue
      result[key] = compact
      continue
    }

    const defaults = ZERO_OR_EMPTY_DEFAULTS[key]
    if (!isExplicitlyModified && defaults && defaults.has(val.toLowerCase())) {
      continue
    }
    result[key] = val
  }
  return result
}

export function camelToKebabCss(key: string): string {
  if (key.startsWith('--')) return key
  return key.replace(/([A-Z])/g, '-$1').toLowerCase()
}

export function formatElementCssBlock(
  selector: string,
  styles: Record<string, string>,
): string {
  const cleanSel = (selector || '.element').trim() || '.element'
  const entries = Object.entries(styles).filter(([, v]) => typeof v === 'string' && v.trim().length > 0)
  if (entries.length === 0) return `${cleanSel} {}`
  const body = entries.map(([k, v]) => `  ${camelToKebabCss(k)}: ${v.trim()};`).join('\n')
  return `${cleanSel} {\n${body}\n}`
}

/* ─────────────────── 4. Arrow Key Nudging ─────────────────── */

export function computeNudgeUpdate(
  currentLeftRaw: string | undefined,
  currentTopRaw: string | undefined,
  currentPositionRaw: string | undefined,
  dx: number,
  dy: number,
): { styles: Record<string, string>; nextLeft: number; nextTop: number } {
  const curLeft = Number.parseFloat(currentLeftRaw || '0') || 0
  const curTop = Number.parseFloat(currentTopRaw || '0') || 0
  const curPos = (currentPositionRaw || 'static').trim().toLowerCase()

  const nextLeft = Math.round(curLeft + dx)
  const nextTop = Math.round(curTop + dy)
  const styles: Record<string, string> = {}

  if (!curPos || curPos === 'static') {
    styles.position = 'relative'
  }
  if (dx !== 0) styles.left = `${nextLeft}px`
  if (dy !== 0) styles.top = `${nextTop}px`

  return { styles, nextLeft, nextTop }
}

/* ─────────────────── 5. Code → Canvas Element Hint ─────────────────── */

const CSS_EXTS = new Set(['css', 'scss', 'sass', 'less'])
const MARKUP_EXTS = new Set(['html', 'htm', 'cshtml', 'razor', 'jsx', 'tsx', 'vue', 'svelte', 'astro', 'php', 'xml', 'svg'])

export function supportsLocateInCanvas(ext: string | undefined): boolean {
  const clean = (ext || '').toLowerCase().replace(/^\./, '')
  return CSS_EXTS.has(clean) || MARKUP_EXTS.has(clean)
}

function stripCssPseudoForQuery(selector: string): string {
  return selector
    .replace(/::[a-zA-Z0-9_-]+(?:\([^)]*\))?/g, '')
    .replace(/:(?:hover|focus|focus-visible|focus-within|active|visited|checked|disabled|enabled|before|after|placeholder|first-line|first-letter)\b/gi, '')
    .trim()
}

function resolveCssSelectorBeforeBrace(lines: string[], braceLineIdx: number, braceCol: number): string | null {
  const cleanLine = lines[braceLineIdx].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '')
  const chunks = [cleanLine.slice(0, braceCol).trim()]
  for (let j = braceLineIdx - 1; j >= Math.max(0, braceLineIdx - 3); j -= 1) {
    const prev = lines[j].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '').trim()
    if (!prev || prev.endsWith('}') || prev.endsWith('{') || prev.endsWith(';')) break
    chunks.unshift(prev)
  }
  const rawSel = chunks.filter(Boolean).join(' ').trim()
  if (!rawSel || rawSel.startsWith('@')) {
    return null
  }
  const firstValid = rawSel
    .split(',')
    .map((part) => stripCssPseudoForQuery(part))
    .find((part) => part.length > 0 && !part.startsWith('@') && !/^from$|^to$|^\d+%$/i.test(part))
  return firstValid || null
}

function extractCssSelectorAtLine(lines: string[], lineIndex: number): string | null {
  const cleanAt = (idx: number) =>
    lines[idx].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '')

  // 1. Trường hợp dòng hiện tại có chứa `{` (bao gồm cả rule 1 dòng `.btn:hover { color: red; }`)
  const curClean = cleanAt(lineIndex)
  const firstOpen = curClean.indexOf('{')
  if (firstOpen !== -1) {
    const direct = resolveCssSelectorBeforeBrace(lines, lineIndex, firstOpen)
    if (direct) return direct
    // Nếu là `@media (...) {` đơn thuần thì không trỏ vào phần tử cụ thể
    const beforeOpen = curClean.slice(0, firstOpen).trim()
    if (beforeOpen.startsWith('@')) return null
  }

  // 2. Trường hợp con trỏ nằm trên dòng selector nhiều dòng ngay phía trên `{`
  const curTrim = curClean.trim()
  if (curTrim && !curTrim.startsWith('@') && !curTrim.includes('{') && !curTrim.includes('}') && !curTrim.includes(';')) {
    for (let k = lineIndex + 1; k <= Math.min(lines.length - 1, lineIndex + 4); k += 1) {
      const nextClean = cleanAt(k)
      const nextTrim = nextClean.trim()
      if (!nextTrim) continue
      const openPos = nextClean.indexOf('{')
      const semiPos = nextClean.indexOf(';')
      const closePos = nextClean.indexOf('}')
      if (openPos !== -1 && (semiPos === -1 || openPos < semiPos) && (closePos === -1 || openPos < closePos)) {
        const fwd = resolveCssSelectorBeforeBrace(lines, k, openPos)
        if (fwd) return fwd
        break
      }
      if (semiPos !== -1 || closePos !== -1) break
    }
  }

  // 3. Tìm ngược dòng mở khối `{` gần nhất bao quanh con trỏ (bỏ qua `@media` / `@keyframes`)
  let braceBalance = 0
  for (let i = lineIndex; i >= Math.max(0, lineIndex - 80); i -= 1) {
    const line = cleanAt(i)
    for (let c = line.length - 1; c >= 0; c -= 1) {
      if (line[c] === '}') {
        // Nếu con trỏ đứng đúng dòng đóng `}` của rule, vẫn cho soi rule vừa đóng
        if (i === lineIndex && line.trim() === '}') continue
        braceBalance += 1
      } else if (line[c] === '{') {
        if (braceBalance === 0) {
          return resolveCssSelectorBeforeBrace(lines, i, c)
        }
        braceBalance -= 1
      }
    }
  }
  return null
}

function parseOpenTagAttributes(attrSource: string): { id?: string; classes: string[] } {
  let id: string | undefined
  const classes: string[] = []

  const idMatch = /\bid\s*=\s*(?:"([^"{}@]+)"|'([^'{}@]+)')/i.exec(attrSource)
  if (idMatch) {
    const val = (idMatch[1] ?? idMatch[2] ?? '').trim()
    if (val) id = val
  }

  const clsMatch = /\b(?:class|className)\s*=\s*(?:"([^"]+)"|'([^']+)')/.exec(attrSource)
  if (clsMatch) {
    const raw = (clsMatch[1] ?? clsMatch[2] ?? '').trim()
    for (const tok of raw.split(/\s+/)) {
      if (!tok || tok.includes('@') || tok.includes('{') || tok.includes('}') || tok.includes('$')) continue
      classes.push(tok)
    }
  }
  return { id, classes }
}

const SKIP_HTML_TAGS = new Set(['script', 'style', 'link', 'meta', 'title', 'head', 'html', 'doctype', 'br', 'hr'])

export function extractElementHintFromCode(
  code: string,
  lineNumber: number,
  ext: string | undefined,
  filePath?: string,
): CanvasElementLocateHint | null {
  if (!code || !supportsLocateInCanvas(ext)) return null
  const cleanExt = (ext || '').toLowerCase().replace(/^\./, '')
  const lines = code.split(/\r?\n/)
  const lineIndex = Math.max(0, Math.min(lines.length - 1, lineNumber - 1))

  if (CSS_EXTS.has(cleanExt)) {
    const cssSelector = extractCssSelectorAtLine(lines, lineIndex)
    if (!cssSelector) return null
    return { kind: 'css', cssSelector, filePath, lineNumber: lineIndex + 1 }
  }

  // Tính offset ký tự của dòng hiện tại
  let lineStartOffset = 0
  for (let i = 0; i < lineIndex; i += 1) {
    lineStartOffset += lines[i].length + 1
  }
  const normalized = lines.join('\n')
  const lineEndOffset = lineStartOffset + lines[lineIndex].length

  // Quét các thẻ mở gần dòng hiện tại (ưu tiên thẻ nằm trên đúng dòng, nếu không thì thẻ mở gần nhất phía trên)
  const openTagRe = /<([a-zA-Z][a-zA-Z0-9-]*)(\s(?:[^>"']|"[^"]*"|'[^']*')*)?\s*\/?>/g
  let onLineMatch: { tagName: string; attrs: string; start: number; end: number } | null = null
  let nearestAbove: { tagName: string; attrs: string; start: number; end: number } | null = null
  let m: RegExpExecArray | null

  while ((m = openTagRe.exec(normalized)) !== null) {
    const tagName = m[1].toLowerCase()
    if (SKIP_HTML_TAGS.has(tagName) || /^[A-Z]/.test(m[1])) continue
    const start = m.index
    const end = start + m[0].length
    const entry = { tagName, attrs: m[2] || '', start, end }
    if (start <= lineEndOffset && end >= lineStartOffset) {
      if (!onLineMatch) onLineMatch = entry
    } else if (end < lineStartOffset) {
      nearestAbove = entry
    } else if (start > lineEndOffset) {
      break
    }
  }

  const chosen = onLineMatch || nearestAbove
  if (!chosen || chosen.tagName === 'body') return null

  const { id, classes } = parseOpenTagAttributes(chosen.attrs)

  // Trích xuất văn bản ngắn trực tiếp ngay sau thẻ mở (nếu không phải thẻ tự đóng)
  let text: string | undefined
  if (!normalized.slice(chosen.start, chosen.end).endsWith('/>')) {
    const afterSlice = normalized.slice(chosen.end, chosen.end + 260)
    const closeIdx = afterSlice.search(/<\s*\//)
    const childTagIdx = afterSlice.search(/<\s*[a-zA-Z]/)
    if (closeIdx !== -1 && (childTagIdx === -1 || closeIdx < childTagIdx)) {
      const rawText = afterSlice
        .slice(0, closeIdx)
        .replace(/@[A-Za-z0-9_.()]+/g, '')
        .replace(/\{[^}]*\}/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (rawText) text = rawText.slice(0, 80)
    }
  }

  return {
    kind: 'html',
    tagName: chosen.tagName,
    ...(id ? { id } : {}),
    ...(classes.length > 0 ? { classes } : {}),
    ...(text ? { text } : {}),
    filePath,
    lineNumber: lineIndex + 1,
  }
}

export function formatAncestorLabel(tagName: string, id?: string, className?: string): string {
  const tag = (tagName || 'div').toLowerCase()
  if (id && id.trim()) return `${tag}#${id.trim()}`
  if (className && typeof className === 'string') {
    const first = className
      .trim()
      .split(/\s+/)
      .find((c) => c && !c.startsWith('data-pm-'))
    if (first) return `${tag}.${first}`
  }
  return tag
}
