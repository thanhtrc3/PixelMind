/* ══════════════════════════════════════════════════════════════
   Bộ máy Hộp công cụ (Toolbox) — chạy trong Electron main process.
   - Dò chính xác phạm vi phần tử trong mã nguồn (tag-depth matching)
   - Chèn / xoá / nhân bản / sửa thuộc tính
   - Sao lưu trước khi ghi và trả về diff để renderer xác nhận
   - Quét component / partial / class / asset / route của dự án
   ══════════════════════════════════════════════════════════════ */

import { promises as fs } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import type {
  ElementMutationTarget,
  ElementRangeInfo,
  FrameworkKind,
  MutationPreview,
  ProjectComponent,
  ProjectScanResult,
  ToolboxMutationPayload,
  ToolboxWritePayload,
  ToolboxWriteResult,
} from '../../shared/toolbox'
import { detectFramework, escapeRazor, htmlToJsx } from '../../shared/toolbox.ts'
import { assertPathInsideRoots, resolveRealPathWithAncestors } from './ipcGuard.ts'

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.output',
  'vendor', 'bin', 'obj', '.pixelmind', 'coverage', '.cache', '.turbo',
])

const CODE_EXT = new Set([
  '.html', '.htm', '.cshtml', '.razor', '.jsx', '.tsx', '.vue',
  '.svelte', '.php', '.js', '.ts', '.css', '.scss', '.less',
])

const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif', '.ico', '.avif', '.bmp'])

/* ─────────────────────────── Quét thẻ ─────────────────────────── */

interface OpenTag {
  name: string
  start: number
  openEnd: number
  attrsStart: number
  attrsEnd: number
  selfClosing: boolean
}

function scanOpenTag(content: string, from: number): OpenTag | null {
  if (content[from] !== '<') return null
  let i = from + 1
  if (i >= content.length) return null
  if (!/[A-Za-z]/.test(content[i])) return null
  const nameStart = i
  while (i < content.length && /[A-Za-z0-9:._-]/.test(content[i])) i++
  const name = content.slice(nameStart, i)
  if (!name) return null
  const attrsStart = i
  let quote: string | null = null
  let brace = 0
  while (i < content.length) {
    const ch = content[i]
    if (quote) {
      if (ch === '\\') { i += 2; continue }
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      brace++
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1)
    } else if (ch === '>' && brace === 0) {
      const selfClosing = content[i - 1] === '/'
      return {
        name,
        start: from,
        openEnd: i + 1,
        attrsStart,
        attrsEnd: i - (selfClosing ? 1 : 0),
        selfClosing,
      }
    }
    i++
  }
  return null
}

function lineNumberAt(content: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < content.length; i++) {
    if (content[i] === '\n') line++
  }
  return line
}

function lineStartAt(content: string, offset: number): number {
  return content.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
}

function lineEndAt(content: string, offset: number): number {
  const idx = content.indexOf('\n', Math.max(0, offset))
  return idx === -1 ? content.length : idx
}

/** Tìm vị trí '<' kế tiếp ngoài comment HTML (<!-- -->) và comment Razor (@* *@). */
function nextTagIndex(content: string, from: number): number {
  let i = from
  while (i < content.length) {
    const lt = content.indexOf('<', i)
    if (lt === -1) return -1
    const razor = content.indexOf('@*', i)
    if (razor !== -1 && razor < lt) {
      const end = content.indexOf('*@', razor + 2)
      if (end === -1) return -1
      i = end + 2
      continue
    }
    if (content.startsWith('<!--', lt)) {
      const end = content.indexOf('-->', lt + 4)
      if (end === -1) return -1
      i = end + 3
      continue
    }
    return lt
  }
  return -1
}

function findElementRange(content: string, tag: OpenTag): ElementRangeInfo {
  const lower = tag.name.toLowerCase()
  let end = tag.openEnd
  let closeTagStart = tag.openEnd
  let selfClosing = tag.selfClosing || VOID_TAGS.has(lower)

  if (!selfClosing) {
    let depth = 1
    let i = tag.openEnd
    while (i < content.length) {
      const lt = nextTagIndex(content, i)
      if (lt === -1) break
      if (content.startsWith('</', lt)) {
        const m = /^<\/\s*([A-Za-z][\w:.-]*)\s*>/.exec(content.slice(lt, lt + 120))
        if (m && m[1].toLowerCase() === lower) {
          depth--
          if (depth === 0) {
            closeTagStart = lt
            end = lt + m[0].length
            break
          }
        }
        i = lt + 2
        continue
      }
      const child = scanOpenTag(content, lt)
      if (!child) { i = lt + 1; continue }
      if (child.name.toLowerCase() === lower && !child.selfClosing && !VOID_TAGS.has(lower)) depth++
      i = child.openEnd
    }
    if (depth !== 0) {
      end = tag.openEnd
      closeTagStart = tag.openEnd
      selfClosing = true
    }
  }

  const indentMatch = content.slice(lineStartAt(content, tag.start), tag.start).match(/^[ \t]*/)
  return {
    fullPath: '',
    filePath: '',
    tagName: tag.name,
    startOffset: tag.start,
    endOffset: end,
    startLine: lineNumberAt(content, tag.start),
    endLine: lineNumberAt(content, Math.max(tag.start, end - 1)),
    openTagStart: tag.start,
    openTagEnd: tag.openEnd,
    contentStart: tag.openEnd,
    contentEnd: closeTagStart,
    closeTagStart,
    selfClosing,
    indent: indentMatch?.[0] ?? '',
  }
}

interface Candidate {
  tag: OpenTag
  range: ElementRangeInfo
}

function collectCandidates(content: string): Candidate[] {
  const out: Candidate[] = []
  let i = 0
  while (i < content.length) {
    const lt = nextTagIndex(content, i)
    if (lt === -1) break
    if (content.startsWith('<!', lt) || content.startsWith('<?', lt)) {
      i = lt + 2
      continue
    }
    if (content.startsWith('</', lt)) {
      i = lt + 2
      continue
    }
    const tag = scanOpenTag(content, lt)
    if (!tag) { i = lt + 1; continue }
    out.push({ tag, range: findElementRange(content, tag) })
    i = tag.openEnd
  }
  return out
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const EXPLICIT_LAYOUT_OUTLET_RE =
  /@RenderBody\s*\(\s*\)|<router-view\b|<NuxtPage\b|<router-outlet\b|@yield\s*\(/i
const SCOPED_LAYOUT_OUTLET_RE =
  /(?:^|>)\s*(?:\{\s*(?:props\.)?children\s*\}|@Body\b|<slot\b[^>]*\/?>)\s*(?:<|$)/i
const OUTLET_LANDMARK_RE = /^(?:main|body|section)$/i
const LAYOUT_FILE_RE = /^(?:_?layout|[\w-]*layout|\+layout)\.[^.]+$/i

function isLayoutFilePath(fullPath?: string): boolean {
  if (!fullPath) return false
  return LAYOUT_FILE_RE.test(basename(fullPath)) || /(?:^|[/\\])layouts?[/\\]/i.test(fullPath)
}

function stripTemplateComments(markup: string): string {
  return markup.replace(/<!--[\s\S]*?-->|@\*[\s\S]*?\*@/g, '')
}

function hasLayoutOutletMarkup(markup: string, fullPath?: string): boolean {
  const clean = stripTemplateComments(markup)
  if (EXPLICIT_LAYOUT_OUTLET_RE.test(clean)) return true
  if (isLayoutFilePath(fullPath) && SCOPED_LAYOUT_OUTLET_RE.test(clean)) return true
  return false
}

function isLayoutOutletRange(content: string, range: ElementRangeInfo, fullPath?: string): boolean {
  return !range.selfClosing && hasLayoutOutletMarkup(content.slice(range.contentStart, range.contentEnd), fullPath)
}

function layoutOutletError(verb: string, tagName?: string): string {
  const tag = tagName ? `thẻ <${tagName.toLowerCase()}>` : 'khung chứa nội dung chính'
  return `Không thể ${verb} ${tag} vì đang chứa @RenderBody() / {children} / <slot> / router-view của Layout dùng chung.`
}

function scoreCandidate(
  content: string,
  candidate: Candidate,
  target: ElementMutationTarget,
  allowLayoutOutlet = false,
  fullPath?: string,
): number {
  const { tag } = candidate
  const tagName = (target.tagName || '').toLowerCase()
  if (tagName && tag.name.toLowerCase() !== tagName) return -1

  // Mặc định tránh khớp khung chứa @RenderBody() / <router-view> để không bắt nhầm phần tử trang con.
  if (!allowLayoutOutlet && isLayoutOutletRange(content, candidate.range, fullPath)) {
    return -1
  }

  let score = tagName ? 8 : 0
  const open = content.slice(tag.start, tag.openEnd)

  if (target.id) {
    const re = new RegExp(`\\bid\\s*=\\s*["']${escapeRegExp(target.id)}["']`)
    if (re.test(open)) score += 40
  }

  if (target.className) {
    const tokens = target.className.split(/\s+/).filter(Boolean)
    let hit = 0
    for (const token of tokens) {
      const re = new RegExp(`(^|["'\\s])${escapeRegExp(token)}(["'\\s]|$)`)
      if (re.test(open)) hit++
    }
    if (hit > 0) score += Math.min(30, hit * 8)
  }

  if (target.textSnippet) {
    const snippet = target.textSnippet.trim().slice(0, 60)
    if (snippet) {
      const bodyEnd = candidate.range.selfClosing
        ? tag.openEnd
        : Math.min(candidate.range.contentEnd, tag.openEnd + 6000)
      const body = content.slice(tag.openEnd, bodyEnd)
      if (body.includes(snippet)) score += 30
      else {
        const firstWord = snippet.split(/\s+/)[0]
        if (firstWord.length > 2 && body.includes(firstWord)) score += 6
      }
    }
  }

  if (target.selector) {
    const simple = target.selector.replace(/[>+~].*$/, '').trim()
    if (simple && open.includes(simple)) score += 12
  }

  if (target.lineNumber) {
    const line = lineNumberAt(content, tag.start)
    const distance = Math.abs(line - target.lineNumber)
    if (distance === 0) score += 25
    else if (distance <= 2) score += 12
    else if (distance <= 8) score += 4
  }

  return score
}

function findBestCandidate(
  content: string,
  target: ElementMutationTarget,
  allowLayoutOutlet = false,
  fullPath?: string,
): { candidate: Candidate; score: number } | null {
  const candidates = collectCandidates(content)
  let best: { candidate: Candidate; score: number } | null = null
  for (const candidate of candidates) {
    const score = scoreCandidate(content, candidate, target, false, fullPath)
    if (score < 0) continue
    if (!best || score > best.score) best = { candidate, score }
  }
  // Khi không có tagName (ví dụ chèn vào cuối trang) chỉ chấp nhận ứng viên
  // có tín hiệu nhận dạng thật (id/class/text/dòng), tránh bắt nhầm thẻ đầu tiên.
  const minScore = target.tagName ? 8 : 1
  if (best && best.score >= minScore) return best

  if (!allowLayoutOutlet || !target.tagName) return null

  // Lượt phụ: chỉ khớp thẻ bọc @RenderBody() (vd <main>) khi không tìm thấy phần tử thường nào,
  // để sửa thuộc tính (id/class) hoặc báo rõ lý do bảo vệ thay vì báo "không dò được phần tử".
  let outletBest: { candidate: Candidate; score: number } | null = null
  for (const candidate of candidates) {
    if (!isLayoutOutletRange(content, candidate.range, fullPath)) continue
    const score = scoreCandidate(content, candidate, target, true, fullPath)
    if (score < 0) continue
    const strongMatch = OUTLET_LANDMARK_RE.test(candidate.tag.name) || score > 8
    if (!strongMatch) continue
    if (
      !outletBest ||
      score > outletBest.score ||
      (score === outletBest.score &&
        candidate.range.endOffset - candidate.range.startOffset <
          outletBest.candidate.range.endOffset - outletBest.candidate.range.startOffset)
    ) {
      outletBest = { candidate, score }
    }
  }
  return outletBest
}

/* ─────────────────────── Diff / preview ─────────────────────── */

function blockAround(content: string, start: number, end: number, context = 3): string {
  const lines = content.split('\n')
  const startLine = lineNumberAt(content, Math.max(0, start))
  const endLine = lineNumberAt(content, Math.max(0, end))
  const from = Math.max(1, startLine - context)
  const to = Math.min(lines.length, endLine + context)
  return lines.slice(from - 1, to).join('\n')
}

function buildPreview(
  fullPath: string,
  projectPath: string,
  oldText: string,
  newText: string,
  changeStart: number,
  oldChangeEnd: number,
  newChangeEnd: number,
  element: ElementRangeInfo | null,
): MutationPreview {
  return {
    success: true,
    fullPath,
    filePath: relative(projectPath, fullPath).replace(/\\/g, '/'),
    oldText,
    newText,
    oldBlock: blockAround(oldText, changeStart, oldChangeEnd),
    newBlock: blockAround(newText, changeStart, newChangeEnd),
    startLine: lineNumberAt(oldText, changeStart),
    endLine: lineNumberAt(oldText, Math.max(changeStart, oldChangeEnd)),
    element,
  }
}

/* ─────────────────────── Tiện ích tệp ─────────────────────── */

async function assertSafeProjectFile(projectPath: string, fullPath: string): Promise<string> {
  if (!projectPath || typeof projectPath !== 'string' || !projectPath.trim()) {
    throw new Error('Thiếu đường dẫn dự án.')
  }
  return assertPathInsideRoots(fullPath, [projectPath], { allowRoot: false })
}

async function resolveSafeProjectFile(projectPath: string, fullPath: string): Promise<string | null> {
  try {
    return await assertSafeProjectFile(projectPath, fullPath)
  } catch {
    return null
  }
}

const MAX_TOOLBOX_BACKUPS = 30

async function backupFile(projectPath: string, fullPath: string): Promise<string> {
  if (!projectPath || !fullPath) return ''
  try {
    const safeTarget = await assertSafeProjectFile(projectPath, fullPath)
    const content = await fs.readFile(safeTarget, 'utf8')
    const safeBackupsDir = await assertPathInsideRoots(join(projectPath, '.pixelmind', 'backups'), [projectPath], { allowRoot: false })
    await fs.mkdir(safeBackupsDir, { recursive: true })
    const rel = relative(projectPath, safeTarget).replace(/[/\\:]+/g, '__').replace(/^\.+/, '_')
    const stamp = `${String(Date.now()).padStart(14, '0')}-${Math.random().toString(36).slice(2, 6)}`
    const safeDest = await assertSafeProjectFile(projectPath, join(safeBackupsDir, `${stamp}__${rel}.bak`))
    await fs.writeFile(safeDest, content, 'utf8')
    const entries = await fs.readdir(safeBackupsDir).catch(() => [])
    const baks = entries.filter((name) => name.endsWith('.bak')).sort()
    if (baks.length > MAX_TOOLBOX_BACKUPS) {
      for (const old of baks.slice(0, baks.length - MAX_TOOLBOX_BACKUPS)) {
        await fs.unlink(join(safeBackupsDir, old)).catch(() => {})
      }
    }
    return safeDest
  } catch {
    return ''
  }
}

async function walkFiles(root: string, limit = 1500): Promise<string[]> {
  const out: string[] = []
  const queue = [root]
  while (queue.length > 0 && out.length < limit) {
    const dir = queue.shift() as string
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (out.length >= limit) break
      if (entry.name.startsWith('.') && entry.name !== '.well-known') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
        queue.push(full)
      } else if (entry.isFile()) {
        out.push(full)
      }
    }
  }
  return out
}

const ENTRY_CANDIDATES = [
  'index.html',
  'public/index.html',
  'src/index.html',
  'src/App.tsx',
  'src/App.jsx',
  'src/app.vue',
  'src/App.vue',
  'src/App.svelte',
  'src/app.component.html',
  'Pages/Index.cshtml',
  'Views/Home/Index.cshtml',
  'index.php',
  'resources/views/welcome.blade.php',
]

function isIgnoredTemplateFile(fullPath: string): boolean {
  const base = basename(fullPath).toLowerCase()
  if (
    base.startsWith('_viewimports') ||
    base.startsWith('_viewstart') ||
    base.startsWith('_validationscriptspartial') ||
    base.endsWith('.bak')
  ) {
    return true
  }
  return false
}

function getRouteCandidates(currentPath?: string): string[] {
  if (!currentPath) return []
  let raw = currentPath.split(/[?#]/)[0]
  try {
    raw = decodeURIComponent(raw)
  } catch {
    return []
  }
  if (/[\x00-\x1f:]/.test(raw)) return []
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!normalized || normalized.toLowerCase() === 'home') {
    return [
      'Views/Home/Index.cshtml',
      'Pages/Index.cshtml',
      'index.html',
      'public/index.html',
      'src/App.tsx',
      'src/App.jsx',
      'src/App.vue',
      'src/app.vue',
      'src/App.svelte',
    ]
  }
  const parts = normalized.split('/').filter(Boolean)
  if (parts.some((seg) => seg === '.' || seg === '..')) {
    return []
  }
  const clean = parts.join('/')
  const list: string[] = []
  if (parts.length === 1) {
    const name = parts[0]
    const cap = name
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join('') || name.charAt(0).toUpperCase() + name.slice(1)
    list.push(`Views/${cap}/Index.cshtml`)
    list.push(`Views/${cap}.cshtml`)
    list.push(`Views/Home/${cap}.cshtml`)
    list.push(`Pages/${cap}/Index.cshtml`)
    list.push(`Pages/${cap}.cshtml`)
    list.push(`src/pages/${cap}.tsx`)
    list.push(`src/pages/${name}.tsx`)
    list.push(`src/pages/${cap}.vue`)
    list.push(`src/pages/${name}.vue`)
  } else if (parts.length === 2) {
    const toCap = (seg: string) =>
      seg
        .split(/[^A-Za-z0-9]+/)
        .filter(Boolean)
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        .join('') || seg.charAt(0).toUpperCase() + seg.slice(1)
    const c1 = toCap(parts[0])
    const c2 = toCap(parts[1])
    list.push(`Views/${c1}/${c2}.cshtml`)
    list.push(`Pages/${c1}/${c2}.cshtml`)
    list.push(`src/pages/${c1}/${c2}.tsx`)
  } else if (parts.length >= 3) {
    const caps = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    list.push(`Areas/${caps[0]}/Views/${caps.slice(1).join('/')}.cshtml`)
    list.push(`Areas/${caps[0]}/Pages/${caps.slice(1).join('/')}.cshtml`)
    list.push(`Views/${caps.join('/')}.cshtml`)
    list.push(`Pages/${caps.join('/')}.cshtml`)
    // Route chi tiết có ID ở đoạn cuối (vd: /Product/Details/1 -> Views/Product/Details.cshtml)
    if (parts.length === 3 && (/^\d+$/.test(parts[2]) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(parts[2]))) {
      list.push(`Views/${caps[0]}/${caps[1]}.cshtml`)
      list.push(`Pages/${caps[0]}/${caps[1]}.cshtml`)
    }
  }
  // Cùng quy ước route → tệp mà lúc tạo trang PixelMind dùng, để chèn part vào
  // đúng tệp của trang mới thay vì rơi về trang chủ.
  list.push(
    `${clean}/index.html`,
    `${clean}.html`,
    `${clean}/index.php`,
    `resources/views/${clean}/index.blade.php`,
    `resources/views/${clean}.blade.php`,
    `app/${clean}/page.tsx`,
    `app/${clean}/page.jsx`,
    `src/app/${clean}/page.tsx`,
    `src/app/${clean}/page.jsx`,
    `pages/${clean}/index.tsx`,
    `pages/${clean}/index.jsx`,
    `src/pages/${clean}/index.tsx`,
    `src/pages/${clean}/index.jsx`,
    `pages/${clean}.tsx`,
    `pages/${clean}.jsx`,
    `src/routes/${clean}/+page.svelte`,
    `routes/${clean}/+page.svelte`,
    `pages/${clean}/index.astro`,
    `src/pages/${clean}/index.astro`,
    `pages/${clean}.astro`,
    `src/pages/${clean}.astro`,
    `pages/${clean}/index.vue`,
    `src/pages/${clean}/index.vue`,
    `pages/${clean}.vue`,
  )
  return list
}

async function isStaleRootHtmlInAspNet(projectPath: string, fullPath: string): Promise<boolean> {
  const rel = relative(projectPath, fullPath).replace(/\\/g, '/').toLowerCase()
  if (rel !== 'index.html' && rel !== 'index.htm') return false
  for (const candidate of ['Views/Home/Index.cshtml', 'Pages/Index.cshtml']) {
    try {
      await fs.access(join(projectPath, candidate))
      return true
    } catch {}
  }
  return false
}

async function resolveSourceFile(
  projectPath: string,
  target: ElementMutationTarget,
  kind: string,
): Promise<{ fullPath: string; content: string; range: ElementRangeInfo | null } | null> {
  const safeTargetPath = target.fullPath ? await resolveSafeProjectFile(projectPath, target.fullPath) : null
  if (target.fullPath && !safeTargetPath) return null
  const isSharedTarget = Boolean(safeTargetPath && basename(safeTargetPath).startsWith('_'))
  const skipStaleRootHtml = Boolean(
    kind === 'insert' && safeTargetPath && (await isStaleRootHtmlInAspNet(projectPath, safeTargetPath)),
  )
  // Khi chèn (insert), KHÔNG bao giờ chèn vào layout/partial dùng chung (_Layout.cshtml)
  // hay tệp `index.html` tĩnh sót ở gốc dự án ASP.NET Core: bỏ qua để dò đúng view theo route.
  if (
    safeTargetPath &&
    !isIgnoredTemplateFile(safeTargetPath) &&
    !(kind === 'insert' && isSharedTarget) &&
    !skipStaleRootHtml
  ) {
    try {
      const content = await fs.readFile(safeTargetPath, 'utf8')
      const best = findBestCandidate(content, target, kind !== 'insert', safeTargetPath)
      if (best) {
        return { fullPath: safeTargetPath, content, range: best.candidate.range }
      }
      if (kind === 'insert') {
        return { fullPath: safeTargetPath, content, range: null }
      }
      // Không thấy trong tệp đã dò — tiếp tục quét các tệp khác bên dưới.
    } catch {
      // Tệp đã dò không đọc được — tiếp tục quét dự án.
    }
  }

  // 1. Thử các tệp theo route hiện tại của trang
  const routeCandidates = getRouteCandidates(target.currentPath)
  let firstExistingRouteFile: { fullPath: string; content: string } | null = null
  for (const rel of routeCandidates) {
    const safePath = await resolveSafeProjectFile(projectPath, join(projectPath, rel))
    if (!safePath) continue
    try {
      const content = await fs.readFile(safePath, 'utf8')
      if (!firstExistingRouteFile) firstExistingRouteFile = { fullPath: safePath, content }
      const best = findBestCandidate(content, target, false, safePath)
      if (best) return { fullPath: safePath, content, range: best.candidate.range }
    } catch {}
  }

  // Nếu dự án nằm trong thư mục con (vd: Solution/WebApp/Views/Tests.cshtml) hoặc khác hoa/thường:
  // dò khớp theo hậu tố đường dẫn trong danh sách tệp mã nguồn.
  let walkedCodeFiles: string[] | null = null
  const getWalkedCodeFiles = async (): Promise<string[]> => {
    if (walkedCodeFiles) return walkedCodeFiles
    const files = await walkFiles(projectPath, 900)
    walkedCodeFiles = files.filter((file) => CODE_EXT.has(extname(file).toLowerCase()) && !isIgnoredTemplateFile(file))
    return walkedCodeFiles
  }

  if (routeCandidates.length > 0 && !firstExistingRouteFile) {
    const codeFiles = await getWalkedCodeFiles()
    const normalizedFiles = codeFiles.map((fullPath) => ({
      fullPath,
      relLower: relative(projectPath, fullPath).replace(/\\/g, '/').toLowerCase(),
    }))
    for (const rel of routeCandidates) {
      const needle = rel.replace(/\\/g, '/').toLowerCase()
      const hit = normalizedFiles.find(
        (entry) =>
          !basename(entry.fullPath).startsWith('_') &&
          (entry.relLower === needle || entry.relLower.endsWith(`/${needle}`)),
      )
      if (!hit) continue
      const safeHit = await resolveSafeProjectFile(projectPath, hit.fullPath)
      if (!safeHit) continue
      try {
        const content = await fs.readFile(safeHit, 'utf8')
        if (!firstExistingRouteFile) firstExistingRouteFile = { fullPath: safeHit, content }
        const best = findBestCandidate(content, target, false, safeHit)
        if (best) return { fullPath: safeHit, content, range: best.candidate.range }
      } catch {}
    }
  }

  // Nếu là thao tác chèn (insert) và trang hiện tại đã xác định được tệp mã nguồn tương ứng:
  // BẮT BUỘC chèn vào tệp của trang hiện tại (chèn vào container hoặc cuối file).
  // Tuyệt đối KHÔNG ĐƯỢC quét sang các trang khác (như Product/Add.cshtml hay _Layout.cshtml)!
  if (kind === 'insert' && firstExistingRouteFile) {
    return { fullPath: firstExistingRouteFile.fullPath, content: firstExistingRouteFile.content, range: null }
  }

  // Đã biết rõ route (vd: /tests hoặc /Account) nhưng không có tệp tương ứng cho route đó:
  // TUYỆT ĐỐI không rơi sang trang chủ (Views/Home/Index.cshtml) hay _Layout.cshtml rồi báo "Đã lưu"!
  if (kind === 'insert' && (routeCandidates.length > 0 || (target.currentPath && target.currentPath.trim() && target.currentPath.trim() !== '/'))) {
    return null
  }

  // 2. Thử các điểm vào chuẩn (Entry Candidates), ưu tiên đúng phần mở rộng của framework dự án
  let orderedEntries = ENTRY_CANDIDATES
  try {
    const rootEntries = (await fs.readdir(projectPath)).map((e) => e.toLowerCase())
    if (rootEntries.some((e) => e.endsWith('.csproj') || e.endsWith('.sln')) || rootEntries.includes('views')) {
      orderedEntries = [
        ...ENTRY_CANDIDATES.filter((p) => p.endsWith('.cshtml')),
        ...ENTRY_CANDIDATES.filter((p) => !p.endsWith('.cshtml')),
      ]
    } else if (rootEntries.includes('artisan') || rootEntries.includes('composer.json') || rootEntries.includes('index.php')) {
      orderedEntries = [
        ...ENTRY_CANDIDATES.filter((p) => p.endsWith('.php')),
        ...ENTRY_CANDIDATES.filter((p) => !p.endsWith('.php')),
      ]
    } else if (rootEntries.includes('package.json')) {
      orderedEntries = [
        ...ENTRY_CANDIDATES.filter((p) => /\.(tsx|jsx|vue|svelte)$/.test(p)),
        ...ENTRY_CANDIDATES.filter((p) => !/\.(tsx|jsx|vue|svelte)$/.test(p)),
      ]
    }
  } catch { }

  for (const rel of orderedEntries) {
    const safePath = await resolveSafeProjectFile(projectPath, join(projectPath, rel))
    if (!safePath) continue
    try {
      const content = await fs.readFile(safePath, 'utf8')
      const best = findBestCandidate(content, target, false, safePath)
      if (best) return { fullPath: safePath, content, range: best.candidate.range }
      if (kind === 'insert' && !target.tagName && routeCandidates.length === 0) return { fullPath: safePath, content, range: null }
    } catch {
      // thử tệp tiếp theo
    }
  }

  // 3. Quét các tệp mã nguồn hợp lệ trong dự án (loại trừ các file hệ thống/metadata)
  const codeFiles = await getWalkedCodeFiles()
  let bestFile: { fullPath: string; content: string; range: ElementRangeInfo; score: number } | null = null

  for (const fullPath of codeFiles) {
    if (kind === 'insert' && basename(fullPath).startsWith('_')) continue
    let content: string
    try {
      content = await fs.readFile(fullPath, 'utf8')
    } catch {
      continue
    }
    const best = findBestCandidate(content, target, false, fullPath)
    if (best && (!bestFile || best.score > bestFile.score)) {
      bestFile = { fullPath, content, range: best.candidate.range, score: best.score }
    }
  }

  if (bestFile) {
    return { fullPath: bestFile.fullPath, content: bestFile.content, range: bestFile.range }
  }

  // Lượt cuối cho thao tác ngoài insert: nhận diện thẻ bọc @RenderBody() / router-view (vd <main> trong _Layout)
  // để sửa id/class hoặc trả thông báo bảo vệ rõ ràng thay vì báo không tìm thấy.
  if (kind !== 'insert' && target.tagName) {
    let outletFile: { fullPath: string; content: string; range: ElementRangeInfo; score: number } | null = null
    for (const fullPath of codeFiles) {
      let content: string
      try {
        content = await fs.readFile(fullPath, 'utf8')
      } catch {
        continue
      }
      if (!hasLayoutOutletMarkup(content, fullPath)) continue
      const best = findBestCandidate(content, target, true, fullPath)
      if (best && (!outletFile || best.score > outletFile.score)) {
        outletFile = { fullPath, content, range: best.candidate.range, score: best.score }
      }
    }
    if (outletFile) {
      return { fullPath: outletFile.fullPath, content: outletFile.content, range: outletFile.range }
    }
  }

  if (kind === 'insert' && routeCandidates.length === 0) {
    const htmlFile = codeFiles.find((file) => /\.(html?|php|cshtml|razor)$/i.test(file) && !basename(file).startsWith('_'))
    if (htmlFile) {
      const safeHtml = await resolveSafeProjectFile(projectPath, htmlFile)
      if (safeHtml) {
        return { fullPath: safeHtml, content: await fs.readFile(safeHtml, 'utf8'), range: null }
      }
    }
  }
  return null
}

/* ─────────────────────── Sinh mã chèn ─────────────────────── */

function indentBlock(block: string, indent: string): string {
  return block
    .split('\n')
    .map((line, index) => (index === 0 ? line : indent + line))
    .join('\n')
}

function toFrameworkHtml(html: string, framework: FrameworkKind): string {
  if (framework === 'jsx') return htmlToJsx(html)
  if (framework === 'razor') return escapeRazor(html)
  return html
}

function cssToFrameworkBlock(css: string, framework: FrameworkKind): string {
  const trimmed = css.trim()
  if (!trimmed) return ''
  if (framework === 'jsx') {
    const safe = trimmed.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
    return `\n<style data-pm-toolbox dangerouslySetInnerHTML={{ __html: \`${safe}\` }} />`
  }
  const body = framework === 'razor' ? escapeRazor(trimmed) : trimmed
  return `\n<style data-pm-toolbox>\n${body}\n</style>`
}

function jsToFrameworkBlock(js: string, framework: FrameworkKind): string {
  const trimmed = js.trim()
  if (!trimmed) return ''
  if (framework === 'jsx') {
    const safe = trimmed.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
    return `\n<script data-pm-toolbox dangerouslySetInnerHTML={{ __html: \`${safe}\` }} />`
  }
  const body = framework === 'razor' ? escapeRazor(trimmed) : trimmed
  return `\n<script data-pm-toolbox>\n${body}\n</script>`
}

function appendToBody(content: string, block: string): { text: string; at: number } {
  const lower = content.toLowerCase()
  const bodyClose = lower.lastIndexOf('</body>')
  const at = bodyClose === -1 ? content.length : lineStartAt(content, bodyClose)
  const prefix = at === 0 || content[at - 1] === '\n' ? '' : '\n'
  const suffix = bodyClose === -1 && content.length > 0 && !content.endsWith('\n') ? '\n' : ''
  return {
    text: content.slice(0, at) + prefix + block + suffix + content.slice(at),
    at,
  }
}

/**
 * Tìm khung chứa để chèn khi không xác định được phần tử đích.
 * - JSX/TSX: phần tử gốc trong khối `return (...)`
 * - Vue/Svelte: thẻ <template>
 * Trả về null nếu không tìm thấy (khi đó rơi về appendToBody).
 */
function findFallbackRange(content: string, framework: FrameworkKind): ElementRangeInfo | null {
  let from = 0
  if (framework === 'jsx') {
    const ret = content.search(/\breturn\s*\(/)
    if (ret !== -1) from = ret
  } else if (framework === 'vue' || framework === 'svelte') {
    const m = /<template\b[^>]*>/i.exec(content)
    if (!m) return null
    const tag = scanOpenTag(content, m.index)
    return tag ? findElementRange(content, tag) : null
  } else {
    return null
  }

  let i = from
  while (i < content.length) {
    const lt = nextTagIndex(content, i)
    if (lt === -1) return null
    const tag = scanOpenTag(content, lt)
    if (tag && !tag.selfClosing && !VOID_TAGS.has(tag.name.toLowerCase())) {
      return findElementRange(content, tag)
    }
    i = lt + 1
  }
  return null
}

/* ─────────────────────── Các phép biến đổi ─────────────────────── */

function mutateInsert(
  fullPath: string,
  projectPath: string,
  content: string,
  inputRange: ElementRangeInfo | null,
  target: ElementMutationTarget,
  payload: ToolboxMutationPayload,
  framework: FrameworkKind,
): MutationPreview {
  const html = toFrameworkHtml(payload.html || '', framework)
  const cssBlock = payload.css ? cssToFrameworkBlock(payload.css, framework) : ''
  const jsBlock = payload.js ? jsToFrameworkBlock(payload.js, framework) : ''
  const block = html + cssBlock + jsBlock

  let effectiveRange = inputRange
  let placement = target.placement || target.position || 'after'
  if (!effectiveRange) {
    const fallback = findFallbackRange(content, framework)
    if (fallback && !fallback.selfClosing) {
      effectiveRange = fallback
      placement = 'inside'
    }
  }

  if (!effectiveRange) {
    const indented = indentBlock(block, '  ')
    const result = appendToBody(content, `  ${indented}`)
    return buildPreview(
      fullPath, projectPath, content, result.text, result.at, result.at, result.at + indented.length + 2,
      null,
    )
  }

  const range = effectiveRange

  if (placement === 'inside' && !range.selfClosing) {
    const at = lineStartAt(content, range.closeTagStart)
    const innerIndent = range.indent + '  '
    if (at > range.openTagStart) {
      const inserted = indentBlock(block, innerIndent)
      const text = content.slice(0, at) + innerIndent + inserted + '\n' + content.slice(at)
      return buildPreview(
        fullPath, projectPath, content, text, at, at, at + innerIndent.length + inserted.length + 1, range,
      )
    }
    const inserted = block
    const text = content.slice(0, range.contentEnd) + inserted + content.slice(range.contentEnd)
    return buildPreview(
      fullPath, projectPath, content, text, range.contentEnd, range.contentEnd,
      range.contentEnd + inserted.length, range,
    )
  }

  if (placement === 'before') {
    if (!isStandaloneOnLine(content, range.startOffset, range.endOffset)) {
      const at = range.startOffset
      const text = content.slice(0, at) + block + content.slice(at)
      return buildPreview(fullPath, projectPath, content, text, at, at, at + block.length, range)
    }
    const at = lineStartAt(content, range.startOffset)
    const inserted = indentBlock(block, range.indent)
    const text = content.slice(0, at) + range.indent + inserted + '\n' + content.slice(at)
    return buildPreview(
      fullPath, projectPath, content, text, at, at, at + range.indent.length + inserted.length + 1, range,
    )
  }

  // Mặc định: chèn ngay sau phần tử đích
  if (!isStandaloneOnLine(content, range.startOffset, range.endOffset)) {
    const at = range.endOffset
    const text = content.slice(0, at) + block + content.slice(at)
    return buildPreview(fullPath, projectPath, content, text, at, at, at + block.length, range)
  }
  const at = Math.min(content.length, lineEndAt(content, Math.max(range.startOffset, range.endOffset - 1)) + 1)
  const inserted = indentBlock(block, range.indent)
  const needsLeadingNewline = at === content.length && content.length > 0 && !content.endsWith('\n')
  const prefix = needsLeadingNewline ? '\n' : ''
  const text = content.slice(0, at) + prefix + range.indent + inserted + '\n' + content.slice(at)
  return buildPreview(
    fullPath, projectPath, content, text, at, at,
    at + prefix.length + range.indent.length + inserted.length + 1, range,
  )
}

function isStandaloneOnLine(content: string, startOffset: number, endOffset: number): boolean {
  const lineStart = lineStartAt(content, startOffset)
  const lineEnd = lineEndAt(content, Math.max(startOffset, endOffset - 1))
  const beforeOnLine = content.slice(lineStart, startOffset)
  const afterOnLine = content.slice(endOffset, lineEnd)
  return /^[ \t]*$/.test(beforeOnLine) && /^[ \t\r]*$/.test(afterOnLine)
}

/** Chỉ mở rộng biên xoá ra trọn dòng khi không có nội dung nào khác cùng dòng. */
function deleteRangeBounds(content: string, startOffset: number, endOffset: number): { start: number; end: number } {
  if (isStandaloneOnLine(content, startOffset, endOffset)) {
    const lineStart = lineStartAt(content, startOffset)
    const lineEnd = lineEndAt(content, Math.max(startOffset, endOffset - 1))
    return { start: lineStart, end: lineEnd < content.length ? lineEnd + 1 : lineEnd }
  }
  return { start: startOffset, end: endOffset }
}

function mutateDelete(
  fullPath: string,
  projectPath: string,
  content: string,
  range: ElementRangeInfo,
): MutationPreview {
  if (isLayoutOutletRange(content, range, fullPath)) {
    return {
      success: false,
      error: layoutOutletError('xoá', range.tagName),
    }
  }
  const { start, end } = deleteRangeBounds(content, range.startOffset, range.endOffset)
  const text = content.slice(0, start) + content.slice(end)
  return buildPreview(fullPath, projectPath, content, text, start, end, start, range)
}

function mutateWrap(
  fullPath: string,
  projectPath: string,
  content: string,
  range: ElementRangeInfo,
  payload: ToolboxMutationPayload,
): MutationPreview {
  if (isLayoutOutletRange(content, range, fullPath)) {
    return {
      success: false,
      error: layoutOutletError('bọc', range.tagName),
    }
  }
  const rawTag = String(payload.tagName || 'div').trim().toLowerCase()
  const wrapperTag = /^[a-z][a-z0-9-]*$/.test(rawTag) ? rawTag : 'div'
  const block = content.slice(range.startOffset, range.endOffset)
  const eol = content.includes('\r\n') ? '\r\n' : '\n'

  if (!isStandaloneOnLine(content, range.startOffset, range.endOffset)) {
    const wrapped = `<${wrapperTag}>${block}</${wrapperTag}>`
    const text = content.slice(0, range.startOffset) + wrapped + content.slice(range.endOffset)
    return buildPreview(
      fullPath,
      projectPath,
      content,
      text,
      range.startOffset,
      range.endOffset,
      range.startOffset + wrapped.length,
      range,
    )
  }

  const normalizedBlock = block.replace(/\r\n/g, '\n')
  const innerIndent = `${range.indent}  `
  const indentedInner = reindentBlock(normalizedBlock, range.indent, innerIndent)
  const wrapped = `<${wrapperTag}>${eol}${indentedInner.replace(/\n/g, eol)}${eol}${range.indent}</${wrapperTag}>`
  const text = content.slice(0, range.startOffset) + wrapped + content.slice(range.endOffset)
  return buildPreview(
    fullPath,
    projectPath,
    content,
    text,
    range.startOffset,
    range.endOffset,
    range.startOffset + wrapped.length,
    range,
  )
}

function mutateDuplicate(
  fullPath: string,
  projectPath: string,
  content: string,
  range: ElementRangeInfo,
): MutationPreview {
  if (isLayoutOutletRange(content, range, fullPath)) {
    return {
      success: false,
      error: layoutOutletError('nhân bản', range.tagName),
    }
  }
  const block = content.slice(range.startOffset, range.endOffset)
  if (!isStandaloneOnLine(content, range.startOffset, range.endOffset)) {
    const at = range.endOffset
    const text = content.slice(0, at) + block + content.slice(at)
    return buildPreview(fullPath, projectPath, content, text, at, at, at + block.length, range)
  }
  const at = Math.min(content.length, lineEndAt(content, Math.max(range.startOffset, range.endOffset - 1)) + 1)
  const needsLeadingNewline = at === content.length && content.length > 0 && !content.endsWith('\n')
  const prefix = needsLeadingNewline ? '\n' : ''
  // Khối gốc đã mang sẵn thụt lề tuyệt đối cho các dòng sau, chỉ cần thêm
  // thụt lề cho dòng đầu tiên.
  const text = content.slice(0, at) + prefix + range.indent + block + '\n' + content.slice(at)
  return buildPreview(
    fullPath, projectPath, content, text, at, at,
    at + prefix.length + range.indent.length + block.length + 1, range,
  )
}

interface AttributeSpan {
  prefixStart: number
  valueStart: number
  valueEnd: number
  hasValue: boolean
}

/** Quét thuộc tính trong thẻ mở có cân bằng ngoặc `{}` (JSX style={{ ... }}) và chuỗi nháy. */
function findAttributeSpan(openTag: string, targetName: string): AttributeSpan | null {
  const lowerTarget = targetName.toLowerCase()
  let i = 1
  while (i < openTag.length && /[A-Za-z0-9:._-]/.test(openTag[i])) i++

  while (i < openTag.length) {
    const wsStart = i
    while (i < openTag.length && /\s/.test(openTag[i])) i++
    if (i >= openTag.length || openTag[i] === '>' || (openTag[i] === '/' && openTag[i + 1] === '>')) {
      break
    }
    // Bỏ qua JSX spread attribute `{...props}`
    if (openTag[i] === '{') {
      i = skipBalancedBraces(openTag, i)
      continue
    }
    const nameStart = i
    while (i < openTag.length && /[^\s=/>"'`{]/.test(openTag[i])) i++
    if (i === nameStart) {
      i++
      continue
    }
    const name = openTag.slice(nameStart, i)
    let j = i
    while (j < openTag.length && /\s/.test(openTag[j])) j++

    if (openTag[j] === '=') {
      j++
      while (j < openTag.length && /\s/.test(openTag[j])) j++
      const valueStart = j
      if (j < openTag.length && (openTag[j] === '"' || openTag[j] === "'" || openTag[j] === '`')) {
        const quote = openTag[j]
        j++
        while (j < openTag.length) {
          if (openTag[j] === '\\') { j += 2; continue }
          if (openTag[j] === quote) { j++; break }
          j++
        }
      } else if (openTag[j] === '{') {
        j = skipBalancedBraces(openTag, j)
      } else {
        while (j < openTag.length && !/[\s>]/.test(openTag[j])) {
          if (openTag[j] === '/' && openTag[j + 1] === '>') break
          j++
        }
      }
      if (name.toLowerCase() === lowerTarget) {
        return { prefixStart: wsStart, valueStart, valueEnd: j, hasValue: true }
      }
      i = j
    } else {
      if (name.toLowerCase() === lowerTarget) {
        return { prefixStart: wsStart, valueStart: i, valueEnd: i, hasValue: false }
      }
      i = j
    }
  }
  return null
}

function skipBalancedBraces(text: string, openIndex: number): number {
  let i = openIndex + 1
  let depth = 1
  let quote: string | null = null
  while (i < text.length && depth > 0) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') { i += 2; continue }
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
    }
    i++
  }
  return i
}

function mutateAttributes(
  fullPath: string,
  projectPath: string,
  content: string,
  range: ElementRangeInfo,
  payload: ToolboxMutationPayload,
  framework: FrameworkKind,
): MutationPreview {
  const openTag = content.slice(range.openTagStart, range.openTagEnd)
  const isJsx = framework === 'jsx'
  let nextOpen = openTag

  for (const [key, value] of Object.entries(payload.attributes || {})) {
    // JSX dùng className thay cho class.
    const sourceKey = isJsx && key === 'class' ? 'className' : key
    const span = findAttributeSpan(nextOpen, sourceKey)
    if (value === null) {
      if (span) {
        nextOpen = nextOpen.slice(0, span.prefixStart) + nextOpen.slice(span.valueEnd)
      }
    } else {
      const formatted =
        isJsx && value.trim().startsWith('{')
          ? value.trim()
          : `"${value.replace(/"/g, '&quot;')}"`
      if (span) {
        if (span.hasValue) {
          nextOpen = nextOpen.slice(0, span.valueStart) + formatted + nextOpen.slice(span.valueEnd)
        } else {
          nextOpen = nextOpen.slice(0, span.prefixStart) + ` ${sourceKey}=${formatted}` + nextOpen.slice(span.valueEnd)
        }
      } else {
        const insertAt = nextOpen.search(/\s*\/?>$/)
        if (insertAt >= 0) {
          nextOpen = nextOpen.slice(0, insertAt) + ` ${sourceKey}=${formatted}` + nextOpen.slice(insertAt)
        }
      }
    }
  }

  let nextContent = content.slice(0, range.openTagStart) + nextOpen + content.slice(range.openTagEnd)
  let changeStart = range.openTagStart
  let changeEnd = range.openTagEnd
  let newChangeEnd = range.openTagStart + nextOpen.length

  if (typeof payload.text === 'string' && !range.selfClosing) {
    if (isLayoutOutletRange(content, range, fullPath)) {
      return {
        success: false,
        error: layoutOutletError('ghi đè nội dung chữ của', range.tagName),
      }
    }
    const openEnd = range.openTagStart + nextOpen.length
    const closeStart = openEnd + (range.contentEnd - range.openTagEnd)
    const before = nextContent.slice(0, openEnd)
    const after = nextContent.slice(closeStart)
    // Giữ nguyên mốc bắt đầu (thẻ mở) cho cả hai khung diff để ngữ cảnh
    // trước/sau thẳng hàng, chỉ khác vị trí kết thúc.
    changeStart = range.openTagStart
    changeEnd = range.contentEnd
    let nextText = payload.text
    if (framework === 'jsx') {
      nextText = nextText.replace(/[{}<>]/g, (ch) =>
        ch === '{' ? '&#123;' : ch === '}' ? '&#125;' : ch === '<' ? '&lt;' : '&gt;',
      )
    } else if (framework === 'razor') {
      nextText = escapeRazor(nextText)
    }
    nextContent = before + nextText + after
    newChangeEnd = openEnd + nextText.length
  }

  return buildPreview(
    fullPath, projectPath, content, nextContent, changeStart, changeEnd, newChangeEnd, range,
  )
}

function reindentBlock(block: string, oldIndent: string, newIndent: string): string {
  const lines = block.split('\n')
  return lines
    .map((line) => {
      if (line.startsWith(oldIndent)) {
        return newIndent + line.slice(oldIndent.length)
      }
      return newIndent + line.trimStart()
    })
    .join('\n')
}

function mutateReparent(
  fullPath: string,
  projectPath: string,
  content: string,
  sourceRange: ElementRangeInfo,
  payload: ToolboxMutationPayload,
): MutationPreview {
  if (isLayoutOutletRange(content, sourceRange, fullPath)) {
    return {
      success: false,
      error: layoutOutletError('di chuyển', sourceRange.tagName),
    }
  }
  const sourceStandalone = isStandaloneOnLine(content, sourceRange.startOffset, sourceRange.endOffset)
  const { start: cutStart, end: cutEnd } = deleteRangeBounds(content, sourceRange.startOffset, sourceRange.endOffset)
  const rawSourceBlock = sourceStandalone
    ? content.slice(cutStart, lineEndAt(content, Math.max(sourceRange.startOffset, sourceRange.endOffset - 1)))
    : content.slice(sourceRange.startOffset, sourceRange.endOffset)

  let destRange: ElementRangeInfo | null = null
  let placement = payload.placement || 'inside'
  let blockedSelfOrChild = false
  const isInsideSource = (candRange: ElementRangeInfo) =>
    candRange.startOffset >= sourceRange.startOffset && candRange.endOffset <= sourceRange.endOffset

  // 1. Thử tìm thẻ anh em đích (targetSibling) nếu có
  if (payload.targetSibling) {
    const cand = findBestCandidate(content, payload.targetSibling, false, fullPath)
    if (cand) {
      if (isInsideSource(cand.candidate.range)) {
        blockedSelfOrChild = true
      } else {
        destRange = cand.candidate.range
        placement = payload.placement || 'before'
      }
    }
  }

  // 2. Thử tìm thẻ cha đích (targetParent) nếu chưa tìm thấy sibling
  if (!destRange && payload.targetParent) {
    const cand = findBestCandidate(content, payload.targetParent, false, fullPath)
    if (cand) {
      if (isInsideSource(cand.candidate.range)) {
        blockedSelfOrChild = true
      } else {
        destRange = cand.candidate.range
        placement = 'inside'
      }
    }
  }

  // Nếu không xác định được vị trí đích trong file
  if (!destRange) {
    return {
      success: false,
      error: blockedSelfOrChild
        ? 'Không thể di chuyển phần tử vào bên trong chính nó hoặc phần tử con của nó.'
        : 'Không xác định được vị trí khung chứa mới trong tệp mã nguồn.',
    }
  }

  // 3. Tính toán vị trí chèn và chế độ inline vs dòng riêng
  let insertAt: number
  let insertInline = false
  let targetIndent = ''

  if (placement === 'inside' && !destRange.selfClosing) {
    const closeLineStart = lineStartAt(content, destRange.closeTagStart)
    if (closeLineStart > destRange.openTagStart) {
      insertAt = closeLineStart
      targetIndent = destRange.indent + '  '
    } else {
      insertAt = destRange.contentEnd
      insertInline = true
    }
  } else if (placement === 'before') {
    if (isStandaloneOnLine(content, destRange.startOffset, destRange.endOffset)) {
      insertAt = lineStartAt(content, destRange.startOffset)
      targetIndent = destRange.indent
    } else {
      insertAt = destRange.startOffset
      insertInline = true
    }
  } else {
    if (isStandaloneOnLine(content, destRange.startOffset, destRange.endOffset)) {
      insertAt = Math.min(content.length, lineEndAt(content, Math.max(destRange.startOffset, destRange.endOffset - 1)) + 1)
      targetIndent = destRange.indent
    } else {
      insertAt = destRange.endOffset
      insertInline = true
    }
  }

  // Khi đổi khung cha, gỡ các thuộc tính tọa độ kéo tự do (position: relative, top/left/right/bottom)
  // khỏi thẻ mở để khớp với live DOM và không bị lệch vị trí trong khung mới.
  const cleanedSourceBlock = rawSourceBlock.replace(
    /^(\s*<[a-zA-Z0-9_:-]+[^>]*?)\s+style=(["'])([^"']*)\2/,
    (_full, prefix: string, quote: string, styleVal: string) => {
      const kept = styleVal
        .split(';')
        .map((s) => s.trim())
        .filter((decl) => {
          if (!decl) return false
          const prop = decl.split(':')[0]?.trim().toLowerCase()
          const val = decl.split(':').slice(1).join(':').trim().toLowerCase()
          if (prop === 'top' || prop === 'left' || prop === 'right' || prop === 'bottom') return false
          if (prop === 'position' && val === 'relative') return false
          return true
        })
      return kept.length > 0 ? `${prefix} style=${quote}${kept.join('; ')};${quote}` : prefix
    },
  )

  const needsLeadingNewline = !insertInline && insertAt === content.length && content.length > 0 && !content.endsWith('\n')
  const insertedText = insertInline
    ? cleanedSourceBlock.trim()
    : (needsLeadingNewline ? '\n' : '') + reindentBlock(cleanedSourceBlock, sourceRange.indent, targetIndent) + '\n'

  // 4. Ghép nối nội dung tệp mới
  let newText: string
  let changeStart: number
  let oldChangeEnd: number
  let newChangeEnd: number

  if (cutStart < insertAt) {
    newText =
      content.slice(0, cutStart) +
      content.slice(cutEnd, insertAt) +
      insertedText +
      content.slice(insertAt)
    changeStart = cutStart
    oldChangeEnd = insertAt
    newChangeEnd = insertAt - (cutEnd - cutStart) + insertedText.length
  } else {
    newText =
      content.slice(0, insertAt) +
      insertedText +
      content.slice(insertAt, cutStart) +
      content.slice(cutEnd)
    changeStart = insertAt
    oldChangeEnd = cutEnd
    newChangeEnd = cutEnd + insertedText.length - (cutEnd - cutStart)
  }

  return buildPreview(
    fullPath,
    projectPath,
    content,
    newText,
    changeStart,
    oldChangeEnd,
    newChangeEnd,
    sourceRange,
  )
}

/* ─────────────────────── API chính ─────────────────────── */

/**
 * Xoá nhiều phần tử trong cùng một tệp nguồn bằng MỘT lần ghi.
 *
 * Mỗi lần ghi tệp có thể khiến dev server (dotnet watch, vite…) hot-reload
 * iframe. Nếu xoá từng phần tử một, iframe sẽ reload giữa chừng làm mất
 * `data-pm-uid` và khiến các bước sau xoá sai chỗ. Vì vậy toàn bộ vùng cần
 * xoá được dò trên cùng một snapshot nội dung rồi splice từ cuối lên đầu.
 */
async function runToolboxDeleteBatch(payload: ToolboxMutationPayload): Promise<MutationPreview> {
  const projectPath = await resolveRealPathWithAncestors(payload.projectPath)
  const targets = (payload.targets || []).filter(
    (target) =>
      target &&
      Boolean(target.tagName || target.selector || target.id || target.className || target.textSnippet),
  )
  if (targets.length === 0) {
    return { success: false, error: 'Không có phần tử nào để xoá.' }
  }

  // Ưu tiên tuyệt đối tệp đã được renderer dò sẵn: cả nhóm phần tử đều thuộc
  // tệp này, không được quét sang tệp khác vì có thể xoá nhầm phần tử tương tự.
  const preferredPath = targets[0].fullPath
  let resolved: { fullPath: string; content: string } | null = null
  if (preferredPath) {
    const safePreferred = await resolveSafeProjectFile(projectPath, preferredPath)
    if (safePreferred && !isIgnoredTemplateFile(safePreferred)) {
      try {
        resolved = { fullPath: safePreferred, content: await fs.readFile(safePreferred, 'utf8') }
      } catch {
        // Tệp đã dò không đọc được — thử dò lại bên dưới.
      }
    } else if (!safePreferred) {
      return { success: false, error: 'Tệp nằm ngoài thư mục dự án.' }
    }
  }
  if (!resolved) {
    const fallback = await resolveSourceFile(projectPath, targets[0], 'delete')
    if (!fallback) {
      return { success: false, error: 'Không dò được phần tử nào trong mã nguồn.' }
    }
    resolved = { fullPath: fallback.fullPath, content: fallback.content }
  }

  const { fullPath, content } = resolved
  const candidates = collectCandidates(content)
  const usedOffsets = new Set<number>()
  const ranges: ElementRangeInfo[] = []
  let blockedOutletTag: string | undefined
  for (const target of targets) {
    let best: { range: ElementRangeInfo; score: number } | null = null
    for (const candidate of candidates) {
      if (usedOffsets.has(candidate.range.startOffset)) continue
      const score = scoreCandidate(content, candidate, target, false, fullPath)
      if (score < 0) continue
      if (!best || score > best.score) best = { range: candidate.range, score }
    }
    const minScore = target.tagName ? 8 : 1
    if (!best || best.score < minScore) {
      const outletHit = findBestCandidate(content, target, true, fullPath)
      if (outletHit && isLayoutOutletRange(content, outletHit.candidate.range, fullPath)) {
        blockedOutletTag = blockedOutletTag || outletHit.candidate.range.tagName
      }
      continue
    }
    if (isLayoutOutletRange(content, best.range, fullPath)) {
      blockedOutletTag = blockedOutletTag || best.range.tagName
      continue
    }
    usedOffsets.add(best.range.startOffset)
    ranges.push(best.range)
  }

  if (ranges.length === 0) {
    return {
      success: false,
      error: blockedOutletTag
        ? layoutOutletError('xoá', blockedOutletTag)
        : 'Không dò được phần tử nào trong mã nguồn.',
    }
  }

  // Loại các vùng nằm lồng trong vùng khác để không xoá chồng.
  const outermost = ranges.filter(
    (range) =>
      !ranges.some(
        (other) =>
          other !== range &&
          other.startOffset <= range.startOffset &&
          other.endOffset >= range.endOffset,
      ),
  )
  ranges.length = 0
  ranges.push(...outermost)

  // Splice từ cuối lên đầu để offset của các vùng phía trước không bị lệch.
  const ordered = ranges.slice().sort((a, b) => b.startOffset - a.startOffset)
  let text = content
  for (const range of ordered) {
    const { start, end } = deleteRangeBounds(text, range.startOffset, Math.min(text.length, range.endOffset))
    text = text.slice(0, start) + text.slice(end)
  }

  const firstOffset = ranges.reduce((min, range) => Math.min(min, range.startOffset), ranges[0].startOffset)
  const firstRange = ranges.reduce((acc, range) => (range.startOffset < acc.startOffset ? range : acc), ranges[0])
  const preview = buildPreview(fullPath, projectPath, content, text, firstOffset, firstOffset, firstOffset, firstRange)
  preview.matchedCount = ranges.length

  if (payload.dryRun) {
    preview.newText = undefined
    return preview
  }

  try {
    const safeWritePath = await assertSafeProjectFile(projectPath, fullPath)
    await backupFile(projectPath, safeWritePath)
    await fs.writeFile(safeWritePath, text, 'utf8')
  } catch (error) {
    return {
      success: false,
      error: `Không ghi được tệp ${basename(fullPath)}: ${(error as Error).message}`,
    }
  }

  return preview
}

export async function runToolboxMutation(payload: ToolboxMutationPayload): Promise<MutationPreview> {
  if (!payload.projectPath) return { success: false, error: 'Thiếu đường dẫn dự án.' }
  const projectPath = await resolveRealPathWithAncestors(payload.projectPath)
  // Xoá gộp: dò toàn bộ phần tử trên cùng một nội dung tệp rồi chỉ ghi tệp một lần.
  // Nhờ vậy iframe không bị hot-reload giữa chừng và các vị trí dò không bị lệch.
  if (payload.kind === 'delete-batch') {
    return runToolboxDeleteBatch({ ...payload, projectPath })
  }
  const target = payload.target || {}
  const resolved = await resolveSourceFile(projectPath, target, payload.kind)
  if (!resolved) {
    return {
      success: false,
      error:
        payload.kind === 'insert'
          ? 'Trang này chưa có tệp mã nguồn để chèn (part mới chỉ hiện trên canvas). Hãy mở một trang đã có tệp trong dự án.'
          : 'Không dò được phần tử này trong mã nguồn. Hãy chọn lại phần tử hoặc lưu tệp rồi thử lại.',
    }
  }

  const { fullPath, content, range } = resolved
  const framework = detectFramework(fullPath, payload.projectFramework)

  if (!range && payload.kind !== 'insert') {
    return { success: false, error: 'Không tìm thấy phần tử đích trong mã nguồn.' }
  }

  let preview: MutationPreview
  switch (payload.kind) {
    case 'insert':
      preview = mutateInsert(fullPath, projectPath, content, range, target, payload, framework)
      break
    case 'delete':
      preview = mutateDelete(fullPath, projectPath, content, range as ElementRangeInfo)
      break
    case 'duplicate':
      preview = mutateDuplicate(fullPath, projectPath, content, range as ElementRangeInfo)
      break
    case 'wrap':
      preview = mutateWrap(fullPath, projectPath, content, range as ElementRangeInfo, payload)
      break
    case 'attributes':
      preview = mutateAttributes(fullPath, projectPath, content, range as ElementRangeInfo, payload, framework)
      break
    case 'reparent':
      preview = mutateReparent(fullPath, projectPath, content, range as ElementRangeInfo, payload)
      break
    default:
      return { success: false, error: 'Thao tác không hợp lệ.' }
  }

  if (!preview.success || preview.newText === undefined) return preview

  if (payload.dryRun) {
    preview.newText = undefined
    return preview
  }

  try {
    const safeWritePath = await assertSafeProjectFile(projectPath, fullPath)
    await backupFile(projectPath, safeWritePath)
    await fs.writeFile(safeWritePath, preview.newText, 'utf8')
  } catch (error) {
    return {
      success: false,
      error: `Không ghi được tệp ${basename(fullPath)}: ${(error as Error).message}`,
    }
  }

  return preview
}

export async function writeToolboxFile(payload: ToolboxWritePayload): Promise<ToolboxWriteResult> {
  try {
    if (!payload?.projectPath || !payload?.fullPath) {
      return { success: false, error: 'Thiếu đường dẫn dự án hoặc tệp.' }
    }
    const safeWritePath = await assertSafeProjectFile(payload.projectPath, payload.fullPath)
    let backupPath: string | undefined
    if (payload.backup) {
      const created = await backupFile(payload.projectPath, safeWritePath)
      if (created) backupPath = created
    }
    await fs.writeFile(safeWritePath, payload.text, 'utf8')
    return { success: true, backupPath }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

/* ─────────────────────── Quét dự án ─────────────────────── */

function componentInsertHtml(
  name: string,
  relPath: string,
  framework: FrameworkKind,
  kind: ProjectComponent['kind'],
): string {
  if (kind === 'partial') {
    return `<partial name="~/${relPath}" />`
  }
  if (framework === 'jsx' || framework === 'vue' || framework === 'svelte') {
    return `<${name} />`
  }
  if (framework === 'angular') {
    const kebab = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
    return `<app-${kebab}></app-${kebab}>`
  }
  if (framework === 'php') {
    return `<?php include '${relPath}'; ?>`
  }
  if (framework === 'razor') {
    return `<partial name="~/${relPath}" />`
  }
  return `<!-- ${name} (${relPath}) -->`
}

function isComponentFile(relPath: string, base: string, framework: FrameworkKind): boolean {
  const lower = base.toLowerCase()
  if (['index', 'main', 'app', 'layout', '_app', '_document', 'vite.config'].includes(lower)) return false
  if (framework === 'razor') return base.startsWith('_')
  if (framework === 'php') {
    return /(^|\/)(partials?|includes?|components?)\//i.test(relPath)
  }
  if (framework === 'html') return false
  return /^[A-Z]/.test(base)
}

export async function scanProjectToolbox(projectPath: string): Promise<ProjectScanResult> {
  const framework = detectFramework('', '')
  const empty: ProjectScanResult = {
    success: true,
    framework,
    components: [],
    classes: [],
    assets: [],
    routes: [],
  }
  if (!projectPath) return { ...empty, success: false, error: 'Thiếu đường dẫn dự án.' }

  try {
    const files = await walkFiles(projectPath, 1600)
    const components: ProjectComponent[] = []
    const classes: ProjectComponent[] = []
    const assets: ProjectComponent[] = []
    const routes: ProjectComponent[] = []
    const classSet = new Set<string>()

    let detected: FrameworkKind = 'unknown'
    const counts: Record<string, number> = {}
    for (const file of files) {
      const ext = extname(file).toLowerCase()
      const fw = detectFramework(file)
      if (fw !== 'html' || ext === '.html' || ext === '.htm') {
        counts[fw] = (counts[fw] || 0) + 1
      }
    }
    detected = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] as FrameworkKind) || 'html'

    for (const fullPath of files) {
      const ext = extname(fullPath).toLowerCase()
      const relPath = relative(projectPath, fullPath).replace(/\\/g, '/')
      const base = basename(fullPath, extname(fullPath))

      if (ASSET_EXT.has(ext)) {
        if (assets.length < 80) {
          assets.push({
            id: `asset:${relPath}`,
            name: basename(fullPath),
            kind: 'asset',
            path: relPath,
            detail: relPath,
            insertHtml: `<img src="/${relPath}" alt="${base}" style="max-width:100%; height:auto; display:block;" />`,
          })
        }
        continue
      }

      if (ext === '.css' || ext === '.scss' || ext === '.less') {
        if (classes.length >= 140) continue
        let content = ''
        try {
          content = await fs.readFile(fullPath, 'utf8')
        } catch {
          continue
        }
        const re = /\.(-?[_a-zA-Z]+[\w-]*)/g
        let match: RegExpExecArray | null
        while ((match = re.exec(content)) !== null) {
          const name = match[1]
          if (classSet.has(name) || name.length > 42) continue
          classSet.add(name)
          classes.push({
            id: `class:${name}`,
            name,
            kind: 'class',
            path: relPath,
            detail: `.${name}`,
            insertHtml: `<div class="${name}">Nội dung</div>`,
          })
          if (classes.length >= 140) break
        }
        continue
      }

      if (!CODE_EXT.has(ext)) continue

      const fw = detectFramework(fullPath)
      if (isComponentFile(relPath, base, fw)) {
        if (components.length < 90) {
          components.push({
            id: `component:${relPath}`,
            name: base,
            kind: fw === 'razor' ? 'partial' : 'component',
            path: relPath,
            detail: relPath,
            insertHtml: componentInsertHtml(base, relPath, fw, fw === 'razor' ? 'partial' : 'component'),
          })
        }
      }

      if (/^(index|page|\+page|route)\./i.test(basename(fullPath)) || /(^|\/)(pages|routes|views)\//i.test(relPath)) {
        if (routes.length < 60) {
          const route = '/' + relPath
            .replace(/(^|\/)(pages|routes|views)\//i, '$1')
            .replace(/\.(html?|cshtml|razor|jsx|tsx|vue|svelte|php|js|ts)$/i, '')
            .replace(/\/index$/i, '')
            .replace(/^\/+/, '')
          routes.push({
            id: `route:${relPath}`,
            name: route === '' ? '/' : route,
            kind: 'route',
            path: relPath,
            detail: relPath,
            insertHtml: `<a href="${route === '' ? '/' : route}">${base}</a>`,
          })
        }
      }
    }

    return {
      success: true,
      framework: detected,
      components: components.sort((a, b) => a.name.localeCompare(b.name)),
      classes: classes.sort((a, b) => a.name.localeCompare(b.name)),
      assets: assets.sort((a, b) => a.name.localeCompare(b.name)),
      routes: routes.sort((a, b) => a.name.localeCompare(b.name)),
    }
  } catch (error) {
    return { ...empty, success: false, error: (error as Error).message }
  }
}
