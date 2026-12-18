import { promises as fs } from 'node:fs'
import { join } from 'node:path'

export type SourceFlavor = 'jsx' | 'html' | 'vue' | 'svelte' | 'cshtml' | 'blazor'

export type AspNavTarget =
  | { kind: 'mvc'; area: string; controller: string; action: string; id?: string }
  | { kind: 'razor-page'; area?: string; page: string }
  | { kind: 'href'; href: string }

interface AttrMatch {
  fullStart: number
  fullEnd: number
  value: string
}

const SKIP_SUBDIRS = new Set([
  'node_modules',
  '.git',
  'bin',
  'obj',
  '.vs',
  '.vscode',
  'dist',
  'build',
  'out',
  'wwwroot',
  '.pixelmind',
])

export function routeCore(route: string): string {
  const clean = (route || '').split(/[?#]/)[0].trim()
  if (!clean) return '/'
  const withSlash = clean.startsWith('/') ? clean : `/${clean}`
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : '/'
}

export function detectFlavor(fullPath: string): SourceFlavor {
  const lower = fullPath.toLowerCase()
  if (lower.endsWith('.cshtml')) return 'cshtml'
  if (lower.endsWith('.razor')) return 'blazor'
  if (lower.endsWith('.vue')) return 'vue'
  if (lower.endsWith('.svelte')) return 'svelte'
  if (lower.endsWith('.tsx') || lower.endsWith('.jsx') || lower.endsWith('.ts') || lower.endsWith('.js')) return 'jsx'
  return 'html'
}

export function findStaticAttr(attrs: string, name: string): AttrMatch | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i')
  const m = re.exec(attrs)
  if (!m) return null
  return { fullStart: m.index, fullEnd: m.index + m[0].length, value: m[2] }
}

export function findBracedAttr(attrs: string, name: string): AttrMatch | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*\\{`, 'i')
  const m = re.exec(attrs)
  if (!m) return null
  let i = m.index + m[0].length
  let depth = 1
  let quote: string | null = null
  while (i < attrs.length) {
    const ch = attrs[i]
    if (quote) {
      if (ch === quote && attrs[i - 1] !== '\\') quote = null
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return {
          fullStart: m.index,
          fullEnd: i + 1,
          value: attrs.slice(m.index + m[0].length, i),
        }
      }
    }
    i++
  }
  return null
}

export function setStaticAttr(attrs: string, name: string, value: string): string | null {
  const found = findStaticAttr(attrs, name)
  if (!found) return null
  return `${attrs.slice(0, found.fullStart)}${name}="${value}"${attrs.slice(found.fullEnd)}`
}

export function upsertStaticAttr(attrs: string, name: string, value: string): string {
  const updated = setStaticAttr(attrs, name, value)
  if (updated !== null) return updated
  return `${attrs.trimEnd()} ${name}="${value}"`
}

export function removeStaticAttr(attrs: string, name: string): string {
  const found = findStaticAttr(attrs, name)
  if (!found) return attrs
  return attrs.slice(0, found.fullStart) + attrs.slice(found.fullEnd)
}

function hasAspNavigation(attrs: string): boolean {
  return /\basp-(action|controller|area|page|page-handler|route-[\w-]+)\s*=/i.test(attrs)
}

function stripAspNavAttrs(attrs: string): string {
  let result = attrs
  result = removeStaticAttr(result, 'asp-action')
  result = removeStaticAttr(result, 'asp-controller')
  result = removeStaticAttr(result, 'asp-area')
  result = removeStaticAttr(result, 'asp-page')
  result = removeStaticAttr(result, 'asp-page-handler')
  result = result.replace(/\s*asp-route-[\w-]+\s*=\s*(["'])[\s\S]*?\1/gi, '')
  return result.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')
}

async function readDirSafe(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

async function findEntryCI(
  dir: string,
  wantedName: string,
  kind?: 'dir' | 'file'
): Promise<string | null> {
  const target = wantedName.toLowerCase()
  const entries = await readDirSafe(dir)
  for (const entry of entries) {
    if (entry.name.toLowerCase() !== target) continue
    if (kind === 'dir' && !entry.isDirectory()) continue
    if (kind === 'file' && !entry.isFile()) continue
    return entry.name
  }
  return null
}

async function collectAspNetRoots(projectPath: string): Promise<{
  controllersDirs: string[]
  viewsDirs: string[]
  pagesDirs: string[]
  areasDirs: string[]
}> {
  const candidates = [projectPath]
  const topEntries = await readDirSafe(projectPath)
  for (const entry of topEntries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_SUBDIRS.has(entry.name.toLowerCase())) continue
    candidates.push(join(projectPath, entry.name))
  }

  const controllersDirs: string[] = []
  const viewsDirs: string[] = []
  const pagesDirs: string[] = []
  const areasDirs: string[] = []

  for (const base of candidates) {
    const entries = await readDirSafe(base)
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const lower = entry.name.toLowerCase()
      if (lower === 'controllers') controllersDirs.push(join(base, entry.name))
      else if (lower === 'views') viewsDirs.push(join(base, entry.name))
      else if (lower === 'pages') pagesDirs.push(join(base, entry.name))
      else if (lower === 'areas') areasDirs.push(join(base, entry.name))
    }
  }

  return { controllersDirs, viewsDirs, pagesDirs, areasDirs }
}

async function findControllerName(controllersDirs: string[], segment: string): Promise<string | null> {
  const wanted = `${segment}controller.cs`.toLowerCase()
  for (const dir of controllersDirs) {
    const entries = await readDirSafe(dir)
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === wanted) {
        return entry.name.slice(0, -'Controller.cs'.length)
      }
    }
  }
  return null
}

async function findViewControllerDir(viewsDirs: string[], segment: string): Promise<string | null> {
  for (const dir of viewsDirs) {
    const found = await findEntryCI(dir, segment, 'dir')
    if (found) return found
  }
  return null
}

async function findViewActionName(
  viewsDirs: string[],
  controllerName: string,
  actionSegment: string
): Promise<string | null> {
  const wanted = `${actionSegment}.cshtml`.toLowerCase()
  for (const dir of viewsDirs) {
    const ctrlDir = await findEntryCI(dir, controllerName, 'dir')
    if (!ctrlDir) continue
    const entries = await readDirSafe(join(dir, ctrlDir))
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === wanted) {
        return entry.name.slice(0, -'.cshtml'.length)
      }
    }
  }
  return null
}

async function findHomeControllerAction(controllersDirs: string[], actionSegment: string): Promise<string | null> {
  const escaped = actionSegment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const methodRe = new RegExp(
    `\\bpublic\\s+(?:async\\s+)?(?:Task<)?(?:I?ActionResult|ViewResult|ContentResult|Redirect\\w*Result)>?\\s+(${escaped})\\s*\\(`,
    'i'
  )
  const attrRouteRe = new RegExp(`\\[(?:HttpGet|Route)\\s*\\(\\s*"/?${escaped}"\\s*\\)\\]`, 'i')
  for (const dir of controllersDirs) {
    const homeFile = await findEntryCI(dir, 'HomeController.cs', 'file')
    if (!homeFile) continue
    try {
      const code = await fs.readFile(join(dir, homeFile), 'utf8')
      const m = methodRe.exec(code)
      if (m) return m[1]
      if (attrRouteRe.test(code)) return actionSegment
    } catch {}
  }
  return null
}

async function findRazorPagePath(pagesDirs: string[], segments: string[]): Promise<string | null> {
  if (segments.length === 0) {
    for (const dir of pagesDirs) {
      const idx = await findEntryCI(dir, 'Index.cshtml', 'file')
      if (idx) return '/Index'
    }
    return null
  }
  for (const base of pagesDirs) {
    let cur = base
    const resolved: string[] = []
    let matchedAllDirs = true
    for (let i = 0; i < segments.length - 1; i++) {
      const sub = await findEntryCI(cur, segments[i], 'dir')
      if (!sub) {
        matchedAllDirs = false
        break
      }
      resolved.push(sub)
      cur = join(cur, sub)
    }
    if (!matchedAllDirs) continue
    const last = segments[segments.length - 1]
    const directFile = await findEntryCI(cur, `${last}.cshtml`, 'file')
    if (directFile) {
      resolved.push(directFile.slice(0, -'.cshtml'.length))
      return `/${resolved.join('/')}`
    }
    const subDir = await findEntryCI(cur, last, 'dir')
    if (subDir) {
      const indexFile = await findEntryCI(join(cur, subDir), 'Index.cshtml', 'file')
      if (indexFile) {
        resolved.push(subDir)
        return `/${resolved.join('/')}`
      }
    }
  }
  return null
}

/**
 * Phân giải route đích sang mục tiêu điều hướng ASP.NET Core (MVC Controller/Action, Area hoặc Razor Page)
 * dựa trên cấu trúc thư mục thật (`Controllers/`, `Views/`, `Pages/`, `Areas/`) thay vì đoán cứng `Home`.
 */
export async function resolveAspNavTarget(projectPath: string | null | undefined, route: string): Promise<AspNavTarget> {
  const trimmed = (route || '').trim()
  if (/[?#]/.test(trimmed) || /\.html?$/i.test(routeCore(trimmed))) {
    return { kind: 'href', href: trimmed || '/' }
  }

  const parts = routeCore(trimmed).split('/').filter(Boolean)
  const roots = projectPath
    ? await collectAspNetRoots(projectPath)
    : { controllersDirs: [], viewsDirs: [], pagesDirs: [], areasDirs: [] }
  const hasMvc = roots.viewsDirs.length > 0 || roots.controllersDirs.length > 0
  const hasRazorPages = roots.pagesDirs.length > 0

  if (parts.length === 0) {
    if (!hasMvc && hasRazorPages) return { kind: 'razor-page', page: '/Index' }
    return { kind: 'mvc', area: '', controller: 'Home', action: 'Index' }
  }

  // 1. Kiểm tra Areas/<Area>/Views/<Controller>/<Action> hoặc Areas/<Area>/Pages/<SubPath>
  if (parts.length >= 2 && roots.areasDirs.length > 0) {
    for (const areasDir of roots.areasDirs) {
      const areaDir = await findEntryCI(areasDir, parts[0], 'dir')
      if (!areaDir) continue
      const areaPath = join(areasDir, areaDir)
      const areaViews = await findEntryCI(areaPath, 'Views', 'dir')
      if (areaViews) {
        const ctrlDir = await findEntryCI(join(areaPath, areaViews), parts[1], 'dir')
        if (ctrlDir) {
          const actionSeg = parts[2] || 'Index'
          const actionView = await findViewActionName([join(areaPath, areaViews)], ctrlDir, actionSeg)
          return {
            kind: 'mvc',
            area: areaDir,
            controller: ctrlDir,
            action: actionView || actionSeg,
            id: parts[3],
          }
        }
      }
      const areaPages = await findEntryCI(areaPath, 'Pages', 'dir')
      if (areaPages) {
        const page = await findRazorPagePath([join(areaPath, areaPages)], parts.slice(1))
        if (page) return { kind: 'razor-page', area: areaDir, page }
      }
    }
  }

  // 2. Route 1 phân đoạn: /Home, /Tets, /Product, /Privacy, /About
  if (parts.length === 1) {
    const single = parts[0]
    if (single.toLowerCase() === 'home') {
      if (!hasMvc && hasRazorPages) {
        const rp = await findRazorPagePath(roots.pagesDirs, parts)
        return { kind: 'razor-page', page: rp || `/${single}` }
      }
      return { kind: 'mvc', area: '', controller: 'Home', action: 'Index' }
    }

    // Ưu tiên 1: Controller riêng hoặc thư mục Views/<Name>/ (chuẩn ASP.NET Core MVC {controller=Home}/{action=Index})
    const matchedCtrl =
      (await findControllerName(roots.controllersDirs, single)) ||
      (await findViewControllerDir(roots.viewsDirs, single))
    if (matchedCtrl) {
      return { kind: 'mvc', area: '', controller: matchedCtrl, action: 'Index' }
    }

    // Ưu tiên 2: Action thuộc HomeController (Views/Home/<Name>.cshtml hoặc method trong HomeController.cs)
    const homeAction =
      (await findViewActionName(roots.viewsDirs, 'Home', single)) ||
      (await findHomeControllerAction(roots.controllersDirs, single))
    if (homeAction) {
      return { kind: 'mvc', area: '', controller: 'Home', action: homeAction }
    }

    // Ưu tiên 3: Razor Pages (Pages/<Name>.cshtml hoặc Pages/<Name>/Index.cshtml)
    if (hasRazorPages) {
      const rp = await findRazorPagePath(roots.pagesDirs, parts)
      if (rp || !hasMvc) {
        return { kind: 'razor-page', page: rp || `/${single}` }
      }
    }

    // Mặc định chuẩn route ASP.NET MVC "{controller=Home}/{action=Index}/{id?}"
    return { kind: 'mvc', area: '', controller: single, action: 'Index' }
  }

  // 3. Route >= 2 phân đoạn: /Product/Create, /Product/Edit/5, /Admin/Users
  if (!hasMvc && hasRazorPages) {
    const rp = await findRazorPagePath(roots.pagesDirs, parts)
    return { kind: 'razor-page', page: rp || `/${parts.join('/')}` }
  }

  const matchedCtrl =
    (await findControllerName(roots.controllersDirs, parts[0])) ||
    (await findViewControllerDir(roots.viewsDirs, parts[0]))
  if (!matchedCtrl && hasRazorPages) {
    const rp = await findRazorPagePath(roots.pagesDirs, parts)
    if (rp) return { kind: 'razor-page', page: rp }
  }

  const controller = matchedCtrl || parts[0]
  const matchedAction = await findViewActionName(roots.viewsDirs, controller, parts[1])
  return {
    kind: 'mvc',
    area: '',
    controller,
    action: matchedAction || parts[1],
    id: parts[2],
  }
}

/** Ghi đè điều hướng ASP.NET Tag Helper trên thẻ `<a>` trong tệp `.cshtml`. */
export function setAspNavigation(attrs: string, target: AspNavTarget): string {
  let result = stripAspNavAttrs(attrs)
  result = removeStaticAttr(result, 'href')
  result = result.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')

  if (target.kind === 'href') {
    return upsertStaticAttr(result, 'href', target.href)
  }
  if (target.kind === 'razor-page') {
    if (target.area) result = upsertStaticAttr(result, 'asp-area', target.area)
    result = upsertStaticAttr(result, 'asp-page', target.page)
    return result
  }

  result = upsertStaticAttr(result, 'asp-area', target.area)
  result = upsertStaticAttr(result, 'asp-controller', target.controller)
  result = upsertStaticAttr(result, 'asp-action', target.action)
  if (target.id) result = upsertStaticAttr(result, 'asp-route-id', target.id)
  return result
}

/** Xoá điều hướng ASP.NET nếu đang trỏ tới route cần ngắt (khớp cả dạng Controller/Index lẫn Home/<Action> cũ). */
export function removeAspNavigation(
  attrs: string,
  route: string,
  tagName: string,
  resolved?: AspNavTarget
): string {
  const isAnchor = tagName.toLowerCase() === 'a'
  const routeParts = routeCore(route).toLowerCase().split('/').filter(Boolean)

  const aspPage = findStaticAttr(attrs, 'asp-page')
  if (aspPage) {
    const curPage = routeCore(aspPage.value).toLowerCase()
    const wantedPage =
      resolved?.kind === 'razor-page' ? routeCore(resolved.page).toLowerCase() : routeCore(route).toLowerCase()
    if (curPage === wantedPage || curPage === routeCore(route).toLowerCase()) {
      let result = stripAspNavAttrs(attrs)
      if (isAnchor) {
        const href = findStaticAttr(result, 'href')
        result = href ? (setStaticAttr(result, 'href', '#') ?? result) : `${result.trimEnd()} href="#"`
      }
      return result
    }
  }

  const aspAction = findStaticAttr(attrs, 'asp-action')
  const aspController = findStaticAttr(attrs, 'asp-controller')
  if (!aspAction && !aspController) return attrs

  const curAction = (aspAction?.value || 'index').trim().toLowerCase()
  const curController = (aspController?.value || '').trim().toLowerCase()

  const candidates: Array<{ controller: string; action: string }> = []
  if (resolved?.kind === 'mvc') {
    candidates.push({
      controller: resolved.controller.toLowerCase(),
      action: resolved.action.toLowerCase(),
    })
  }
  if (routeParts.length === 0) {
    candidates.push({ controller: 'home', action: 'index' })
  } else if (routeParts.length === 1) {
    candidates.push({ controller: routeParts[0], action: 'index' })
    candidates.push({ controller: 'home', action: routeParts[0] })
  } else {
    candidates.push({ controller: routeParts[0], action: routeParts[1] })
    if (routeParts.length >= 3) {
      candidates.push({ controller: routeParts[1], action: routeParts[2] })
    }
  }

  const matched = candidates.some((cand) => {
    if (curAction !== cand.action) return false
    if (!curController) return cand.controller === 'home' || routeParts.length === 1
    return curController === cand.controller
  })
  if (!matched) return attrs

  let result = stripAspNavAttrs(attrs)
  if (isAnchor) {
    const href = findStaticAttr(result, 'href')
    if (href) result = setStaticAttr(result, 'href', '#') ?? result
    else result = `${result.trimEnd()} href="#"`
  }
  return result
}

function handlerPointsTo(handler: string, route: string): boolean {
  const core = routeCore(route).toLowerCase()
  const lower = handler.toLowerCase()
  if (core === '/') return lower.includes("'/'") || lower.includes('"/"')
  const last = core.split('/').filter(Boolean).pop() || ''
  return lower.includes(core) || (last.length >= 2 && lower.includes(last))
}

function handlerHasNavigation(handler: string): boolean {
  return /navigate\s*\(|history\.(push|replace)\s*\(|location\.(href|assign|replace)|router\.(push|replace)|routerLink/i.test(
    handler
  )
}

function replaceRouteInHandler(handler: string, route: string): string | null {
  const re = /(["'`])(\/[^"'`]*|#[^"'`]*)\1/
  if (!re.test(handler)) return null
  return handler.replace(re, (_m, quote: string) => `${quote}${route}${quote}`)
}

export function addNavigation(
  attrs: string,
  tagName: string,
  route: string,
  flavor: SourceFlavor,
  aspTarget?: AspNavTarget
): string {
  const lower = tagName.toLowerCase()
  const safeRouteForJs = route.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

  // ASP.NET MVC / Razor Pages (.cshtml): Tag Helper asp-* chỉ hoạt động trên thẻ <a>
  if (flavor === 'cshtml' || (flavor !== 'blazor' && hasAspNavigation(attrs))) {
    if (lower === 'a') {
      const target: AspNavTarget = aspTarget ?? {
        kind: 'mvc',
        area: '',
        controller: routeCore(route).split('/').filter(Boolean)[0] || 'Home',
        action: routeCore(route).split('/').filter(Boolean)[1] || 'Index',
        id: routeCore(route).split('/').filter(Boolean)[2],
      }
      return setAspNavigation(attrs, target)
    }
    // Trên <button>/<div> trong .cshtml, gỡ asp-* lỗi (nếu có) rồi gắn onclick điều hướng thật
    attrs = stripAspNavAttrs(attrs)
  }

  const preferredAttr =
    flavor === 'blazor'
      ? ['a', 'navlink'].includes(lower)
        ? 'href'
        : null
      : ['link', 'navlink', 'routerlink', 'router-link', 'nuxt-link'].includes(lower)
        ? 'to'
        : lower === 'a'
          ? 'href'
          : null

  if (preferredAttr) {
    const set = setStaticAttr(attrs, preferredAttr, route)
    if (set !== null) return set
    for (const name of ['href', 'to', 'data-route']) {
      const existing = setStaticAttr(attrs, name, route)
      if (existing !== null) return existing
      const braced = findBracedAttr(attrs, name)
      if (braced) {
        return `${attrs.slice(0, braced.fullStart)}${name}="${route}"${attrs.slice(braced.fullEnd)}`
      }
    }
    return `${attrs.trimEnd()} ${preferredAttr}="${route}"`
  }

  const jsxHandler = flavor === 'jsx' || flavor === 'svelte'
  const clickAttr = flavor === 'jsx' ? 'onClick' : flavor === 'vue' ? '@click' : flavor === 'svelte' ? 'on:click' : 'onclick'

  const braced = findBracedAttr(attrs, clickAttr)
  if (braced) {
    const replaced = replaceRouteInHandler(braced.value, route)
    const nextValue =
      replaced !== null ? replaced : `${braced.value.replace(/\s*$/, '')}; window.location.href = '${safeRouteForJs}'`
    return `${attrs.slice(0, braced.fullStart)}${clickAttr}={${nextValue}}${attrs.slice(braced.fullEnd)}`
  }

  const staticH = findStaticAttr(attrs, clickAttr)
  if (staticH) {
    const replaced = replaceRouteInHandler(staticH.value, route)
    const nextValue =
      replaced !== null ? replaced : `${staticH.value.replace(/\s*;?\s*$/, '')};window.location.href='${safeRouteForJs}'`
    return `${attrs.slice(0, staticH.fullStart)}${clickAttr}="${nextValue}"${attrs.slice(staticH.fullEnd)}`
  }

  if (jsxHandler) {
    return `${attrs.trimEnd()} ${clickAttr}={() => { window.location.href = '${safeRouteForJs}' }}`
  }
  if (flavor === 'vue') {
    return `${attrs.trimEnd()} @click="window.location.href = '${safeRouteForJs}'"`
  }
  return `${attrs.trimEnd()} onclick="window.location.href='${safeRouteForJs}'"`
}

export function removeNavigation(
  attrs: string,
  route: string,
  tagName = 'a',
  aspTarget?: AspNavTarget
): string {
  let result = attrs
  result = removeAspNavigation(result, route, tagName, aspTarget)

  const handlerNames = ['onClick', 'onclick', '@click', 'on:click', 'v-on:click']
  for (const name of handlerNames) {
    const braced = findBracedAttr(result, name)
    if (braced && handlerHasNavigation(braced.value) && handlerPointsTo(braced.value, route)) {
      result = result.slice(0, braced.fullStart) + result.slice(braced.fullEnd)
      continue
    }
    const staticH = findStaticAttr(result, name)
    if (staticH && handlerHasNavigation(staticH.value) && handlerPointsTo(staticH.value, route)) {
      result = result.slice(0, staticH.fullStart) + result.slice(staticH.fullEnd)
    }
  }

  for (const name of ['href', 'to', 'data-route']) {
    const found = findStaticAttr(result, name)
    if (found && routeCore(found.value).toLowerCase() === routeCore(route).toLowerCase()) {
      result =
        name === 'data-route' || tagName.toLowerCase() !== 'a'
          ? result.slice(0, found.fullStart) + result.slice(found.fullEnd)
          : `${result.slice(0, found.fullStart)}${name}="#"${result.slice(found.fullEnd)}`
    }
  }

  return result.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')
}

export function forceUnlinkAttrs(attrs: string, tagName: string): string {
  let forced = stripAspNavAttrs(attrs)
  if (tagName.toLowerCase() === 'a') {
    const href = findStaticAttr(forced, 'href')
    forced = href ? (setStaticAttr(forced, 'href', '#') ?? forced) : `${forced.trimEnd()} href="#"`
  }
  return forced.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')
}
