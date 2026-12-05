/* ══════════════════════════════════════════════════════════════
   Cầu nối Hộp công cụ ↔ Canvas
   - Giữ mục đang được kéo (vì iframe khác origin không đọc được dataTransfer)
   - Phát yêu cầu chèn khi người dùng bấm "Chèn" hoặc thả vào canvas
   ══════════════════════════════════════════════════════════════ */

import type { ProjectPage } from '../../shared/types'
import type { PartPropDef, PartVariant } from '../../shared/toolbox.ts'
import { resolvePartVariant } from '../../shared/toolbox.ts'

const normalizeRoute = (value: string) => {
  const clean = value.split(/[?#]/)[0].trim().replace(/\/+$/, '')
  if (!clean) return '/'
  return (clean.startsWith('/') ? clean : `/${clean}`).toLowerCase()
}

/** Kiểm tra đường dẫn tệp có phải layout/partial dùng chung (vd: `_Layout.cshtml`) hay không. */
export function isSharedLayoutFile(filePath: string | null | undefined): boolean {
  if (!filePath) return false
  const norm = filePath.replace(/\\/g, '/')
  const base = norm.slice(norm.lastIndexOf('/') + 1).toLowerCase()
  return base.startsWith('_')
}

/**
 * Tệp nguồn của trang đang mở. Trang vừa tạo không có phần tử nào để dò,
 * nếu không có tệp này bộ dò sẽ rơi về trang chủ và part bị ghi nhầm trang.
 */
export function pageFileForRoute(
  pages: ProjectPage[] | undefined,
  route: string | null | undefined,
): string {
  if (!pages || pages.length === 0) return ''
  const wanted = normalizeRoute(route || '/')
  const exact = pages.find((item) => item.filePath && normalizeRoute(item.route) === wanted)

  // ASP.NET MVC: `/` và `/Home` cùng trỏ về `Views/Home/Index.cshtml`.
  // Nếu danh sách trang lưu cũ vẫn còn `index.html` ở route `/` cạnh `/Home` (.cshtml/.razor),
  // luôn ưu tiên tệp Razor thật thay vì `index.html` tĩnh không được Kestrel phục vụ.
  if (wanted === '/' || wanted === '/home') {
    const alias = wanted === '/' ? '/home' : '/'
    const aliasHit = pages.find((item) => item.filePath && normalizeRoute(item.route) === alias)
    const isRootStaticHtml = (filePath?: string) =>
      Boolean(filePath && /^index\.html?$/i.test(filePath.replace(/\\/g, '/')))
    const isRazorView = (filePath?: string) => Boolean(filePath && /\.(cshtml|razor)$/i.test(filePath))

    if (exact?.filePath && !(isRootStaticHtml(exact.filePath) && isRazorView(aliasHit?.filePath))) {
      return exact.filePath
    }
    if (aliasHit?.filePath) return aliasHit.filePath
  } else if (exact?.filePath) {
    return exact.filePath
  }

  // Khớp route có tham số động (vd: /Product/Details/:id hoặc trang có sampleParams)
  const wantedSegs = wanted.split('/').filter(Boolean)
  const isParamSeg = (seg: string) =>
    seg.startsWith(':') || (seg.startsWith('{') && seg.endsWith('}')) || (seg.startsWith('[') && seg.endsWith(']'))
  const matched = pages.find((item) => {
    if (!item.filePath) return false
    const itemSegs = normalizeRoute(item.route).split('/').filter(Boolean)
    if (itemSegs.length === wantedSegs.length && itemSegs.some(isParamSeg)) {
      return itemSegs.every((seg, i) => isParamSeg(seg) || seg === wantedSegs[i])
    }
    if (
      item.sampleParams &&
      item.sampleParams.length > 0 &&
      wantedSegs.length === itemSegs.length + 1 &&
      itemSegs.length > 0
    ) {
      return itemSegs.every((seg, i) => seg === wantedSegs[i])
    }
    return false
  })
  return matched?.filePath || ''
}

/**
 * Dựng item chèn từ Part, đã thay placeholder theo biến thể đang chọn.
 * Dùng chung cho nút Chèn, kéo-thả và Sao chép mã để đầu ra luôn khớp nhau.
 */
export function buildPartInsertItem(
  part: { id: string; name: string; html: string; css?: string; js?: string; props?: PartPropDef[]; variants?: PartVariant[] },
  variantId?: string | null,
): ToolboxDragItem {
  const resolved = resolvePartVariant(part, variantId)
  return {
    id: `part:${part.id}`,
    name: part.name,
    html: resolved.html,
    css: resolved.css || undefined,
    js: resolved.js || undefined,
    source: 'part',
  }
}

export interface ToolboxDragItem {
  id: string
  name: string
  html: string
  css?: string
  js?: string
  source: 'builtin' | 'part' | 'project'
}

export type InsertPlacement = 'auto' | 'before' | 'after' | 'inside'

export interface ToolboxInsertRequest {
  item: ToolboxDragItem
  /** uid phần tử đích trong iframe (nếu thả vào canvas) */
  targetUid?: string
  placement?: InsertPlacement
}

let draggingItem: ToolboxDragItem | null = null

export const toolboxDrag = {
  start(item: ToolboxDragItem) {
    draggingItem = item
  },
  end() {
    draggingItem = null
  },
  current(): ToolboxDragItem | null {
    return draggingItem
  },
}

type InsertListener = (request: ToolboxInsertRequest) => void
const insertListeners = new Set<InsertListener>()
let pendingInsert: ToolboxInsertRequest | null = null

export function requestToolboxInsert(request: ToolboxInsertRequest) {
  if (insertListeners.size === 0) {
    // Canvas chưa mở (đang ở tab mã nguồn): giữ lại để dùng khi canvas xuất hiện.
    pendingInsert = request
    return
  }
  insertListeners.forEach((listener) => listener(request))
}

/** Lấy và xoá yêu cầu chèn còn chờ (dùng khi Canvas vừa được mở). */
export function takePendingToolboxInsert(): ToolboxInsertRequest | null {
  const request = pendingInsert
  pendingInsert = null
  return request
}

export function onToolboxInsert(listener: InsertListener) {
  insertListeners.add(listener)
  return () => {
    insertListeners.delete(listener)
  }
}
