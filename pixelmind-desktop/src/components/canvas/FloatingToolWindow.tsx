import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { clampFloatingRect, type FloatingRect } from '../../lib/layoutPrefs'

export interface FloatingToolWindowProps {
  open: boolean
  title: string
  badge?: string
  icon?: React.ReactNode
  defaultWidth?: number
  defaultHeight?: number
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}

/**
 * Cửa sổ công cụ nổi phong cách Classic Desktop IDE (giống hệt cửa sổ Thuộc tính `.pm-propwin`):
 * không có nền đen chặn canvas, kéo thả & co giãn tự do, đóng bằng Esc hoặc nút ×.
 */
export const FloatingToolWindow: React.FC<FloatingToolWindowProps> = ({
  open,
  title,
  badge,
  icon,
  defaultWidth = 440,
  defaultHeight = 450,
  onClose,
  footer,
  children,
}) => {
  const [rect, setRect] = useState<FloatingRect>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    return clampFloatingRect(
      { x: vw - defaultWidth - 52, y: 92, width: defaultWidth, height: defaultHeight },
      vw,
      vh,
    )
  })
  const [dragMode, setDragMode] = useState<'move' | 'resize' | null>(null)
  const dragRef = useRef<{ startX: number; startY: number; startRect: FloatingRect }>({
    startX: 0,
    startY: 0,
    startRect: rect,
  })

  useEffect(() => {
    if (!open) return
    const handleResize = () => {
      setRect((prev) => clampFloatingRect(prev, window.innerWidth, window.innerHeight))
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('resize', handleResize)
    window.addEventListener('keydown', handleKey, true)
    return () => {
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('keydown', handleKey, true)
    }
  }, [open, onClose])

  useEffect(() => {
    if (!dragMode) return
    document.body.classList.add('pm-dragging-propwin')
    const onMove = (e: MouseEvent) => {
      const { startX, startY, startRect } = dragRef.current
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      const next: FloatingRect =
        dragMode === 'move'
          ? { ...startRect, x: startRect.x + dx, y: startRect.y + dy }
          : { ...startRect, width: startRect.width + dx, height: startRect.height + dy }
      setRect(clampFloatingRect(next, window.innerWidth, window.innerHeight))
    }
    const onUp = () => setDragMode(null)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onUp)
    return () => {
      document.body.classList.remove('pm-dragging-propwin')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
    }
  }, [dragMode])

  if (!open || typeof document === 'undefined') return null

  const startDrag = (mode: 'move' | 'resize', e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragRef.current = { startX: e.clientX, startY: e.clientY, startRect: rect }
    setDragMode(mode)
  }

  return createPortal(
    <div
      className={`pm-propwin ${dragMode ? 'is-dragging' : ''}`}
      role="dialog"
      aria-label={title}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: 960,
      }}
      onWheel={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="pm-propwin__titlebar"
        onMouseDown={(e) => startDrag('move', e)}
        title="Kéo để di chuyển cửa sổ"
      >
        <div className="pm-propwin__title">
          {icon}
          <span>{title}</span>
          {badge ? <span className="pm-propwin__badge">{badge}</span> : null}
        </div>
        <div className="pm-propwin__title-actions" onMouseDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="pm-propwin__iconbtn danger"
            onClick={onClose}
            title="Đóng (Esc)"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="pm-propwin__body">
        <div className="pm-propwin__scroll-pane">{children}</div>
      </div>

      {footer ? <div className="pm-propwin__footer">{footer}</div> : null}

      <div
        className="pm-propwin__resize-se"
        onMouseDown={(e) => startDrag('resize', e)}
        title="Kéo để thay đổi kích thước"
      />
    </div>,
    document.body,
  )
}
