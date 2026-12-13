import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CodeLineRange, RelatedSourceFile } from '../../shared/types.ts'

export interface SourceCandidate {
  filePath: string
  fullPath: string
  lineNumber: number
  lineContent: string
  score: number
}

export interface ElementSourceQuery {
  textSnippet?: string
  tagName?: string
  className?: string
  currentPath?: string
  id?: string
  selector?: string
  domPath?: string
  outerHTML?: string
  occurrenceIndex?: number
}

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'bin',
  'obj',
  'dist',
  'build',
  '.vs',
  '.vscode',
  '.next',
  '.nuxt',
  'out',
  'release',
  '.dart_tool',
  '__pycache__',
  'venv',
  '.venv',
  'coverage',
])

const CSS_EXTS = ['.css', '.scss', '.sass', '.less']
const JS_EXTS = ['.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx']
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])
const SEMANTIC_CSS_TAGS = new Set([
  'header', 'footer', 'nav', 'main', 'section', 'article', 'aside', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'a', 'input', 'textarea', 'select', 'table',
])
const MAX_SCAN_FILE_BYTES = 512 * 1024

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parseTrailingNthOfType(selector?: string): number | undefined {
  if (!selector) return undefined
  const match = selector.trim().match(/:nth-of-type\((\d+)\)\s*$/)
  if (!match) return undefined
  const idx = Number.parseInt(match[1], 10) - 1
  return Number.isFinite(idx) && idx >= 0 ? idx : undefined
}

/**
 * Chọn ứng viên khớp mã nguồn tốt nhất và phân biệt nhiều phần tử giống hệt nhau
 * (cùng thẻ/chữ/class trong cùng một tệp) bằng `occurrenceIndex` (0-based) hoặc `:nth-of-type`.
 */
export function pickCandidateByOccurrence<T extends { fullPath: string; lineNumber: number; score: number }>(
  candidates: T[],
  occurrenceIndex?: number,
  selector?: string,
): T | null {
  if (candidates.length === 0) return null

  const byLine = new Map<string, T>()
  for (const cand of candidates) {
    const key = `${cand.fullPath}::${cand.lineNumber}`
    const prev = byLine.get(key)
    if (!prev || cand.score > prev.score) {
      byLine.set(key, cand)
    }
  }

  const deduped = Array.from(byLine.values()).sort(
    (a, b) => b.score - a.score || a.lineNumber - b.lineNumber,
  )
  const best = deduped[0]
  if (!best) return null

  const resolvedOcc =
    typeof occurrenceIndex === 'number' && Number.isFinite(occurrenceIndex) && occurrenceIndex >= 0
      ? Math.floor(occurrenceIndex)
      : parseTrailingNthOfType(selector)

  if (resolvedOcc !== undefined && resolvedOcc > 0) {
    const tiedInBestFile = deduped
      .filter((c) => c.fullPath === best.fullPath && best.score - c.score <= 5)
      .sort((a, b) => a.lineNumber - b.lineNumber)
    if (tiedInBestFile.length > 1) {
      return tiedInBestFile[Math.min(resolvedOcc, tiedInBestFile.length - 1)]
    }
  }

  return best
}

/** Mở rộng từ dòng mở thẻ tới hết thẻ đóng tương ứng (giới hạn 35 dòng để tránh tô cả trang). */
export function expandTagBlockRange(lines: string[], startLine: number, tagName?: string): CodeLineRange {
  const safeStart = Math.min(Math.max(1, startLine), Math.max(1, lines.length))
  const tag = (tagName || '').trim().toLowerCase()
  if (!tag || lines.length === 0) {
    return { startLine: safeStart, endLine: safeStart }
  }

  const maxScan = Math.min(lines.length, safeStart - 1 + 35)
  const openRe = new RegExp(`<${escapeRegExp(tag)}(?=[\\s/>]|$)`, 'gi')
  const closeRe = new RegExp(`</${escapeRegExp(tag)}\\s*>`, 'gi')

  // Tìm dòng kết thúc thẻ mở `>` (phòng trường hợp thẻ mở trải nhiều dòng)
  let openTagEndLine = safeStart
  let openSelfClosing = false
  let foundOpen = false
  for (let i = safeStart - 1; i < Math.min(lines.length, safeStart - 1 + 12); i++) {
    const line = lines[i]
    const searchFrom = !foundOpen ? line.search(openRe) : 0
    openRe.lastIndex = 0
    if (!foundOpen) {
      if (searchFrom === -1) continue
      foundOpen = true
    }
    const gtIdx = line.indexOf('>', Math.max(0, searchFrom))
    if (gtIdx !== -1) {
      openTagEndLine = i + 1
      const beforeGt = line.slice(0, gtIdx).trimEnd()
      openSelfClosing = beforeGt.endsWith('/')
      break
    }
  }

  if (VOID_TAGS.has(tag) || openSelfClosing) {
    return { startLine: safeStart, endLine: openTagEndLine }
  }

  let depth = 0
  for (let i = safeStart - 1; i < maxScan; i++) {
    const line = lines[i]
    // Quét tuần tự thẻ mở/đóng cùng tên trên dòng
    const tokenRe = new RegExp(`(</${escapeRegExp(tag)}\\s*>)|(<${escapeRegExp(tag)}(?=[\\s/>]|$)[^>]*>)`, 'gi')
    let m: RegExpExecArray | null
    let matchedAny = false
    while ((m = tokenRe.exec(line)) !== null) {
      matchedAny = true
      if (m[1]) {
        depth -= 1
        if (depth <= 0) {
          return { startLine: safeStart, endLine: i + 1 }
        }
      } else if (m[2]) {
        if (!m[2].trimEnd().endsWith('/>')) {
          depth += 1
        }
      }
    }
    // Thẻ mở nhiều dòng chưa gặp `>` trên dòng đầu
    if (!matchedAny && i === safeStart - 1) {
      openRe.lastIndex = 0
      if (openRe.test(line)) depth += 1
    } else if (depth > 0) {
      closeRe.lastIndex = 0
      if (!matchedAny && closeRe.test(line)) {
        depth -= 1
        if (depth <= 0) return { startLine: safeStart, endLine: i + 1 }
      }
    }
  }

  return { startLine: safeStart, endLine: openTagEndLine }
}

function isVendorAsset(relPath: string): boolean {
  const lower = relPath.toLowerCase().replace(/\\/g, '/')
  if (lower.endsWith('.min.css') || lower.endsWith('.min.js') || lower.endsWith('.map')) return true
  if (/(^|\/)(lib|vendor|vendors|third-party|third_party|bower_components)\//.test(lower)) return true
  if (/(^|\/)(bootstrap|jquery|fontawesome|font-awesome|normalize|animate|tailwind(\.output)?|popper)[.-]/.test(lower)) {
    return true
  }
  return false
}

function badgeFromFilePath(filePath: string, fallbackKind: RelatedSourceFile['kind']): string {
  const lower = filePath.toLowerCase()
  const extMatch = lower.match(/\.([a-z0-9]+)$/)
  const ext = extMatch ? extMatch[1] : ''
  if (ext === 'cshtml') return 'CSHTML'
  if (ext === 'razor') return 'RAZOR'
  if (ext === 'tsx') return 'TSX'
  if (ext === 'jsx') return 'JSX'
  if (ext === 'vue') return 'VUE'
  if (ext === 'svelte') return 'SVELTE'
  if (ext === 'php') return 'PHP'
  if (ext === 'html' || ext === 'htm') return 'HTML'
  if (ext === 'scss') return 'SCSS'
  if (ext === 'sass') return 'SASS'
  if (ext === 'less') return 'LESS'
  if (ext === 'css') return 'CSS'
  if (ext === 'ts') return 'TS'
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'JS'
  return fallbackKind.toUpperCase()
}

function stripCssCommentsPreservingLines(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1
  }
  return line
}

function stripPseudoAndAttr(compound: string): string {
  return compound
    .replace(/\[[^\]]*\]/g, '')
    .replace(/:{1,2}[a-zA-Z-]+(?:\([^)]*\))?/g, '')
    .trim()
}

function selectorMatchesElement(
  rawSelector: string,
  tagName: string,
  id: string,
  classSet: Set<string>,
  domPathLower: string,
): { matched: boolean; score: number; label: string } {
  const cleaned = rawSelector.replace(/\s+/g, ' ').trim()
  if (!cleaned || cleaned.startsWith('@')) return { matched: false, score: 0, label: '' }

  // Lấy compound selector cuối cùng (phần tử đích thực sự nhận style)
  const parts = cleaned.split(/[\s>+~]+/).filter(Boolean)
  if (parts.length === 0) return { matched: false, score: 0, label: '' }
  const subject = stripPseudoAndAttr(parts[parts.length - 1])
  if (!subject || subject === '*') return { matched: false, score: 0, label: '' }

  const idMatches = Array.from(subject.matchAll(/#([a-zA-Z0-9_-]+)/g)).map((m) => m[1])
  const classMatches = Array.from(subject.matchAll(/\.([a-zA-Z0-9_-]+)/g)).map((m) => m[1])
  const tagMatch = subject.match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)
  const selTag = tagMatch ? tagMatch[1].toLowerCase() : ''

  // Nếu selector chỉ rõ tag nhưng khác tag hiện tại → loại ngay
  if (selTag && tagName && selTag !== tagName) {
    return { matched: false, score: 0, label: '' }
  }

  // Nếu selector có #id thì bắt buộc phải khớp id của phần tử
  if (idMatches.length > 0) {
    if (!id || !idMatches.every((selId) => selId === id)) {
      return { matched: false, score: 0, label: '' }
    }
    return { matched: true, score: 120, label: cleaned }
  }

  // Nếu selector có .class thì toàn bộ class trong subject phải có mặt trên phần tử
  if (classMatches.length > 0) {
    if (classSet.size === 0 || !classMatches.every((c) => classSet.has(c))) {
      return { matched: false, score: 0, label: '' }
    }
    let score = 70 + (classMatches.length - 1) * 20
    if (selTag && selTag === tagName) score += 15
    return { matched: true, score, label: cleaned }
  }

  // Không có #id hay .class trong selector: chỉ khớp thẻ ngữ nghĩa khi phần tử không có id/class đặc thù
  if (selTag && selTag === tagName && SEMANTIC_CSS_TAGS.has(selTag)) {
    // Nếu có ngữ cảnh cha (vd: `nav a` hoặc `.hero h1`), kiểm tra cha xuất hiện trong domPath
    if (parts.length > 1) {
      const ancestor = stripPseudoAndAttr(parts[parts.length - 2]).toLowerCase()
      if (ancestor && domPathLower && !domPathLower.includes(ancestor.replace(/^[.#]/, ''))) {
        return { matched: false, score: 0, label: '' }
      }
      return { matched: true, score: 35, label: cleaned }
    }
    if (!id && classSet.size === 0) {
      return { matched: true, score: 25, label: cleaned }
    }
  }

  return { matched: false, score: 0, label: '' }
}

/** Quét các block rule CSS khớp với phần tử trong văn bản CSS (hoặc trong thẻ `<style>`). */
export function findCssMatchesInText(
  rawCss: string,
  query: ElementSourceQuery,
  lineOffset = 0,
): { ranges: CodeLineRange[]; score: number; labels: string[] } {
  const tagName = (query.tagName || '').trim().toLowerCase()
  const id = (query.id || '').trim()
  const classList = (query.className || '')
    .trim()
    .split(/\s+/)
    .filter((c) => c.length > 0 && !c.includes(':') && !c.includes('[') && !c.includes('/'))
  const classSet = new Set(classList)
  const domPathLower = (query.domPath || '').toLowerCase()

  if (!id && classSet.size === 0 && !SEMANTIC_CSS_TAGS.has(tagName)) {
    return { ranges: [], score: 0, labels: [] }
  }

  const css = stripCssCommentsPreservingLines(rawCss)
  const ranges: CodeLineRange[] = []
  const labels: string[] = []
  let bestScore = 0

  function scanRegion(startIdx: number, endIdx: number): void {
    let i = startIdx
    while (i < endIdx && ranges.length < 8) {
      while (i < endIdx && /[\s;}]/.test(css[i])) i += 1
      if (i >= endIdx) break

      const headerStart = i
      let inStr: string | null = null
      while (i < endIdx) {
        const ch = css[i]
        if (inStr) {
          if (ch === '\\') {
            i += 2
            continue
          }
          if (ch === inStr) inStr = null
          i += 1
          continue
        }
        if (ch === '"' || ch === "'") {
          inStr = ch
          i += 1
          continue
        }
        if (ch === '{' || ch === ';' || ch === '}') break
        i += 1
      }
      if (i >= endIdx) break
      if (css[i] === ';' || css[i] === '}') {
        i += 1
        continue
      }

      const header = css.slice(headerStart, i).trim()
      const blockOpen = i
      let depth = 1
      i += 1
      inStr = null
      while (i < endIdx && depth > 0) {
        const ch = css[i]
        if (inStr) {
          if (ch === '\\') {
            i += 2
            continue
          }
          if (ch === inStr) inStr = null
          i += 1
          continue
        }
        if (ch === '"' || ch === "'") {
          inStr = ch
          i += 1
          continue
        }
        if (ch === '{') depth += 1
        else if (ch === '}') depth -= 1
        i += 1
      }
      const blockClose = i - 1

      if (/^@(media|supports|layer|container)\b/i.test(header)) {
        scanRegion(blockOpen + 1, blockClose)
        continue
      }
      if (header.startsWith('@')) {
        continue
      }

      const selectors = header.split(',')
      let matchedLabel = ''
      let matchedScore = 0
      for (const sel of selectors) {
        const res = selectorMatchesElement(sel, tagName, id, classSet, domPathLower)
        if (res.matched && res.score > matchedScore) {
          matchedScore = res.score
          matchedLabel = res.label
        }
      }

      if (matchedScore > 0) {
        const startLine = lineOffset + lineNumberAt(css, headerStart)
        const endLine = lineOffset + lineNumberAt(css, blockClose)
        ranges.push({ startLine, endLine, label: matchedLabel })
        if (matchedLabel && !labels.includes(matchedLabel)) labels.push(matchedLabel)
        if (matchedScore > bestScore) bestScore = matchedScore
      }
    }
  }

  scanRegion(0, css.length)
  return { ranges, score: bestScore, labels }
}

function extractInlineEventHandlers(outerHTML?: string): string[] {
  if (!outerHTML) return []
  const openEnd = outerHTML.indexOf('>')
  const opening = openEnd >= 0 ? outerHTML.slice(0, openEnd) : outerHTML.slice(0, 400)
  const names = new Set<string>()

  // HTML inline events: onclick="addToCart(...)"
  const htmlEventRe = /\bon[a-z]+\s*=\s*["']\s*([a-zA-Z_$][\w$]*)\s*(?:\(|;|["'])/gi
  let m: RegExpExecArray | null
  while ((m = htmlEventRe.exec(opening)) !== null) {
    const fn = m[1]
    if (fn && !['return', 'javascript', 'void', 'this', 'event', 'window', 'document'].includes(fn.toLowerCase())) {
      names.add(fn)
    }
  }
  return Array.from(names)
}

function extractElementAttrTokens(outerHTML?: string): { nameAttr?: string; dataTokens: string[] } {
  if (!outerHTML) return { dataTokens: [] }
  const openEnd = outerHTML.indexOf('>')
  const opening = openEnd >= 0 ? outerHTML.slice(0, openEnd) : outerHTML.slice(0, 400)

  const nameMatch = opening.match(/\bname\s*=\s*["']([^"']{2,60})["']/i)
  const dataTokens: string[] = []
  const dataRe = /\b(data-(?!pm-)[a-z0-9-]+)\s*=\s*["']([^"']{2,60})["']/gi
  let m: RegExpExecArray | null
  while ((m = dataRe.exec(opening)) !== null) {
    dataTokens.push(m[1])
    if (m[2] && !/^\d+$/.test(m[2])) dataTokens.push(m[2])
  }
  return {
    nameAttr: nameMatch ? nameMatch[1] : undefined,
    dataTokens: Array.from(new Set(dataTokens)),
  }
}

function expandJsBlockRange(lines: string[], startLine: number): CodeLineRange {
  const idx = Math.min(Math.max(0, startLine - 1), Math.max(0, lines.length - 1))
  const first = lines[idx] || ''
  if (!first.includes('{')) {
    return { startLine, endLine: startLine }
  }
  let depth = 0
  let opened = false
  const limit = Math.min(lines.length, idx + 20)
  for (let i = idx; i < limit; i++) {
    const line = lines[i]
    for (let c = 0; c < line.length; c++) {
      if (line[c] === '{') {
        depth += 1
        opened = true
      } else if (line[c] === '}') {
        depth -= 1
        if (opened && depth <= 0) {
          return { startLine, endLine: i + 1 }
        }
      }
    }
  }
  return { startLine, endLine: startLine }
}

/** Quét các đoạn JS/TS tham chiếu tới phần tử (theo #id, .class trong DOM query, hàm onclick, data-*). */
export function findJsMatchesInText(
  content: string,
  query: ElementSourceQuery,
  lineOffset = 0,
): { ranges: CodeLineRange[]; score: number; labels: string[] } {
  const id = (query.id || '').trim()
  const handlers = extractInlineEventHandlers(query.outerHTML)
  const { nameAttr, dataTokens } = extractElementAttrTokens(query.outerHTML)
  const classes = (query.className || '')
    .trim()
    .split(/\s+/)
    .filter((c) => c.length >= 2 && !c.includes(':') && !c.includes('[') && !c.includes('/'))

  const patterns: Array<{ re: RegExp; score: number; label: string }> = []

  if (id) {
    const escId = escapeRegExp(id)
    patterns.push({
      re: new RegExp(`(?:getElementById|querySelector(?:All)?|\\$)\\s*\\(\\s*['"\`]#?${escId}(?:['"\`\\s,.:\\[])`, 'i'),
      score: 120,
      label: `#${id}`,
    })
    patterns.push({
      re: new RegExp(`['"\`]#${escId}['"\`]`),
      score: 95,
      label: `#${id}`,
    })
  }

  for (const fn of handlers) {
    const escFn = escapeRegExp(fn)
    patterns.push({
      re: new RegExp(`(?:\\bfunction\\s+${escFn}\\b|\\b(?:const|let|var)\\s+${escFn}\\s*=|\\b${escFn}\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[a-zA-Z_$][\\w$]*)\\s*=>|\\b${escFn}\\s*:\\s*(?:async\\s+)?function\\b)`),
      score: 115,
      label: `${fn}()`,
    })
  }

  for (const cls of classes) {
    const escCls = escapeRegExp(cls)
    patterns.push({
      re: new RegExp(`(?:querySelector(?:All)?|closest|matches|\\$)\\s*\\(\\s*['"\`][^'"\`]*\\.${escCls}(?![a-zA-Z0-9_-])`),
      score: 85,
      label: `.${cls}`,
    })
    patterns.push({
      re: new RegExp(`getElementsByClassName\\s*\\(\\s*['"\`]${escCls}['"\`]`),
      score: 85,
      label: `.${cls}`,
    })
  }

  if (nameAttr) {
    const escName = escapeRegExp(nameAttr)
    patterns.push({
      re: new RegExp(`(?:getElementsByName\\s*\\(\\s*['"\`]${escName}['"\`]|\\[name=['"]?${escName}['"]?\\])`),
      score: 85,
      label: `[name="${nameAttr}"]`,
    })
  }

  for (const dt of dataTokens) {
    if (dt.startsWith('data-')) {
      const escDt = escapeRegExp(dt)
      patterns.push({
        re: new RegExp(`\\[${escDt}(?:=|\\])|getAttribute\\s*\\(\\s*['"\`]${escDt}['"\`]`),
        score: 80,
        label: `[${dt}]`,
      })
    }
  }

  if (patterns.length === 0) return { ranges: [], score: 0, labels: [] }

  const lines = content.split(/\r?\n/)
  const ranges: CodeLineRange[] = []
  const labels: string[] = []
  let bestScore = 0
  let skipUntilLine = 0

  for (let i = 0; i < lines.length && ranges.length < 6; i++) {
    const ln = i + 1
    if (ln <= skipUntilLine) continue
    const line = lines[i]
    for (const p of patterns) {
      if (p.re.test(line)) {
        const expanded = expandJsBlockRange(lines, ln)
        ranges.push({
          startLine: lineOffset + expanded.startLine,
          endLine: lineOffset + expanded.endLine,
          label: p.label,
        })
        if (!labels.includes(p.label)) labels.push(p.label)
        if (p.score > bestScore) bestScore = p.score
        skipUntilLine = expanded.endLine
        break
      }
    }
  }

  return { ranges, score: bestScore, labels }
}

/**
 * Tìm tất cả tệp/khối mã nguồn liên quan tới phần tử đang chọn (HTML/Template, CSS/SCSS, JS/TS...)
 * kèm theo danh sách khoảng dòng để highlight trực tiếp trên Monaco Editor.
 */
export async function findRelatedSources(
  rootDir: string,
  query: ElementSourceQuery,
  primaryHtmlMatch: { filePath: string; fullPath: string; lineNumber: number; lineContent: string } | null,
): Promise<RelatedSourceFile[]> {
  const results: RelatedSourceFile[] = []
  const cssCandidates: Array<RelatedSourceFile & { score: number }> = []
  const jsCandidates: Array<RelatedSourceFile & { score: number }> = []

  // 1. Tệp HTML / Template chính (kèm kiểm tra inline <style> và <script> ngay trong tệp đó)
  let enrichedQuery: ElementSourceQuery = { ...query }
  if (primaryHtmlMatch?.fullPath) {
    try {
      const raw = await fs.readFile(primaryHtmlMatch.fullPath, 'utf8')
      const lines = raw.split(/\r?\n/)
      const range = expandTagBlockRange(lines, primaryHtmlMatch.lineNumber, query.tagName)
      const snippetLines = lines.slice(range.startLine - 1, range.endLine).join('\n')

      // Bổ sung nhận diện handler kiểu React/Vue/Svelte (onClick={fn}, @click="fn", on:click={fn})
      const frameworkHandlerMatches = Array.from(
        snippetLines.matchAll(/(?:\bon[A-Z][a-zA-Z]+\s*=\s*\{|\bon:[a-z]+\s*=\s*\{|@[a-z]+\s*=\s*["'])\s*([a-zA-Z_$][\w$]*)/g),
      )
      if (frameworkHandlerMatches.length > 0 && !enrichedQuery.outerHTML?.includes('onclick=')) {
        const syntheticAttrs = frameworkHandlerMatches.map((m) => `onclick="${m[1]}()"`).join(' ')
        enrichedQuery = {
          ...enrichedQuery,
          outerHTML: `<${query.tagName || 'div'} ${syntheticAttrs}>`,
        }
      }

      results.push({
        kind: 'html',
        badge: badgeFromFilePath(primaryHtmlMatch.filePath, 'html'),
        filePath: primaryHtmlMatch.filePath,
        fullPath: primaryHtmlMatch.fullPath,
        lineNumber: range.startLine,
        ranges: [range],
        detail: query.tagName ? `<${query.tagName.toLowerCase()}>` : undefined,
      })

      // Quét thẻ <style> nội tuyến trong chính tệp view (nếu có)
      const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
      let sm: RegExpExecArray | null
      const inlineCssRanges: CodeLineRange[] = []
      const inlineCssLabels: string[] = []
      let inlineCssScore = 0
      while ((sm = styleBlockRe.exec(raw)) !== null) {
        const bodyOffset = sm.index + sm[0].indexOf('>') + 1
        const lineOffset = lineNumberAt(raw, bodyOffset) - 1
        const cssHit = findCssMatchesInText(sm[1], enrichedQuery, lineOffset)
        if (cssHit.ranges.length > 0) {
          inlineCssRanges.push(...cssHit.ranges)
          for (const lbl of cssHit.labels) if (!inlineCssLabels.includes(lbl)) inlineCssLabels.push(lbl)
          if (cssHit.score > inlineCssScore) inlineCssScore = cssHit.score
        }
      }
      if (inlineCssRanges.length > 0) {
        cssCandidates.push({
          kind: 'css',
          badge: 'CSS',
          filePath: primaryHtmlMatch.filePath,
          fullPath: primaryHtmlMatch.fullPath,
          lineNumber: inlineCssRanges[0].startLine,
          ranges: inlineCssRanges,
          detail: inlineCssLabels.slice(0, 2).join(', '),
          score: inlineCssScore + 15,
        })
      }

      // Quét thẻ <script> nội tuyến trong chính tệp view (hoặc phần script cùng tệp .tsx/.jsx/.vue/.svelte)
      const lowerPrimary = primaryHtmlMatch.filePath.toLowerCase()
      if (/\.(tsx|jsx)$/.test(lowerPrimary)) {
        const jsHit = findJsMatchesInText(raw, enrichedQuery, 0)
        // Loại các dòng trùng ngay trong vùng JSX đã highlight
        const filteredJs = jsHit.ranges.filter(
          (r) => r.endLine < range.startLine || r.startLine > range.endLine,
        )
        if (filteredJs.length > 0) {
          jsCandidates.push({
            kind: 'js',
            badge: badgeFromFilePath(primaryHtmlMatch.filePath, 'js'),
            filePath: primaryHtmlMatch.filePath,
            fullPath: primaryHtmlMatch.fullPath,
            lineNumber: filteredJs[0].startLine,
            ranges: filteredJs,
            detail: jsHit.labels.slice(0, 2).join(', '),
            score: jsHit.score + 10,
          })
        }
      } else {
        const scriptBlockRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
        let jsm: RegExpExecArray | null
        const inlineJsRanges: CodeLineRange[] = []
        const inlineJsLabels: string[] = []
        let inlineJsScore = 0
        while ((jsm = scriptBlockRe.exec(raw)) !== null) {
          const bodyOffset = jsm.index + jsm[0].indexOf('>') + 1
          const lineOffset = lineNumberAt(raw, bodyOffset) - 1
          const jsHit = findJsMatchesInText(jsm[1], enrichedQuery, lineOffset)
          if (jsHit.ranges.length > 0) {
            inlineJsRanges.push(...jsHit.ranges)
            for (const lbl of jsHit.labels) if (!inlineJsLabels.includes(lbl)) inlineJsLabels.push(lbl)
            if (jsHit.score > inlineJsScore) inlineJsScore = jsHit.score
          }
        }
        if (inlineJsRanges.length > 0) {
          jsCandidates.push({
            kind: 'js',
            badge: 'JS',
            filePath: primaryHtmlMatch.filePath,
            fullPath: primaryHtmlMatch.fullPath,
            lineNumber: inlineJsRanges[0].startLine,
            ranges: inlineJsRanges,
            detail: inlineJsLabels.slice(0, 2).join(', '),
            score: inlineJsScore + 15,
          })
        }
      }
    } catch {
      // Nếu không đọc được chi tiết file vẫn giữ vị trí dòng chính
      results.push({
        kind: 'html',
        badge: badgeFromFilePath(primaryHtmlMatch.filePath, 'html'),
        filePath: primaryHtmlMatch.filePath,
        fullPath: primaryHtmlMatch.fullPath,
        lineNumber: primaryHtmlMatch.lineNumber,
        ranges: [{ startLine: primaryHtmlMatch.lineNumber, endLine: primaryHtmlMatch.lineNumber }],
        detail: query.tagName ? `<${query.tagName.toLowerCase()}>` : undefined,
      })
    }
  }

  // 2. Quét các tệp CSS/SCSS/LESS và JS/TS trong dự án (bỏ qua vendor/minified)
  async function walk(dir: string): Promise<void> {
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry)) continue
      const full = join(dir, entry)
      try {
        const stat = await fs.stat(full)
        if (stat.isDirectory()) {
          await walk(full)
          continue
        }
        if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) continue
        const relPath = full.replace(rootDir, '').replace(/^[\\/]/, '').replace(/\\/g, '/')
        if (isVendorAsset(relPath)) continue
        const lower = relPath.toLowerCase()

        if (CSS_EXTS.some((ext) => lower.endsWith(ext))) {
          const content = await fs.readFile(full, 'utf8')
          const hit = findCssMatchesInText(content, enrichedQuery, 0)
          if (hit.ranges.length > 0) {
            cssCandidates.push({
              kind: 'css',
              badge: badgeFromFilePath(relPath, 'css'),
              filePath: relPath,
              fullPath: full,
              lineNumber: hit.ranges[0].startLine,
              ranges: hit.ranges,
              detail: hit.labels.slice(0, 2).join(', '),
              score: hit.score,
            })
          }
        } else if (JS_EXTS.some((ext) => lower.endsWith(ext))) {
          if (primaryHtmlMatch && full === primaryHtmlMatch.fullPath) continue
          const content = await fs.readFile(full, 'utf8')
          const hit = findJsMatchesInText(content, enrichedQuery, 0)
          if (hit.ranges.length > 0) {
            jsCandidates.push({
              kind: 'js',
              badge: badgeFromFilePath(relPath, 'js'),
              filePath: relPath,
              fullPath: full,
              lineNumber: hit.ranges[0].startLine,
              ranges: hit.ranges,
              detail: hit.labels.slice(0, 2).join(', '),
              score: hit.score,
            })
          }
        }
      } catch {
        // Bỏ qua tệp lỗi quyền đọc
      }
    }
  }

  await walk(rootDir)

  cssCandidates.sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath))
  jsCandidates.sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath))

  for (const item of cssCandidates.slice(0, 4)) {
    const { score: _s, ...clean } = item
    results.push(clean)
  }
  for (const item of jsCandidates.slice(0, 4)) {
    const { score: _s, ...clean } = item
    results.push(clean)
  }

  return results
}
