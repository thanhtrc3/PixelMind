/* Đóng gói phần tử được chọn trên Canvas thành đính kèm (chip + ngữ cảnh prompt) cho Trợ lý AI. */

export interface CanvasElementSnapshot {
  tagName?: string
  tag?: string
  id?: string
  className?: string
  selector?: string
  textSnippet?: string
  text?: string
  outerHTML?: string
  domPath?: string
}

export interface CanvasElementAttachMeta {
  filePath?: string
  lineNumber?: number
  route?: string
}

export interface AiElementAttachmentLike {
  id: string
  type: 'file' | 'folder' | 'image' | 'element' | 'area'
  name: string
  path?: string
  tag?: string
  selector?: string
  content?: string
  count?: number
  elements?: Array<{
    tag: string
    id?: string
    className?: string
    text?: string
    selector?: string
    outerHTML?: string
  }>
}

const cleanOneLine = (value: string, maxLen: number): string => {
  const compact = value.replace(/\s+/g, ' ').trim()
  return compact.length > maxLen ? `${compact.slice(0, maxLen - 1)}…` : compact
}

export function formatElementLabel(item: CanvasElementSnapshot): string {
  const tag = (item.tagName || item.tag || 'element').toLowerCase()
  const id = (item.id || '').trim()
  const firstClass = (item.className || '').trim().split(/\s+/).filter(Boolean)[0] || ''
  return `<${tag}${id ? `#${id}` : firstClass ? `.${firstClass}` : ''}>`
}

/** Tạo chip đính kèm AI cho 1 phần tử hoặc nhóm nhiều phần tử đang chọn trên Canvas. */
export function buildCanvasElementAttachment(
  items: CanvasElementSnapshot[],
  meta?: CanvasElementAttachMeta,
  now = Date.now(),
): AiElementAttachmentLike | null {
  const valid = items.filter(Boolean)
  if (valid.length === 0) return null

  const locPath = meta?.filePath
    ? `${meta.filePath}${meta.lineNumber ? `:${meta.lineNumber}` : ''}`
    : meta?.route || undefined

  if (valid.length === 1) {
    const el = valid[0]
    const tag = (el.tagName || el.tag || 'element').toLowerCase()
    const id = (el.id || '').trim()
    const name = formatElementLabel(el)
    const selector = el.selector || (id ? `#${id}` : tag)
    const text = cleanOneLine(el.textSnippet || el.text || '', 160)
    const html = cleanOneLine(el.outerHTML || '', 420)
    const contentLines: string[] = []
    if (text) contentLines.push(`Text: "${text}"`)
    if (html) contentLines.push(`HTML: \`${html}\``)
    if (el.domPath) contentLines.push(`DOM: ${el.domPath}`)

    return {
      id: `el-${now}`,
      type: 'element',
      name,
      path: locPath,
      tag,
      selector,
      content: contentLines.join('\n'),
    }
  }

  return {
    id: `area-${now}`,
    type: 'area',
    name: `${valid.length} phần tử đã chọn`,
    path: locPath,
    count: valid.length,
    elements: valid.map((it) => ({
      tag: (it.tagName || it.tag || 'div').toLowerCase(),
      id: it.id || undefined,
      className: it.className || undefined,
      text: (it.textSnippet || it.text || '').trim() || undefined,
      selector: it.selector || undefined,
      outerHTML: it.outerHTML || undefined,
    })),
  }
}

/** Chèn hoặc thay thế chip cùng phần tử (tránh bấm chuột phải nhiều lần sinh trùng chip). */
export function upsertElementAttachment<T extends AiElementAttachmentLike>(prev: T[], next: T): T[] {
  if (next.type === 'area') {
    return [...prev.filter((item) => item.type !== 'area'), next]
  }
  const key = `${(next.selector || next.tag || '').toLowerCase()}::${next.name.toLowerCase()}`
  const filtered = prev.filter((item) => {
    if (item.type !== 'element') return true
    const itemKey = `${(item.selector || item.tag || '').toLowerCase()}::${item.name.toLowerCase()}`
    return itemKey !== key
  })
  return [...filtered, next]
}

/** Định dạng ngữ cảnh phần tử đính kèm gửi kèm câu hỏi cho AI. */
export function formatElementAttachmentsForPrompt(
  elAtts: AiElementAttachmentLike[],
  areaAtts: AiElementAttachmentLike[],
): string[] {
  const parts: string[] = []
  if (elAtts.length > 0) {
    parts.push(
      `[Phần tử giao diện người dùng chỉ định (${elAtts.length})]:\n` +
        elAtts
          .map((el) => {
            const loc = el.path ? ` · nguồn: ${el.path}` : ''
            const body = el.content ? `\n  ${el.content.replace(/\n/g, '\n  ')}` : ''
            return `• ${el.name} (selector: ${el.selector || el.tag})${loc}${body}`
          })
          .join('\n'),
    )
  }
  if (areaAtts.length > 0) {
    parts.push(
      `[Nhóm phần tử giao diện được chọn (${areaAtts.length} nhóm)]:\n` +
        areaAtts
          .map(
            (ar) =>
              `• ${ar.name}${ar.path ? ` · nguồn: ${ar.path}` : ''} (${ar.elements?.length || 0} phần tử):\n` +
              (ar.elements || [])
                .map(
                  (e, idx) =>
                    `  ${idx + 1}. <${e.tag}${e.id ? `#${e.id}` : ''}${e.className ? ` class="${e.className}"` : ''}>: ${e.text ? `"${e.text}"` : '(không có chữ)'}${e.selector ? ` (selector: ${e.selector})` : ''}${e.outerHTML ? `\n     HTML: \`${e.outerHTML.slice(0, 250).replace(/\r?\n\s*/g, ' ')}\`` : ''}`,
                )
                .join('\n'),
          )
          .join('\n'),
    )
  }
  return parts
}
