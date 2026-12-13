/* Tích hợp agent: staging Skills + inject MCP server theo từng CLI.
   Học theo Open Design: skill được copy thật vào thư mục dự án, MCP cấu hình
   theo đúng định dạng mà từng CLI hiểu. */

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { assertPathInsideRoots, resolveRealPathWithAncestors } from './ipcGuard.ts'
import { buildSkillsPromptSection, getActiveSkills } from './aiSkills.ts'
import type { AiMcpListResult, AiMcpServerConfig } from '../../shared/ai.ts'

export interface McpServerConfig {
  name: string
  command: string
  args?: string[]
  env?: Record<string, string>
}

export interface ProjectMcpConfirmInfo {
  projectPath: string
  filePath: string
  hash: string
  servers: McpServerConfig[]
}

export interface McpLoadOptions {
  /** Ghi đè thư mục userData (dùng trong unit test ngoài Electron). */
  userDataDir?: string
  /** Hộp thoại Workspace Trust cho .pixelmind/mcp.json; bỏ trống = fail-closed. */
  confirmProjectMcp?: (info: ProjectMcpConfirmInfo) => Promise<boolean> | boolean
}

export interface AgentIntegration {
  env: Record<string, string>
  extraArgs: string[]
  preamble: string
  skillRoot: string
  skillCount: number
  mcpCount: number
}

const BUILTIN_SKILLS: Record<string, string> = {
  'pixelmind-design': `# PixelMind Design Skill

Bạn đang hỗ trợ thiết kế giao diện cho dự án của người dùng đang được mở trong **PixelMind Desktop**.

## QUYỀN HẠN & PHẠM VI (BẮT BUỘC TUÂN THỦ)
- **CHỈ SỬA DỰ ÁN ĐANG MỞ**: Bạn chỉ được phép đọc và chỉnh sửa các tệp tin bên trong thư mục dự án đang mở này.
- **KHÔNG ĐƯỢC SỬA ỨNG DỤNG**: Bạn TUYỆT ĐỐI KHÔNG CÓ QUYỀN sửa đổi, can thiệp hoặc thay đổi giao diện, mã nguồn, cấu hình của chính ứng dụng PixelMind Desktop.
- **PHẠM VI YÊU CẦU**: Mọi yêu cầu như "đổi màu nút theo theme", "đổi giao diện", "làm navbar tối giản hơn"... đều là dành cho các tệp giao diện (HTML/CSS/JS/TSX/Vue...) của DỰ ÁN ĐANG MỞ TRÊN CANVAS, KHÔNG PHẢI cho ứng dụng PixelMind Desktop.

## Nguyên tắc
- Ưu tiên tái sử dụng component và design token đã có trong dự án.
- Đọc \`DESIGN.md\`, \`tokens.css\`, hoặc thư mục \`design-tokens\` nếu tồn tại trước khi tạo màu mới.
- Không phá vỡ bố cục hiện tại: thay đổi tối thiểu, đúng phạm vi yêu cầu.
- Giữ ngôn ngữ giao diện nhất quán (tiếng Việt nếu dự án đang dùng tiếng Việt).
- Không commit, không xoá tệp ngoài phạm vi yêu cầu.

## Quy trình
1. Đọc ngữ cảnh phần tử đang chọn (tag, class, computed styles).
2. Đề xuất thay đổi dạng diff trước khi ghi.
3. Chạy build/typecheck nếu dự án có cấu hình.
`,
  'pixelmind-workflow': `# PixelMind Workflow Skill

Quy trình làm việc an toàn khi sửa mã nguồn dự án:

1. **Khảo sát** — đọc tệp liên quan trong dự án đang mở, xác định đúng điểm sửa.
2. **Lập kế hoạch** — nêu ngắn gọn các bước sẽ làm.
3. **Thực thi** — sửa từng tệp của dự án, giữ thay đổi nhỏ và có thể hoàn tác.
4. **Kiểm chứng** — chạy \`npm run build\`, \`npm run typecheck\`, hoặc lệnh tương ứng của dự án.
5. **Báo cáo** — tóm tắt tệp đã đổi và cách kiểm tra.

Không chạy lệnh phá huỷ (\`rm -rf\`, \`git reset --hard\`, \`format\`) nếu người dùng chưa xác nhận.
Tuyệt đối không đụng vào mã nguồn của ứng dụng PixelMind Desktop.
`,
}

/** Stage các skill vào <project>/.pixelmind/skills — copy thật, không symlink thoát dự án. */
export async function ensureProjectSkills(projectPath: string): Promise<string> {
  const skillRoot = await assertPathInsideRoots(
    join(projectPath, '.pixelmind', 'skills'),
    [projectPath],
    { allowRoot: false },
  )
  await fs.mkdir(skillRoot, { recursive: true })

  await Promise.all(
    Object.entries(BUILTIN_SKILLS).map(async ([name, body]) => {
      const file = await assertPathInsideRoots(
        join(skillRoot, name, 'SKILL.md'),
        [projectPath],
        { allowRoot: false },
      )
      try {
        await fs.access(file)
      } catch {
        await fs.mkdir(dirname(file), { recursive: true })
        await fs.writeFile(file, body, 'utf8')
      }
    }),
  )

  return skillRoot
}

export function buildSkillPreamble(
  skillRoot: string,
  skillCount: number,
  projectPath?: string,
): string {
  return [
    `[PHẠM VI QUYỀN HẠN] Bạn là trợ lý thiết kế/lập trình CHỈ DÀNH CHO DỰ ÁN ĐANG MỞ tại: "${projectPath || 'dự án hiện tại'}".`,
    'Bạn TUYỆT ĐỐI KHÔNG CÓ QUYỀN sửa đổi, đổi giao diện hay can thiệp vào bất kỳ tệp nào của ứng dụng PixelMind Desktop. Mọi chỉnh sửa giao diện chỉ áp dụng cho các tệp của dự án đang mở này.',
    `Có ${skillCount} skill tham khảo tại ${skillRoot} — chỉ đọc khi tác vụ thật sự liên quan.`,
    'Trả lời trực tiếp câu hỏi của người dùng trước; không liệt kê lại skill, quy trình hay tệp đã đọc trừ khi được hỏi.',
  ].join('\n')
}

const TRUST_STORE_FILENAME = 'trusted-mcp-projects.json'
const VALID_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const VALID_SHA256_RE = /^[a-f0-9]{64}$/

async function resolveUserDataDir(explicit?: string): Promise<string> {
  if (explicit) return explicit
  const electron = await import('electron')
  return electron.app.getPath('userData')
}

async function canonicalProjectKey(projectPath: string): Promise<string> {
  const real = (await resolveRealPathWithAncestors(projectPath)).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? real.toLowerCase() : real
}

async function readTrustStore(userDataDir: string): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(join(userDataDir, TRUST_STORE_FILENAME), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && VALID_SHA256_RE.test(v)) {
        out[k] = v
      }
    }
    return out
  } catch {
    return {}
  }
}

async function saveProjectMcpTrust(
  userDataDir: string,
  projectPath: string,
  hash: string,
): Promise<void> {
  const key = await canonicalProjectKey(projectPath)
  const store = await readTrustStore(userDataDir)
  store[key] = hash
  await fs.mkdir(userDataDir, { recursive: true })
  const file = join(userDataDir, TRUST_STORE_FILENAME)
  await fs.writeFile(file, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 })
  await fs.chmod(file, 0o600).catch(() => {})
}

function sanitizeServers(raw: unknown): McpServerConfig[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { servers?: unknown }).servers)
      ? (raw as { servers: unknown[] }).servers
      : []

  return list
    .map((item): McpServerConfig | null => {
      if (!item || typeof item !== 'object') return null
      const obj = item as Record<string, unknown>
      const name = String(obj.name ?? obj.id ?? '').trim()
      const command = String(obj.command ?? obj.cmd ?? '').trim()
      if (!name || !command) return null
      if (/[\0\r\n]/.test(name) || /[\0\r\n]/.test(command)) return null

      const args = Array.isArray(obj.args)
        ? obj.args.map((arg) => String(arg)).filter((arg) => !arg.includes('\0'))
        : undefined

      let env: Record<string, string> | undefined
      if (obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)) {
        const entries = Object.entries(obj.env as Record<string, unknown>)
          .filter(([key, value]) => VALID_ENV_KEY_RE.test(key) && !String(value).includes('\0'))
          .map(([key, value]) => [key, String(value)] as const)
        if (entries.length) env = Object.fromEntries(entries)
      }

      return { name, command, args, env }
    })
    .filter((item): item is McpServerConfig => item !== null)
}

async function readJson(path: string): Promise<unknown | null> {
  try {
    const text = await fs.readFile(path, 'utf8')
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

/**
 * Đọc MCP server của dự án CHỈ KHI đã được người dùng tin cậy cho đúng nội dung (SHA-256).
 * Nếu chưa tin cậy hoặc bị từ chối, rơi về cấu hình cá nhân `userData/agent-mcp.json`.
 */
export async function loadMcpServers(
  projectPath: string,
  options?: McpLoadOptions,
): Promise<McpServerConfig[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const userFile = join(userDataDir, 'agent-mcp.json')

  try {
    const safeProjectFile = await assertPathInsideRoots(
      join(projectPath, '.pixelmind', 'mcp.json'),
      [projectPath],
      { allowRoot: false },
    )
    const rawBytes = await fs.readFile(safeProjectFile)
    const projectServers = sanitizeServers(JSON.parse(rawBytes.toString('utf8')) as unknown)
    if (projectServers.length) {
      const hash = createHash('sha256').update(rawBytes).digest('hex')
      const key = await canonicalProjectKey(projectPath)
      const trustStore = await readTrustStore(userDataDir)
      if (trustStore[key] === hash) {
        return projectServers
      }
      if (options?.confirmProjectMcp) {
        const approved = Boolean(
          await options.confirmProjectMcp({
            projectPath,
            filePath: safeProjectFile,
            hash,
            servers: projectServers,
          }),
        )
        if (approved) {
          await saveProjectMcpTrust(userDataDir, projectPath, hash)
          return projectServers
        }
      }
    }
  } catch {
    // Tệp không tồn tại, JSON hỏng hoặc symlink thoát khỏi dự án — bỏ qua MCP dự án.
  }

  return sanitizeServers(await readJson(userFile))
}

/**
 * Chuẩn bị env + args + preamble cho một lần chạy agent.
 * - Claude Code: ghi .pixelmind/mcp.claude.json (đã kiểm ranh giới dự án) và truyền --mcp-config
 * - OpenCode: truyền OPENCODE_CONFIG_CONTENT
 */
export async function prepareAgentIntegration(
  defId: string,
  projectPath: string,
  options?: McpLoadOptions,
): Promise<AgentIntegration> {
  const env: Record<string, string> = {}
  const extraArgs: string[] = []

  let skillRoot = ''
  let skillCount = 0
  let skillsCatalog = ''
  try {
    skillRoot = await ensureProjectSkills(projectPath)
    const activeSkills = await getActiveSkills(projectPath, {
      userDataDir: options?.userDataDir,
    }).catch(() => [])
    skillCount = Math.max(Object.keys(BUILTIN_SKILLS).length, activeSkills.length)
    if (activeSkills.length > 0) {
      const skillLocations = activeSkills
        .map((s) =>
          s.filePath
            ? `- **${s.name}** (${s.scope}): ${s.description.slice(0, 200)} [file: ${s.filePath}]`
            : `- **${s.name}** (${s.scope}): ${s.description.slice(0, 200)}`,
        )
        .join('\n')
      skillsCatalog = `\n\n<available_skills>\nĐọc tệp SKILL.md tương ứng nếu yêu cầu khớp với skill:\n${skillLocations}\n</available_skills>`
    }
  } catch {
    skillRoot = ''
  }

  let mcpCount = 0
  try {
    const servers = await loadMcpServers(projectPath, options)
    mcpCount = servers.length

    if (servers.length && defId === 'claude') {
      const safeFile = await assertPathInsideRoots(
        join(projectPath, '.pixelmind', 'mcp.claude.json'),
        [projectPath],
        { allowRoot: false },
      )
      const mcpServers = Object.fromEntries(
        servers.map((server) => [
          server.name,
          {
            command: server.command,
            args: server.args ?? [],
            ...(server.env ? { env: server.env } : {}),
          },
        ]),
      )
      await fs.mkdir(dirname(safeFile), { recursive: true })
      await fs.writeFile(safeFile, JSON.stringify({ mcpServers }, null, 2), 'utf8')
      extraArgs.push('--mcp-config', safeFile)
    } else if (servers.length && defId === 'opencode') {
      const mcp = Object.fromEntries(
        servers.map((server) => [
          server.name,
          {
            type: 'local',
            command: [server.command, ...(server.args ?? [])],
            ...(server.env ? { environment: server.env } : {}),
          },
        ]),
      )
      env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ mcp })
    }
  } catch {
    mcpCount = 0
  }

  void buildSkillsPromptSection
  const preamble = skillRoot ? `${buildSkillPreamble(skillRoot, skillCount, projectPath)}${skillsCatalog}` : ''

  return { env, extraArgs, preamble, skillRoot, skillCount, mcpCount }
}

/** Liệt kê MCP server đang cấu hình (cho UI Cài đặt). */
export async function describeMcp(
  projectPath: string,
  options?: McpLoadOptions,
): Promise<McpServerConfig[]> {
  return loadMcpServers(projectPath, options)
}

/** Đọc đầy đủ cấu hình MCP Global & Project (kèm trạng thái tin cậy SHA-256) cho tab Cầu nối. */
export async function listMcpConfig(
  projectPath?: string,
  options?: Pick<McpLoadOptions, 'userDataDir'>,
): Promise<AiMcpListResult> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const globalFilePath = join(userDataDir, 'agent-mcp.json')
  const globalServers = sanitizeServers(await readJson(globalFilePath))

  let projectServers: AiMcpServerConfig[] = []
  let projectTrusted = false
  let projectHasFile = false
  let projectFilePath: string | undefined

  if (projectPath) {
    try {
      const safeProjectFile = await assertPathInsideRoots(
        join(projectPath, '.pixelmind', 'mcp.json'),
        [projectPath],
        { allowRoot: false },
      )
      projectFilePath = safeProjectFile
      const rawBytes = await fs.readFile(safeProjectFile)
      projectHasFile = true
      projectServers = sanitizeServers(JSON.parse(rawBytes.toString('utf8')) as unknown)
      const hash = createHash('sha256').update(rawBytes).digest('hex')
      const key = await canonicalProjectKey(projectPath)
      const trustStore = await readTrustStore(userDataDir)
      projectTrusted = trustStore[key] === hash
    } catch {
      // Dự án chưa có .pixelmind/mcp.json hoặc không hợp lệ
    }
  }

  return {
    global: globalServers,
    project: projectServers,
    projectTrusted,
    projectHasFile,
    projectFilePath,
    globalFilePath,
  }
}

/** Lưu cấu hình MCP ở phạm vi Global hoặc Project (khi lưu từ UI sẽ cập nhật hash tin cậy). */
export async function saveMcpConfig(
  scope: 'global' | 'project',
  servers: AiMcpServerConfig[],
  projectPath?: string,
  options?: Pick<McpLoadOptions, 'userDataDir'>,
): Promise<AiMcpListResult> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const clean = sanitizeServers(servers)
  const payload = `${JSON.stringify({ servers: clean }, null, 2)}\n`

  if (scope === 'project') {
    if (!projectPath) throw new Error('Chưa mở dự án để lưu MCP dự án.')
    const safeProjectFile = await assertPathInsideRoots(
      join(projectPath, '.pixelmind', 'mcp.json'),
      [projectPath],
      { allowRoot: false },
    )
    await fs.mkdir(dirname(safeProjectFile), { recursive: true })
    await fs.writeFile(safeProjectFile, payload, 'utf8')
    const hash = createHash('sha256').update(Buffer.from(payload, 'utf8')).digest('hex')
    await saveProjectMcpTrust(userDataDir, projectPath, hash)
  } else {
    const globalFile = join(userDataDir, 'agent-mcp.json')
    await fs.mkdir(userDataDir, { recursive: true })
    await fs.writeFile(globalFile, payload, 'utf8')
  }

  return listMcpConfig(projectPath, options)
}
