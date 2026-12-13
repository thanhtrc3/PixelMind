import { promises as fs } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AiApplyChangeRequest,
  AiChange,
  AiChangeActionResult,
  AiChangeSource,
  AiDiffLine,
} from '../../shared/ai.ts'
import { isBlockedPath, isTextFile, resolveProjectPath, toPosix } from './aiSafe.ts'
import { recordAudit } from './aiAudit.ts'

/* Direct-Apply Engine + Reversible Audit Checkpoints (Undo ↔ Redo).
   Luồng chuẩn Antigravity:
   - AI sửa/tạo/xoá tệp → ghi thẳng xuống đĩa ngay (kèm retry chống file lock dotnet watch).
   - Luôn lưu đủ snapshot `before` và `after` trong userData/pixelmind-ai/<projectId>/snapshots/.
   - Trong Audit: người dùng bấm Hoàn tác (Undo) → trả về `before`; đổi ý muốn lấy lại → bấm Khôi phục (Redo) → áp lại `after`.
   - Snapshot KHÔNG BAO GIỜ bị xoá khi hoàn tác nên có thể đảo qua lại nhiều lần. */

export interface ApplyOptions {
  /** Ghi đè thư mục userData (dùng trong unit test ngoài Electron). */
  userDataDir?: string
}

async function resolveUserDataDir(explicit?: string): Promise<string> {
  if (explicit) return explicit
  const electron = await import('electron')
  return electron.app.getPath('userData')
}

/* Áp dụng tệp an toàn có cơ chế thử lại (Retry) khi gặp File Lock do dotnet watch hoặc IDE đang chiếm giữ */
async function writeFileWithRetry(
  filePath: string,
  content: string,
  maxRetries = 4,
  delayMs = 150,
): Promise<void> {
  let lastErr: unknown
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      await fs.mkdir(dirname(filePath), { recursive: true })
      await fs.writeFile(filePath, content, 'utf8')
      return
    } catch (err: unknown) {
      lastErr = err
      const code = (err as { code?: string })?.code
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        await new Promise((r) => setTimeout(r, delayMs * Math.pow(1.5, attempt)))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

const MAX_DIFF_LINES = 400
const CONTEXT_LINES = 2

const safeId = (value: string): string => (value || 'global').replace(/[^a-zA-Z0-9._-]/g, '_')

const projectDir = (userDataDir: string, projectId: string): string =>
  join(userDataDir, 'pixelmind-ai', safeId(projectId))

const changesDir = (userDataDir: string, projectId: string): string =>
  join(projectDir(userDataDir, projectId), 'changes')
const snapshotsDir = (userDataDir: string, projectId: string): string =>
  join(projectDir(userDataDir, projectId), 'snapshots')
const journalPath = (userDataDir: string, projectId: string): string =>
  join(projectDir(userDataDir, projectId), 'changes.jsonl')

const ensureDirs = async (userDataDir: string, projectId: string): Promise<void> => {
  await fs.mkdir(changesDir(userDataDir, projectId), { recursive: true })
  await fs.mkdir(snapshotsDir(userDataDir, projectId), { recursive: true })
}

const changePath = (userDataDir: string, projectId: string, changeId: string): string =>
  join(changesDir(userDataDir, projectId), `${safeId(changeId)}.json`)

const snapshotPath = (
  userDataDir: string,
  projectId: string,
  changeId: string,
  side: 'before' | 'after',
): string => join(snapshotsDir(userDataDir, projectId), `${safeId(changeId)}.${side}`)

const appendEvent = async (
  userDataDir: string,
  projectId: string,
  event: Record<string, unknown>,
): Promise<void> => {
  await fs.mkdir(projectDir(userDataDir, projectId), { recursive: true })
  await fs.appendFile(
    journalPath(userDataDir, projectId),
    `${JSON.stringify({ at: Date.now(), ...event })}\n`,
    'utf8',
  )
}

type RawStoredChange = Omit<AiChange, 'status'> & { status?: string; undoneAt?: number }

/** Chuẩn hoá trạng thái bản ghi cũ ('accepted' → 'applied', 'undone' → 'reverted'). */
function normalizeChangeRecord(raw: RawStoredChange): AiChange | null {
  const status = raw.status
  if (status === 'rejected' || status === 'pending') return null
  return {
    ...raw,
    status: status === 'undone' || status === 'reverted' ? 'reverted' : 'applied',
    revertedAt: raw.revertedAt ?? raw.undoneAt,
    existedBefore: raw.existedBefore ?? true,
    existedAfter: raw.existedAfter ?? true,
  }
}

const writeChange = async (userDataDir: string, change: AiChange): Promise<void> => {
  await ensureDirs(userDataDir, change.projectId)
  const file = changePath(userDataDir, change.projectId, change.id)
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`
  await fs.writeFile(tmp, JSON.stringify(change, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

const readChange = async (
  userDataDir: string,
  projectId: string,
  changeId: string,
): Promise<AiChange> => {
  const raw = await fs.readFile(changePath(userDataDir, projectId, changeId), 'utf8')
  const parsed = JSON.parse(raw) as RawStoredChange
  const normalized = normalizeChangeRecord(parsed)
  if (!normalized) throw new Error('Bản ghi thay đổi không còn hợp lệ.')
  return normalized
}

async function readDiskState(filePath: string): Promise<{ exists: boolean; content: string }> {
  try {
    const content = await fs.readFile(filePath, 'utf8')
    return { exists: true, content }
  } catch {
    return { exists: false, content: '' }
  }
}

/* ───────────────────────── Diff ───────────────────────── */

const splitLines = (text: string): string[] =>
  text ? text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n') : []

interface Op {
  kind: 'add' | 'del' | 'ctx'
  text: string
}

const lcsOps = (before: string[], after: string[]): Op[] => {
  const n = before.length
  const m = after.length
  if (n * m > 4_000_000) {
    const ops: Op[] = []
    const max = Math.max(n, m)
    for (let i = 0; i < max; i += 1) {
      if (i >= n) ops.push({ kind: 'add', text: after[i] })
      else if (i >= m) ops.push({ kind: 'del', text: before[i] })
      else if (before[i] === after[i]) ops.push({ kind: 'ctx', text: before[i] })
      else {
        ops.push({ kind: 'del', text: before[i] })
        ops.push({ kind: 'add', text: after[i] })
      }
    }
    return ops
  }

  const width = m + 1
  const table = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        before[i] === after[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }

  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      ops.push({ kind: 'ctx', text: before[i] })
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ kind: 'del', text: before[i] })
      i += 1
    } else {
      ops.push({ kind: 'add', text: after[j] })
      j += 1
    }
  }
  while (i < n) {
    ops.push({ kind: 'del', text: before[i] })
    i += 1
  }
  while (j < m) {
    ops.push({ kind: 'add', text: after[j] })
    j += 1
  }
  return ops
}

export function buildDiff(
  beforeText: string,
  afterText: string,
): { diff: AiDiffLine[]; added: number; removed: number } {
  const before = splitLines(beforeText)
  const after = splitLines(afterText)
  const ops = lcsOps(before, after)
  const added = ops.filter((op) => op.kind === 'add').length
  const removed = ops.filter((op) => op.kind === 'del').length

  const changed = ops
    .map((op, index) => (op.kind === 'ctx' ? -1 : index))
    .filter((index) => index >= 0)
  if (changed.length === 0) {
    return { diff: [{ kind: 'ctx', text: 'Không có thay đổi nội dung.' }], added: 0, removed: 0 }
  }

  const ranges: Array<[number, number]> = []
  for (const index of changed) {
    const start = Math.max(0, index - CONTEXT_LINES)
    const end = Math.min(ops.length - 1, index + CONTEXT_LINES)
    const last = ranges[ranges.length - 1]
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end)
    else ranges.push([start, end])
  }

  const diff: AiDiffLine[] = []
  let oldLine = 1
  let newLine = 1
  let cursor = 0
  for (const [start, end] of ranges) {
    for (; cursor < start; cursor += 1) {
      if (ops[cursor].kind === 'add') newLine += 1
      else {
        oldLine += 1
        if (ops[cursor].kind === 'ctx') newLine += 1
      }
    }
    let oldCount = 0
    let newCount = 0
    for (let index = start; index <= end; index += 1) {
      if (ops[index].kind === 'add') newCount += 1
      else {
        oldCount += 1
        if (ops[index].kind === 'ctx') newCount += 1
      }
    }
    diff.push({ kind: 'hunk', text: `@@ -${oldLine},${oldCount} +${newLine},${newCount} @@` })
    for (let index = start; index <= end; index += 1) {
      diff.push({ kind: ops[index].kind, text: ops[index].text })
    }
    oldLine += oldCount
    newLine += newCount
    cursor = end + 1
    if (diff.length > MAX_DIFF_LINES) {
      diff.push({ kind: 'ctx', text: `… diff đã được rút gọn (quá ${MAX_DIFF_LINES} dòng).` })
      break
    }
  }

  return { diff, added, removed }
}

/* ───────────────────────── Journal & Direct Apply ───────────────────────── */

export async function listChanges(
  projectId: string,
  options?: ApplyOptions,
): Promise<AiChange[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const dir = changesDir(userDataDir, projectId)
  let files: string[] = []
  try {
    files = (await fs.readdir(dir)).filter((name) => name.endsWith('.json'))
  } catch {
    return []
  }
  const changes: AiChange[] = []
  for (const name of files) {
    try {
      const parsed = JSON.parse(await fs.readFile(join(dir, name), 'utf8')) as RawStoredChange
      const norm = normalizeChangeRecord(parsed)
      if (norm) changes.push(norm)
    } catch {
      // Bỏ qua bản ghi hỏng, không làm sập UI.
    }
  }
  return changes.sort((a, b) => b.createdAt - a.createdAt)
}

/** Ghi thẳng thay đổi xuống đĩa (không cần duyệt) và lưu checkpoint before/after cho Audit Undo ↔ Redo. */
export async function applyDirectChange(
  request: AiApplyChangeRequest,
  options?: ApplyOptions,
): Promise<AiChange> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const root = request.projectPath
  if (!root) throw new Error('Thiếu đường dẫn dự án.')
  const fullPath = resolveProjectPath(root, request.file)
  const rel = toPosix(relative(root, fullPath))
  const action = request.action ?? 'write'

  const beforeState = await readDiskState(fullPath)
  const existedBefore = beforeState.exists
  const before = beforeState.content

  let after = ''
  let existedAfter = true
  if (action === 'delete') {
    if (!existedBefore) throw new Error(`Tệp không tồn tại để xoá: ${rel}`)
    await fs.rm(fullPath, { force: true })
    existedAfter = false
    after = ''
  } else {
    after = request.content ?? ''
    existedAfter = true
    await writeFileWithRetry(fullPath, after)
  }

  return persistRecordedChange(
    userDataDir,
    {
      projectId: request.projectId,
      file: rel,
      fullPath,
      before,
      after,
      existedBefore,
      existedAfter,
      summary:
        request.summary ||
        (action === 'delete'
          ? `Xoá tệp ${rel}`
          : !existedBefore
            ? `Tạo tệp mới ${rel}`
            : `Cập nhật tệp ${rel}`),
      task: request.task,
      conversationId: request.conversationId,
      source: request.source ?? 'api',
    },
    options,
  )
}

/** Lưu checkpoint cho một thay đổi đã diễn ra trên đĩa (vd: sau khi CLI Agent chỉnh sửa tệp). */
async function persistRecordedChange(
  userDataDir: string,
  params: {
    projectId: string
    file: string
    fullPath: string
    before: string
    after: string
    existedBefore: boolean
    existedAfter: boolean
    summary: string
    task?: string
    conversationId?: string
    source: AiChangeSource
  },
  options?: ApplyOptions,
): Promise<AiChange> {
  const now = Date.now()
  const { diff, added, removed } = buildDiff(params.before, params.after)
  const id = `chg-${now.toString(36)}-${randomUUID().slice(0, 6)}`
  const change: AiChange = {
    id,
    projectId: params.projectId,
    file: params.file,
    fullPath: params.fullPath,
    summary: params.summary,
    added,
    removed,
    status: 'applied',
    diff,
    createdAt: now,
    appliedAt: now,
    existedBefore: params.existedBefore,
    existedAfter: params.existedAfter,
    conversationId: params.conversationId,
    source: params.source,
    task: params.task,
  }

  await ensureDirs(userDataDir, params.projectId)
  await fs.writeFile(snapshotPath(userDataDir, params.projectId, id, 'before'), params.before, 'utf8')
  await fs.writeFile(snapshotPath(userDataDir, params.projectId, id, 'after'), params.after, 'utf8')
  await writeChange(userDataDir, change)
  await appendEvent(userDataDir, params.projectId, {
    event: 'applied',
    id,
    file: params.file,
    added,
    removed,
    source: params.source,
  })
  await recordAudit(
    {
      type: 'file_change',
      summary: params.summary,
      ok: true,
      projectId: params.projectId,
      changeId: id,
      file: params.file,
      added,
      removed,
      detail: `${!params.existedBefore ? 'Tạo mới' : !params.existedAfter ? 'Xoá' : 'Sửa'} ${params.file} (+${added} / −${removed})`,
    },
    options,
  )
  return change
}

/** Hoàn tác một bản sửa của AI về trạng thái `before` (giữ nguyên snapshot `after` để có thể Khôi phục lại). */
export async function undoChange(
  projectId: string,
  changeId: string,
  force = false,
  options?: ApplyOptions,
): Promise<AiChangeActionResult> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const change = await readChange(userDataDir, projectId, changeId)
  if (change.status !== 'applied') {
    return {
      ok: false,
      changes: await listChanges(projectId, options),
      error: 'Thay đổi này đã được hoàn tác trước đó.',
    }
  }

  const [before, after, disk] = await Promise.all([
    fs.readFile(snapshotPath(userDataDir, projectId, changeId, 'before'), 'utf8'),
    fs.readFile(snapshotPath(userDataDir, projectId, changeId, 'after'), 'utf8'),
    readDiskState(change.fullPath),
  ])

  const expectedExistsAfter = change.existedAfter !== false
  const matchesAfter = expectedExistsAfter
    ? disk.exists && disk.content === after
    : !disk.exists

  if (!matchesAfter && !force) {
    return {
      ok: false,
      conflict: true,
      conflictMessage: `Tệp "${change.file}" đã bị chỉnh sửa sau lần AI áp dụng. Xác nhận ghi đè để hoàn tác về bản trước đó?`,
      changes: await listChanges(projectId, options),
      change,
    }
  }

  if (change.existedBefore === false) {
    await fs.rm(change.fullPath, { force: true })
  } else {
    await writeFileWithRetry(change.fullPath, before)
  }

  const updated: AiChange = {
    ...change,
    status: 'reverted',
    revertedAt: Date.now(),
  }
  await writeChange(userDataDir, updated)
  await appendEvent(userDataDir, projectId, { event: 'reverted', id: changeId, file: change.file })
  await recordAudit(
    {
      type: 'undo',
      summary: `Hoàn tác chỉnh sửa: ${change.file}`,
      ok: true,
      projectId,
      changeId,
      file: change.file,
      added: change.removed,
      removed: change.added,
      detail:
        change.existedBefore === false
          ? `Đã xoá tệp mới tạo ${change.file} (có thể bấm Khôi phục bản sửa để lấy lại)`
          : `Đã khôi phục bản trước của ${change.file} (có thể bấm Khôi phục bản sửa để áp lại)`,
    },
    options,
  )

  return {
    ok: true,
    changes: await listChanges(projectId, options),
    change: updated,
  }
}

/** Hoàn tác lại việc hoàn tác (Redo / Khôi phục bản sửa): áp dụng lại snapshot `after` của AI. */
export async function redoChange(
  projectId: string,
  changeId: string,
  force = false,
  options?: ApplyOptions,
): Promise<AiChangeActionResult> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const change = await readChange(userDataDir, projectId, changeId)
  if (change.status !== 'reverted') {
    return {
      ok: false,
      changes: await listChanges(projectId, options),
      error: 'Thay đổi này hiện đang ở trạng thái đã áp dụng.',
    }
  }

  const [before, after, disk] = await Promise.all([
    fs.readFile(snapshotPath(userDataDir, projectId, changeId, 'before'), 'utf8'),
    fs.readFile(snapshotPath(userDataDir, projectId, changeId, 'after'), 'utf8'),
    readDiskState(change.fullPath),
  ])

  const expectedExistsBefore = change.existedBefore !== false
  const matchesBefore = expectedExistsBefore
    ? disk.exists && disk.content === before
    : !disk.exists

  if (!matchesBefore && !force) {
    return {
      ok: false,
      conflict: true,
      conflictMessage: `Tệp "${change.file}" trên đĩa đã thay đổi so với bản gốc. Xác nhận ghi đè để áp dụng lại bản sửa của AI?`,
      changes: await listChanges(projectId, options),
      change,
    }
  }

  if (change.existedAfter === false) {
    await fs.rm(change.fullPath, { force: true })
  } else {
    await writeFileWithRetry(change.fullPath, after)
  }

  const updated: AiChange = {
    ...change,
    status: 'applied',
    appliedAt: Date.now(),
  }
  await writeChange(userDataDir, updated)
  await appendEvent(userDataDir, projectId, { event: 'reapplied', id: changeId, file: change.file })
  await recordAudit(
    {
      type: 'redo',
      summary: `Khôi phục lại bản sửa AI: ${change.file}`,
      ok: true,
      projectId,
      changeId,
      file: change.file,
      added: change.added,
      removed: change.removed,
      detail: `Đã áp dụng lại bản sửa của AI cho ${change.file}`,
    },
    options,
  )

  return {
    ok: true,
    changes: await listChanges(projectId, options),
    change: updated,
  }
}

/* ───────────────────────── Workspace Snapshot cho CLI Bridge ───────────────────────── */

const MAX_SNAP_FILES = 600
const MAX_SNAP_FILE_BYTES = 256 * 1024
const MAX_SNAP_TOTAL_BYTES = 16 * 1024 * 1024

async function walkProjectTextFiles(
  root: string,
  dir: string,
  budget: { filesLeft: number; bytesLeft: number },
  out: Map<string, string>,
): Promise<void> {
  if (budget.filesLeft <= 0 || budget.bytesLeft <= 0) return
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (budget.filesLeft <= 0 || budget.bytesLeft <= 0) return
    const full = join(dir, entry.name)
    const rel = toPosix(relative(root, full))
    if (!rel || isBlockedPath(rel)) continue
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) continue
      await walkProjectTextFiles(root, full, budget, out)
    } else if (entry.isFile() && isTextFile(entry.name)) {
      try {
        const st = await fs.stat(full)
        if (st.size > MAX_SNAP_FILE_BYTES || st.size > budget.bytesLeft) continue
        const text = await fs.readFile(full, 'utf8')
        budget.filesLeft -= 1
        budget.bytesLeft -= st.size
        out.set(rel, text)
      } catch {}
    }
  }
}

/** Chụp ảnh nhẹ các tệp văn bản trong dự án trước khi chạy CLI agent để tạo checkpoint Undo/Redo sau khi chạy xong. */
export async function captureWorkspaceSnapshot(projectPath: string): Promise<Map<string, string>> {
  const root = resolve(projectPath)
  const out = new Map<string, string>()
  await walkProjectTextFiles(
    root,
    root,
    { filesLeft: MAX_SNAP_FILES, bytesLeft: MAX_SNAP_TOTAL_BYTES },
    out,
  )
  return out
}

/** Đối chiếu trạng thái dự án sau khi CLI agent chạy xong và ghi nhận toàn bộ tệp đổi vào Audit Undo ↔ Redo. */
export async function recordCliSnapshotDiffs(
  projectId: string,
  projectPath: string,
  beforeSnap: Map<string, string>,
  meta: { agentName: string; conversationId?: string },
  options?: ApplyOptions,
): Promise<AiChange[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const root = resolve(projectPath)
  const afterSnap = await captureWorkspaceSnapshot(root)
  const createdChanges: AiChange[] = []

  // Tệp sửa hoặc tạo mới
  for (const [rel, afterText] of afterSnap.entries()) {
    const existedBefore = beforeSnap.has(rel)
    const beforeText = beforeSnap.get(rel) ?? ''
    if (existedBefore && beforeText === afterText) continue
    try {
      const fullPath = resolveProjectPath(root, rel)
      const change = await persistRecordedChange(
        userDataDir,
        {
          projectId,
          file: rel,
          fullPath,
          before: beforeText,
          after: afterText,
          existedBefore,
          existedAfter: true,
          summary: `${meta.agentName}: ${existedBefore ? 'sửa' : 'tạo mới'} ${rel}`,
          conversationId: meta.conversationId,
          source: 'cli',
        },
        options,
      )
      createdChanges.push(change)
    } catch {}
  }

  // Tệp bị CLI xoá
  for (const [rel, beforeText] of beforeSnap.entries()) {
    if (afterSnap.has(rel)) continue
    try {
      const fullPath = resolveProjectPath(root, rel)
      const change = await persistRecordedChange(
        userDataDir,
        {
          projectId,
          file: rel,
          fullPath,
          before: beforeText,
          after: '',
          existedBefore: true,
          existedAfter: false,
          summary: `${meta.agentName}: xoá ${rel}`,
          conversationId: meta.conversationId,
          source: 'cli',
        },
        options,
      )
      createdChanges.push(change)
    } catch {}
  }

  return createdChanges
}
