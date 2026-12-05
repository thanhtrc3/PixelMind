import React, { useState, useEffect, useCallback } from 'react'
import {
  Camera,
  Copy,
  Download,
  Check,
  RefreshCw,
  Monitor,
  Scroll,
  Square,
} from 'lucide-react'
import type { CaptureScope } from '../../../shared/capture'
import { formatCaptureFilename } from '../../../shared/capture'
import { FloatingToolWindow } from './FloatingToolWindow'

export interface ExportPngModalProps {
  isOpen: boolean
  onClose: () => void
  projectName: string
  hasSelectedElement: boolean
  selectedElementName?: string
  onCapture: (scope: CaptureScope) => Promise<string | null>
  onSavePng: (dataUrl: string, filename: string) => Promise<{ canceled: boolean; filePath?: string; error?: string }>
  onCopyPng: (dataUrl: string) => Promise<{ success: boolean; error?: string }>
  showToast: (msg: string, kind?: 'ok' | 'err' | 'info') => void
}

export const ExportPngModal: React.FC<ExportPngModalProps> = ({
  isOpen,
  onClose,
  projectName,
  hasSelectedElement,
  selectedElementName,
  onCapture,
  onSavePng,
  onCopyPng,
  showToast,
}) => {
  const [scope, setScope] = useState<CaptureScope>(hasSelectedElement ? 'element' : 'viewport')
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)

  const handleRefreshCapture = useCallback(
    async (targetScope: CaptureScope) => {
      setIsCapturing(true)
      setCopied(false)
      try {
        const shot = await onCapture(targetScope)
        setPreviewUrl(shot)
        if (shot) {
          const img = new Image()
          img.onload = () => {
            setImageSize({ width: img.naturalWidth, height: img.naturalHeight })
          }
          img.src = shot
        }
      } catch (err) {
        console.error('[ExportPngModal] Lỗi chụp ảnh:', err)
        showToast('Không thể chụp ảnh xem trước', 'err')
      } finally {
        setIsCapturing(false)
      }
    },
    [onCapture, showToast],
  )

  useEffect(() => {
    if (isOpen) {
      const initialScope: CaptureScope = hasSelectedElement ? 'element' : 'viewport'
      setScope(initialScope)
      void handleRefreshCapture(initialScope)
    } else {
      setPreviewUrl(null)
      setImageSize(null)
      setCopied(false)
    }
  }, [isOpen, hasSelectedElement, handleRefreshCapture])

  const handleSelectScope = (newScope: CaptureScope) => {
    if (newScope === 'element' && !hasSelectedElement) return
    setScope(newScope)
    void handleRefreshCapture(newScope)
  }

  const handleCopy = async () => {
    if (!previewUrl) return
    const res = await onCopyPng(previewUrl)
    if (res.success) {
      setCopied(true)
      showToast('Đã sao chép ảnh vào bộ nhớ tạm (Clipboard)', 'ok')
      setTimeout(() => setCopied(false), 2000)
    } else {
      showToast(res.error || 'Lỗi khi sao chép ảnh', 'err')
    }
  }

  const handleSave = async () => {
    if (!previewUrl) return
    setIsSaving(true)
    try {
      const filename = formatCaptureFilename(projectName, scope)
      const res = await onSavePng(previewUrl, filename)
      if (!res.canceled && res.filePath) {
        showToast(`Đã lưu ảnh thành công: ${res.filePath.split(/[\\/]/).pop()}`, 'ok')
        onClose()
      } else if (res.error) {
        showToast(res.error, 'err')
      }
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <FloatingToolWindow
      open={isOpen}
      title="Xuất ảnh PNG"
      badge={imageSize ? `${imageSize.width}×${imageSize.height}` : undefined}
      icon={<Camera size={12} style={{ flex: 'none', color: 'var(--classic-accent)' }} />}
      defaultWidth={460}
      defaultHeight={460}
      onClose={onClose}
      footer={
        <>
          <span className="pm-propwin__status">
            {isCapturing ? 'Đang chụp...' : previewUrl ? 'PNG 32-bit' : 'Chưa có ảnh'}
          </span>
          <button
            type="button"
            className="pm-propwin__btn"
            onClick={handleCopy}
            disabled={!previewUrl || isCapturing}
            title="Sao chép vào Clipboard"
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
            <span>{copied ? 'Đã sao chép' : 'Sao chép'}</span>
          </button>
          <button
            type="button"
            className="pm-propwin__btn primary"
            onClick={handleSave}
            disabled={!previewUrl || isCapturing || isSaving}
          >
            <Download size={11} />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu PNG'}</span>
          </button>
        </>
      }
    >
      <div className="pm-export-body">
        <div className="pm-export-section">
          <label className="pm-export-label">Phạm vi chụp</label>
          <div className="pm-export-scope-grid">
            <button
              type="button"
              className={`pm-export-opt ${scope === 'viewport' ? 'active' : ''}`}
              onClick={() => handleSelectScope('viewport')}
            >
              <Monitor size={13} />
              <span>Khung nhìn</span>
            </button>
            <button
              type="button"
              className={`pm-export-opt ${scope === 'fullPage' ? 'active' : ''}`}
              onClick={() => handleSelectScope('fullPage')}
            >
              <Scroll size={13} />
              <span>Toàn trang</span>
            </button>
            <button
              type="button"
              className={`pm-export-opt ${scope === 'element' ? 'active' : ''}`}
              onClick={() => handleSelectScope('element')}
              disabled={!hasSelectedElement}
              title={
                hasSelectedElement
                  ? selectedElementName || 'Phần tử đang chọn'
                  : 'Hãy chọn một phần tử trên Canvas trước'
              }
            >
              <Square size={13} />
              <span>Phần tử</span>
            </button>
          </div>
        </div>

        <div className="pm-export-section" style={{ flex: 1, minHeight: 0 }}>
          <div className="pm-export-preview-hd">
            <label className="pm-export-label" style={{ margin: 0 }}>
              Xem trước
              {hasSelectedElement && scope === 'element' && selectedElementName ? (
                <code className="pm-export-tag">{selectedElementName}</code>
              ) : null}
            </label>
            <button
              type="button"
              className="pm-propwin__btn"
              onClick={() => void handleRefreshCapture(scope)}
              disabled={isCapturing}
              title="Chụp lại bản xem trước"
            >
              <RefreshCw size={11} className={isCapturing ? 'pm-spin' : ''} />
              <span>Chụp lại</span>
            </button>
          </div>

          <div className="pm-export-png-preview-canvas">
            {isCapturing ? (
              <div className="pm-export-png-loading">
                <RefreshCw size={18} className="pm-spin" />
                <span>Đang dựng ảnh PNG...</span>
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="Screenshot Preview"
                className="pm-export-png-preview-img"
              />
            ) : (
              <div className="pm-export-png-empty">
                <span>Không thể tạo ảnh xem trước</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </FloatingToolWindow>
  )
}
