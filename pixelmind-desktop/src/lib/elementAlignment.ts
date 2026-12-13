/* ══════════════════════════════════════════════════════════════
   BỘ TÍNH TOÁN CĂN LỀ CHUẨN FIGMA + NETBEANS
   Tách bạch rõ 2 khái niệm:
   1. Căn vị trí phần tử (Element Alignment): dịch khối phần tử trong khung cha / giữa các phần tử chọn.
   2. Căn nội dung bên trong (Content Alignment): căn chữ & phần tử con theo lưới 3×3 (ngang × dọc)
      và căn ngang văn bản, nhận đúng trục flex-direction (row/column/reverse) & CSS Grid.
   ══════════════════════════════════════════════════════════════ */

export type ContentAlignH = 'left' | 'center' | 'right'
export type ContentAlignV = 'top' | 'middle' | 'bottom'
export type TextAlignMode = 'left' | 'center' | 'right' | 'justify'
export type ElementAlignType = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

export interface ElementLayoutContext {
  display?: string
  flexDirection?: string
}

export interface ElementContentAlignState {
  horizontal: ContentAlignH | null
  vertical: ContentAlignV | null
  textAlign: TextAlignMode | null
}

export interface AlignBoxRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface ElementAlignMetric {
  uid: string
  rect: AlignBoxRect
  curLeft: number
  curTop: number
  position: string
  display: string
  flexDirection?: string
  isAbsolute: boolean
  parentRect: AlignBoxRect | null
  parentClientWidth: number
  parentClientHeight: number
  parentContentWidth: number
  /** Vùng nội dung bên trong của phần tử cha (đã trừ border + padding). */
  parentContentBox?: { left: number; top: number; width: number; height: number } | null
}

function toFlexEdge(edge: 'start' | 'center' | 'end', reversed = false): string {
  const mapped = reversed ? (edge === 'start' ? 'end' : edge === 'end' ? 'start' : 'center') : edge
  if (mapped === 'start') return 'flex-start'
  if (mapped === 'end') return 'flex-end'
  return 'center'
}

function fromFlexEdge(value: string | undefined, reversed = false): 'start' | 'center' | 'end' | null {
  const v = (value || '').trim().toLowerCase()
  let raw: 'start' | 'center' | 'end' | null = null
  if (v === 'flex-start' || v === 'start' || v === 'left') raw = 'start'
  else if (v === 'center') raw = 'center'
  else if (v === 'flex-end' || v === 'end' || v === 'right') raw = 'end'
  if (!raw) return null
  if (!reversed) return raw
  return raw === 'start' ? 'end' : raw === 'end' ? 'start' : 'center'
}

function hToEdge(h: ContentAlignH): 'start' | 'center' | 'end' {
  return h === 'left' ? 'start' : h === 'center' ? 'center' : 'end'
}

function vToEdge(v: ContentAlignV): 'start' | 'center' | 'end' {
  return v === 'top' ? 'start' : v === 'middle' ? 'center' : 'end'
}

function edgeToH(edge: 'start' | 'center' | 'end' | null): ContentAlignH | null {
  if (edge === 'start') return 'left'
  if (edge === 'center') return 'center'
  if (edge === 'end') return 'right'
  return null
}

function edgeToV(edge: 'start' | 'center' | 'end' | null): ContentAlignV | null {
  if (edge === 'start') return 'top'
  if (edge === 'center') return 'middle'
  if (edge === 'end') return 'bottom'
  return null
}

/**
 * Tạo bộ style CSS để căn văn bản theo chiều ngang (Trái / Giữa / Phải / Đều)
 * mà không đổi `display` của phần tử `block` bình thường, nhưng vẫn cập nhật đúng trục
 * nếu phần tử đã là `flex` hoặc `grid`.
 */
export function buildTextAlignStyles(
  current: ElementLayoutContext,
  align: TextAlignMode,
): Record<string, string> {
  const display = (current.display || 'block').trim().toLowerCase()
  const flexDir = (current.flexDirection || 'row').trim().toLowerCase()
  const styles: Record<string, string> = { textAlign: align }

  if (align === 'justify') return styles

  const edge = hToEdge(align)
  if (display === 'flex' || display === 'inline-flex') {
    const isCol = flexDir === 'column' || flexDir === 'column-reverse'
    const isRev = flexDir === 'row-reverse'
    if (isCol) styles.alignItems = toFlexEdge(edge, false)
    else styles.justifyContent = toFlexEdge(edge, isRev)
  } else if (display === 'grid' || display === 'inline-grid') {
    styles.justifyItems = edge
  }
  return styles
}

/**
 * Tạo bộ style CSS để căn NỘI DUNG BÊN TRONG phần tử (chữ và các phần tử con)
 * theo chuẩn lưới 3×3 của Figma Auto Layout và horizontalAlignment / verticalAlignment của NetBeans.
 */
export function buildContentAlignStyles(
  current: ElementLayoutContext,
  target: { horizontal?: ContentAlignH; vertical?: ContentAlignV },
  options?: { forceFlexForBlock?: boolean },
): Record<string, string> {
  const display = (current.display || 'block').trim().toLowerCase()
  const flexDir = (current.flexDirection || 'row').trim().toLowerCase()
  const styles: Record<string, string> = {}

  if (display === 'flex' || display === 'inline-flex') {
    const isCol = flexDir === 'column' || flexDir === 'column-reverse'
    const isRev = flexDir === 'row-reverse' || flexDir === 'column-reverse'
    if (target.horizontal) {
      styles.textAlign = target.horizontal
      if (isCol) styles.alignItems = toFlexEdge(hToEdge(target.horizontal), false)
      else styles.justifyContent = toFlexEdge(hToEdge(target.horizontal), isRev)
    }
    if (target.vertical) {
      if (isCol) styles.justifyContent = toFlexEdge(vToEdge(target.vertical), isRev)
      else styles.alignItems = toFlexEdge(vToEdge(target.vertical), false)
    }
    return styles
  }

  if (display === 'grid' || display === 'inline-grid') {
    if (target.horizontal) {
      const edge = hToEdge(target.horizontal)
      styles.textAlign = target.horizontal
      styles.justifyItems = edge
      styles.justifyContent = edge
    }
    if (target.vertical) {
      const edge = vToEdge(target.vertical)
      styles.alignItems = edge
      styles.alignContent = edge
    }
    return styles
  }

  // Phần tử block / inline-block / inline:
  // Nếu chỉ căn ngang và không ép flex → dùng text-align thuần;
  // Khi có căn dọc hoặc căn lưới 3×3 → bật flex column (giữ nguyên xếp chồng dọc tự nhiên của HTML)
  // và giữ inline-flex cho thẻ inline/inline-block để không bị bung 100% bề ngang.
  const needsFlex = Boolean(target.vertical) || Boolean(options?.forceFlexForBlock)
  if (!needsFlex && target.horizontal) {
    styles.textAlign = target.horizontal
    return styles
  }

  styles.display = display === 'inline' || display === 'inline-block' ? 'inline-flex' : 'flex'
  styles.flexDirection = 'column'
  if (target.horizontal) {
    styles.textAlign = target.horizontal
    styles.alignItems = toFlexEdge(hToEdge(target.horizontal), false)
  }
  if (target.vertical) {
    styles.justifyContent = toFlexEdge(vToEdge(target.vertical), false)
  }
  return styles
}

/** Đọc trạng thái căn nội dung hiện tại của phần tử để làm sáng đúng ô trên lưới 3×3 và nút căn chữ. */
export function readCurrentContentAlign(styles: {
  display?: string
  flexDirection?: string
  textAlign?: string
  justifyContent?: string
  alignItems?: string
  justifyItems?: string
}): ElementContentAlignState {
  const display = (styles.display || 'block').trim().toLowerCase()
  const flexDir = (styles.flexDirection || 'row').trim().toLowerCase()
  const rawText = (styles.textAlign || '').trim().toLowerCase()
  const textAlign: TextAlignMode | null =
    rawText === 'left' || rawText === 'start'
      ? 'left'
      : rawText === 'center'
        ? 'center'
        : rawText === 'right' || rawText === 'end'
          ? 'right'
          : rawText === 'justify'
            ? 'justify'
            : null

  if (display === 'flex' || display === 'inline-flex') {
    const isCol = flexDir === 'column' || flexDir === 'column-reverse'
    const isRev = flexDir === 'row-reverse' || flexDir === 'column-reverse'
    const horizontal = isCol
      ? edgeToH(fromFlexEdge(styles.alignItems, false))
      : edgeToH(fromFlexEdge(styles.justifyContent, isRev))
    const vertical = isCol
      ? edgeToV(fromFlexEdge(styles.justifyContent, isRev))
      : edgeToV(fromFlexEdge(styles.alignItems, false))
    return {
      horizontal: horizontal ?? (textAlign && textAlign !== 'justify' ? textAlign : null),
      vertical,
      textAlign,
    }
  }

  if (display === 'grid' || display === 'inline-grid') {
    const horizontal =
      edgeToH(fromFlexEdge(styles.justifyItems, false)) ??
      (textAlign && textAlign !== 'justify' ? textAlign : null)
    const vertical = edgeToV(fromFlexEdge(styles.alignItems, false))
    return { horizontal, vertical, textAlign }
  }

  return {
    horizontal: textAlign && textAlign !== 'justify' ? textAlign : null,
    vertical: null,
    textAlign,
  }
}

/**
 * Tính toán bộ style căn VỊ TRÍ của 1 phần tử trong khung cha (tôn trọng padding của phần tử cha).
 * Nếu phần tử chiếm hết bề ngang/chiều cao của vùng nội dung cha, fallback sang căn nội dung bên trong
 * kèm cờ `alignedContentFallback = true` để thông báo rõ cho người dùng.
 */
export function computeSingleElementAlignStyles(
  metric: ElementAlignMetric,
  type: ElementAlignType,
): { styles: Record<string, string>; label: string; alignedContentFallback: boolean } {
  const { parentRect, rect: elRect, isAbsolute, curLeft, curTop, position, display, flexDirection } = metric
  const contentBox = metric.parentContentBox ?? (
    parentRect
      ? {
          left: parentRect.left,
          top: parentRect.top,
          width: metric.parentContentWidth || metric.parentClientWidth || parentRect.width,
          height: metric.parentClientHeight || parentRect.height,
        }
      : null
  )

  const absW = metric.parentClientWidth || parentRect?.width || 0
  const absH = metric.parentClientHeight || parentRect?.height || 0
  const innerW = contentBox?.width || absW
  const innerH = contentBox?.height || absH
  const innerLeft = contentBox?.left ?? parentRect?.left ?? 0
  const innerTop = contentBox?.top ?? parentRect?.top ?? 0

  if (isAbsolute) {
    if (type === 'left') return { styles: { left: '0px' }, label: 'lề trái khung cha', alignedContentFallback: false }
    if (type === 'center') {
      return {
        styles: { left: `${Math.max(0, Math.round((absW - elRect.width) / 2))}px` },
        label: 'chính giữa ngang khung cha',
        alignedContentFallback: false,
      }
    }
    if (type === 'right') {
      return {
        styles: { left: `${Math.max(0, Math.round(absW - elRect.width))}px` },
        label: 'lề phải khung cha',
        alignedContentFallback: false,
      }
    }
    if (type === 'top') return { styles: { top: '0px' }, label: 'lề trên khung cha', alignedContentFallback: false }
    if (type === 'middle') {
      return {
        styles: { top: `${Math.max(0, Math.round((absH - elRect.height) / 2))}px` },
        label: 'chính giữa dọc khung cha',
        alignedContentFallback: false,
      }
    }
    return {
      styles: { top: `${Math.max(0, Math.round(absH - elRect.height))}px` },
      label: 'lề dưới khung cha',
      alignedContentFallback: false,
    }
  }

  const isHorizontal = type === 'left' || type === 'center' || type === 'right'
  const isFullWidth = innerW > 0 && elRect.width >= innerW - 2
  const isFullHeight = innerH > 0 && elRect.height >= innerH - 2

  if (isHorizontal && isFullWidth) {
    const label =
      type === 'left' ? 'nội dung lề trái' : type === 'center' ? 'nội dung giữa ngang' : 'nội dung lề phải'
    return {
      styles: buildContentAlignStyles({ display, flexDirection }, { horizontal: type }),
      label,
      alignedContentFallback: true,
    }
  }

  if (!isHorizontal && isFullHeight) {
    const vType = type as ContentAlignV
    const label =
      vType === 'top' ? 'nội dung lên trên' : vType === 'middle' ? 'nội dung giữa dọc' : 'nội dung xuống dưới'
    return {
      styles: buildContentAlignStyles({ display, flexDirection }, { vertical: vType }),
      label,
      alignedContentFallback: true,
    }
  }

  const styles: Record<string, string> = {}
  if (position === 'static' || !position) {
    styles.position = 'relative'
  }

  if (type === 'left') {
    styles.left = `${Math.round(curLeft + (innerLeft - elRect.left))}px`
    return { styles, label: 'lề trái khung cha', alignedContentFallback: false }
  }
  if (type === 'center') {
    const targetLeft = innerLeft + (innerW - elRect.width) / 2
    styles.left = `${Math.round(curLeft + (targetLeft - elRect.left))}px`
    return { styles, label: 'chính giữa ngang khung cha', alignedContentFallback: false }
  }
  if (type === 'right') {
    const targetLeft = innerLeft + (innerW - elRect.width)
    styles.left = `${Math.round(curLeft + (targetLeft - elRect.left))}px`
    return { styles, label: 'lề phải khung cha', alignedContentFallback: false }
  }
  if (type === 'top') {
    styles.top = `${Math.round(curTop + (innerTop - elRect.top))}px`
    return { styles, label: 'lề trên khung cha', alignedContentFallback: false }
  }
  if (type === 'middle') {
    const targetTop = innerTop + (innerH - elRect.height) / 2
    styles.top = `${Math.round(curTop + (targetTop - elRect.top))}px`
    return { styles, label: 'chính giữa dọc khung cha', alignedContentFallback: false }
  }
  const targetTop = innerTop + (innerH - elRect.height)
  styles.top = `${Math.round(curTop + (targetTop - elRect.top))}px`
  return { styles, label: 'lề dưới khung cha', alignedContentFallback: false }
}
