import type { AiDiffLine } from '@shared/ai'
import type { CodeLineRange } from '@shared/types'

export interface DisambiguatedTabLabel {
  name: string
  dirHint: string
}

const normalizePath = (p: string): string => (p || '').replace(/\\/g, '/').replace(/\/+$/, '')

/** Rút gọn đường dẫn tệp thành đường dẫn tương đối so với thư mục dự án (không phân biệt hoa/thường trên Windows). */
export function toRelativeProjectPath(fullPath: string, rootPath?: string): string {
  const normFile = normalizePath(fullPath)
  if (!rootPath) return normFile
  const normRoot = normalizePath(rootPath)
  if (!normRoot) return normFile
  const lowerFile = normFile.toLowerCase()
  const lowerRoot = normRoot.toLowerCase()
  if (lowerFile === lowerRoot) return ''
  if (lowerFile.startsWith(`${lowerRoot}/`)) {
    return normFile.slice(normRoot.length + 1)
  }
  return normFile
}

/** Tách tên tệp và thư mục cha gọn (vd: "Views/Home/Index.cshtml" → { name: "Index.cshtml", parentDir: "Views/Home" }). */
export function formatRelativeFileLabel(filePath: string): { name: string; parentDir: string } {
  const norm = normalizePath(filePath)
  const idx = norm.lastIndexOf('/')
  if (idx < 0) return { name: norm, parentDir: '' }
  return {
    name: norm.slice(idx + 1),
    parentDir: norm.slice(0, idx),
  }
}

/**
 * Phân biệt các tab mở trùng tên tệp (vd: Views/Home/Index.cshtml và Views/Tets/Index.cshtml)
 * bằng đoạn thư mục cha ngắn nhất đủ khác biệt giống VS Code.
 */
export function disambiguateTabLabels(
  paths: string[],
  rootPath?: string,
): Record<string, DisambiguatedTabLabel> {
  const result: Record<string, DisambiguatedTabLabel> = {}
  const groups = new Map<string, Array<{ raw: string; name: string; dirs: string[] }>>()

  for (const raw of paths) {
    const rel = toRelativeProjectPath(raw, rootPath)
    const parts = rel.split('/').filter(Boolean)
    const name = parts.pop() || raw.split(/[\\/]/).pop() || raw
    const key = name.toLowerCase()
    const list = groups.get(key) ?? []
    list.push({ raw, name, dirs: parts })
    groups.set(key, list)
  }

  for (const items of groups.values()) {
    if (items.length <= 1) {
      const only = items[0]
      result[only.raw] = { name: only.name, dirHint: '' }
      continue
    }

    const maxDepth = Math.max(...items.map((item) => item.dirs.length), 1)
    for (const item of items) {
      let chosen = item.dirs.join('/')
      for (let depth = 1; depth <= maxDepth; depth++) {
        const candidate = item.dirs.slice(-depth).join('/')
        const collision = items.some(
          (other) =>
            other.raw !== item.raw &&
            other.dirs.slice(-depth).join('/').toLowerCase() === candidate.toLowerCase(),
        )
        if (!collision) {
          chosen = candidate
          break
        }
      }
      result[item.raw] = { name: item.name, dirHint: chosen }
    }
  }

  return result
}

/**
 * Tính tab đích khi nhấn Ctrl+Tab / Ctrl+Shift+Tab giữa Canvas (Xem trước) và các tab mã nguồn đang mở.
 * Khi đang ở Canvas và có tab code gần nhất (`selectedPath`), Ctrl+Tab nhảy ngay vào tab đó.
 */
export function nextTabCycle(
  activeTab: 'preview' | 'file',
  selectedPath: string | null,
  openPaths: string[],
  backwards = false,
): { tab: 'preview' | 'file'; path: string | null } {
  if (openPaths.length === 0) {
    return { tab: 'preview', path: null }
  }

  if (activeTab === 'preview') {
    if (backwards) {
      return { tab: 'file', path: openPaths[openPaths.length - 1] }
    }
    if (selectedPath && openPaths.includes(selectedPath)) {
      return { tab: 'file', path: selectedPath }
    }
    return { tab: 'file', path: openPaths[0] }
  }

  const curIdx = selectedPath ? openPaths.indexOf(selectedPath) : -1
  if (curIdx < 0) {
    return { tab: 'preview', path: null }
  }

  if (backwards) {
    if (curIdx === 0) return { tab: 'preview', path: null }
    return { tab: 'file', path: openPaths[curIdx - 1] }
  }

  if (curIdx === openPaths.length - 1) {
    return { tab: 'preview', path: null }
  }
  return { tab: 'file', path: openPaths[curIdx + 1] }
}

/**
 * Trích xuất các khoảng dòng (1-based) đã được AI thêm/sửa từ mảng diff unified (`@@ -a,b +c,d @@`)
 * để mở tệp trong Monaco và tô sáng đúng các dòng bị thay đổi.
 */
export function extractChangedRangesFromDiff(diff: AiDiffLine[] | undefined | null): CodeLineRange[] {
  if (!diff || diff.length === 0) return []
  const ranges: CodeLineRange[] = []
  let newLine = 1
  let activeStart: number | null = null
  let activeEnd: number | null = null
  let sawDeleteAt: number | null = null

  const flush = () => {
    if (activeStart !== null && activeEnd !== null) {
      ranges.push({ startLine: activeStart, endLine: activeEnd })
      activeStart = null
      activeEnd = null
      sawDeleteAt = null
    } else if (sawDeleteAt !== null) {
      const anchor = Math.max(1, sawDeleteAt)
      ranges.push({ startLine: anchor, endLine: anchor })
      sawDeleteAt = null
    }
  }

  for (const line of diff) {
    if (line.kind === 'hunk') {
      flush()
      const m = /\+(\d+)(?:,(\d+))?/.exec(line.text)
      if (m) {
        newLine = Math.max(1, Number(m[1]) || 1)
      }
      continue
    }

    if (line.kind === 'add') {
      if (activeStart === null) {
        activeStart = newLine
        activeEnd = newLine
      } else {
        activeEnd = newLine
      }
      sawDeleteAt = null
      newLine += 1
    } else if (line.kind === 'del') {
      if (activeStart === null && sawDeleteAt === null) {
        sawDeleteAt = newLine
      }
    } else {
      // ctx
      flush()
      newLine += 1
    }
  }
  flush()

  // Gộp các khoảng liền kề hoặc chồng lấp
  if (ranges.length <= 1) return ranges
  ranges.sort((a, b) => a.startLine - b.startLine)
  const merged: CodeLineRange[] = [ranges[0]]
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1]
    const cur = ranges[i]
    if (cur.startLine <= prev.endLine + 1) {
      prev.endLine = Math.max(prev.endLine, cur.endLine)
    } else {
      merged.push({ ...cur })
    }
  }
  return merged
}

export interface AskAiCodePayload {
  filePath: string
  relPath: string
  startLine: number
  endLine: number
  code: string
  language: string
}

/** Tạo nhãn & nội dung đính kèm gọn cho hành động "Hỏi AI về đoạn code này" từ Monaco. */
export function buildAskAiAttachment(payload: AskAiCodePayload): {
  name: string
  path: string
  content: string
} {
  const { name } = formatRelativeFileLabel(payload.relPath || payload.filePath)
  const lineSuffix =
    payload.startLine === payload.endLine
      ? `L${payload.startLine}`
      : `L${payload.startLine}-${payload.endLine}`
  const rel = payload.relPath || payload.filePath
  const clipped = payload.code.slice(0, 6000)
  return {
    name: `${name}:${lineSuffix}`,
    path: `${rel} (${lineSuffix})`,
    content: `// ${rel} (${lineSuffix})\n${clipped}`,
  }
}

export interface OffsetRange {
  start: number
  end: number
}

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

interface ParsedMarkupTag {
  kind: 'open' | 'close' | 'self'
  name: string
  lower: string
  nameStart: number
  nameEnd: number
  tagEnd: number
}

/**
 * Quét danh sách thẻ mở/đóng trong tài liệu HTML / Razor (.cshtml) / JSX / XML,
 * bỏ qua comment (`<!-- -->`, `@* *@`), chuỗi trong thuộc tính và khối `<script>`/`<style>`.
 */
function scanMarkupTags(text: string): ParsedMarkupTag[] {
  const tags: ParsedMarkupTag[] = []
  const len = text.length
  let i = 0

  while (i < len) {
    // Razor comment @* ... *@
    if (text[i] === '@' && text[i + 1] === '*') {
      const end = text.indexOf('*@', i + 2)
      i = end < 0 ? len : end + 2
      continue
    }

    if (text[i] !== '<') {
      i += 1
      continue
    }

    // HTML comment <!-- ... -->
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4)
      i = end < 0 ? len : end + 3
      continue
    }

    // <!DOCTYPE ...> / <![CDATA[...]]> / <?xml ...?>
    const next = text[i + 1]
    if (next === '!' || next === '?') {
      const end = text.indexOf('>', i + 2)
      i = end < 0 ? len : end + 1
      continue
    }

    const isClose = next === '/'
    const nameStart = isClose ? i + 2 : i + 1
    if (nameStart >= len || !/[A-Za-z]/.test(text[nameStart])) {
      i += 1
      continue
    }

    let nameEnd = nameStart + 1
    while (nameEnd < len && /[A-Za-z0-9_.:-]/.test(text[nameEnd])) {
      nameEnd += 1
    }
    const name = text.slice(nameStart, nameEnd)
    const lower = name.toLowerCase()

    // Ký tự sau tên thẻ phải là khoảng trắng, '/', '>' hoặc kết thúc hợp lệ (tránh nhầm kiểu Generic C#/TS như List<string>)
    const afterName = text[nameEnd]
    if (afterName && !/[\s/>]/.test(afterName)) {
      i = nameEnd
      continue
    }

    // Tìm dấu '>' kết thúc thẻ (bỏ qua dấu '>' nằm trong chuỗi thuộc tính hoặc biểu thức `{...}` của JSX)
    let j = nameEnd
    let quote: string | null = null
    let braceDepth = 0
    let foundClose = false
    while (j < len) {
      const ch = text[j]
      if (quote) {
        if (ch === '\\' && j + 1 < len) {
          j += 2
          continue
        }
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '{') {
        braceDepth += 1
      } else if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1
      } else if (ch === '>' && braceDepth === 0) {
        foundClose = true
        break
      } else if (ch === '<' && braceDepth === 0) {
        // Không phải thẻ mở hợp lệ (vd: `a < b && c < d`)
        break
      }
      j += 1
    }

    if (!foundClose) {
      i = nameEnd
      continue
    }

    // Kiểm tra tự đóng `/>`
    let prev = j - 1
    while (prev >= nameEnd && /\s/.test(text[prev])) prev -= 1
    const isSelfClosing = !isClose && (text[prev] === '/' || VOID_HTML_TAGS.has(lower))
    const tagEnd = j + 1

    tags.push({
      kind: isClose ? 'close' : isSelfClosing ? 'self' : 'open',
      name,
      lower,
      nameStart,
      nameEnd,
      tagEnd,
    })

    // Nhảy qua nội dung raw text bên trong <script> / <style> để `a < b` không làm lệch stack
    if (!isClose && !isSelfClosing && (lower === 'script' || lower === 'style')) {
      const closeRe = new RegExp(`<\\/${lower}\\s*>`, 'i')
      const rest = text.slice(tagEnd)
      const m = closeRe.exec(rest)
      if (m) {
        const closeStart = tagEnd + m.index
        tags.push({
          kind: 'close',
          name: rest.slice(m.index + 2, m.index + 2 + name.length),
          lower,
          nameStart: closeStart + 2,
          nameEnd: closeStart + 2 + name.length,
          tagEnd: closeStart + m[0].length,
        })
        i = closeStart + m[0].length
        continue
      }
    }

    i = tagEnd
  }

  return tags
}

/**
 * Tìm cặp phạm vi tên thẻ mở ↔ thẻ đóng tương ứng tại vị trí con trỏ `offset`
 * để cung cấp Linked Editing cho HTML, Razor (.cshtml), JSX/TSX và XML trong Monaco.
 */
export function findLinkedTagRanges(text: string, offset: number): [OffsetRange, OffsetRange] | null {
  const tags = scanMarkupTags(text)
  const targetIdx = tags.findIndex(
    (t) => t.kind !== 'self' && offset >= t.nameStart && offset <= t.nameEnd,
  )
  if (targetIdx < 0) return null

  const target = tags[targetIdx]

  if (target.kind === 'open') {
    let depth = 0
    for (let k = targetIdx + 1; k < tags.length; k++) {
      const cur = tags[k]
      if (cur.kind === 'self' || cur.lower !== target.lower) continue
      if (cur.kind === 'open') {
        depth += 1
      } else {
        if (depth === 0) {
          // Đảm bảo độ dài tên thẻ trùng khớp (Monaco LinkedEditingRanges yêu cầu 2 range có cùng nội dung)
          if (cur.name !== target.name) return null
          return [
            { start: target.nameStart, end: target.nameEnd },
            { start: cur.nameStart, end: cur.nameEnd },
          ]
        }
        depth -= 1
      }
    }
    return null
  }

  // target.kind === 'close': dò ngược về thẻ mở tương ứng
  let depth = 0
  for (let k = targetIdx - 1; k >= 0; k--) {
    const cur = tags[k]
    if (cur.kind === 'self' || cur.lower !== target.lower) continue
    if (cur.kind === 'close') {
      depth += 1
    } else {
      if (depth === 0) {
        if (cur.name !== target.name) return null
        return [
          { start: cur.nameStart, end: cur.nameEnd },
          { start: target.nameStart, end: target.nameEnd },
        ]
      }
      depth -= 1
    }
  }
  return null
}

