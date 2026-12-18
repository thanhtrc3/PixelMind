import React, { useState, useRef, useEffect, useCallback } from 'react'
import {
  Smartphone,
  Tablet,
  Monitor,
  Maximize2,
  RotateCw,
  Link2,
  Unlink,
  ArrowUp,
} from 'lucide-react'
import type { ViewportKey } from '../CanvasArea'
import { sendToIframe } from '../../lib/iframeBridge'

export interface MultiViewportStageProps {
  safeCanvasUrl: string
  projectName: string
  running: boolean
  isServerReady: boolean
  globalIframeKey: number
  activeFrame: 'mobile' | 'tablet' | 'desktop'
  onSelectActiveFrame: (frame: 'mobile' | 'tablet' | 'desktop') => void
  onFocusSingle: (vpKey: ViewportKey) => void
  primaryIframeRef: React.RefObject<HTMLIFrameElement | null>
  renderPrimaryOverlays?: () => React.ReactNode
  onUrlChange?: (url: string, pathname: string) => void
}

interface FrameSpec {
  key: 'mobile' | 'tablet' | 'desktop'
  label: string
  w: number
  h: number
  icon: typeof Smartphone
}

const FRAME_SPECS: FrameSpec[] = [
  { key: 'mobile', label: 'Mobile', w: 375, h: 812, icon: Smartphone },
  { key: 'tablet', label: 'Tablet', w: 768, h: 1024, icon: Tablet },
  { key: 'desktop', label: 'Desktop', w: 1440, h: 900, icon: Monitor },
]

export const MultiViewportStage: React.FC<MultiViewportStageProps> = ({
  safeCanvasUrl,
  projectName,
  running,
  isServerReady,
  globalIframeKey,
  activeFrame,
  onSelectActiveFrame,
  onFocusSingle,
  primaryIframeRef,
  renderPrimaryOverlays,
  onUrlChange,
}) => {
  const [frameReloadTokens, setFrameReloadTokens] = useState<Record<string, number>>({
    mobile: 0,
    tablet: 0,
    desktop: 0,
  })

  // D2-10: Cờ bật/tắt đồng bộ cuộn
  const [syncScrollEnabled, setSyncScrollEnabled] = useState(true)

  // Lưu trữ tham chiếu riêng cho cả 3 iframe
  const iframeRefs = useRef<Record<'mobile' | 'tablet' | 'desktop', HTMLIFrameElement | null>>({
    mobile: null,
    tablet: null,
    desktop: null,
  })

  // D2-10: Cờ khóa chống vòng lặp sự kiện cuộn & theo dõi route của từng khung
  const isSyncingScrollRef = useRef(false)
  const framePathsRef = useRef<Record<'mobile' | 'tablet' | 'desktop', string>>({
    mobile: '',
    tablet: '',
    desktop: '',
  })

  // Bật/tắt chế độ phát sự kiện cuộn từ Inspector script trong từng iframe (an toàn cross-origin)
  const configureScrollSync = useCallback(
    (key: 'mobile' | 'tablet' | 'desktop') => {
      sendToIframe(iframeRefs.current[key], 'PM_ENABLE_SCROLL_SYNC', { enabled: syncScrollEnabled })
    },
    [syncScrollEnabled],
  )

  useEffect(() => {
    FRAME_SPECS.forEach((spec) => {
      configureScrollSync(spec.key)
    })
  }, [configureScrollSync, running, safeCanvasUrl, globalIframeKey, frameReloadTokens])

  // ─── D2-10: ĐỒNG BỘ CUỘN & ROUTE GIỮA CÁC IFRAME QUA POSTMESSAGE ───
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      const entries = Object.entries(iframeRefs.current) as Array<
        ['mobile' | 'tablet' | 'desktop', HTMLIFrameElement | null]
      >
      const sourceEntry = entries.find(([, el]) => el?.contentWindow && el.contentWindow === e.source)
      if (!sourceEntry) return
      const [sourceKey] = sourceEntry

      if (e.data?.type === 'PM_FRAME_READY') {
        configureScrollSync(sourceKey)
        return
      }

      if (e.data?.type === 'PM_VIEWPORT_SCROLL') {
        if (!syncScrollEnabled || isSyncingScrollRef.current) return
        const ratioY = Number(e.data.ratioY ?? 0)
        const ratioX = Number(e.data.ratioX ?? 0)
        isSyncingScrollRef.current = true
        for (const [key, targetIframe] of entries) {
          if (key !== sourceKey && targetIframe) {
            sendToIframe(targetIframe, 'PM_SET_SCROLL_RATIO', { ratioY, ratioX })
          }
        }
        requestAnimationFrame(() => {
          isSyncingScrollRef.current = false
        })
        return
      }

      if (e.data?.type === 'PM_LOCATION_CHANGE') {
        const { pathname, href } = e.data.payload || {}
        if (!pathname) return
        framePathsRef.current[sourceKey] = pathname

        // Đồng bộ chuyển trang sang các iframe còn lại qua thuộc tính src (không đọc cross-origin location)
        if (href && /^https?:\/\//i.test(href)) {
          for (const [key, targetIframe] of entries) {
            if (key !== sourceKey && targetIframe && framePathsRef.current[key] !== pathname) {
              framePathsRef.current[key] = pathname
              targetIframe.src = href
            }
          }
        }

        if (href && onUrlChange) {
          onUrlChange(href, pathname)
        }
      }
    }

    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
    }
  }, [configureScrollSync, onUrlChange, syncScrollEnabled])

  // ─── CÁC THAO TÁC TIỆN ÍCH TRÊN THANH CÔNG CỤ MULTI ───
  const handleReloadSingleFrame = (e: React.MouseEvent, frameKey: 'mobile' | 'tablet' | 'desktop') => {
    e.stopPropagation()
    setFrameReloadTokens((prev) => ({
      ...prev,
      [frameKey]: (prev[frameKey] || 0) + 1,
    }))
  }

  const handleReloadAllFrames = () => {
    setFrameReloadTokens((prev) => ({
      mobile: prev.mobile + 1,
      tablet: prev.tablet + 1,
      desktop: prev.desktop + 1,
    }))
  }

  const handleScrollAllToTop = () => {
    isSyncingScrollRef.current = true
    for (const iframe of Object.values(iframeRefs.current)) {
      sendToIframe(iframe, 'PM_MPC_SCROLL_TOP')
    }
    setTimeout(() => {
      isSyncingScrollRef.current = false
    }, 400)
  }

  return (
    <div className="canvas__multi-viewport-container" onClick={(e) => e.stopPropagation()}>
      {/* ─── THANH ĐIỀU KHIỂN MULTI-VIEWPORT (D2-10: Đồng bộ Route & Scroll) ─── */}
      <div className="canvas__multi-controls-bar">
        <div className="canvas__multi-controls-left">
          {/* Status Badge: Route Sync */}
          <div className="canvas__multi-status-pill">
            <span className="dot green" />
            <Link2 size={12} />
            <span>Đồng bộ Route: <b>Bật</b></span>
          </div>

          {/* Toggle Button: Scroll Sync */}
          <button
            type="button"
            className={`canvas__multi-control-btn ${syncScrollEnabled ? 'is-active' : ''}`}
            onClick={() => setSyncScrollEnabled((v) => !v)}
            title={
              syncScrollEnabled
                ? 'Đang bật đồng bộ cuộn theo tỷ lệ (Nhấp để tắt)'
                : 'Đang tắt đồng bộ cuộn (Nhấp để bật)'
            }
          >
            {syncScrollEnabled ? <Link2 size={12} /> : <Unlink size={12} />}
            <span>Đồng bộ cuộn ({syncScrollEnabled ? 'Bật' : 'Tắt'})</span>
          </button>
        </div>

        <div className="canvas__multi-controls-right">
          {/* Nút: Cuộn tất cả lên đầu trang */}
          <button
            type="button"
            className="canvas__multi-control-btn"
            onClick={handleScrollAllToTop}
            title="Cuộn cả 3 khung nhìn về đầu trang"
          >
            <ArrowUp size={12} />
            <span>Về đầu trang</span>
          </button>

          {/* Nút: Tải lại cả 3 khung */}
          <button
            type="button"
            className="canvas__multi-control-btn"
            onClick={handleReloadAllFrames}
            title="Tải lại cả 3 khung nhìn"
          >
            <RotateCw size={12} />
            <span>Tải lại tất cả</span>
          </button>
        </div>
      </div>

      {/* ─── HÀNG 3 KHUNG NHÌN NẰM NGANG ─── */}
      <div className="canvas__multi-frames-row">
        {FRAME_SPECS.map((spec) => {
          const isActive = activeFrame === spec.key
          const FrameIcon = spec.icon
          const localKey = `${spec.key}-${globalIframeKey}-${frameReloadTokens[spec.key] || 0}`

          return (
            <div
              key={spec.key}
              className={`canvas__multi-frame-wrap ${isActive ? 'is-active' : ''}`}
              style={{ width: spec.w }}
              onClick={() => onSelectActiveFrame(spec.key)}
            >
              {/* Thanh tiêu đề của từng Frame */}
              <div className="canvas__frame-bar canvas__multi-frame-bar">
                <div className="canvas__frame-dots">
                  <span className="dot red" />
                  <span className="dot yellow" />
                  <span className="dot green" />
                </div>

                <div className="canvas__multi-frame-title">
                  <FrameIcon size={12} className="canvas__multi-frame-icon" />
                  <b>{spec.label}</b>
                </div>

                <span className="canvas__frame-url" title={safeCanvasUrl || 'Chưa khởi động'}>
                  {safeCanvasUrl ? safeCanvasUrl.replace(/^https?:\/\//, '') : 'localhost:Chưa khởi động'}
                </span>

                <span className="canvas__frame-size canvas__multi-frame-size">
                  {spec.w} × {spec.h}
                </span>

                {/* Nút hành động nhanh trên góc phải thanh Frame */}
                <div className="canvas__frame-actions">
                  <button
                    type="button"
                    className="canvas__frame-action-btn"
                    title={`Tải lại khung ${spec.label}`}
                    onClick={(e) => handleReloadSingleFrame(e, spec.key)}
                  >
                    <RotateCw size={11} />
                  </button>
                  <button
                    type="button"
                    className="canvas__frame-action-btn"
                    title={`Phóng to toàn khung nhìn ${spec.label}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onFocusSingle(spec.key)
                    }}
                  >
                    <Maximize2 size={11} />
                  </button>
                </div>
              </div>

              {/* Nội dung Artboard / Iframe */}
              <div
                className={`canvas__frame-content canvas__multi-frame-content ${
                  spec.key === 'mobile' ? 'canvas__frame--mobile-round' : ''
                }`}
                style={{
                  width: spec.w,
                  height: spec.h,
                  position: 'relative',
                  overflow: 'hidden',
                  background: '#ffffff',
                }}
              >
                {running && safeCanvasUrl && isServerReady ? (
                  <>
                    <iframe
                      ref={(el) => {
                        iframeRefs.current[spec.key] = el
                        if (isActive && primaryIframeRef) {
                          ;(primaryIframeRef as React.MutableRefObject<HTMLIFrameElement | null>).current = el
                        }
                      }}
                      key={localKey}
                      src={safeCanvasUrl}
                      className="canvas__iframe"
                      title={`${projectName} - ${spec.label}`}
                      style={{
                        width: '100%',
                        height: '100%',
                        border: 0,
                        display: 'block',
                      }}
                      onLoad={() => configureScrollSync(spec.key)}
                    />
                    {/* Nếu là khung Active thì render các lớp overlay chọn/soi/smart guides */}
                    {isActive && renderPrimaryOverlays && renderPrimaryOverlays()}
                  </>
                ) : (
                  <div
                    className="canvas__frame-fallback"
                    style={{
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-3)',
                      fontSize: 12,
                      gap: 8,
                      background: 'var(--bg-inset)',
                    }}
                  >
                    <FrameIcon size={24} style={{ opacity: 0.5 }} />
                    <span>{running ? 'Đang đợi dev server...' : 'Dev server chưa chạy'}</span>
                    <span style={{ fontSize: 11, opacity: 0.6 }}>{spec.w} × {spec.h}</span>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
