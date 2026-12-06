import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { calculateCaptureRect, formatCaptureFilename } from '../shared/capture.ts'
import {
  calculatePrintScale,
  formatPdfFilename,
  getMarginsForPrint,
  getPaperDimensions,
  normalizePdfOptions,
} from '../shared/pdf.ts'
import {
  buildAxeRunScript,
  emptyA11yResult,
  pickA11yFrameIndex,
  summarizeA11y,
} from '../shared/a11y.ts'
import { runA11yScan } from '../electron/main/a11y.ts'
import {
  canReplaceImage,
  normalizeDimension,
  normalizeQuality,
  resolveOutputFormat,
  savingsRatio,
  suggestedOutputName,
} from '../shared/imageOptimize.ts'
import {
  applyOptimizedImage,
  inspectImage,
  previewImage,
  revertOptimizedImage,
} from '../electron/main/images.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('05. Xuất PNG, Xuất PDF, Kiểm tra Accessibility (a11y) & Tối ưu hình ảnh thật bằng Sharp', () => {
  it('calculateCaptureRect tính đúng vùng chụp viewport & phần tử có tỉ lệ zoom; formatCaptureFilename lọc ký tự lạ', () => {
    const iframeBounds = { left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600 }
    const vp = calculateCaptureRect({ scope: 'viewport', iframeBounds })
    assert.deepEqual(vp, { x: 100, y: 50, width: 800, height: 600 })

    // Iframe bị zoom 50% (client 1600 -> hiển thị 800) → phần tử 200x100 tại (400,200) thành 100x50 tại (300,150)
    const el = calculateCaptureRect({
      scope: 'element',
      iframeBounds,
      iframeClientSize: { width: 1600, height: 1200 },
      elementRect: { left: 400, top: 200, width: 200, height: 100 },
    })
    assert.equal(el.x, 300)
    assert.equal(el.y, 150)
    assert.equal(el.width, 100)
    assert.equal(el.height, 50)

    const name = formatCaptureFilename('My Shop / Demo!*', 'element')
    assert.match(name, /^My-Shop-Demo-element-\d{8}_\d{4}\.png$/)
  })

  it('PDF helpers tự tính tỉ lệ co vừa khổ giấy (fit-to-width) và giới hạn scale an toàn', () => {
    const opts = normalizePdfOptions({ scale: 99, pageSize: 'A4' })
    assert.equal(opts.scale, 2.0)
    assert.equal(opts.printBackground, true)

    const a4Portrait = getPaperDimensions('A4', false)
    const a4Landscape = getPaperDimensions('A4', true)
    assert.equal(a4Portrait.width, a4Landscape.height)
    assert.equal(a4Portrait.height, a4Landscape.width)
    assert.ok(a4Portrait.width > 700 && a4Portrait.height > 1000)
    assert.equal(getMarginsForPrint('none').marginType, 'none')

    // Nội dung rộng 1440px in trên giấy A4 dọc → phải tự thu nhỏ < 1 để không cắt lề phải
    const scale = calculatePrintScale('A4', false, 'default', 1440, 1.0)
    assert.ok(scale > 0.3 && scale < 1.0, `scale kỳ vọng < 1, nhận ${scale}`)

    const fname = formatPdfFilename('ToanVanShop', '/Product/Edit', 'A4', true)
    assert.match(fname, /ToanVanShop.*A4.*ngang.*\.pdf$/i)
  })

  it('a11y chọn đúng frame xem trước, gom mức độ lỗi và xử lý đủ các tình huống bị chặn CSP / thiếu axe', async () => {
    const frames = [{ url: 'about:blank' }, { url: 'http://localhost:5000/Home' }, { url: 'http://localhost:3000/' }]
    assert.equal(pickA11yFrameIndex(frames, 'http://localhost:5000/Home'), 1)
    assert.equal(pickA11yFrameIndex([], null), -1)

    const summary = summarizeA11y([
      { id: 'img-alt', impact: 'critical', description: '', help: '', helpUrl: '', tags: [], nodes: [{}] },
      { id: 'label', impact: null, description: '', help: '', helpUrl: '', tags: [], nodes: [{}, {}] },
    ])
    assert.equal(summary.counts.critical, 1)
    assert.equal(summary.counts.minor, 1)
    assert.equal(summary.total, 2)

    assert.match(buildAxeRunScript(), /axe\.run/)
    assert.equal(emptyA11yResult('no-frame').ok, false)

    // Chạy runA11yScan với frame giả lập thành công
    const okRes = await runA11yScan(
      [
        {
          url: 'http://localhost:5000/',
          executeJavaScript: async (code) => {
            if (code.includes('axe.run')) {
              return { ok: true, violations: [] }
            }
            return true
          },
        },
      ],
      'window.axe = {}',
      'http://localhost:5000/',
    )
    assert.equal(okRes.ok, true)
    assert.equal(okRes.total, 0)

    // Frame bị CSP chặn không được làm văng exception
    const blockedRes = await runA11yScan(
      [
        {
          url: 'http://localhost:5000/',
          executeJavaScript: async () => {
            throw new Error('Refused by CSP')
          },
        },
      ],
      'window.axe = {}',
      'http://localhost:5000/',
    )
    assert.equal(blockedRes.ok, false)
    assert.equal(blockedRes.reason, 'blocked')
  })

  it('Tối ưu hình ảnh thật qua Sharp: inspect, preview nén WebP/resize, apply tạo backup và revert khôi phục nguyên bản', async () => {
    assert.equal(normalizeQuality(150), 100)
    assert.equal(normalizeQuality(0), 1)
    assert.equal(normalizeDimension(-10), 0)
    assert.equal(resolveOutputFormat('png', 'webp'), 'webp')
    assert.equal(canReplaceImage('png', 'keep'), true)
    assert.equal(canReplaceImage('png', 'webp'), false)
    assert.equal(suggestedOutputName('hero.png', 'webp'), 'hero.webp')
    assert.equal(savingsRatio(1000, 400), 0.6)

    await withTempDir('pm-img-', async (dir) => {
      const srcImg = join(dir, 'banner.png')
      // Tạo ảnh PNG 400x200 thật bằng sharp
      await sharp({
        create: { width: 400, height: 200, channels: 4, background: { r: 220, g: 38, b: 38, alpha: 1 } },
      })
        .png({ compressionLevel: 0 })
        .toFile(srcImg)
      const originalBytes = await fs.readFile(srcImg)

      const info = await inspectImage(srcImg)
      assert.equal(info.ok, true)
      assert.equal(info.info?.width, 400)
      assert.equal(info.info?.height, 200)

      const prev = await previewImage({
        path: srcImg,
        format: 'webp',
        quality: 75,
        maxWidth: 200,
      })
      assert.equal(prev.ok, true)
      assert.equal(prev.output?.width, 200)
      assert.equal(prev.output?.height, 100)
      assert.ok((prev.output?.size ?? Infinity) < originalBytes.length)

      // Chế độ replace chưa xác nhận (confirmed=false) phải bị từ chối để tránh mất ảnh gốc
      const backupDir = join(dir, '.backups')
      const unconfirmed = await applyOptimizedImage({
        path: srcImg,
        format: 'keep',
        quality: 80,
        maxWidth: 200,
        mode: 'replace',
        confirmed: false,
        backupDir,
      })
      assert.equal(unconfirmed.ok, false)

      // Apply thay thế trực tiếp có xác nhận → tạo backup rồi revert về đúng byte gốc; chặn backup ngoài backupDir
      const applied = await applyOptimizedImage({
        path: srcImg,
        format: 'keep',
        quality: 80,
        maxWidth: 200,
        mode: 'replace',
        confirmed: true,
        backupDir,
      })
      assert.equal(applied.ok, true)
      assert.ok(applied.backupPath)
      const resizedInfo = await inspectImage(srcImg)
      assert.equal(resizedInfo.info?.width, 200)

      const badRevert = await revertOptimizedImage(join(dir, 'outside.png'), srcImg, backupDir)
      assert.equal(badRevert.success, false)

      const reverted = await revertOptimizedImage(applied.backupPath, srcImg, backupDir)
      assert.equal(reverted.success, true)
      const restoredBytes = await fs.readFile(srcImg)
      assert.deepEqual(restoredBytes, originalBytes)
    })
  })
})
