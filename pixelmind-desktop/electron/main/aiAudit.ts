import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AiAuditEntry } from '../../shared/ai.ts'

const safeId = (val?: string): string => (val || '_global').replace(/[^a-zA-Z0-9._-]/g, '_')

async function resolveUserDataDir(explicit?: string): Promise<string> {
  if (explicit) return explicit
  const electron = await import('electron')
  return electron.app.getPath('userData')
}

const auditFilePath = (userDataDir: string, projectId?: string): string => {
  const dir = join(userDataDir, 'pixelmind-ai', safeId(projectId))
  return join(dir, 'audit.jsonl')
}

export async function recordAudit(
  entry: Omit<AiAuditEntry, 'id' | 'at'> & { at?: number },
  options?: { userDataDir?: string },
): Promise<AiAuditEntry> {
  const fullEntry: AiAuditEntry = {
    id: `audit-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
    at: entry.at ?? Date.now(),
    ...entry,
  }

  try {
    const userDataDir = await resolveUserDataDir(options?.userDataDir)
    const file = auditFilePath(userDataDir, entry.projectId)
    await fs.mkdir(join(file, '..'), { recursive: true })
    await fs.appendFile(file, `${JSON.stringify(fullEntry)}\n`, 'utf8')

    // Đồng thời lưu vào log tổng hợp global nếu là log của dự án cụ thể
    if (entry.projectId) {
      const globalFile = auditFilePath(userDataDir, undefined)
      await fs.mkdir(join(globalFile, '..'), { recursive: true })
      await fs.appendFile(globalFile, `${JSON.stringify(fullEntry)}\n`, 'utf8')
    }
  } catch (err) {
    console.warn('[Audit] Ghi nhật ký thất bại:', err)
  }

  return fullEntry
}

export async function listAuditLogs(
  projectId?: string,
  options?: { userDataDir?: string },
): Promise<AiAuditEntry[]> {
  try {
    const userDataDir = await resolveUserDataDir(options?.userDataDir)
    const file = auditFilePath(userDataDir, projectId)
    const text = await fs.readFile(file, 'utf8')
    const list: AiAuditEntry[] = []
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        list.push(JSON.parse(trimmed) as AiAuditEntry)
      } catch {}
    }
    return list.reverse().slice(0, 250)
  } catch {
    return []
  }
}

export async function clearAuditLogs(
  projectId?: string,
  options?: { userDataDir?: string },
): Promise<boolean> {
  try {
    const userDataDir = await resolveUserDataDir(options?.userDataDir)
    const file = auditFilePath(userDataDir, projectId)
    await fs.unlink(file)
    return true
  } catch {
    return false
  }
}
