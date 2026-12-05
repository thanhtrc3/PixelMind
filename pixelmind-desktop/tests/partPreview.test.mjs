import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import {
  buildPartPreviewDocument,
  detectPartLayout,
  detectPartTheme,
  sanitizePreviewMarkup,
  shouldUseLivePartPreview,
} from '../src/lib/partPreview.ts'

test('shouldUseLivePartPreview ưu tiên chạy HTML+CSS cho part mẫu, SVG fallback và biến thể tuỳ chọn', () => {
  assert.equal(shouldUseLivePartPreview({ html: '<button>OK</button>', preview: 'fake.png', isCustom: false }), true)
  assert.equal(
    shouldUseLivePartPreview({ html: '<div>Hi</div>', preview: 'data:image/svg+xml;base64,abc', isCustom: true }),
    true,
  )
  assert.equal(
    shouldUseLivePartPreview({ html: '<div>Hi</div>', preview: 'data:image/png;base64,abc', isCustom: true }),
    false,
    'Part tự tạo đã có ảnh chụp thật PNG thì giữ nguyên ảnh chụp',
  )
  assert.equal(
    shouldUseLivePartPreview({
      html: '<div>Variant</div>',
      preview: 'data:image/png;base64,abc',
      isCustom: true,
      hasVariantOverride: true,
    }),
    true,
    'Khi người dùng đổi biến thể thì render live để thấy ngay biến thể mới',
  )
  assert.equal(shouldUseLivePartPreview({ html: '   ', preview: 'x.png', isCustom: false }), false)
})

test('sanitizePreviewMarkup và buildPartPreviewDocument chặn script, iframe lồng, @import và gắn CSP chặt', () => {
  const { html, css } = sanitizePreviewMarkup(
    '<div class="box"><script>alert(1)</script><iframe src="https://evil.test"></iframe>Hi</div>',
    '@import url("https://evil.test/x.css"); .box { color: #24242c; }</style><script>x()</script>',
  )
  assert.ok(!/<script/i.test(html))
  assert.ok(!/<iframe/i.test(html))
  assert.ok(html.includes('Hi'))
  assert.ok(!/@import/i.test(css))
  assert.ok(!/<\/style/i.test(css))

  const doc = buildPartPreviewDocument(html, css)
  assert.ok(doc.srcDoc.includes("default-src 'none'"), 'Phải có CSP chặn toàn bộ request mạng ngoài')
  assert.ok(doc.srcDoc.includes('animation-duration: 0s !important'), 'Phải tắt animation vô hạn trong thumbnail')
  assert.ok(doc.srcDoc.includes('--accent: #6d5df5'), 'Phải nạp sẵn token CSS cho part mẫu')
})

test('tất cả 24 part mẫu trong thư mục toolbox đều sinh được live preview với nền sáng/tối và bề rộng hợp lý', async () => {
  const toolboxDir = join(process.cwd(), 'toolbox')
  const entries = (await fs.readdir(toolboxDir, { withFileTypes: true })).filter((e) => e.isDirectory())
  assert.ok(entries.length >= 24, `Kỳ vọng ít nhất 24 part mẫu, thực tế ${entries.length}`)

  for (const entry of entries) {
    const dir = join(toolboxDir, entry.name)
    const html = await fs.readFile(join(dir, 'sample.html'), 'utf8')
    const css = await fs.readFile(join(dir, 'sample.css'), 'utf8')
    const doc = buildPartPreviewDocument(html, css)
    assert.ok(doc.srcDoc.includes(html.trim().slice(0, 20)), `${entry.name} phải chứa HTML thật`)
    assert.ok(doc.virtualWidth >= 460 && doc.virtualWidth <= 920)
  }

  // Kiểm tra các mốc tiêu biểu về nền sáng/tối và bố cục
  const readPart = async (name) => ({
    html: await fs.readFile(join(toolboxDir, name, 'sample.html'), 'utf8'),
    css: await fs.readFile(join(toolboxDir, name, 'sample.css'), 'utf8'),
  })

  const btn = await readPart('button-cta-primary')
  assert.equal(detectPartTheme(btn.html, btn.css), 'light')
  assert.equal(detectPartLayout(btn.html, btn.css).layout, 'inline')

  const nav = await readPart('navbar-modern')
  assert.equal(detectPartTheme(nav.html, nav.css), 'dark')
  assert.equal(detectPartLayout(nav.html, nav.css).layout, 'wide')

  const hero = await readPart('hero-split-cta')
  assert.equal(detectPartTheme(hero.html, hero.css), 'dark')
  assert.equal(detectPartLayout(hero.html, hero.css).layout, 'wide')

  const footer = await readPart('footer-multi-col')
  assert.equal(detectPartLayout(footer.html, footer.css).layout, 'wide')

  const login = await readPart('login-auth-card')
  assert.equal(detectPartTheme(login.html, login.css), 'dark')
  assert.equal(detectPartLayout(login.html, login.css).layout, 'card')

  const pricing = await readPart('table-pricing')
  assert.equal(detectPartTheme(pricing.html, pricing.css), 'light')
  assert.equal(detectPartLayout(pricing.html, pricing.css).layout, 'wide')
})
