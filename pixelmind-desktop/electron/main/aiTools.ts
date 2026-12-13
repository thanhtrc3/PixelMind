import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AiToolCallRequest,
  AiToolLogEntry,
  AiToolName,
  AiToolResult,
  AiToolSchema,
} from '../../shared/ai.ts'
import { isBlockedPath, isTextFile, readTextFileSafe, resolveProjectPath, toPosix } from './aiSafe.ts'
import { applyDirectChange } from './aiApply.ts'
import { redactSecrets } from './aiGuardrails.ts'
import { recordAudit } from './aiAudit.ts'
import { readActiveSkill } from './aiSkills.ts'

/* Antigravity-grade Tool Layer cho PixelMind Desktop.
   Mọi thao tác tệp đều kiểm tra ranh giới dự án, áp dụng trực tiếp xuống đĩa
   và lưu snapshot before/after vào Audit để Hoàn tác ↔ Khôi phục tức thì. */

const safeId = (value?: string): string => (value || '_global').replace(/[^a-zA-Z0-9._-]/g, '_')

async function resolveUserDataDir(explicit?: string): Promise<string> {
  if (explicit) return explicit
  const electron = await import('electron')
  return electron.app.getPath('userData')
}

const toolLogPath = (userDataDir: string, projectId?: string): string =>
  join(userDataDir, 'pixelmind-ai', safeId(projectId), 'tools.jsonl')

const MAX_READ_BYTES = 256 * 1024
const MAX_SEARCH_FILES = 2500
const MAX_SEARCH_RESULTS = 80
const BUILD_TIMEOUT_MS = 180_000

export const TOOL_SCHEMAS: AiToolSchema[] = [
  {
    name: 'list_dir',
    description:
      'Liệt kê tệp và thư mục bên trong dự án theo đường dẫn tương đối (bỏ trống = thư mục gốc).',
    risk: 'read',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Thư mục tương đối (mặc định "" là gốc dự án)' },
        depth: { type: 'number', description: 'Độ sâu duyệt thư mục (1-3, mặc định 2)' },
      },
    },
  },
  {
    name: 'read_file',
    description:
      'Đọc nội dung một tệp văn bản trong dự án kèm số dòng (1-based). Nên đọc trước khi sửa tệp.',
    risk: 'read',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Đường dẫn tương đối trong dự án' },
        startLine: { type: 'number', description: 'Dòng bắt đầu (1-based, tuỳ chọn)' },
        endLine: { type: 'number', description: 'Dòng kết thúc (1-based, tuỳ chọn)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_project',
    description:
      'Tìm chuỗi hoặc biểu thức chính quy (regex) trong các tệp mã nguồn của dự án, có thể lọc theo mẫu tệp.',
    risk: 'read',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Chuỗi hoặc regex cần tìm' },
        regex: { type: 'boolean', description: 'True nếu query là biểu thức chính quy' },
        filePattern: {
          type: 'string',
          description: 'Lọc đường dẫn tệp theo glob đơn giản, vd: "*.css", "Views/*", "*.tsx"',
        },
        maxResults: { type: 'number', description: 'Số kết quả tối đa (mặc định 40, tối đa 80)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Sửa trực tiếp một hoặc nhiều đoạn văn bản chính xác trong tệp mã nguồn. Áp dụng ngay xuống đĩa và lưu snapshot Hoàn tác/Khôi phục trong Audit.',
    risk: 'write',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Đường dẫn tương đối của tệp cần sửa' },
        summary: { type: 'string', description: 'Mô tả ngắn gọn thay đổi bằng tiếng Việt' },
        find: { type: 'string', description: 'Đoạn mã gốc cần thay (khi chỉ có 1 phép sửa)' },
        replace: { type: 'string', description: 'Đoạn mã mới thay thế (khi chỉ có 1 phép sửa)' },
        all: { type: 'boolean', description: 'Thay toàn bộ các lần xuất hiện của find' },
        edits: {
          type: 'array',
          description: 'Danh sách nhiều phép thay thế chính xác trên cùng tệp',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' },
              all: { type: 'boolean' },
            },
            required: ['find', 'replace'],
          },
        },
      },
      required: ['file'],
    },
  },
  {
    name: 'write_file',
    description:
      'Tạo tệp mới hoặc ghi đè toàn bộ nội dung một tệp trong dự án. Áp dụng ngay xuống đĩa và lưu snapshot Hoàn tác/Khôi phục trong Audit.',
    risk: 'write',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Đường dẫn tương đối của tệp' },
        content: { type: 'string', description: 'Toàn bộ nội dung mới của tệp' },
        summary: { type: 'string', description: 'Mô tả ngắn gọn mục đích tạo/ghi tệp' },
      },
      required: ['file', 'content'],
    },
  },
  {
    name: 'delete_file',
    description:
      'Xoá một tệp trong dự án (an toàn — lưu bản sao snapshot đầy đủ trong Audit để có thể hoàn tác khôi phục tệp).',
    risk: 'write',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Đường dẫn tương đối của tệp cần xoá' },
        summary: { type: 'string', description: 'Lý do xoá tệp' },
      },
      required: ['file'],
    },
  },
  {
    name: 'read_skill',
    description:
      'Đọc toàn bộ hướng dẫn chi tiết của một Skill đang bật (Dự án / Toàn cục / Antigravity) theo tên trong <available_skills>.',
    risk: 'read',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên định danh của skill (vd: pixelmind-design)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'run_build',
    description:
      'Chạy lệnh build hoặc typecheck đã được allowlist của dự án (npm/pnpm/yarn/bun build|typecheck hoặc dotnet build) để kiểm chứng.',
    risk: 'exec',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['build', 'typecheck'],
          description: 'Chế độ kiểm tra: build (mặc định) hoặc typecheck',
        },
      },
    },
  },
  {
    name: 'sync_nav',
    description:
      'Đổi đích liên kết điều hướng (href="from" → href="to") trực tiếp vào tệp nguồn và lưu snapshot vào Audit.',
    risk: 'write',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Tệp chứa liên kết' },
        fromRoute: { type: 'string', description: 'Đích hiện tại, ví dụ /Account' },
        toRoute: { type: 'string', description: 'Đích mới, ví dụ /Home/Profile' },
      },
      required: ['file', 'fromRoute', 'toRoute'],
    },
  },
]

const COMPAT_TOOLS = new Set<AiToolName>([
  ...TOOL_SCHEMAS.map((t) => t.name),
  'apply_patch',
])

export const isToolName = (name: string): name is AiToolName =>
  COMPAT_TOOLS.has(name as AiToolName)

const summarizeArgs = (args: Record<string, unknown>): string => {
  const json = JSON.stringify(args)
  return json.length > 600 ? `${json.slice(0, 600)}…` : json
}

export async function logToolCall(
  entry: AiToolLogEntry,
  options?: { userDataDir?: string },
): Promise<void> {
  try {
    const userDataDir = await resolveUserDataDir(options?.userDataDir)
    const file = toolLogPath(userDataDir, entry.projectId)
    await fs.mkdir(join(userDataDir, 'pixelmind-ai', safeId(entry.projectId)), { recursive: true })
    await fs.appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch {
    // Audit log lỗi không được làm hỏng thao tác chính.
  }
}

export async function listToolLogs(
  projectId?: string,
  options?: { userDataDir?: string },
): Promise<AiToolLogEntry[]> {
  try {
    const userDataDir = await resolveUserDataDir(options?.userDataDir)
    const text = await fs.readFile(toolLogPath(userDataDir, projectId), 'utf8')
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AiToolLogEntry)
      .slice(-150)
      .reverse()
  } catch {
    return []
  }
}

/* ───────────────────────── Safe literal replace & smart matching ───────────────────────── */

/** Thay thế chuỗi thuần KHÔNG diễn giải ký tự đặc biệt ($&, $1, $', $$). */
function replaceLiteralFirst(source: string, find: string, replacement: string): string {
  const idx = source.indexOf(find)
  if (idx === -1) return source
  return source.slice(0, idx) + replacement + source.slice(idx + find.length)
}

function replaceLiteralAll(source: string, find: string, replacement: string): string {
  return source.split(find).join(replacement)
}

function formatClosestLinesHint(source: string, rawFind: string): string {
  const firstNeedle = rawFind
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length >= 3)
  if (!firstNeedle) return ''

  const tokens = firstNeedle
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 5)
  if (!tokens.length) return ''

  const lines = source.split(/\r?\n/)
  const scored: Array<{ lineNo: number; score: number; text: string }> = []
  for (let i = 0; i < lines.length; i += 1) {
    const lower = lines[i].toLowerCase()
    let score = 0
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 1
    }
    if (score > 0) scored.push({ lineNo: i + 1, score, text: lines[i].slice(0, 140) })
  }
  scored.sort((a, b) => b.score - a.score || a.lineNo - b.lineNo)
  const top = scored.slice(0, 4)
  if (!top.length) return ''
  return `\nCác dòng gần giống nhất trong tệp:\n${top.map((r) => `  L${r.lineNo}: ${r.text}`).join('\n')}`
}

export const applyEdits = (source: string, edits: Array<Record<string, unknown>>): string => {
  let next = source
  const eol = next.includes('\r\n') ? '\r\n' : '\n'

  for (const edit of edits) {
    const rawFind = String(edit.find ?? edit.search ?? edit.from ?? edit.target ?? '')
    const rawReplace = String(edit.replace ?? edit.to ?? edit.replacement ?? '')
    if (!rawFind) throw new Error('Phép thay thế có "find" rỗng.')

    const find = eol === '\r\n' ? rawFind.replace(/\r?\n/g, '\r\n') : rawFind.replace(/\r\n/g, '\n')
    const replace =
      eol === '\r\n' ? rawReplace.replace(/\r?\n/g, '\r\n') : rawReplace.replace(/\r\n/g, '\n')

    // 1. Khớp chính xác
    let count = next.split(find).length - 1
    if (count > 0) {
      if (count > 1 && !edit.all) {
        throw new Error(`Đoạn cần sửa xuất hiện ${count} lần. Hãy thêm ngữ cảnh xung quanh hoặc đặt all=true.`)
      }
      next = edit.all ? replaceLiteralAll(next, find, replace) : replaceLiteralFirst(next, find, replace)
      continue
    }

    // 2. Bỏ BOM ở đầu nếu có
    const stripBom = (s: string) => s.replace(/^\uFEFF/, '')
    const cleanNext = stripBom(next)
    const cleanFind = stripBom(find)
    if (cleanNext !== next && cleanNext.includes(cleanFind)) {
      const c2 = cleanNext.split(cleanFind).length - 1
      if (c2 > 1 && !edit.all) {
        throw new Error(`Đoạn cần sửa xuất hiện ${c2} lần. Hãy thêm ngữ cảnh hoặc đặt all=true.`)
      }
      const hadBom = next.startsWith('\uFEFF')
      const replaced = edit.all
        ? replaceLiteralAll(cleanNext, cleanFind, replace)
        : replaceLiteralFirst(cleanNext, cleanFind, replace)
      next = hadBom ? `\uFEFF${replaced}` : replaced
      continue
    }

    // 3. Khớp nhiều dòng bỏ qua khác biệt thụt lề đầu dòng (chỉ khi duy nhất 1 vị trí khớp)
    const sourceLines = next.split(/\r?\n/)
    const findLines = rawFind.replace(/\r\n/g, '\n').split('\n')
    if (findLines.length > 1) {
      const trimmedFind = findLines.map((l) => l.trim())
      const matches: number[] = []
      for (let i = 0; i <= sourceLines.length - trimmedFind.length; i += 1) {
        let ok = true
        for (let k = 0; k < trimmedFind.length; k += 1) {
          if (sourceLines[i + k].trim() !== trimmedFind[k]) {
            ok = false
            break
          }
        }
        if (ok) matches.push(i)
      }
      if (matches.length === 1) {
        const startIdx = matches[0]
        const baseIndent = (sourceLines[startIdx].match(/^\s*/) ?? [''])[0]
        const findBaseIndent = (findLines[0].match(/^\s*/) ?? [''])[0]
        const repLines = rawReplace.replace(/\r\n/g, '\n').split('\n').map((line) => {
          if (!line.trim()) return ''
          if (findBaseIndent && line.startsWith(findBaseIndent)) {
            return baseIndent + line.slice(findBaseIndent.length)
          }
          const lineIndent = (line.match(/^\s*/) ?? [''])[0]
          return lineIndent ? line : baseIndent + line
        })
        sourceLines.splice(startIdx, trimmedFind.length, ...repLines)
        next = sourceLines.join(eol)
        continue
      }
      if (matches.length > 1) {
        throw new Error(
          `Đoạn nhiều dòng khớp ${matches.length} vị trí (khi bỏ qua thụt lề). Hãy thêm dòng ngữ cảnh để khớp duy nhất.`,
        )
      }
    }

    // 4. Khớp 1 dòng duy nhất theo phần trim — CHỈ thay đúng phần khớp bên trong dòng (không xoá phần còn lại)
    if (findLines.length === 1) {
      const singleTrim = findLines[0].trim()
      if (singleTrim) {
        const lineMatches: number[] = []
        for (let i = 0; i < sourceLines.length; i += 1) {
          if (sourceLines[i].includes(singleTrim)) lineMatches.push(i)
        }
        if (lineMatches.length === 1) {
          const idx = lineMatches[0]
          const repTrim = rawReplace.replace(/\r\n/g, '\n').trim()
          sourceLines[idx] = replaceLiteralFirst(sourceLines[idx], singleTrim, repTrim)
          next = sourceLines.join(eol)
          continue
        }
      }
    }

    const hint = formatClosestLinesHint(next, rawFind)
    throw new Error(`Không tìm thấy đoạn cần sửa trong tệp: "${rawFind.slice(0, 90)}"${hint}`)
  }

  return next
}

/* ───────────────────────── Tool implementations ───────────────────────── */

function assertScopedFileAllowed(rel: string, scopedFile?: string): string | null {
  if (!scopedFile) return null
  const normScoped = toPosix(scopedFile).toLowerCase().replace(/^\/+/, '')
  const normTarget = toPosix(rel).toLowerCase().replace(/^\/+/, '')
  if (!normTarget.endsWith(normScoped) && !normScoped.endsWith(normTarget)) {
    return `Đã chặn sửa tệp ngoài phạm vi: AI đề xuất sửa "${rel}", nhưng chế độ "Chỉ sửa phần tử này" đang bật (chỉ cho phép "${scopedFile}").`
  }
  return null
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.')
    .replace(/::DOUBLE_STAR::/g, '.*')
  return new RegExp(`(^|/)${escaped}$`, 'i')
}

const runListDir = async (
  root: string,
  args: Record<string, unknown>,
): Promise<AiToolResult> => {
  const relDir = String(args.path ?? '').trim().replace(/^[/\\]+/, '')
  const maxDepth = Math.min(3, Math.max(1, Number(args.depth ?? 2)))
  const startDir = relDir ? resolveProjectPath(root, relDir) : root

  const lines: string[] = []
  const MAX_ENTRIES = 250

  const walk = async (dir: string, depth: number) => {
    if (lines.length >= MAX_ENTRIES) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const entry of entries) {
      if (lines.length >= MAX_ENTRIES) return
      const full = join(dir, entry.name)
      const rel = toPosix(relative(root, full))
      if (!rel || isBlockedPath(rel)) continue
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') && entry.name !== '.agents') continue
        lines.push(`${rel}/`)
        if (depth < maxDepth) await walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const st = await fs.stat(full)
          const size = st.size >= 1024 ? `${(st.size / 1024).toFixed(1)} KB` : `${st.size} B`
          lines.push(`${rel} (${size})`)
        } catch {
          lines.push(rel)
        }
      }
    }
  }

  await walk(startDir, 1)
  return {
    ok: true,
    tool: 'list_dir',
    output: lines.length
      ? `${lines.join('\n')}${lines.length >= MAX_ENTRIES ? '\n… (đã cắt bớt ở 250 mục)' : ''}`
      : '(Thư mục trống)',
    data: { path: relDir || '.', count: lines.length },
  }
}

const runReadFile = async (
  root: string,
  args: Record<string, unknown>,
): Promise<AiToolResult> => {
  const relPath = String(args.path ?? args.file ?? '').trim()
  if (!relPath) return { ok: false, tool: 'read_file', error: 'Thiếu tham số path.' }
  const { text, truncated, rel } = await readTextFileSafe(root, relPath, MAX_READ_BYTES)
  const lines = text.split(/\r?\n/)
  const start = Math.max(1, Number(args.startLine ?? 1))
  const defaultEnd = Math.min(lines.length, start + 399)
  const end = Math.min(lines.length, Number(args.endLine ?? defaultEnd))
  const slice = lines.slice(start - 1, end)
  const header = `[${rel} · dòng ${start}-${end} / ${lines.length}${truncated ? ' · đã cắt 256KB' : ''}]`
  return {
    ok: true,
    tool: 'read_file',
    output: `${header}\n${redactSecrets(slice.map((line, index) => `${start + index}: ${line}`).join('\n'))}`,
    data: { file: rel, startLine: start, endLine: end, totalLines: lines.length, truncated },
  }
}

const walkFiles = async (
  root: string,
  dir: string,
  budget: { left: number },
  out: string[],
): Promise<void> => {
  if (budget.left <= 0) return
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (budget.left <= 0) return
    const full = join(dir, entry.name)
    const rel = toPosix(relative(root, full))
    if (!rel || isBlockedPath(rel)) continue
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) continue
      await walkFiles(root, full, budget, out)
    } else if (entry.isFile()) {
      budget.left -= 1
      if (isTextFile(entry.name)) out.push(rel)
    }
  }
}

const runSearch = async (
  root: string,
  args: Record<string, unknown>,
): Promise<AiToolResult> => {
  const query = String(args.query ?? '')
  if (!query.trim()) return { ok: false, tool: 'search_project', error: 'Thiếu tham số query.' }
  const maxResults = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Number(args.maxResults ?? 40)))
  const useRegex = Boolean(args.regex)
  const filePattern = typeof args.filePattern === 'string' && args.filePattern.trim()
    ? globToRegex(args.filePattern)
    : null

  let matcher: RegExp | null = null
  if (useRegex) {
    try {
      matcher = new RegExp(query, 'i')
    } catch (err) {
      return {
        ok: false,
        tool: 'search_project',
        error: `Biểu thức regex không hợp lệ: ${(err as Error).message}`,
      }
    }
  }

  const allFiles: string[] = []
  await walkFiles(root, root, { left: MAX_SEARCH_FILES }, allFiles)
  const files = filePattern ? allFiles.filter((rel) => filePattern.test(rel)) : allFiles

  const lowered = query.toLowerCase()
  const results: string[] = []
  for (const rel of files) {
    const matchedName = matcher ? matcher.test(rel) : rel.toLowerCase().includes(lowered)
    if (matchedName) {
      results.push(`[FILE] ${rel}`)
      if (results.length >= maxResults) break
    }
  }
  for (const rel of files) {
    if (results.length >= maxResults) break
    let text = ''
    try {
      text = (await readTextFileSafe(root, rel, 160 * 1024)).text
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const hit = matcher
        ? matcher.test(lines[index])
        : lines[index].toLowerCase().includes(lowered)
      if (hit) {
        results.push(`${rel}:${index + 1}: ${lines[index].trim().slice(0, 220)}`)
        if (results.length >= maxResults) break
      }
    }
  }
  return {
    ok: true,
    tool: 'search_project',
    output: results.length ? redactSecrets(results.join('\n')) : 'Không tìm thấy kết quả.',
    data: { scanned: files.length, matches: results.length },
  }
}

function formatEditPreviewSnippet(before: string, after: string): string {
  const beforeLines = before.split(/\r?\n/)
  const afterLines = after.split(/\r?\n/)
  const maxLen = Math.max(beforeLines.length, afterLines.length)

  let firstDiff = -1
  let lastDiffAfter = afterLines.length - 1
  for (let i = 0; i < maxLen; i += 1) {
    if (beforeLines[i] !== afterLines[i]) {
      firstDiff = i
      break
    }
  }
  if (firstDiff === -1) return ''

  let bEnd = beforeLines.length - 1
  let aEnd = afterLines.length - 1
  while (bEnd > firstDiff && aEnd > firstDiff && beforeLines[bEnd] === afterLines[aEnd]) {
    bEnd -= 1
    aEnd -= 1
  }
  lastDiffAfter = Math.max(firstDiff, aEnd)

  const start = Math.max(0, firstDiff - 2)
  const end = Math.min(afterLines.length - 1, Math.min(lastDiffAfter + 2, start + 11))
  const snippet = afterLines
    .slice(start, end + 1)
    .map((line, offset) => `  ${start + offset + 1}: ${line.slice(0, 180)}`)
    .join('\n')
  return snippet ? `\nĐoạn mã sau khi sửa:\n${snippet}` : ''
}

const runEditOrWrite = async (
  toolName: 'edit_file' | 'write_file' | 'apply_patch',
  request: AiToolCallRequest,
  root: string,
  options?: { userDataDir?: string },
): Promise<AiToolResult> => {
  const file = String(request.args.file ?? request.args.path ?? '').trim()
  if (!file) return { ok: false, tool: toolName, error: 'Thiếu tham số file.' }
  const fullPath = resolveProjectPath(root, file)
  const rel = toPosix(relative(root, fullPath))

  const scopeErr = assertScopedFileAllowed(rel, request.scopedFile)
  if (scopeErr) return { ok: false, tool: toolName, error: scopeErr }

  let current = ''
  let existedBefore = true
  try {
    current = await fs.readFile(fullPath, 'utf8')
  } catch {
    current = ''
    existedBefore = false
  }

  let content: string
  if (typeof request.args.content === 'string') {
    content = request.args.content
  } else {
    const editsList: Array<Record<string, unknown>> = Array.isArray(request.args.edits)
      ? (request.args.edits as Array<Record<string, unknown>>)
      : typeof request.args.find === 'string' || typeof request.args.target === 'string'
        ? [
            {
              find: request.args.find ?? request.args.target,
              replace: request.args.replace ?? request.args.replacement ?? '',
              all: Boolean(request.args.all),
            },
          ]
        : []

    if (editsList.length === 0) {
      return {
        ok: false,
        tool: toolName,
        error: 'Cần truyền "find" + "replace", mảng "edits", hoặc "content".',
      }
    }
    if (!existedBefore) {
      return {
        ok: false,
        tool: toolName,
        error: `Tệp "${rel}" chưa tồn tại. Hãy dùng write_file để tạo tệp mới.`,
      }
    }

    try {
      content = applyEdits(current, editsList)
    } catch (error) {
      return {
        ok: false,
        tool: toolName,
        error: error instanceof Error ? error.message : 'Không thể áp dụng phép sửa.',
      }
    }
  }

  if (existedBefore && content === current) {
    return { ok: true, tool: toolName, output: `Nội dung tệp ${rel} không thay đổi.` }
  }

  const projectId = request.projectId || 'default'
  const change = await applyDirectChange(
    {
      projectId,
      projectPath: root,
      file: rel,
      content,
      action: 'write',
      summary: String(
        request.args.summary ||
          (existedBefore ? `Cập nhật ${basename(file)}` : `Tạo tệp mới ${basename(file)}`),
      ),
      conversationId: request.conversationId,
      source: request.source ?? 'api',
    },
    options,
  )

  const snippet = formatEditPreviewSnippet(current, content)

  return {
    ok: true,
    tool: toolName,
    changeId: change.id,
    change,
    output: `Đã áp dụng trực tiếp vào ${rel} (+${change.added} / −${change.removed} dòng).${snippet}\n(Tệp đã lưu thành công — không cần gọi read_file để đọc lại nếu không sửa thêm.)`,
    data: change,
  }
}

const runDeleteFile = async (
  request: AiToolCallRequest,
  root: string,
  options?: { userDataDir?: string },
): Promise<AiToolResult> => {
  const file = String(request.args.file ?? request.args.path ?? '').trim()
  if (!file) return { ok: false, tool: 'delete_file', error: 'Thiếu tham số file.' }
  const fullPath = resolveProjectPath(root, file)
  const rel = toPosix(relative(root, fullPath))

  const scopeErr = assertScopedFileAllowed(rel, request.scopedFile)
  if (scopeErr) return { ok: false, tool: 'delete_file', error: scopeErr }

  const projectId = request.projectId || 'default'
  const change = await applyDirectChange(
    {
      projectId,
      projectPath: root,
      file: rel,
      action: 'delete',
      summary: String(request.args.summary || `Xoá tệp ${basename(file)}`),
      conversationId: request.conversationId,
      source: request.source ?? 'api',
    },
    options,
  )

  return {
    ok: true,
    tool: 'delete_file',
    changeId: change.id,
    change,
    output: `Đã xoá tệp ${rel} (đã sao lưu snapshot đầy đủ trong Audit để có thể hoàn tác).`,
    data: change,
  }
}

const runReadSkill = async (
  root: string,
  args: Record<string, unknown>,
  options?: { userDataDir?: string; discoverExternal?: boolean },
): Promise<AiToolResult> => {
  const name = String(args.name ?? '').trim()
  if (!name) return { ok: false, tool: 'read_skill', error: 'Thiếu tên skill (tham số name).' }

  let discoverExternal = options?.discoverExternal
  if (discoverExternal === undefined) {
    const { readStore } = await import('./store')
    const store = await readStore().catch(() => null)
    discoverExternal = store?.settings?.aiDiscoverAntigravitySkills === true
  }

  const skill = await readActiveSkill(name, root, {
    userDataDir: options?.userDataDir,
    discoverExternal,
  })
  if (!skill) {
    return {
      ok: false,
      tool: 'read_skill',
      error: `Không tìm thấy skill đang bật có tên "${name}".`,
    }
  }
  return {
    ok: true,
    tool: 'read_skill',
    output: `# Skill: ${skill.name} (${skill.sourceLabel})\n\n${skill.content}`,
    data: { name: skill.name, scope: skill.scope, sourceLabel: skill.sourceLabel },
  }
}

const detectBuildCommand = async (
  root: string,
  mode: 'build' | 'typecheck' = 'build',
): Promise<{ command: string; label: string } | null> => {
  try {
    const pkg = JSON.parse(await fs.readFile(join(root, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    const manager =
      (await fs.access(join(root, 'pnpm-lock.yaml')).then(() => 'pnpm').catch(() => null)) ??
      (await fs.access(join(root, 'yarn.lock')).then(() => 'yarn').catch(() => null)) ??
      (await fs.access(join(root, 'bun.lockb')).then(() => 'bun').catch(() => null)) ??
      'npm'

    if (mode === 'typecheck' && pkg.scripts?.typecheck) {
      return {
        command: manager === 'yarn' ? 'yarn typecheck' : `${manager} run typecheck`,
        label: `${manager} typecheck`,
      }
    }
    if (pkg.scripts?.build) {
      return {
        command: manager === 'yarn' ? 'yarn build' : `${manager} run build`,
        label: `${manager} build`,
      }
    }
  } catch {}

  try {
    const entries = await fs.readdir(root)
    if (entries.some((name) => name.endsWith('.sln') || name.endsWith('.csproj'))) {
      return { command: 'dotnet build --nologo', label: 'dotnet build' }
    }
  } catch {}

  return null
}

const runBuild = async (root: string, args: Record<string, unknown>): Promise<AiToolResult> => {
  const mode = args.mode === 'typecheck' ? 'typecheck' : 'build'
  const detected = await detectBuildCommand(root, mode)
  if (!detected) {
    return {
      ok: false,
      tool: 'run_build',
      error:
        'Không tìm thấy lệnh build được allowlist (package.json có script build/typecheck hoặc tệp .csproj/.sln).',
    }
  }

  return new Promise<AiToolResult>((resolvePromise) => {
    const child = spawn(detected.command, {
      cwd: root,
      shell: true,
      windowsHide: true,
    })
    let output = ''
    let settled = false
    const finish = (result: AiToolResult) => {
      if (settled) return
      settled = true
      resolvePromise(result)
    }
    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
        } else {
          child.kill('SIGKILL')
        }
      } catch {}
      finish({
        ok: false,
        tool: 'run_build',
        output: output.slice(-12_000),
        error: `Build quá thời gian ${BUILD_TIMEOUT_MS / 1000}s và đã bị dừng.`,
      })
    }, BUILD_TIMEOUT_MS)

    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.length > 200_000) output = output.slice(-150_000)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.once('error', (error) => {
      clearTimeout(timer)
      finish({ ok: false, tool: 'run_build', error: error.message })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      finish({
        ok: code === 0,
        tool: 'run_build',
        output: `${output.slice(-12_000)}\n\n[exit code: ${code ?? 'null'}]`,
        error: code === 0 ? undefined : `Build thất bại (exit code ${code ?? 'null'}).`,
        data: { command: detected.command, exitCode: code },
      })
    })
  })
}

const runSyncNav = async (
  request: AiToolCallRequest,
  root: string,
  options?: { userDataDir?: string },
): Promise<AiToolResult> => {
  const file = String(request.args.file ?? '').trim()
  const fromRoute = String(request.args.fromRoute ?? '').trim()
  const toRoute = String(request.args.toRoute ?? '').trim()
  if (!file || !fromRoute || !toRoute) {
    return { ok: false, tool: 'sync_nav', error: 'Cần truyền file, fromRoute và toRoute.' }
  }

  const fullPath = resolveProjectPath(root, file)
  const rel = toPosix(relative(root, fullPath))

  const scopeErr = assertScopedFileAllowed(rel, request.scopedFile)
  if (scopeErr) return { ok: false, tool: 'sync_nav', error: scopeErr }

  let current = ''
  try {
    current = await fs.readFile(fullPath, 'utf8')
  } catch {
    return { ok: false, tool: 'sync_nav', error: `Không đọc được tệp ${rel}.` }
  }

  const patterns = [
    { find: `href="${fromRoute}"`, replace: `href="${toRoute}"` },
    { find: `href='${fromRoute}'`, replace: `href='${toRoute}'` },
  ]
  let content = current
  let replaced = false
  for (const pattern of patterns) {
    if (content.includes(pattern.find)) {
      content = replaceLiteralAll(content, pattern.find, pattern.replace)
      replaced = true
    }
  }
  if (!replaced) {
    return {
      ok: false,
      tool: 'sync_nav',
      error: `Không tìm thấy liên kết href="${fromRoute}" trong ${rel}.`,
    }
  }

  const projectId = request.projectId || 'default'
  const change = await applyDirectChange(
    {
      projectId,
      projectPath: root,
      file: rel,
      content,
      action: 'write',
      summary: `Nối liên kết ${fromRoute} → ${toRoute}`,
      conversationId: request.conversationId,
      source: request.source ?? 'api',
    },
    options,
  )
  return {
    ok: true,
    tool: 'sync_nav',
    changeId: change.id,
    change,
    output: `Đã cập nhật liên kết trong ${rel} (${fromRoute} → ${toRoute}).`,
    data: change,
  }
}

/* ───────────────────────── Dispatcher ───────────────────────── */

export async function runTool(
  request: AiToolCallRequest,
  options?: { userDataDir?: string; skipProjectCheck?: boolean; discoverExternal?: boolean },
): Promise<AiToolResult> {
  const started = Date.now()
  if (!isToolName(request.tool)) {
    return { ok: false, tool: request.tool, error: `Tool không được phép: ${request.tool}` }
  }

  let result: AiToolResult
  try {
    if (!request.projectPath) throw new Error('Thiếu đường dẫn dự án.')
    if (!options?.skipProjectCheck) {
      const { requireOpenedProject } = await import('./store')
      await requireOpenedProject(request.projectPath)
    }
    const root = resolve(request.projectPath)
    switch (request.tool) {
      case 'list_dir':
        result = await runListDir(root, request.args)
        break
      case 'read_file':
        result = await runReadFile(root, request.args)
        break
      case 'search_project':
        result = await runSearch(root, request.args)
        break
      case 'edit_file':
      case 'write_file':
      case 'apply_patch':
        result = await runEditOrWrite(request.tool, request, root, options)
        break
      case 'delete_file':
        result = await runDeleteFile(request, root, options)
        break
      case 'read_skill':
        result = await runReadSkill(root, request.args, options)
        break
      case 'run_build':
        result = await runBuild(root, request.args)
        break
      case 'sync_nav':
        result = await runSyncNav(request, root, options)
        break
      default:
        result = { ok: false, tool: request.tool, error: 'Tool chưa được cài đặt.' }
    }
  } catch (error) {
    result = {
      ok: false,
      tool: request.tool,
      error: error instanceof Error ? error.message : 'Tool gặp lỗi không xác định.',
    }
  }

  const durationMs = Date.now() - started
  if (
    !result.ok &&
    (result.error?.includes('ngoài dự án') ||
      result.error?.includes('bị chặn') ||
      result.error?.includes('ngoài phạm vi'))
  ) {
    void recordAudit(
      {
        type: 'guardrail_blocked',
        summary: `Guardrail chặn thao tác ${request.tool}`,
        ok: false,
        projectId: request.projectId,
        detail: result.error,
        durationMs,
      },
      options,
    )
  }

  await logToolCall(
    {
      id: randomUUID(),
      at: started,
      projectId: request.projectId,
      tool: request.tool,
      args: summarizeArgs(request.args),
      ok: result.ok,
      durationMs,
      summary: result.ok
        ? (result.output ?? result.changeId ?? 'ok').slice(0, 240)
        : (result.error ?? 'lỗi'),
    },
    options,
  )

  return result
}
