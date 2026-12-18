export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

export const formatTime = (timestamp: number | null): string => {
  if (!timestamp) return 'Chưa mở lần nào'
  const diff = Date.now() - timestamp
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return 'Vừa xong'
  if (diff < hour) return `${Math.floor(diff / minute)} phút trước`
  if (diff < day) return `${Math.floor(diff / hour)} giờ trước`
  if (diff < 7 * day) return `${Math.floor(diff / day)} ngày trước`
  return new Date(timestamp).toLocaleDateString('vi-VN')
}

/** Thời gian tương đối dùng cho commit/checkpoint. `timestamp` tính bằng ms. */
export const formatRelativeTime = (timestamp: number): string => {
  if (!timestamp) return '—'
  const diff = Date.now() - timestamp
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return 'Vừa xong'
  if (diff < hour) return `${Math.floor(diff / minute)} phút trước`
  if (diff < day) return `${Math.floor(diff / hour)} giờ trước`
  if (diff < 7 * day) return `${Math.floor(diff / day)} ngày trước`
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} tuần trước`
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))} tháng trước`
  return `${Math.floor(diff / (365 * day))} năm trước`
}

export const shortPath = (path: string, home?: string): string => {
  if (!home) return path
  const homeTrimmed = home.replace(/[\\/]+$/, '')
  if (!homeTrimmed) return path
  const pathSlash = path.replace(/\\/g, '/')
  const homeSlash = homeTrimmed.replace(/\\/g, '/')
  const isWindows = /^[a-z]:(?:\/|$)/i.test(homeSlash) || home.includes('\\')
  const normalized = isWindows ? pathSlash.toLowerCase() : pathSlash
  const homeNormalized = isWindows ? homeSlash.toLowerCase() : homeSlash
  if (normalized === homeNormalized || normalized.startsWith(`${homeNormalized}/`)) {
    return `~${path.slice(homeTrimmed.length)}`
  }
  return path
}

export const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

export const dirName = (path: string): string => {
  const parts = path.split(/[\\/]/)
  parts.pop()
  return parts.join(path.includes('/') ? '/' : '\\')
}

export const baseName = (path: string): string => {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

export const languageOf = (ext: string): string => {
  const key = ext.toLowerCase().replace(/^\./, '')
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript React',
    mts: 'TypeScript',
    cts: 'TypeScript',
    js: 'JavaScript',
    jsx: 'JavaScript React',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    json: 'JSON',
    jsonc: 'JSONC',
    css: 'CSS',
    scss: 'SCSS',
    sass: 'Sass',
    less: 'Less',
    html: 'HTML',
    htm: 'HTML',
    md: 'Markdown',
    markdown: 'Markdown',
    yml: 'YAML',
    yaml: 'YAML',
    svg: 'SVG',
    vue: 'Vue',
    svelte: 'Svelte',
    astro: 'Astro',
    php: 'PHP',
    rb: 'Ruby',
    py: 'Python',
    dart: 'Dart',
    go: 'Go',
    rs: 'Rust',
    java: 'Java',
    kt: 'Kotlin',
    c: 'C',
    cpp: 'C++',
    h: 'C/C++ Header',
    hpp: 'C++ Header',
    cs: 'C#',
    cshtml: 'Razor (ASP.NET)',
    razor: 'Razor Component',
    sln: 'Visual Studio Solution',
    csproj: 'C# Project',
    fsproj: 'F# Project',
    vbproj: 'VB.NET Project',
    dockerfile: 'Dockerfile',
    xml: 'XML',
    config: 'XML Configuration',
    props: 'MSBuild Props',
    targets: 'MSBuild Targets',
    toml: 'TOML',
    ini: 'INI',
    env: 'Environment',
    sql: 'SQL',
    sh: 'Shell',
    bash: 'Bash',
    zsh: 'Zsh',
    ps1: 'PowerShell',
    bat: 'Batch',
    cmd: 'Batch',
    graphql: 'GraphQL',
    gql: 'GraphQL',
    prisma: 'Prisma',
    gitignore: 'Git Ignore',
    editorconfig: 'EditorConfig',
    lock: 'Lockfile',
    txt: 'Văn bản',
  }
  return map[key] ?? (key ? key.toUpperCase() : 'Tệp')
}

export const kindOfScript = (name: string): 'dev' | 'build' | 'start' | 'test' | 'other' => {
  if (/^(dev|serve|develop|start:dev)$/i.test(name)) return 'dev'
  if (/^(build|compile)$/i.test(name)) return 'build'
  if (/^start$/i.test(name)) return 'start'
  if (/test/i.test(name)) return 'test'
  return 'other'
}

export const scriptLabel = (kind: string): string => {
  switch (kind) {
    case 'dev':
      return 'Phát triển'
    case 'build':
      return 'Đóng gói'
    case 'start':
      return 'Khởi động'
    case 'test':
      return 'Kiểm thử'
    default:
      return 'Khác'
  }
}

export const createId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
