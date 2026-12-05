import React, { useState } from 'react'
import { FileText, Download, RefreshCw } from 'lucide-react'
import type { PdfMarginType, PdfPageSize, PdfExportResult } from '../../../shared/pdf'
import { FloatingToolWindow } from './FloatingToolWindow'

export interface ExportPdfModalProps {
  isOpen: boolean
  onClose: () => void
  projectName: string
  currentRoute?: string
  onExportPdf: (options: {
    pageSize: PdfPageSize
    landscape: boolean
    printBackground: boolean
    marginType: PdfMarginType
  }) => Promise<PdfExportResult>
  showToast: (msg: string, kind?: 'ok' | 'err' | 'info') => void
}

const PAGE_SIZES: Array<{ key: PdfPageSize; label: string; desc: string }> = [
  { key: 'A4', label: 'A4', desc: '210 × 297 mm' },
  { key: 'A3', label: 'A3', desc: '297 × 420 mm' },
  { key: 'Letter', label: 'Letter', desc: '8.5 × 11 in' },
  { key: 'Legal', label: 'Legal', desc: '8.5 × 14 in' },
]

export const ExportPdfModal: React.FC<ExportPdfModalProps> = ({
  isOpen,
  onClose,
  projectName,
  onExportPdf,
  showToast,
}) => {
  const [pageSize, setPageSize] = useState<PdfPageSize>('A4')
  const [landscape, setLandscape] = useState(false)
  const [printBackground, setPrintBackground] = useState(true)
  const [marginType, setMarginType] = useState<PdfMarginType>('default')
  const [isExporting, setIsExporting] = useState(false)

  const handleExport = async () => {
    setIsExporting(true)
    try {
      const res = await onExportPdf({
        pageSize,
        landscape,
        printBackground,
        marginType,
      })

      if (!res.canceled && res.filePath) {
        const name = res.filePath.split(/[\\/]/).pop()
        const kb = res.bytes ? ` (${Math.round(res.bytes / 1024)} KB)` : ''
        showToast(`Đã xuất PDF thành công: ${name}${kb}`, 'ok')
        onClose()
      } else if (res.error) {
        showToast(res.error, 'err')
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      showToast(`Lỗi khi xuất PDF: ${msg}`, 'err')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <FloatingToolWindow
      open={isOpen}
      title={projectName ? `Xuất PDF — ${projectName}` : 'Xuất tệp PDF'}
      badge={pageSize}
      icon={<FileText size={12} style={{ flex: 'none', color: 'var(--classic-accent)' }} />}
      defaultWidth={410}
      defaultHeight={380}
      onClose={onClose}
      footer={
        <>
          <span className="pm-propwin__status">PDF Vector (Chromium)</span>
          <button
            type="button"
            className="pm-propwin__btn"
            onClick={onClose}
            disabled={isExporting}
          >
            Huỷ
          </button>
          <button
            type="button"
            className="pm-propwin__btn primary"
            onClick={handleExport}
            disabled={isExporting}
          >
            {isExporting ? (
              <>
                <RefreshCw size={11} className="pm-spin" />
                <span>Đang xuất...</span>
              </>
            ) : (
              <>
                <Download size={11} />
                <span>Xuất PDF</span>
              </>
            )}
          </button>
        </>
      }
    >
      <div className="pm-export-body">
        <div className="pm-export-section">
          <label className="pm-export-label">Khổ giấy</label>
          <div className="pm-export-pdf-grid">
            {PAGE_SIZES.map((sz) => (
              <button
                key={sz.key}
                type="button"
                className={`pm-export-opt pm-export-opt--stack ${pageSize === sz.key ? 'active' : ''}`}
                onClick={() => setPageSize(sz.key)}
              >
                <strong>{sz.label}</strong>
                <span>{sz.desc}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="pm-export-section">
          <label className="pm-export-label">Hướng trang</label>
          <div className="pm-export-row">
            <button
              type="button"
              className={`pm-export-opt ${!landscape ? 'active' : ''}`}
              onClick={() => setLandscape(false)}
            >
              <span className="pm-orient-icon portrait" />
              <span>Dọc (Portrait)</span>
            </button>
            <button
              type="button"
              className={`pm-export-opt ${landscape ? 'active' : ''}`}
              onClick={() => setLandscape(true)}
            >
              <span className="pm-orient-icon landscape" />
              <span>Ngang (Landscape)</span>
            </button>
          </div>
        </div>

        <div className="pm-export-section">
          <label className="pm-export-label">Canh lề (Margins)</label>
          <div className="pm-export-row">
            <button
              type="button"
              className={`pm-export-opt ${marginType === 'default' ? 'active' : ''}`}
              onClick={() => setMarginType('default')}
            >
              <span>Mặc định</span>
            </button>
            <button
              type="button"
              className={`pm-export-opt ${marginType === 'none' ? 'active' : ''}`}
              onClick={() => setMarginType('none')}
              title="Tràn trang (Full-bleed)"
            >
              <span>Không lề</span>
            </button>
            <button
              type="button"
              className={`pm-export-opt ${marginType === 'minimal' ? 'active' : ''}`}
              onClick={() => setMarginType('minimal')}
              title="Lề nhỏ 5mm"
            >
              <span>Lề nhỏ</span>
            </button>
          </div>
        </div>

        <label className="pm-export-checkbox">
          <input
            type="checkbox"
            checked={printBackground}
            onChange={(e) => setPrintBackground(e.target.checked)}
          />
          <span>In màu nền và hình ảnh thiết kế</span>
        </label>
      </div>
    </FloatingToolWindow>
  )
}
