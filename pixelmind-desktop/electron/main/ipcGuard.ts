import { promises as fs } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/* Lớp bảo vệ ranh giới IPC:
   - Chặn lệnh IPC xuất phát từ iframe/subframe xem trước.
   - Giới hạn mọi thao tác tệp trong danh sách dự án đã mở (chống path traversal & symlink escape).
   - Chặn mở trực tiếp tệp thực thi qua shell.openPath. */

export const BLOCKED_OPEN_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.ps1',
  '.psm1',
  '.psd1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.msi',
  '.msp',
  '.scr',
  '.pif',
  '.hta',
  '.cpl',
  '.lnk',
  '.reg',
  '.sh',
  '.command',
  '.app',
])

export function isMainFrameSender(senderFrame: unknown, mainFrame: unknown): boolean {
  return Boolean(mainFrame && senderFrame && senderFrame === mainFrame)
}

export function assertMainFrameSender(senderFrame: unknown, mainFrame: unknown): void {
  if (!isMainFrameSender(senderFrame, mainFrame)) {
    throw new Error('Yêu cầu IPC bị từ chối: chỉ cửa sổ chính PixelMind mới được phép thực thi.')
  }
}

/** Chỉ cho phép iframe xem trước tải about:blank/about:srcdoc hoặc http(s) khác origin ứng dụng chính. */
export function isAllowedSubframeUrl(targetUrl: string, rendererOrigin: string | null): boolean {
  if (!targetUrl || typeof targetUrl !== 'string') return false
  const trimmed = targetUrl.trim()
  if (trimmed === 'about:blank' || trimmed === 'about:srcdoc') return true
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (rendererOrigin && parsed.origin === rendererOrigin) return false
    return true
  } catch {
    return false
  }
}

function hasInvalidPathSyntax(targetPath: string): boolean {
  if (!targetPath || typeof targetPath !== 'string') return true
  const trimmed = targetPath.trim()
  if (!trimmed || trimmed.includes('\0')) return true
  // Chặn Windows NTFS Alternate Data Streams (vd: file.txt:evil.exe)
  const withoutDrive = trimmed.replace(/^[A-Za-z]:/, '')
  if (withoutDrive.includes(':')) return true
  return false
}

export function isBlockedOpenTarget(targetPath: string): boolean {
  if (hasInvalidPathSyntax(targetPath)) return true
  // Gỡ dấu chấm & khoảng trắng cuối tên tệp trên Windows (vd: evil.bat. -> .bat)
  const cleaned = targetPath.trim().replace(/[.\s]+$/, '')
  const ext = extname(cleaned).toLowerCase()
  return Boolean(ext && BLOCKED_OPEN_EXTENSIONS.has(ext))
}

function sameNormalizedPath(a: string, b: string): boolean {
  const left = resolve(a).replace(/[\\/]+$/, '')
  const right = resolve(b).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

/** Giải quyết đường dẫn thực (realpath), đi ngược lên thư mục cha gần nhất nếu tệp/thư mục đích chưa tồn tại. */
export async function resolveRealPathWithAncestors(targetPath: string): Promise<string> {
  let current = resolve(targetPath)
  const trailing: string[] = []
  for (;;) {
    try {
      const real = await fs.realpath(current)
      return trailing.length > 0 ? join(real, ...trailing.reverse()) : real
    } catch {
      const parent = dirname(current)
      if (parent === current) {
        return resolve(targetPath)
      }
      trailing.push(basename(current))
      current = parent
    }
  }
}

export interface AssertPathInsideRootsOptions {
  allowRoot?: boolean
  allowedExactFiles?: string[]
}

/** Xác thực đường dẫn (sau khi giải quyết symlink) nằm trong một thư mục gốc được phép. */
export async function assertPathInsideRoots(
  targetPath: string,
  allowedRoots: string[],
  options?: AssertPathInsideRootsOptions,
): Promise<string> {
  if (hasInvalidPathSyntax(targetPath)) {
    throw new Error('Đường dẫn không hợp lệ.')
  }

  const realTarget = await resolveRealPathWithAncestors(targetPath)

  if (options?.allowedExactFiles?.length) {
    for (const allowedFile of options.allowedExactFiles) {
      if (!allowedFile) continue
      const realAllowed = await resolveRealPathWithAncestors(allowedFile)
      if (sameNormalizedPath(realTarget, realAllowed)) {
        return realTarget
      }
    }
  }

  for (const root of allowedRoots) {
    if (!root) continue
    const realRoot = await resolveRealPathWithAncestors(root)
    const rel = relative(realRoot, realTarget)
    const contained = rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    if (contained) {
      if (rel === '' && options?.allowRoot === false) {
        throw new Error('Không được phép thao tác trực tiếp lên thư mục gốc của dự án.')
      }
      return realTarget
    }
  }

  throw new Error('Đường dẫn nằm ngoài dự án đã mở — yêu cầu bị chặn vì lý do bảo mật.')
}
