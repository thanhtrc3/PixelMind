import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { extname, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PackageManager, RunLog, RunState } from '../../shared/types'
import { isPortAvailable, normalizePreferredPort, planPort } from './runnerPorts.ts'

/* Quản lý tiến trình chạy dev server của dự án đang mở. */

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g
const URL_RE = /(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})/i

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  txt: 'text/plain; charset=utf-8',
  map: 'application/json; charset=utf-8',
}

/** Trích danh sách PID đang LISTENING đúng cổng từ đầu ra `netstat -ano` (hỗ trợ cả IPv4 và IPv6 `[::1]`/`[::]`). */
export function parseListeningPidsFromNetstat(output: string, port: number, excludePid = process.pid): Set<number> {
  const pids = new Set<number>()
  if (!port || port <= 0) return pids
  const portStr = String(Math.trunc(port))
  for (const line of output.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 5 || parts[0].toUpperCase() !== 'TCP') continue
    if (parts[3].toUpperCase() !== 'LISTENING') continue
    const addr = parts[1]
    const colonIdx = addr.lastIndexOf(':')
    if (colonIdx === -1 || addr.slice(colonIdx + 1) !== portStr) continue
    const pid = Number(parts[4])
    if (Number.isInteger(pid) && pid > 0 && pid !== excludePid) {
      pids.add(pid)
    }
  }
  return pids
}

/** Quét netstat/lsof và chỉ tắt tiến trình lắng nghe đúng cổng (hỗ trợ IPv4 + IPv6, lọc theo `allowedPids` nếu có). */
export function killPort(port: number, options?: { allowedPids?: ReadonlySet<number> }): void {
  if (!port || port <= 0) return
  const allowed = options?.allowedPids
  if (allowed && allowed.size === 0) return
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('netstat', ['-ano'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
      const pids = parseListeningPidsFromNetstat(out, port, process.pid)
      for (const pid of pids) {
        if (allowed && !allowed.has(pid)) continue
        try {
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        } catch {}
      }
    } else {
      const out = execFileSync('lsof', ['-nP', `-iTCP:${Math.trunc(port)}`, '-sTCP:LISTEN', '-t'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      for (const line of out.split(/\r?\n/)) {
        const pid = Number(line.trim())
        if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue
        if (allowed && !allowed.has(pid)) continue
        try {
          process.kill(pid, 'SIGKILL')
        } catch {}
      }
    }
  } catch {}
}

const DOTNET_PROJECT_FILE_RE = /\.(csproj|fsproj|vbproj)$/i
const DOTNET_PROJECT_OR_SLN_RE = /\.(csproj|fsproj|vbproj|sln)$/i
const DOTNET_SCAN_SKIP = new Set(['node_modules', 'bin', 'obj', 'dist', 'out'])
const SHELL_META_RE = /[|&;<>^%$`\r\n]/

function detectDotnetProjectFiles(cwd: string): string[] {
  try {
    return readdirSync(cwd)
      .filter((name) => DOTNET_PROJECT_FILE_RE.test(name))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

function isDotnetProjectDir(cwd: string): boolean {
  try {
    const entries = readdirSync(cwd, { withFileTypes: true })
    if (entries.some((e) => e.isFile() && DOTNET_PROJECT_OR_SLN_RE.test(e.name))) return true
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || DOTNET_SCAN_SKIP.has(e.name.toLowerCase())) continue
      try {
        if (readdirSync(join(cwd, e.name)).some((f) => DOTNET_PROJECT_OR_SLN_RE.test(f))) return true
      } catch {}
    }
  } catch {}
  return false
}

function isDotnetContext(command?: string, cwd?: string): boolean {
  return Boolean((command && /\bdotnet\b/i.test(command)) || (cwd && isDotnetProjectDir(cwd)))
}

/** Kiểm tra đường dẫn `.exe` có nằm chặt bên trong thư mục dự án (tránh trùng tiền tố `App`/`App2` và ký tự wildcard `[ ]`). */
export function isExecutableInsideProject(executablePath: string, projectPath: string): boolean {
  if (!executablePath || !projectPath) return false
  const dir = resolve(projectPath)
  const prefix = dir.endsWith(sep) ? dir : `${dir}${sep}`
  if (process.platform === 'win32') {
    return executablePath.toLowerCase().startsWith(prefix.toLowerCase())
  }
  return executablePath.startsWith(prefix)
}

/** Kiểm tra `CommandLine` của `dotnet.exe` có chứa đúng đường dẫn dự án với ranh giới ký tự hợp lệ. */
export function matchesDotnetProjectCommand(commandLine: string, projectPath: string): boolean {
  if (!commandLine || !projectPath) return false
  const dir = resolve(projectPath)
  const needle = dir.toLowerCase()
  const hay = commandLine.toLowerCase()
  let from = 0
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from)
    if (idx === -1) return false
    const beforeOk = idx === 0 || ' \t"\'='.includes(hay[idx - 1])
    const end = idx + needle.length
    const afterOk = needle.endsWith('\\') || needle.endsWith('/') || end >= hay.length || '\\/"\' \t'.includes(hay[end])
    if (beforeOk && afterOk) return true
    from = idx + 1
  }
  return false
}

/** Danh sách tên tiến trình .exe của dự án .NET (chỉ đọc từ `.csproj`/`.fsproj`/`.vbproj` và `<AssemblyName>`, không lấy tên thư mục). */
export function detectProjectExeNames(projectPath: string): string[] {
  const dir = resolve(projectPath)
  const seen = new Set<string>()
  const names: string[] = []
  const add = (raw?: string) => {
    const clean = (raw ?? '').trim().replace(/\.exe$/i, '')
    if (!clean || /[\\/:*?"<>|]/.test(clean)) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    names.push(clean)
  }

  for (const file of detectDotnetProjectFiles(dir)) {
    add(file.replace(DOTNET_PROJECT_FILE_RE, ''))
    try {
      const xml = readFileSync(join(dir, file), 'utf8')
      const match = xml.match(/<AssemblyName>([^<]+)<\/AssemblyName>/i)
      if (match) add(match[1])
    } catch {}
  }
  return names
}

/**
 * Quét Win32_Process một lượt để thu thập & tắt:
 * - Cây con của `pid` (kể cả khi `pid` cha như cmd.exe đã thoát sớm và để lại con mồ côi)
 * - (Chỉ khi `includeProjectBinaries` cho dự án .NET) tiến trình `.exe` chạy trong `projDir\` và `dotnet.exe` gắn đúng `projDir`.
 * Luôn loại trừ cây tiến trình của chính ứng dụng Electron (`process.pid` và tiến trình con).
 */
function killWindowsProcesses(options: { pid?: number; projectPath?: string; includeProjectBinaries?: boolean }): Set<number> {
  const matched = new Set<number>()
  if (process.platform !== 'win32') return matched
  const rootPid = options.pid && options.pid > 0 ? Math.trunc(options.pid) : 0
  const projDir = options.includeProjectBinaries && options.projectPath ? resolve(options.projectPath) : ''
  if (rootPid) matched.add(rootPid)
  if (!rootPid && !projDir) return matched
  if (projDir && /[\r\n\0]/.test(projDir)) return matched

  const projPrefix = projDir ? (projDir.endsWith('\\') ? projDir : `${projDir}\\`) : ''
  const escapedDir = projDir.replace(/'/g, "''")
  const escapedPrefix = projPrefix.replace(/'/g, "''")

  const seedLines: string[] = []
  if (rootPid) {
    seedLines.push(`$null = $seeds.Add(${rootPid})`)
  }
  if (projDir) {
    seedLines.push(
      `$projDir = '${escapedDir}'`,
      `$projPrefix = '${escapedPrefix}'`,
      `foreach ($p in $all) {`,
      `  $id = [int]$p.ProcessId`,
      `  if ($selfTree.Contains($id)) { continue }`,
      `  $exe = [string]$p.ExecutablePath`,
      `  $cmd = [string]$p.CommandLine`,
      `  $hit = ($exe -and $exe.StartsWith($projPrefix, $cmp))`,
      `  if (-not $hit -and $p.Name -eq 'dotnet.exe' -and $cmd) {`,
      `    $from = 0`,
      `    while ($from -le ($cmd.Length - $projDir.Length)) {`,
      `      $idx = $cmd.IndexOf($projDir, $from, $cmp)`,
      `      if ($idx -lt 0) { break }`,
      `      $bOk = ($idx -eq 0) -or (' ' + [char]9 + '"' + '''' + '=').Contains($cmd[$idx - 1])`,
      `      $end = $idx + $projDir.Length`,
      `      $aOk = $projDir.EndsWith('\\') -or ($end -ge $cmd.Length) -or ('\\/"' + '''' + ' ' + [char]9).Contains($cmd[$end])`,
      `      if ($bOk -and $aOk) { $hit = $true; break }`,
      `      $from = $idx + 1`,
      `    }`,
      `  }`,
      `  if ($hit) { $null = $seeds.Add($id) }`,
      `}`,
    )
  }

  const psCmd = [
    `$all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)`,
    `$cmp = [System.StringComparison]::OrdinalIgnoreCase`,
    `$selfExe = [string]($all | Where-Object { [int]$_.ProcessId -eq ${process.pid} } | Select-Object -First 1 -ExpandProperty ExecutablePath)`,
    `$selfTree = New-Object 'System.Collections.Generic.HashSet[int]'`,
    `$null = $selfTree.Add(${process.pid})`,
    `$null = $selfTree.Add($PID)`,
    `if ($selfExe) {`,
    `  $sq = New-Object 'System.Collections.Generic.Queue[int]'`,
    `  $sq.Enqueue(${process.pid})`,
    `  while ($sq.Count -gt 0) {`,
    `    $c = $sq.Dequeue()`,
    `    foreach ($p in $all) {`,
    `      $pidNum = [int]$p.ProcessId`,
    `      if ([int]$p.ParentProcessId -eq $c -and $pidNum -ne ${rootPid} -and -not $selfTree.Contains($pidNum)) {`,
    `        if ([string]$p.ExecutablePath -and ([string]$p.ExecutablePath).Equals($selfExe, $cmp)) {`,
    `          $null = $selfTree.Add($pidNum)`,
    `          $sq.Enqueue($pidNum)`,
    `        }`,
    `      }`,
    `    }`,
    `  }`,
    `}`,
    `$seeds = New-Object 'System.Collections.Generic.HashSet[int]'`,
    ...seedLines,
    `$toKill = New-Object 'System.Collections.Generic.HashSet[int]'`,
    `$queue = New-Object 'System.Collections.Generic.Queue[int]'`,
    `foreach ($s in $seeds) { $queue.Enqueue($s) }`,
    `while ($queue.Count -gt 0) {`,
    `  $cur = $queue.Dequeue()`,
    `  if ($selfTree.Contains($cur)) { continue }`,
    `  if (-not $toKill.Add($cur)) { continue }`,
    `  foreach ($p in $all) {`,
    `    $cid = [int]$p.ProcessId`,
    `    if ([int]$p.ParentProcessId -eq $cur -and -not $toKill.Contains($cid) -and -not $selfTree.Contains($cid)) {`,
    `      $queue.Enqueue($cid)`,
    `    }`,
    `  }`,
    `}`,
    `foreach ($id in $toKill) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Write-Output $id }`,
  ].join('; ')

  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    })
    for (const line of out.split(/\r?\n/)) {
      const id = Number(line.trim())
      if (Number.isInteger(id) && id > 0 && id !== process.pid) matched.add(id)
    }
  } catch {}
  return matched
}

function collectUnixDescendantPids(rootPid: number): Set<number> {
  const result = new Set<number>()
  if (!rootPid || rootPid <= 0 || rootPid === process.pid) return result
  result.add(rootPid)
  try {
    const out = execFileSync('ps', ['-eo', 'pid=,ppid='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const childrenByParent = new Map<number, number[]>()
    for (const line of out.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 2) continue
      const pid = Number(parts[0])
      const ppid = Number(parts[1])
      if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue
      const list = childrenByParent.get(ppid)
      if (list) list.push(pid)
      else childrenByParent.set(ppid, [pid])
    }
    const queue = [rootPid]
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const child of childrenByParent.get(cur) ?? []) {
        if (child !== process.pid && !result.has(child)) {
          result.add(child)
          queue.push(child)
        }
      }
    }
  } catch {}
  return result
}

/** Chỉ dọn tiến trình binary chạy từ thư mục dự án .NET (không bao giờ dùng `taskkill /IM`). */
export function killProjectBinaries(projectPath: string): void {
  if (!projectPath || process.platform !== 'win32') return
  if (!isDotnetProjectDir(projectPath)) return
  killWindowsProcesses({ projectPath, includeProjectBinaries: true })
}

/**
 * Chuẩn hoá lệnh `dotnet`:
 * - `watch` dùng `--non-interactive` để Hot Reload mượt
 * - Luôn gắn `--no-launch-browser` cho `run`/`watch`
 * - Gắn `--project "<đường dẫn tuyệt đối>"` để mọi `dotnet watch` / `dotnet-watch.dll` mang định danh dự án
 *   trong CommandLine, đảm bảo tắt sạch ngay cả sau khi app bị đóng đột ngột.
 */
export function normalizeDotnetCommand(cmd: string, cwd?: string): string {
  if (!/\bdotnet\b/i.test(cmd)) return cmd
  let out = cmd
  if (/\bwatch\b/i.test(out)) {
    out = out.replace(/\s+--no-hot-reload\b/gi, '')
    if (!/--non-interactive\b/i.test(out)) {
      out = out.replace(/\bwatch\b/i, 'watch --non-interactive')
    }
  }

  const isWatchOrRun = /\bdotnet\s+(watch|run)\b/i.test(out)
  if (cwd && isWatchOrRun) {
    const absCwd = resolve(cwd)
    const projOptRe = /(^|\s)(--project|-p)\s+("([^"]+)"|'([^']+)'|(\S+))/i
    const existingProj = projOptRe.exec(out)
    if (existingProj) {
      const rawTarget = existingProj[4] ?? existingProj[5] ?? existingProj[6] ?? ''
      if (rawTarget && !isAbsolute(rawTarget)) {
        const absTarget = resolve(absCwd, rawTarget)
        out = out.replace(projOptRe, (_m, sp: string, flag: string) => `${sp}${flag} "${absTarget}"`)
      }
    } else {
      const projFiles = detectDotnetProjectFiles(absCwd)
      if (projFiles.length === 1) {
        const absProj = join(absCwd, projFiles[0])
        if (/\bwatch\b/i.test(out)) {
          if (/\brun\b/i.test(out)) {
            out = out.replace(/\brun\b/i, `--project "${absProj}" run`)
          } else {
            out = `${out} --project "${absProj}"`
          }
        } else if (/\brun\b/i.test(out)) {
          out = out.replace(/\brun\b/i, `run --project "${absProj}"`)
        }
      }
    }
  }

  if ((/\brun\b/i.test(out) || /\bwatch\b/i.test(out)) && !/--no-launch-browser\b/i.test(out)) {
    out = `${out} --no-launch-browser`
  }
  // Chỉ gộp khoảng trắng ngoài dấu ngoặc kép/đơn để không làm hỏng đường dẫn có nhiều dấu cách liền nhau
  return out.replace(/"[^"]*"|'[^']*'|\s+/g, (m) => (m[0] === '"' || m[0] === "'" ? m : ' ')).trim()
}

/**
 * Tách lệnh `dotnet` đơn giản để spawn trực tiếp không qua `cmd.exe` (`shell: false`).
 * Khi không có `cmd.exe` trung gian, `child.pid` chính là `dotnet.exe`, tránh rò rỉ con mồ côi.
 * Chỉ từ chối ký tự shell metacharacter khi nằm NGOÀI dấu ngoặc để đường dẫn hợp lệ chứa `&` trong `"..."` không bị ép về `shell: true`.
 */
export function parseDirectSpawn(command: string): { file: string; args: string[] } | null {
  const trimmed = command.trim()
  if (!/^dotnet(?:\.exe)?\s+/i.test(trimmed)) return null
  if (/[\r\n\0]/.test(trimmed)) return null

  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (SHELL_META_RE.test(ch)) {
      return null
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (quote) return null
  if (current.length > 0) tokens.push(current)
  if (tokens.length < 2) return null
  return { file: tokens[0], args: tokens.slice(1) }
}

/** Biến môi trường tắt các tiến trình build-server chạy ngầm (MSBuild / VBCSCompiler) để không đọng `.NET Host` sau khi tắt app. */
export function buildDotnetEnv(command: string): Record<string, string> {
  if (!/\bdotnet\b/i.test(command)) return {}
  return {
    MSBUILDDISABLENODEREUSE: '1',
    DOTNET_CLI_DO_NOT_USE_MSBUILD_SERVER: '1',
    UseSharedCompilation: 'false',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  }
}

const NODE_PACKAGE_MANAGERS = new Set<PackageManager>(['npm', 'pnpm', 'yarn', 'bun'])

function buildScriptCommand(manager: PackageManager, script: string, matchedCommand?: string, cwd?: string): string {
  if (matchedCommand) {
    if (manager === 'dotnet' || /\bdotnet\b/i.test(matchedCommand)) {
      return normalizeDotnetCommand(matchedCommand, cwd)
    }
    return matchedCommand
  }
  if (manager === 'dotnet') {
    if (script === 'watch' || script === 'dev') return normalizeDotnetCommand('dotnet watch --non-interactive run', cwd)
    if (script === 'run' || script === 'start') return normalizeDotnetCommand('dotnet run', cwd)
    if (script === 'build') return 'dotnet build'
    if (script === 'test') return 'dotnet test'
    if (script.startsWith('dotnet ')) {
      return normalizeDotnetCommand(script, cwd)
    }
    return normalizeDotnetCommand(`dotnet ${script}`, cwd)
  }
  if (manager === 'flutter') {
    if (script === 'dev' || script === 'watch') return 'flutter run -d chrome'
    if (script === 'run' || script === 'start') return 'flutter run'
    if (script === 'build') return 'flutter build web'
    if (script === 'test') return 'flutter test'
    if (script === 'pub-get') return 'flutter pub get'
    return script.startsWith('flutter ') ? script : `flutter ${script}`
  }
  if (manager === 'python' || manager === 'pip') return script
  if (manager === 'composer') return `composer ${script}`
  if (manager === 'cargo') return `cargo ${script}`
  if (manager === 'go') return `go ${script}`
  const bin = manager === 'none' ? 'npm' : manager
  if (bin === 'bun') return `bun run ${script}`
  if (bin === 'yarn') return `yarn ${script}`
  return `${bin} run ${script}`
}

/** Xác định lệnh thực thi và chuỗi script gốc (để runnerPorts nhận diện framework). */
export function resolveScriptCommand(
  project: { path?: string; packageManager: PackageManager; scripts?: import('../../shared/types').ScriptEntry[] },
  script: string,
  directCommand?: string,
): { command: string; scriptCommand?: string } {
  const entry = project.scripts?.find((s) => s.name === script)
  const explicitDirect = directCommand?.trim()
  const scriptCommand = explicitDirect || entry?.command

  let directExec: string | undefined
  if (explicitDirect) {
    directExec = explicitDirect
  } else if (entry?.direct && entry.command) {
    directExec = entry.command
  } else if (NODE_PACKAGE_MANAGERS.has(project.packageManager)) {
    directExec = undefined
  } else if (project.packageManager === 'none') {
    // Tương thích dự án PHP thuần cũ lưu với manager='none' (không có package.json trên đĩa)
    const hasDirWithoutPkg = Boolean(project.path && existsSync(project.path) && !existsSync(join(project.path, 'package.json')))
    directExec = hasDirWithoutPkg ? entry?.command : undefined
  } else {
    directExec = entry?.command
  }

  return {
    command: buildScriptCommand(project.packageManager, script, directExec, project.path),
    scriptCommand,
  }
}

interface Entry {
  state: RunState
  child?: ChildProcess
  pid?: number
  cleaned?: boolean
  server?: Server
  buffer: string
  isCheckingUrl?: boolean
}

type LogHandler = (log: RunLog) => void
type StateHandler = (state: RunState) => void

export class RunnerManager {
  private entries = new Map<string, Entry>()
  private staticServers = new Map<string, Entry>()
  private onLog: LogHandler
  private onState: StateHandler

  constructor(onLog: LogHandler, onState: StateHandler) {
    this.onLog = onLog
    this.onState = onState
  }

  list(): RunState[] {
    return [...this.entries.values()].map((e) => e.state)
  }

  private emitLog(runId: string, text: string, stream: RunLog['stream']) {
    const clean = text.replace(ANSI, '').replace(/\r/g, '')
    if (!clean.trim() && stream !== 'system') return
    try {
      this.onLog({ runId, stream, text: clean, at: Date.now() })
    } catch {
      /* Cửa sổ đã đóng — không để lỗi gửi log làm gián đoạn runner */
    }
  }

  private update(entry: Entry, patch: Partial<RunState>) {
    entry.state = { ...entry.state, ...patch }
    try {
      this.onState(entry.state)
    } catch {
      /* Cửa sổ đã đóng — không để lỗi gửi trạng thái chặn bước tắt tiến trình */
    }
  }

  private async checkHostPort(port: number, host: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const socket = new Socket()
      socket.setTimeout(350)
      socket.once('connect', () => {
        socket.destroy()
        resolve(true)
      })
      socket.once('error', () => {
        socket.destroy()
        resolve(false)
      })
      socket.once('timeout', () => {
        socket.destroy()
        resolve(false)
      })
      socket.connect(port, host)
    })
  }

  private async waitForPort(port: number, timeoutMs = 15000): Promise<boolean> {
    const start = Date.now()
    const hosts = ['127.0.0.1', 'localhost', '::1']
    while (Date.now() - start < timeoutMs) {
      for (const host of hosts) {
        const ok = await this.checkHostPort(port, host)
        if (ok) {
          // Socket đã mở, chờ thêm một chút (400ms) để Kestrel / Dev Server sẵn sàng tiếp nhận HTTP
          const { promise: delayPromise, resolve: delayResolve } = Promise.withResolvers<void>()
          setTimeout(delayResolve, 400)
          await delayPromise
          return true
        }
      }
      const { promise: delayPromise, resolve: delayResolve } = Promise.withResolvers<void>()
      setTimeout(delayResolve, 250)
      await delayPromise
    }
    return false
  }

  private async scanUrl(entry: Entry, text: string) {
    const clean = text.replace(ANSI, '')
    entry.buffer = `${entry.buffer}${clean}`.slice(-4000)
    const match = entry.buffer.match(URL_RE)
    if (!match) return
    const port = Number(match[3])
    if (!port) return
    const url = `http://localhost:${port}`

    // Ngăn chặn việc chạy kiểm tra trùng lặp khi nhiều dòng stdout cùng ghi URL
    if (entry.state.url === url || entry.isCheckingUrl) return

    entry.isCheckingUrl = true
    try {
      const ready = await this.waitForPort(port, 15000)
      if (entry.state.url !== url && (entry.state.status === 'running' || entry.state.status === 'starting')) {
        this.update(entry, { url })
        if (ready) {
          this.emitLog(entry.state.id, `\n[system] Máy chủ phát triển đã sẵn sàng: ${url}\n`, 'system')
        } else {
          this.emitLog(entry.state.id, `\n[system] Đã phát hiện địa chỉ xem trước: ${url}\n`, 'system')
        }
      }
    } finally {
      entry.isCheckingUrl = false
    }
  }

  startScript(
    project: { id: string; path: string; packageManager: PackageManager; scripts?: import('../../shared/types').ScriptEntry[] },
    script: string,
    directCommand?: string,
    options?: { preferredPort?: number | null },
  ): Promise<RunState> {
    const running = this.runningOf(project.id)
    if (running) return Promise.resolve(running)

    const { command, scriptCommand } = resolveScriptCommand(project, script, directCommand)
    return this.launch(project, {
      script,
      command,
      kind: 'script',
      port: {
        preferredPort: options?.preferredPort,
        manager: project.packageManager,
        scriptCommand,
      },
    })
  }

  /** Cài đặt thư viện của dự án bằng package manager hiện có. */
  startInstall(project: { id: string; path: string; packageManager: PackageManager }): Promise<RunState> {
    const running = this.runningOf(project.id)
    if (running) return Promise.resolve(running)

    const manager = project.packageManager === 'none' ? 'npm' : project.packageManager
    let command = 'npm install'
    let note = '[system] Bắt đầu cài đặt các gói phụ thuộc...\n'

    if (manager === 'dotnet') {
      command = 'dotnet restore'
      note = '[system] Đang khôi phục các gói thư viện NuGet cho giải pháp...\n'
    } else if (manager === 'flutter') {
      command = 'flutter pub get'
      note = '[system] Đang tải các gói phụ thuộc Flutter (flutter pub get)...\n'
    } else if (manager === 'yarn') {
      command = 'yarn install'
    } else if (manager === 'bun') {
      command = 'bun install'
    } else if (manager === 'pnpm') {
      command = 'pnpm install'
    } else if (manager === 'composer') {
      command = 'composer install'
      note = '[system] Đang cài đặt thư viện PHP Composer...\n'
    } else if (manager === 'pip' || manager === 'python') {
      command = 'pip install -r requirements.txt'
      note = '[system] Đang cài đặt thư viện Python (pip)...\n'
    } else if (manager === 'mvn') {
      command = 'mvn clean install'
      note = '[system] Đang tải thư viện Maven cho Java/Spring...\n'
    } else if (manager === 'gradle') {
      command = process.platform === 'win32' ? 'gradlew.bat build' : './gradlew build'
      note = '[system] Đang build và nạp thư viện Gradle...\n'
    }

    return this.launch(project, {
      script: 'install',
      command,
      kind: 'install',
      note,
    })
  }

  /** Chạy một lệnh tuỳ ý trong thư mục dự án (dùng cho dự án không có script). */
  startCommand(
    project: { id: string; path: string; packageManager?: PackageManager },
    command: string,
    options?: { preferredPort?: number | null },
  ): Promise<RunState> {
    const running = this.runningOf(project.id)
    if (running) return Promise.resolve(running)

    const finalCommand = /\bdotnet\b/i.test(command) ? normalizeDotnetCommand(command, project.path) : command

    return this.launch(project, {
      script: 'tuỳ chỉnh',
      command: finalCommand,
      kind: 'command',
      port: {
        preferredPort: options?.preferredPort,
        manager: project.packageManager ?? 'none',
        scriptCommand: finalCommand,
      },
    })
  }

  private runningOf(projectId: string): RunState | null {
    const entry = [...this.entries.values()].find(
      (e) => e.state.projectId === projectId && (e.state.status === 'running' || e.state.status === 'starting'),
    )
    return entry?.state ?? null
  }

  private async launch(
    project: { id: string; path: string },
    options: {
      script: string
      command: string
      kind: RunState['kind']
      note?: string
      /** Cấu hình cổng ưu tiên (Settings) — bỏ trống với lệnh cài đặt. */
      port?: { preferredPort?: number | null; manager: PackageManager; scriptCommand?: string }
    },
  ): Promise<RunState> {
    // Dọn dẹp các phiên đang chạy / chưa dọn của đúng dự án này (không đụng cổng từ phiên cũ đã dừng)
    this.stopOfProject(project.id)
    if (process.platform === 'win32' && isDotnetContext(options.command, project.path)) {
      killWindowsProcesses({ projectPath: project.path, includeProjectBinaries: true })
    }

    const plan = options.port
      ? await planPort({
          preferredPort: options.port.preferredPort,
          manager: options.port.manager,
          script: options.script,
          command: options.command,
          scriptCommand: options.port.scriptCommand,
        })
      : {
          command: options.command,
          env: {} as Record<string, string>,
          requestedPort: null as number | null,
          appliedPort: null as number | null,
          portFallback: false,
          messages: [] as string[],
        }
    const command = plan.command

    const id = randomUUID()
    const entry: Entry = {
      buffer: '',
      state: {
        id,
        projectId: project.id,
        cwd: resolve(project.path),
        script: options.script,
        command,
        status: 'starting',
        url: null,
        exitCode: null,
        startedAt: Date.now(),
        kind: options.kind,
        requestedPort: plan.requestedPort,
        appliedPort: plan.appliedPort,
        portFallback: plan.portFallback,
      },
    }
    this.entries.set(id, entry)
    this.onState(entry.state)
    this.emitLog(id, `$ ${command}  (${entry.state.cwd})\n`, 'system')
    if (options.note) this.emitLog(id, options.note, 'system')
    for (const message of plan.messages) this.emitLog(id, message, 'system')

    const spawnEnv = {
      ...process.env,
      FORCE_COLOR: '0',
      NO_COLOR: '1',
      BROWSER: 'none',
      DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1',
      DOTNET_LAUNCH_BROWSER: 'false',
      CI: '0',
      ...buildDotnetEnv(command),
      ...plan.env,
    }

    let child: ChildProcess
    try {
      const direct = parseDirectSpawn(command)
      child = direct
        ? spawn(direct.file, direct.args, {
            cwd: entry.state.cwd,
            shell: false,
            windowsHide: true,
            env: spawnEnv,
          })
        : spawn(command, {
            cwd: entry.state.cwd,
            shell: true,
            windowsHide: true,
            env: spawnEnv,
          })
    } catch (error) {
      this.update(entry, { status: 'error' })
      this.emitLog(id, `[error] ${(error as Error).message}\n`, 'stderr')
      return entry.state
    }

    entry.child = child
    entry.pid = child.pid
    entry.cleaned = false
    this.update(entry, { status: 'running' })

    const pipe = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      this.emitLog(id, text, stream)
      this.scanUrl(entry, text)
    }

    child.stdout?.on('data', pipe('stdout'))
    child.stderr?.on('data', pipe('stderr'))
    child.on('error', (error) => {
      this.emitLog(id, `[error] ${error.message}\n`, 'stderr')
      this.update(entry, { status: 'error' })
    })
    child.on('close', (code) => {
      const stopped = entry.state.status === 'stopped'
      if (entry.state.status !== 'error') {
        this.update(entry, { status: stopped ? 'stopped' : 'exited', exitCode: code ?? null })
      }
      if (options.kind === 'install') {
        this.emitLog(
          id,
          code === 0
            ? '\n[system] Cài đặt thư viện hoàn tất thành công!\n'
            : `\n[system] Tiến trình cài đặt kết thúc (mã ${code ?? 'n/a'}).\n`,
          'system',
        )
      } else {
        this.emitLog(id, `\n[system] Tiến trình kết thúc (mã ${code ?? 'n/a'}).\n`, 'system')
      }
      entry.child = undefined
    })

    return entry.state
  }

  async startStatic(
    project: { id: string; path: string; previewDir?: string },
    options?: { preferredPort?: number | null },
  ): Promise<RunState> {
    const existing = this.staticServers.get(project.id)
    if (existing && existing.state.status === 'running') return existing.state

    const requested = normalizePreferredPort(options?.preferredPort)
    let listenPort = 0
    let portFallback = false
    if (requested) {
      if (await isPortAvailable(requested)) listenPort = requested
      else portFallback = true
    }

    const root = resolve(project.path, project.previewDir ?? '')
    const id = randomUUID()
    const entry: Entry = {
      buffer: '',
      state: {
        id,
        projectId: project.id,
        cwd: root,
        script: 'static',
        command: 'static-server',
        status: 'starting',
        url: null,
        exitCode: null,
        startedAt: Date.now(),
        kind: 'static',
        requestedPort: requested,
        appliedPort: listenPort || null,
        portFallback,
      },
    }

    return new Promise((resolvePromise) => {
      const server = createServer(async (req, res) => {
        try {
          const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0])
          let target = normalize(join(root, urlPath))
          if (!target.startsWith(root + sep) && target !== root) {
            res.writeHead(403).end('Forbidden')
            return
          }
          let data: Buffer
          try {
            const stat = await fs.stat(target)
            if (stat.isDirectory()) {
              let foundTarget = ''
              for (const c of ['index.html', 'index.htm', 'default.html']) {
                try {
                  await fs.access(join(target, c))
                  foundTarget = join(target, c)
                  break
                } catch {}
              }
              if (!foundTarget) {
                try {
                  const dirEntries = await fs.readdir(target)
                  const firstHtml = dirEntries.find((e) => /\.(html|htm)$/i.test(e))
                  if (firstHtml) foundTarget = join(target, firstHtml)
                } catch {}
              }
              target = foundTarget || join(target, 'index.html')
            }
            data = await fs.readFile(target)
          } catch {
            let fallbackData: Buffer | null = null
            for (const c of ['index.html', 'index.htm', 'default.html']) {
              try {
                fallbackData = await fs.readFile(join(root, c))
                target = join(root, c)
                break
              } catch {}
            }
            if (fallbackData) {
              data = fallbackData
            } else {
              res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
              res.end('<h1>404</h1><p>Không tìm thấy tệp trong thư mục dự án.</p>')
              return
            }
          }
          res.writeHead(200, { 'Content-Type': MIME[extname(target).slice(1).toLowerCase()] ?? 'application/octet-stream' })
          res.end(data)
        } catch {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<h1>404</h1><p>Không tìm thấy tệp trong thư mục dự án.</p>')
        }
      })

      server.on('error', (error) => {
        this.update(entry, { status: 'error' })
        this.emitLog(id, `[error] ${error.message}\n`, 'stderr')
        resolvePromise(entry.state)
      })

      server.listen(listenPort, '127.0.0.1', () => {
        const address = server.address()
        const port = typeof address === 'object' && address ? address.port : 0
        const url = `http://localhost:${port}`
        entry.server = server
        this.entries.set(id, entry)
        this.staticServers.set(project.id, entry)
        this.update(entry, { status: 'running', url, appliedPort: requested && !portFallback ? port : null })
        if (requested && !portFallback) {
          this.emitLog(id, `[system] Áp dụng cổng ưu tiên ${port} cho máy chủ tĩnh.\n`, 'system')
        } else if (portFallback) {
          this.emitLog(
            id,
            `[system] ⚠ Cổng ưu tiên ${requested} đang bị tiến trình khác chiếm — đã chuyển sang cổng trống ${port}.\n`,
            'system',
          )
        }
        this.emitLog(id, `$ máy chủ tĩnh đang chạy tại ${url}\nGốc: ${root}\n`, 'system')
        resolvePromise(entry.state)
      })
    })
  }

  stop(runId: string): boolean {
    const entry = this.entries.get(runId)
    if (!entry) return false
    entry.state = { ...entry.state, status: 'stopped' }

    if (entry.server) {
      try {
        entry.server.close()
      } catch {}
      entry.server = undefined
      entry.cleaned = true
      for (const [key, value] of this.staticServers) {
        if (value === entry) this.staticServers.delete(key)
      }
      this.update(entry, { status: 'stopped' })
      this.emitLog(runId, '[system] Đã dừng máy chủ tĩnh.\n', 'system')
      return true
    }

    const pid = entry.child?.pid ?? entry.pid
    const isDotnet = isDotnetContext(entry.state.command, entry.state.cwd)
    let allowedPids = new Set<number>()
    if (process.platform === 'win32') {
      // Thu thập & dừng cây tiến trình trước khi taskkill cắt liên kết cha-con
      allowedPids = killWindowsProcesses({
        pid,
        projectPath: isDotnet ? entry.state.cwd : undefined,
        includeProjectBinaries: isDotnet,
      })
      if (pid) {
        allowedPids.add(pid)
        try {
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        } catch {}
      }
      try {
        entry.child?.kill('SIGKILL')
      } catch {}
    } else if (pid) {
      allowedPids = collectUnixDescendantPids(pid)
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        for (const p of allowedPids) {
          try {
            process.kill(p, 'SIGKILL')
          } catch {}
        }
        try {
          entry.child?.kill('SIGKILL')
        } catch {}
      }
    }

    // Chỉ giải phóng cổng nếu PID đang nghe thuộc đúng cây tiến trình của phiên này (hỗ trợ cả IPv4 & IPv6)
    let portToKill: number | null = null
    if (entry.state.url) {
      try {
        const parsedPort = Number(new URL(entry.state.url).port)
        if (parsedPort > 0) portToKill = parsedPort
      } catch {
        const match = entry.state.url.match(/:(\d{2,5})$/)
        if (match) portToKill = parseInt(match[1], 10)
      }
    } else if (entry.buffer) {
      const match = entry.buffer.match(URL_RE)
      if (match && match[3]) {
        portToKill = parseInt(match[3], 10)
      }
    }
    if (portToKill && allowedPids.size > 0) killPort(portToKill, { allowedPids })

    entry.child = undefined
    entry.cleaned = true
    this.update(entry, { status: 'stopped' })
    this.emitLog(runId, '[system] Đã dừng tiến trình và giải phóng cổng mạng thành công.\n', 'system')
    return true
  }

  /** Dừng toàn bộ tiến trình đang chạy của một dự án cụ thể */
  stopOfProject(projectId: string): void {
    const cleanedCwds = new Set<string>()
    for (const entry of this.entries.values()) {
      if (entry.state.projectId !== projectId) continue
      const needsStop =
        entry.state.status === 'running' ||
        entry.state.status === 'starting' ||
        (!entry.cleaned && Boolean(entry.pid))
      if (needsStop) {
        try {
          this.stop(entry.state.id)
          if (entry.state.cwd) cleanedCwds.add(entry.state.cwd.toLowerCase())
        } catch {}
      } else if (
        process.platform === 'win32' &&
        entry.state.cwd &&
        isDotnetContext(entry.state.command, entry.state.cwd) &&
        !cleanedCwds.has(entry.state.cwd.toLowerCase())
      ) {
        cleanedCwds.add(entry.state.cwd.toLowerCase())
        killProjectBinaries(entry.state.cwd)
      }
    }
  }

  stopAll(): void {
    for (const entry of this.entries.values()) {
      const needsStop =
        entry.state.status === 'running' ||
        entry.state.status === 'starting' ||
        (!entry.cleaned && Boolean(entry.pid))
      if (needsStop) {
        try {
          this.stop(entry.state.id)
        } catch {}
      }
    }
  }

  /** Trả về trạng thái đang chạy của một dự án (nếu có). */
  stateOfProject(projectId: string): RunState | null {
    const list = [...this.entries.values()].filter(
      (e) => e.state.projectId === projectId && (e.state.status === 'running' || e.state.status === 'starting'),
    )
    return list.length ? list[list.length - 1].state : null
  }
}
