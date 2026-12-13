/* Hệ thống Skills chuẩn Antigravity (Progressive Disclosure):
   - Hỗ trợ 2 phạm vi quản lý trực tiếp: Dự án (<project>/.pixelmind/skills) & Toàn cục (userData/pixelmind-ai/skills).
   - Tự động phát hiện thêm workspace skills (<project>/.agents/skills, .agent/skills) và tuỳ chọn Antigravity global (~/.gemini/config/skills).
   - Thứ tự ưu tiên: Dự án > Toàn cục > Antigravity Global (external) > Có sẵn (builtin).
   - Lưu trạng thái bật/tắt theo từng skill ID trong userData/pixelmind-ai/skills-state.json. */

import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AiSkill, AiSkillSaveRequest, AiSkillScope } from '../../shared/ai.ts'
import { assertPathInsideRoots } from './ipcGuard.ts'

export interface SkillsOptions {
  /** Ghi đè thư mục userData (dùng trong unit test ngoài Electron). */
  userDataDir?: string
  /** Ghi đè thư mục home (dùng trong unit test). */
  homeDir?: string
  /** Có tự động quét ~/.gemini/config/skills của Antigravity hay không (mặc định false để prompt gọn nhẹ). */
  discoverExternal?: boolean
}

export const BUILTIN_SKILL_DEFS: Array<{ name: string; description: string; content: string }> = [
  {
    name: 'pixelmind-design',
    description:
      'Sử dụng khi thiết kế hoặc chỉnh sửa giao diện web (HTML/CSS/Razor/React/Vue), màu sắc, bố cục, hoặc làm việc với Design Tokens.',
    content: `# PixelMind Design Skill

Bạn đang hỗ trợ thiết kế giao diện cho dự án của người dùng đang được mở trong **PixelMind Desktop**.

## Nguyên tắc thiết kế
- Ưu tiên tái sử dụng component và design token đã có trong dự án (\`tokens.json\`, \`variables.css\`, Tailwind config).
- Không phá vỡ bố cục đang hoạt động: giữ thay đổi gọn, đúng trọng tâm yêu cầu.
- Đảm bảo tương phản màu chữ/nền dễ đọc (WCAG AA) và phản hồi tốt trên cả desktop lẫn mobile.
- Giữ ngôn ngữ giao diện nhất quán (tiếng Việt nếu dự án đang dùng tiếng Việt).
- Không can thiệp vào mã nguồn của chính ứng dụng PixelMind Desktop.

## Quy trình
1. Đọc ngữ cảnh phần tử đang chọn (tag, class, computed styles) và tệp mã nguồn liên quan bằng \`read_file\`.
2. Sửa trực tiếp bằng \`edit_file\` hoặc \`write_file\`.
3. Nếu dự án có build/typecheck, chạy \`run_build\` để kiểm chứng không phát sinh lỗi.`,
  },
  {
    name: 'pixelmind-workflow',
    description:
      'Sử dụng khi sửa nhiều tệp mã nguồn, tái cấu trúc tính năng hoặc khắc phục lỗi build để đảm bảo quy trình khảo sát → sửa gọn → kiểm chứng.',
    content: `# PixelMind Workflow Skill

Quy trình làm việc an toàn, chính xác khi chỉnh sửa mã nguồn dự án:

1. **Khảo sát trước khi sửa** — dùng \`list_dir\`, \`search_project\`, \`read_file\` để hiểu cấu trúc và tất cả điểm gọi liên quan.
2. **Sửa tận gốc, gọn gàng** — dùng \`edit_file\` với ngữ cảnh rõ ràng, giữ thay đổi tối thiểu và sạch sẽ.
3. **Kiểm chứng** — chạy \`run_build\` nếu dự án có script build hoặc \`.csproj\`/\`.sln\`.
4. **Báo cáo ngắn gọn** — liệt kê tệp đã sửa và kết quả kiểm chứng; người dùng luôn có thể Hoàn tác / Khôi phục từng tệp trong tab Audit.`,
  },
]

const VALID_SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const SCOPE_PRIORITY: Record<AiSkillScope, number> = {
  project: 4,
  global: 3,
  external: 2,
  builtin: 1,
}

async function resolveUserDataDir(explicit?: string): Promise<string> {
  if (explicit) return explicit
  const electron = await import('electron')
  return electron.app.getPath('userData')
}

export function normalizeSkillName(raw: string): string {
  const slug = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (!slug || !VALID_SKILL_NAME_RE.test(slug)) {
    throw new Error('Tên skill không hợp lệ. Chỉ dùng chữ thường, số và dấu gạch nối (vd: ui-review).')
  }
  return slug
}

/** Tách YAML frontmatter (name, description) và phần nội dung Markdown từ SKILL.md. */
export function parseSkillMarkdown(
  rawText: string,
  fallbackName: string,
): { name: string; description: string; content: string } {
  const text = (rawText || '').replace(/^\uFEFF/, '')
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)

  let name = fallbackName
  let description = ''
  let body = text

  if (fmMatch) {
    const fmBlock = fmMatch[1]
    body = text.slice(fmMatch[0].length).replace(/^\r?\n/, '')
    const lines = fmBlock.split(/\r?\n/)

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
      if (!kv) continue
      const key = kv[1].toLowerCase()
      let val = kv[2].trim()

      // Hỗ trợ chuỗi YAML nhiều dòng (>-, >, |-, |)
      if (val === '>-' || val === '>' || val === '|-' || val === '|' || val === '') {
        const blockLines: string[] = []
        let j = i + 1
        while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j].trim() === '')) {
          blockLines.push(lines[j].replace(/^\s{1,4}/, ''))
          j += 1
        }
        if (blockLines.length > 0) {
          val =
            val.startsWith('|')
              ? blockLines.join('\n').trim()
              : blockLines.map((l) => l.trim()).filter(Boolean).join(' ')
          i = j - 1
        }
      } else if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n')
      }

      if (key === 'name' && val) name = val.trim()
      if (key === 'description' && val) description = val.trim()
    }
  }

  if (!description) {
    const firstPara = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('---'))
    description = firstPara ? firstPara.slice(0, 200) : `Skill ${name}`
  }

  return {
    name: name.trim() || fallbackName,
    description: description.trim(),
    content: body.trim(),
  }
}

/** Tạo nội dung SKILL.md chuẩn YAML frontmatter (an toàn cho ký tự đặc biệt & nhiều dòng). */
export function formatSkillMarkdown(input: {
  name: string
  description: string
  content: string
}): string {
  const safeName = normalizeSkillName(input.name)
  const cleanDesc = (input.description || '').replace(/\r\n/g, '\n').trim() || `Skill ${safeName}`
  const descLines = cleanDesc.split('\n').map((l) => `  ${l.trim()}`).join('\n')
  const cleanBody = (input.content || '').replace(/\r\n/g, '\n').trim()
  return `---\nname: ${safeName}\ndescription: >-\n${descLines}\n---\n\n${cleanBody}\n`
}

interface SkillStateStore {
  disabledIds: string[]
}

async function readSkillState(userDataDir: string): Promise<Set<string>> {
  try {
    const raw = await fs.readFile(join(userDataDir, 'pixelmind-ai', 'skills-state.json'), 'utf8')
    const parsed = JSON.parse(raw) as Partial<SkillStateStore>
    if (Array.isArray(parsed.disabledIds)) {
      return new Set(parsed.disabledIds.filter((x): x is string => typeof x === 'string'))
    }
  } catch {}
  return new Set()
}

async function writeSkillState(userDataDir: string, disabled: Set<string>): Promise<void> {
  const dir = join(userDataDir, 'pixelmind-ai')
  await fs.mkdir(dir, { recursive: true })
  const file = join(dir, 'skills-state.json')
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify({ disabledIds: [...disabled].sort() }, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

export async function getGlobalSkillsDir(options?: SkillsOptions): Promise<string> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  return join(userDataDir, 'pixelmind-ai', 'skills')
}

export async function getProjectSkillsDir(projectPath: string): Promise<string> {
  return assertPathInsideRoots(join(projectPath, '.pixelmind', 'skills'), [projectPath], {
    allowRoot: false,
  })
}

async function scanSkillsRoot(
  rootDir: string,
  scope: AiSkillScope,
  sourceLabel: string,
  editable: boolean,
  disabled: Set<string>,
  boundaryRoot?: string,
): Promise<AiSkill[]> {
  const results: AiSkill[] = []
  let entries: import('node:fs').Dirent[]
  try {
    if (boundaryRoot) {
      await assertPathInsideRoots(rootDir, [boundaryRoot], { allowRoot: false })
    }
    entries = await fs.readdir(rootDir, { withFileTypes: true })
  } catch {
    return results
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const skillDir = join(rootDir, entry.name)
    const skillFile = join(skillDir, 'SKILL.md')
    try {
      if (boundaryRoot) {
        await assertPathInsideRoots(skillFile, [boundaryRoot], { allowRoot: false })
      }
      const [raw, stat] = await Promise.all([
        fs.readFile(skillFile, 'utf8'),
        fs.stat(skillFile),
      ])
      const parsed = parseSkillMarkdown(raw, entry.name)
      const normalized = VALID_SKILL_NAME_RE.test(parsed.name.toLowerCase())
        ? parsed.name.toLowerCase()
        : entry.name.toLowerCase()
      const id = `${scope}:${normalized}`
      results.push({
        id,
        name: normalized,
        description: parsed.description,
        content: parsed.content,
        scope,
        filePath: skillFile,
        enabled: !disabled.has(id),
        editable,
        sourceLabel,
        updatedAt: stat.mtimeMs,
      })
    } catch {
      // Bỏ qua thư mục không có SKILL.md hoặc symlink thoát khỏi ranh giới dự án.
    }
  }

  return results
}

/** Liệt kê toàn bộ Skills (Dự án, Toàn cục, Antigravity Global, Có sẵn) kèm cờ overriddenBy. */
export async function listSkills(
  projectPath?: string,
  options?: SkillsOptions,
): Promise<AiSkill[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const disabled = await readSkillState(userDataDir)
  const discoverExternal = options?.discoverExternal === true

  const collected: AiSkill[] = []

  // 1. Project skills: .pixelmind/skills (chính, sửa được), .agents/skills & .agent/skills (tự phát hiện)
  if (projectPath) {
    const projectPrimary = await scanSkillsRoot(
      join(projectPath, '.pixelmind', 'skills'),
      'project',
      '.pixelmind/skills',
      true,
      disabled,
      projectPath,
    )
    const seenProjectNames = new Set(projectPrimary.map((s) => s.name))
    collected.push(...projectPrimary)

    for (const altDir of ['.agents', '.agent']) {
      const altSkills = await scanSkillsRoot(
        join(projectPath, altDir, 'skills'),
        'project',
        `${altDir}/skills`,
        false,
        disabled,
        projectPath,
      )
      for (const s of altSkills) {
        if (!seenProjectNames.has(s.name)) {
          seenProjectNames.add(s.name)
          collected.push(s)
        }
      }
    }
  }

  // 2. Global PixelMind skills (userData/pixelmind-ai/skills — sửa/xoá được)
  const globalDir = join(userDataDir, 'pixelmind-ai', 'skills')
  const globalSkills = await scanSkillsRoot(globalDir, 'global', 'Toàn cục (PixelMind)', true, disabled)
  collected.push(...globalSkills)

  // 3. Antigravity Global skills (~/.gemini/config/skills — chỉ đọc, bật/tắt được)
  if (discoverExternal) {
    const home = options?.homeDir || homedir()
    const agySkillsDir = join(home, '.gemini', 'config', 'skills')
    const externalSkills = await scanSkillsRoot(
      agySkillsDir,
      'external',
      'Antigravity (~/.gemini)',
      false,
      disabled,
    )
    collected.push(...externalSkills)
  }

  // 4. Built-in PixelMind skills
  for (const def of BUILTIN_SKILL_DEFS) {
    const id = `builtin:${def.name}`
    collected.push({
      id,
      name: def.name,
      description: def.description,
      content: def.content,
      scope: 'builtin',
      filePath: '',
      enabled: !disabled.has(id),
      editable: false,
      sourceLabel: 'Có sẵn (PixelMind)',
    })
  }

  // Tính ưu tiên ghi đè (chỉ các skill đang enabled mới ghi đè skill ưu tiên thấp hơn cùng tên)
  const highestEnabledByName = new Map<string, AiSkillScope>()
  for (const skill of collected) {
    if (!skill.enabled) continue
    const prev = highestEnabledByName.get(skill.name)
    if (!prev || SCOPE_PRIORITY[skill.scope] > SCOPE_PRIORITY[prev]) {
      highestEnabledByName.set(skill.name, skill.scope)
    }
  }

  return collected
    .map((skill) => {
      const winner = highestEnabledByName.get(skill.name)
      const overriddenBy =
        winner && winner !== skill.scope && SCOPE_PRIORITY[winner] > SCOPE_PRIORITY[skill.scope]
          ? winner
          : undefined
      return { ...skill, overriddenBy }
    })
    .sort((a, b) => {
      const prioDiff = SCOPE_PRIORITY[b.scope] - SCOPE_PRIORITY[a.scope]
      if (prioDiff !== 0) return prioDiff
      return a.name.localeCompare(b.name)
    })
}

/** Trả về danh sách skill đang hoạt động (đã loại trùng theo thứ tự ưu tiên cao nhất). */
export async function getActiveSkills(
  projectPath?: string,
  options?: SkillsOptions,
): Promise<AiSkill[]> {
  const all = await listSkills(projectPath, options)
  const byName = new Map<string, AiSkill>()
  for (const skill of all) {
    if (!skill.enabled) continue
    const existing = byName.get(skill.name)
    if (!existing || SCOPE_PRIORITY[skill.scope] > SCOPE_PRIORITY[existing.scope]) {
      byName.set(skill.name, skill)
    }
  }
  return [...byName.values()]
}

/** Đọc nội dung đầy đủ của một skill đang bật theo tên (dùng cho tool read_skill và @skill). */
export async function readActiveSkill(
  name: string,
  projectPath?: string,
  options?: SkillsOptions,
): Promise<AiSkill | null> {
  const target = (name || '').trim().toLowerCase().replace(/^[@/]+/, '')
  if (!target) return null
  const active = await getActiveSkills(projectPath, options)
  return active.find((s) => s.name === target) ?? null
}

/** Lưu (tạo mới hoặc cập nhật) một skill ở phạm vi Project hoặc Global. */
export async function saveSkill(
  request: AiSkillSaveRequest,
  options?: SkillsOptions,
): Promise<AiSkill[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const cleanName = normalizeSkillName(request.name)
  const markdown = formatSkillMarkdown({
    name: cleanName,
    description: request.description,
    content: request.content,
  })

  let targetRoot: string
  let boundaryRoot: string | undefined
  if (request.scope === 'project') {
    if (!request.projectPath) throw new Error('Chưa mở dự án để lưu Project Skill.')
    targetRoot = await getProjectSkillsDir(request.projectPath)
    boundaryRoot = request.projectPath
  } else {
    targetRoot = await getGlobalSkillsDir(options)
  }

  const targetFile = join(targetRoot, cleanName, 'SKILL.md')
  if (boundaryRoot) {
    await assertPathInsideRoots(targetFile, [boundaryRoot], { allowRoot: false })
  }

  await fs.mkdir(dirname(targetFile), { recursive: true })
  await fs.writeFile(targetFile, markdown, 'utf8')

  // Nếu đổi tên skill cũ → xoá thư mục cũ an toàn
  if (request.originalName) {
    const oldSlug = normalizeSkillName(request.originalName)
    if (oldSlug !== cleanName) {
      const oldDir = join(targetRoot, oldSlug)
      if (boundaryRoot) {
        await assertPathInsideRoots(oldDir, [boundaryRoot], { allowRoot: false })
      }
      await fs.rm(oldDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  // Cập nhật trạng thái bật/tắt nếu có yêu cầu
  if (typeof request.enabled === 'boolean') {
    const disabled = await readSkillState(userDataDir)
    const id = `${request.scope}:${cleanName}`
    if (request.enabled) disabled.delete(id)
    else disabled.add(id)
    await writeSkillState(userDataDir, disabled)
  }

  return listSkills(request.projectPath, options)
}

/** Bật hoặc tắt một skill bất kỳ (dự án, toàn cục, external, builtin). */
export async function toggleSkill(
  id: string,
  enabled: boolean,
  projectPath?: string,
  options?: SkillsOptions,
): Promise<AiSkill[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const disabled = await readSkillState(userDataDir)
  if (enabled) disabled.delete(id)
  else disabled.add(id)
  await writeSkillState(userDataDir, disabled)
  return listSkills(projectPath, options)
}

/** Xoá một skill thuộc phạm vi Project hoặc Global. */
export async function removeSkill(
  scope: 'project' | 'global',
  name: string,
  projectPath?: string,
  options?: SkillsOptions,
): Promise<AiSkill[]> {
  const userDataDir = await resolveUserDataDir(options?.userDataDir)
  const cleanName = normalizeSkillName(name)

  let dirToRemove: string
  if (scope === 'project') {
    if (!projectPath) throw new Error('Chưa mở dự án để xoá Project Skill.')
    const root = await getProjectSkillsDir(projectPath)
    dirToRemove = await assertPathInsideRoots(join(root, cleanName), [projectPath], {
      allowRoot: false,
    })
  } else {
    const root = await getGlobalSkillsDir(options)
    dirToRemove = await assertPathInsideRoots(join(root, cleanName), [root], {
      allowRoot: false,
    })
  }

  await fs.rm(dirToRemove, { recursive: true, force: true })

  const disabled = await readSkillState(userDataDir)
  disabled.delete(`${scope}:${cleanName}`)
  await writeSkillState(userDataDir, disabled)

  return listSkills(projectPath, options)
}

/** Tạo khối <available_skills> chuẩn Progressive Disclosure cho System Prompt. */
export function buildSkillsPromptSection(activeSkills: AiSkill[]): string {
  if (!activeSkills.length) return ''
  const lines = activeSkills.map(
    (s) => `- **${s.name}** (${s.scope}): ${s.description.replace(/\s+/g, ' ').slice(0, 260)}`,
  )
  return [
    '<available_skills>',
    'Khi yêu cầu của người dùng phù hợp với một skill bên dưới, hãy gọi tool `read_skill({ name: "<tên-skill>" })` để đọc toàn bộ quy trình rồi tuân thủ nghiêm ngặt:',
    ...lines,
    '</available_skills>',
  ].join('\n')
}

/** Trích xuất các tên skill được gọi tường minh bằng @skill-name hoặc từ danh sách activeSkills. */
export function extractMentionedSkillNames(
  userText: string,
  explicitNames: string[] | undefined,
  activeSkills: AiSkill[],
): string[] {
  const validSet = new Set(activeSkills.map((s) => s.name))
  const found = new Set<string>()
  for (const name of explicitNames ?? []) {
    const clean = name.trim().toLowerCase().replace(/^[@/]+/, '')
    if (validSet.has(clean)) found.add(clean)
  }
  const re = /(?:^|[\s(])[@/]([a-z0-9][a-z0-9-]{0,63})\b/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(userText || '')) !== null) {
    const candidate = match[1].toLowerCase()
    if (validSet.has(candidate)) found.add(candidate)
  }
  return [...found]
}
