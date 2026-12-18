/* ══════════════════════════════════════════════════════════════
   D1-19: ACCESSIBILITY CHECKER (axe-core) DIALOG
   ══════════════════════════════════════════════════════════════ */

import axeSource from 'axe-core/axe.min.js?raw'
import { AlertTriangle, ExternalLink, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { A11yImpact, A11yScanResult } from '@shared/a11y'
import { api } from '../lib/bridge'
import Modal from './Modal'

const IMPACT_LABEL: Record<A11yImpact, string> = {
  critical: 'Nghiêm trọng',
  serious: 'Cao',
  moderate: 'Trung bình',
  minor: 'Thấp',
}

const IMPACT_COLOR: Record<A11yImpact, string> = {
  critical: 'var(--color-error-text)',
  serious: '#ea580c',
  moderate: 'var(--color-warning-text)',
  minor: 'var(--color-info-text)',
}

const IMPACT_BG: Record<A11yImpact, string> = {
  critical: 'var(--color-error-muted)',
  serious: 'rgba(234, 88, 12, 0.14)',
  moderate: 'var(--color-warning-muted)',
  minor: 'var(--color-info-muted)',
}

const IMPACT_ORDER: A11yImpact[] = ['critical', 'serious', 'moderate', 'minor']

interface AccessibilityDialogProps {
  /** URL đang hiển thị trong canvas (previewUrl ?? run.url) để chọn đúng frame. */
  previewUrl: string | null
  onClose: () => void
}

const reasonText: Record<string, string> = {
  'no-frame': 'Chưa tìm thấy khung xem trước nào đang mở. Hãy chạy dự án (F5) rồi quét lại.',
  blocked: 'Trang xem trước chặn truy cập DOM (CSP/iframe). Không thể kết luận là trang không có lỗi.',
  failed: 'Không chạy được axe-core.',
}

export default function AccessibilityDialog({ previewUrl, onClose }: AccessibilityDialogProps) {
  const [result, setResult] = useState<A11yScanResult | null>(null)
  const [scanning, setScanning] = useState(false)

  const scan = async () => {
    setScanning(true)
    try {
      setResult(await api.a11y.scan({ axeSource, previewUrl }))
    } catch (error) {
      setResult({
        ok: false,
        reason: 'failed',
        error: String((error as Error)?.message || error),
        scannedAt: Date.now(),
        violations: [],
        counts: { critical: 0, serious: 0, moderate: 0, minor: 0 },
        total: 0,
      })
    } finally {
      setScanning(false)
    }
  }

  return (
    <Modal
      title="Kiểm tra trợ năng (Accessibility - axe-core)"
      subtitle={previewUrl ? `Khung xem trước: ${previewUrl}` : 'Chưa có khung xem trước nào đang mở'}
      icon={<ShieldAlert size={15} />}
      width={760}
      height={560}
      padded
      onClose={onClose}
      footer={
        <>
          <div className="grow" />
          <button className="btn" onClick={onClose}>
            Đóng
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Banner điều khiển quét */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            background: 'var(--panel-2)',
            borderRadius: 8,
            border: '1px solid var(--line)',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
              Tiêu chuẩn WCAG 2.1 AA &amp; Best Practices
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
              {previewUrl
                ? 'Phân tích DOM trực tiếp trên khung xem trước đang mở'
                : 'Vui lòng chạy dự án (F5) để mở khung xem trước trước khi quét'}
            </div>
          </div>
          <button className="btn primary" onClick={scan} disabled={scanning}>
            {scanning ? (
              <>
                <Loader2 size={13} className="pm-spin" /> Đang quét DOM...
              </>
            ) : (
              <>
                <ShieldCheck size={13} /> {result ? 'Quét lại' : 'Bắt đầu quét'}
              </>
            )}
          </button>
        </div>

        {/* Chưa quét */}
        {!result && !scanning && (
          <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-3)', fontSize: 12 }}>
            Nhấn “Bắt đầu quét” để phân tích khả năng tiếp cận (Accessibility) theo tiêu chuẩn WCAG 2.1 trên trang đang xem trước.
          </div>
        )}

        {/* Kết quả lỗi / bị chặn */}
        {result && !result.ok && (
          <div
            className="pm-console-warn"
            style={{
              display: 'flex',
              gap: 10,
              padding: 12,
              borderRadius: 8,
              background: 'rgba(234, 179, 8, 0.1)',
              border: '1px solid rgba(234, 179, 8, 0.3)',
              color: 'var(--color-warning-text)',
              fontSize: 12,
            }}
          >
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 600 }}>{reasonText[result.reason ?? 'failed'] || 'Không thể quét.'}</div>
              {result.error && <div style={{ marginTop: 4, fontSize: 11, opacity: 0.9 }}>{result.error}</div>}
            </div>
          </div>
        )}

        {/* Kết quả 0 vi phạm */}
        {result?.ok && result.total === 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 16,
              borderRadius: 8,
              background: 'rgba(34, 197, 94, 0.1)',
              border: '1px solid rgba(34, 197, 94, 0.3)',
              color: 'var(--color-success-text)',
            }}
          >
            <ShieldCheck size={24} style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Tuyệt vời! Không phát hiện vi phạm WCAG 2.1 AA.</div>
              <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
                Đã kiểm tra trên khung: {result.frameUrl || previewUrl}
              </div>
            </div>
          </div>
        )}

        {/* Kết quả có vi phạm */}
        {result?.ok && result.total > 0 && (
          <>
            {/* Tóm tắt mức độ */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {IMPACT_ORDER.map((impact) => {
                const count = result.counts[impact] || 0
                return (
                  <div
                    key={impact}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 10px',
                      borderRadius: 6,
                      background: 'var(--panel-2)',
                      border: `1px solid ${count > 0 ? IMPACT_COLOR[impact] : 'var(--line)'}`,
                      fontSize: 11,
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        backgroundColor: IMPACT_COLOR[impact],
                        display: 'inline-block',
                      }}
                    />
                    <span style={{ color: 'var(--text)' }}>{IMPACT_LABEL[impact]}:</span>
                    <strong style={{ color: count > 0 ? IMPACT_COLOR[impact] : 'var(--text-3)' }}>{count}</strong>
                  </div>
                )
              })}
              <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-3)', alignSelf: 'center' }}>
                Tổng cộng: <b>{result.total}</b> vi phạm
              </div>
            </div>

            {/* Danh sách nhóm theo mức độ */}
            <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {IMPACT_ORDER.map((impact) => {
                const list = result.violations.filter((v) => v.impact === impact)
                if (list.length === 0) return null
                return (
                  <div key={impact}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: IMPACT_COLOR[impact],
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{IMPACT_LABEL[impact]}</span>
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 10,
                          background: IMPACT_BG[impact],
                        }}
                      >
                        {list.length}
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {list.map((v) => (
                        <div key={v.id} className="pm-a11y-item">
                          <div className="pm-a11y-item__hd">
                            <b>{v.help}</b>
                            <code style={{ fontSize: 10.5, opacity: 0.8 }}>{v.id}</code>
                            {v.helpUrl ? (
                              <button
                                className="btn secondary"
                                style={{ marginLeft: 'auto', height: 22, fontSize: 10.5, padding: '0 6px' }}
                                onClick={() => void api.system.openExternal(v.helpUrl)}
                                title="Mở trang tài liệu giải thích lỗi"
                              >
                                <ExternalLink size={11} /> Hướng dẫn
                              </button>
                            ) : null}
                          </div>
                          <p style={{ margin: '6px 0', fontSize: 11.5, color: 'var(--text-3)' }}>{v.description}</p>
                          {v.nodes.map((node, i) => (
                            <div key={`${v.id}-${i}`} className="pm-a11y-node">
                              <code className="pm-a11y-selector">{node.selector}</code>
                              {node.html && <pre>{node.html}</pre>}
                              {node.failureSummary && (
                                <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--color-error-text)' }}>
                                  {node.failureSummary}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
