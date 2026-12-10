import { promises as fs, readFileSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveRealPathWithAncestors } from './ipcGuard.ts'

/* Lớp bảo mật cho CLI Bridge (PM-QA-008):
   - Phân giải trực tiếp npm/pnpm/yarn/exe .cmd shim sang node/.exe (shell: false, bỏ cmd.exe)
     để không bao giờ bung biến môi trường %VAR% trên Windows.
   - Tìm binary chỉ trong thư mục tuyệt đối thuộc PATH, loại trừ mọi binary trong thư mục dự án
     (chặn binary planting).
   - Khoá allowlist biến môi trường và chặn cờ bypass quyền / tiêm config cho ai:cli:run. */

const MAX_SHIM_BYTES = 64 * 1024
const MAX_CLI_ARGS = 64
const MAX_CLI_ARGS_TOTAL_CHARS = 32_768
const MAX_OPTION_VALUE_CHARS = 200

const ALLOWED_CLI_RUN_ENV_KEYS = new Set([
  'TERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'LANG',
  'LC_ALL',
  'TZ',
])

const BLOCKED_CLI_RUN_FLAGS = new Set([
  '--permission-mode',
  '--dangerously-skip-permissions',
  '--dangerously-allow-all',
  '--dangerously-bypass-approvals-and-sandbox',
  '--yolo',
  '--allow-all-tools',
  '--allow-all-paths',
  '--allow-all',
  '--force',
  '-f',
  '--auto',
  '--full-auto',
  '--skip-trust',
  '-y',
  '--yes',
  '--trust-all-tools',
  '--no-sandbox',
  '--mcp-config',
  '--strict-mcp-config',
  '--config',
  '--settings',
  '--setting-sources',
  '--system-prompt',
  '--append-system-prompt',
  '--exec',
  '--shell',
  '--eval',
  '-e',
  '-c',
  '--plugin-dir',
  '--add-dir',
])

const BLOCKED_NODE_SHIM_FLAGS = new Set([
  '-e',
  '--eval',
  '-p',
  '--print',
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
])

export interface ResolveBinaryOptions {
  envPath?: string
  pathExt?: string
  platform?: NodeJS.Platform
  excludedRoots?: string[]
}

export interface SafeSpawnOptions {
  envPath?: string
  platform?: NodeJS.Platform
  nodeExecutable?: string
  excludedRoots?: string[]
}

export interface SafeSpawnSpec {
  command: string
  args: string[]
}

function isInsideRoot(target: string, root: string, platform: NodeJS.Platform): boolean {
  const normTarget = resolve(target)
  const normRoot = resolve(root)
  const a = platform === 'win32' ? normTarget.toLowerCase() : normTarget
  const b = platform === 'win32' ? normRoot.toLowerCase() : normRoot
  const rel = relative(b, a)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function isFileSync(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function buildWindowsExts(bin: string, rawPathExt?: string): string[] {
  const ext = extname(bin).toLowerCase()
  if (ext === '.exe' || ext === '.cmd' || ext === '.bat' || ext === '.com') {
    return ['']
  }
  const fromEnv = new Set(
    (rawPathExt ?? process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((item) => item.trim().toLowerCase()),
  )
  const preferred = ['.exe', '.cmd', '.bat', '.com']
  const ordered = preferred.filter((item) => fromEnv.has(item))
  return ordered.length ? ordered : ['.exe', '.cmd', '.bat']
}

function splitPathDirs(envPath: string, platform: NodeJS.Platform): string[] {
  const delim = platform === 'win32' ? ';' : ':'
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of envPath.split(delim)) {
    const dir = raw.trim().replace(/^"+|"+$/g, '')
    // Bỏ qua đường dẫn rỗng hoặc tương đối ('.', '..') để không bao giờ quét CWD.
    if (!dir || !isAbsolute(dir)) continue
    const key = platform === 'win32' ? dir.toLowerCase() : dir
    if (seen.has(key)) continue
    seen.add(key)
    out.push(dir)
  }
  return out
}

function resolveNodeExecutableSync(
  shimDir: string,
  options?: SafeSpawnOptions,
): string | null {
  const excluded = (options?.excludedRoots ?? []).filter(Boolean)
  const allowed = (candidate: string) =>
    isFileSync(candidate) && !excluded.some((root) => isInsideRoot(candidate, root, 'win32'))

  if (options?.nodeExecutable && allowed(options.nodeExecutable)) {
    return options.nodeExecutable
  }
  const siblingNode = join(shimDir, 'node.exe')
  if (allowed(siblingNode)) return siblingNode

  const envPath = options?.envPath ?? process.env.PATH ?? process.env.Path ?? ''
  for (const dir of splitPathDirs(envPath, 'win32')) {
    const candidate = join(dir, 'node.exe')
    if (allowed(candidate)) return candidate
  }

  // Trong Node thuần (unit test), process.execPath là node.exe; trong Electron tránh dùng Electron.exe.
  if (!process.versions.electron && allowed(process.execPath)) {
    return process.execPath
  }
  return null
}

/** Tìm binary chỉ trong các thư mục tuyệt đối của PATH, loại trừ mọi tệp nằm trong excludedRoots. */
export async function resolveBinaryFromPath(
  binNames: string[],
  options?: ResolveBinaryOptions,
): Promise<string | null> {
  const platform = options?.platform ?? process.platform
  const envPath = options?.envPath ?? process.env.PATH ?? process.env.Path ?? ''
  const dirs = splitPathDirs(envPath, platform)
  if (!dirs.length) return null

  const excludedRealRoots = await Promise.all(
    (options?.excludedRoots ?? [])
      .filter(Boolean)
      .map((root) => resolveRealPathWithAncestors(root)),
  )

  for (const rawBin of binNames) {
    const bin = rawBin.trim()
    if (!bin || /[\\/:\0\s]/.test(bin)) continue
    const exts = platform === 'win32' ? buildWindowsExts(bin, options?.pathExt) : ['']

    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = join(dir, `${bin}${ext}`)
        try {
          const st = await fs.stat(candidate)
          if (!st.isFile()) continue
          const realCandidate = await fs.realpath(candidate).catch(() => resolve(candidate))
          const blocked = excludedRealRoots.some(
            (root) =>
              isInsideRoot(candidate, root, platform) || isInsideRoot(realCandidate, root, platform),
          )
          if (blocked) continue
          return candidate
        } catch {
          // thử ứng viên kế tiếp
        }
      }
    }
  }
  return null
}

function expandShimDir(rawTarget: string, shimDir: string): string | null {
  const dirWithSep = shimDir.endsWith(sep) ? shimDir : `${shimDir}${sep}`
  const expanded = rawTarget
    .trim()
    .replace(/%~dp0\\?/gi, dirWithSep)
    .replace(/%dp0%\\?/gi, dirWithSep)
  if (!expanded || expanded.includes('%') || /[\0\r\n]/.test(expanded)) return null
  return resolve(expanded)
}

/**
 * Phân giải tệp shim `.cmd`/`.bat` của npm/pnpm/yarn hoặc wrapper `.exe` thành lệnh chạy trực tiếp
 * (`node.exe <script.js>` hoặc `<target.exe>`) để spawn bằng `shell: false`, không qua `cmd.exe`.
 */
export function resolveCmdShimTarget(
  shimPath: string,
  options?: SafeSpawnOptions,
): { command: string; prefixArgs: string[] } | null {
  let content = ''
  try {
    const st = statSync(shimPath)
    if (!st.isFile() || st.size > MAX_SHIM_BYTES) return null
    content = readFileSync(shimPath, 'utf8')
  } catch {
    return null
  }

  const shimDir = dirname(resolve(shimPath))
  const excluded = (options?.excludedRoots ?? []).filter(Boolean)
  const isExcluded = (target: string) => excluded.some((root) => isInsideRoot(target, root, 'win32'))
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(@?rem\b|::)/i.test(line))
    .reverse()

  for (const line of lines) {
    if (!line.includes('%*')) continue

    // 1. Shim Node (npm/pnpm/yarn): "%_prog%" [--flags] "%dp0%\..\pkg\cli.js" %*
    const nodeMatch = line.match(
      /(?:"%_prog%"|"%~?dp0\\?node\.exe"|node(?:\.exe)?)\s+((?:--?[A-Za-z0-9._=-]+\s+)*)(?:"([^"]+\.(?:[cm]?js))"|([^\s"&|<>^]+\.(?:[cm]?js)))\s+%\*/i,
    )
    if (nodeMatch) {
      const rawFlags = (nodeMatch[1] ?? '').trim().split(/\s+/).filter(Boolean)
      const hasBlockedFlag = rawFlags.some((flag) =>
        BLOCKED_NODE_SHIM_FLAGS.has(flag.split('=')[0].toLowerCase()),
      )
      if (hasBlockedFlag) return null

      const scriptPath = expandShimDir(nodeMatch[2] ?? nodeMatch[3] ?? '', shimDir)
      if (!scriptPath || !isFileSync(scriptPath) || isExcluded(scriptPath)) return null

      const nodeExe = resolveNodeExecutableSync(shimDir, options)
      if (!nodeExe) return null
      return { command: nodeExe, prefixArgs: [...rawFlags, scriptPath] }
    }

    // 2. Shim gọi trực tiếp .exe: "%~dp0\bin\tool.exe" %*
    const exeMatch = line.match(
      /(?:^|[&|]\s*@?)\s*(?:"([^"&|<>^]+\.exe)"|([^\s"&|<>^]+\.exe))\s+%\*\s*$/i,
    )
    if (exeMatch) {
      const exePath = expandShimDir(exeMatch[1] ?? exeMatch[2] ?? '', shimDir)
      if (!exePath || !isFileSync(exePath) || isExcluded(exePath)) return null
      return { command: exePath, prefixArgs: [] }
    }
  }

  return null
}

/** Tạo cặp `{ command, args }` an toàn cho `spawn(..., { shell: false })`, không bao giờ gọi `cmd.exe`. */
export function buildSafeSpawnCommand(
  binaryPath: string,
  args: string[],
  options?: SafeSpawnOptions,
): SafeSpawnSpec {
  if (!binaryPath || /[\0\r\n]/.test(binaryPath)) {
    throw new Error('Đường dẫn binary không hợp lệ.')
  }
  const platform = options?.platform ?? process.platform
  const isShim = platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)
  if (!isShim) {
    return { command: binaryPath, args: [...args] }
  }

  const resolved = resolveCmdShimTarget(binaryPath, options)
  if (!resolved) {
    throw new Error(
      `Không hỗ trợ chạy shim .cmd/.bat không phân giải được đích trực tiếp (${binaryPath}). ` +
        'Đã chặn chạy qua cmd.exe để tránh bung biến môi trường %VAR%.',
    )
  }
  return { command: resolved.command, args: [...resolved.prefixArgs, ...args] }
}

/** Chỉ cho phép các biến môi trường an toàn trong allowlist cho IPC `ai:cli:run`. */
export function validateCliRunEnv(env?: Record<string, string>): Record<string, string> {
  if (env === undefined || env === null) return {}
  if (typeof env !== 'object' || Array.isArray(env)) {
    throw new Error('Biến môi trường cho ai:cli:run không hợp lệ.')
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    const normalized = key.trim().toUpperCase()
    if (!ALLOWED_CLI_RUN_ENV_KEYS.has(normalized)) {
      throw new Error(`Biến môi trường không được phép trong ai:cli:run: "${key}".`)
    }
    if (typeof value !== 'string' || value.includes('\0') || value.length > 256) {
      throw new Error(`Giá trị biến môi trường không hợp lệ cho "${key}".`)
    }
    out[normalized] = value
  }
  return out
}

/** Chặn cờ bypass permissions / tiêm cấu hình / NUL byte trong `request.args` của `ai:cli:run`. */
export function validateCliRunArgs(args: unknown): string[] {
  if (!Array.isArray(args)) {
    throw new Error('Danh sách tham số CLI không hợp lệ.')
  }
  if (args.length > MAX_CLI_ARGS) {
    throw new Error(`Số lượng tham số CLI vượt giới hạn (${MAX_CLI_ARGS}).`)
  }
  let totalChars = 0
  const out: string[] = []
  for (const raw of args) {
    if (typeof raw !== 'string' || raw.includes('\0')) {
      throw new Error('Tham số CLI chứa dữ liệu không hợp lệ.')
    }
    totalChars += raw.length
    if (totalChars > MAX_CLI_ARGS_TOTAL_CHARS) {
      throw new Error('Tổng độ dài tham số CLI vượt giới hạn cho phép.')
    }
    const lower = raw.trim().toLowerCase()
    const flagName = lower.split('=')[0]
    if (
      BLOCKED_CLI_RUN_FLAGS.has(flagName) ||
      flagName.startsWith('--dangerously-') ||
      lower === 'bypasspermissions'
    ) {
      throw new Error(`Cờ tham số CLI không được phép trong ai:cli:run: "${raw}".`)
    }
    out.push(raw)
  }
  return out
}

/** Chặn option injection (bắt đầu bằng `-` hoặc ký tự điều khiển) cho model / sessionId. */
export function validateSafeCliOptionValue(value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length > MAX_OPTION_VALUE_CHARS || trimmed.startsWith('-') || /[\0\r\n]/.test(trimmed)) {
    throw new Error(`Giá trị ${label} không hợp lệ.`)
  }
  return trimmed
}
