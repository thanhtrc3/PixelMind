import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runToolboxMutation, writeToolboxFile } from '../electron/main/toolbox.ts'
import {
  deleteCustomPart,
  generatePartPreviewSvg,
  inspectSuspiciousCode,
  listCustomParts,
  sanitizeHtmlForXml,
  saveCustomPart,
} from '../electron/main/customParts.ts'
import {
  escapeRazor,
  htmlToJsx,
  isNavigationScript,
  parsePartVariantJson,
  resolvePartVariant,
  stripPartExternalLinks,
} from '../shared/toolbox.ts'
import { buildPartInsertItem, isSharedLayoutFile, pageFileForRoute } from '../src/lib/toolboxBridge.ts'
import { buildSelectorMatcher, enclosingHtml, extractMatchedRules } from '../src/lib/partCapture.ts'
import {
  buildPartPreviewDocument,
  detectPartLayout,
  detectPartTheme,
  sanitizePreviewMarkup,
  shouldUseLivePartPreview,
} from '../src/lib/partPreview.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('02. Biến đổi mã nguồn Hộp công cụ (insert, delete, duplicate, attributes, reparent)', () => {
  it('chèn HTML + CSS + JS vào trang HTML/JSX/Razor đúng cú pháp từng framework và không chạm trang khác', async () => {
    // 1. HTML
    await withTempDir('pm-tb-html-', async (dir) => {
      await fs.mkdir(join(dir, 'about'), { recursive: true })
      const home = join(dir, 'index.html')
      const about = join(dir, 'about', 'index.html')
      await fs.writeFile(home, '<html><body><main><h1>Home</h1></main></body></html>\n', 'utf8')
      await fs.writeFile(about, '<html><body><main><h1>About</h1></main></body></html>\n', 'utf8')

      const res = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/about' },
        html: '<div class="card">Hello</div>',
        css: '.card { color: #2563eb; }',
        js: 'console.log("init")',
        dryRun: false,
      })
      assert.equal(res.success, true)
      assert.equal(res.filePath, 'about/index.html')
      const aboutText = await fs.readFile(about, 'utf8')
      assert.match(aboutText, /class="card"/)
      assert.match(aboutText, /<style data-pm-toolbox>/)
      assert.match(aboutText, /<script data-pm-toolbox>/)
      assert.equal((await fs.readFile(home, 'utf8')).includes('class="card"'), false)
    })

    // 2. JSX (Next.js App Router): chuyển class -> className, style dùng dangerouslySetInnerHTML
    await withTempDir('pm-tb-jsx-', async (dir) => {
      await fs.mkdir(join(dir, 'app', 'blog'), { recursive: true })
      const blog = join(dir, 'app', 'blog', 'page.tsx')
      await fs.writeFile(blog, 'export default function Blog() {\n  return (\n    <main>\n      <h1>Blog</h1>\n    </main>\n  )\n}\n', 'utf8')

      const res = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/blog' },
        html: '<div class="post-card" tabindex="0">Bài viết</div>',
        css: '.post-card { padding: 12px; }',
        dryRun: false,
      })
      assert.equal(res.success, true)
      const text = await fs.readFile(blog, 'utf8')
      assert.match(text, /className="post-card"/)
      assert.match(text, /dangerouslySetInnerHTML/)
    })

    // 3. Razor: escape @media -> @@media
    await withTempDir('pm-tb-razor-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      const home = join(dir, 'Views', 'Home', 'Index.cshtml')
      await fs.writeFile(home, '<section class="hero"><h1>Home</h1></section>\n', 'utf8')

      const res = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/Home' },
        html: '<p>Liên hệ test@example.com</p>',
        css: '@media (max-width: 600px) { p { font-size: 14px; } }',
        dryRun: false,
      })
      assert.equal(res.success, true)
      const text = await fs.readFile(home, 'utf8')
      assert.match(text, /@@media/)
    })
  })

  it('bảo vệ ranh giới tin cậy: cấm ghi vào _Layout.cshtml, cấm index.html gốc hút part ở ASP.NET, chặn path traversal', async () => {
    await withTempDir('pm-tb-guard-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      const home = join(dir, 'Views', 'Home', 'Index.cshtml')
      const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
      const strayHtml = join(dir, 'index.html')
      await fs.writeFile(home, '<section class="hero"><h1>PixelShop</h1></section>\n', 'utf8')
      await fs.writeFile(layout, '<html><body><main class="shell">@RenderBody()</main></body></html>\n', 'utf8')
      await fs.writeFile(strayHtml, '<html><body>Static leftover</body></html>\n', 'utf8')

      // Stale fullPath trỏ vào index.html gốc ở dự án ASP.NET vẫn ghi đúng vào Views/Home/Index.cshtml
      const homeRes = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/', fullPath: strayHtml },
        html: '<section class="added"><h2>Tiêu đề section</h2></section>',
        dryRun: false,
      })
      assert.equal(homeRes.success, true)
      assert.equal(homeRes.filePath, 'Views/Home/Index.cshtml')
      assert.equal((await fs.readFile(strayHtml, 'utf8')).includes('Tiêu đề section'), false)

      // Route chưa có tệp nguồn phải trả lỗi, không ghi nhầm sang Home hay _Layout
      const missingRes = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/ghost-page', fullPath: layout },
        html: '<div class="leak">Leak</div>',
        dryRun: false,
      })
      assert.equal(missingRes.success, false)
      assert.equal((await fs.readFile(layout, 'utf8')).includes('leak'), false)

      // Bảo vệ <main>@RenderBody()</main>: chặn delete/delete-batch/duplicate nhưng cho sửa id/class
      const delRes = await runToolboxMutation({
        kind: 'delete',
        projectPath: dir,
        target: { tagName: 'main', className: 'shell', currentPath: '/Home' },
        dryRun: false,
      })
      assert.equal(delRes.success, false)
      assert.match(delRes.error || '', /@RenderBody/)

      const attrRes = await runToolboxMutation({
        kind: 'attributes',
        projectPath: dir,
        target: { tagName: 'main', className: 'shell', currentPath: '/Home' },
        attributes: { id: 'main-shell' },
        dryRun: false,
      })
      assert.equal(attrRes.success, true)
      assert.match(await fs.readFile(layout, 'utf8'), /id="main-shell"/)

      // writeToolboxFile chặn path traversal ra ngoài projectPath
      const travRes = await writeToolboxFile({
        projectPath: dir,
        fullPath: join(dir, '..', 'evil.html'),
        text: 'pwned',
      })
      assert.equal(travRes.success, false)
    })
  })

  it('hỗ trợ duplicate, delete-batch (1 lần ghi nhiều phần tử) và reparent gỡ tọa độ kéo tự do', async () => {
    await withTempDir('pm-tb-ops-', async (dir) => {
      const page = join(dir, 'index.html')
      await fs.writeFile(
        page,
        [
          '<html><body>',
          '  <header>',
          '    <a id="a1" style="position: relative; left: 40px; top: 12px; color: red;" href="/">Link 1</a>',
          '    <nav id="nav1">',
          '      <a id="a2" href="/shop">Shop</a>',
          '    </nav>',
          '  </header>',
          '  <p id="p1">One</p>',
          '  <p id="p2">Two</p>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      )

      const reparentRes = await runToolboxMutation({
        kind: 'reparent',
        projectPath: dir,
        target: { tagName: 'a', id: 'a1', fullPath: page },
        targetParent: { tagName: 'nav', id: 'nav1', fullPath: page },
        dryRun: false,
      })
      assert.equal(reparentRes.success, true)
      const afterReparent = await fs.readFile(page, 'utf8')
      assert.match(afterReparent, /<nav id="nav1">[\s\S]*id="a1"/)
      assert.equal(/id="a1"[^>]*left:\s*40px/.test(afterReparent), false, 'phải gỡ left/top kéo tự do')
      assert.match(afterReparent, /id="a1"[^>]*color:\s*red/, 'phải giữ style không phải offset kéo')

      const batchDel = await runToolboxMutation({
        kind: 'delete-batch',
        projectPath: dir,
        targets: [
          { tagName: 'p', id: 'p1', fullPath: page },
          { tagName: 'p', id: 'p2', fullPath: page },
        ],
        dryRun: false,
      })
      assert.equal(batchDel.success, true)
      assert.equal(batchDel.matchedCount, 2)
      const finalText = await fs.readFile(page, 'utf8')
      assert.equal(finalText.includes('id="p1"'), false)
      assert.equal(finalText.includes('id="p2"'), false)
    })
  })
})

describe('02b. Kho Part tự tạo, lọc liên kết điều hướng, biến thể & Live Preview Sandbox', () => {
  it('pageFileForRoute ưu tiên Razor View hơn index.html lưu cache cũ và hỗ trợ route động', () => {
    const pages = [
      { id: '1', route: '/', title: 'Legacy', filePath: 'index.html' },
      { id: '2', route: '/Home', title: 'Home', filePath: 'Views/Home/Index.cshtml' },
      { id: '3', route: '/Product/Details', title: 'Details', filePath: 'Views/Product/Details.cshtml', sampleParams: ['1'] },
    ]
    assert.equal(pageFileForRoute(pages, '/'), 'Views/Home/Index.cshtml')
    assert.equal(pageFileForRoute(pages, '/Home'), 'Views/Home/Index.cshtml')
    assert.equal(pageFileForRoute(pages, '/Product/Details/99'), 'Views/Product/Details.cshtml')
    assert.equal(isSharedLayoutFile('Views/Shared/_Layout.cshtml'), true)
    assert.equal(isSharedLayoutFile('Views/Home/Index.cshtml'), false)
  })

  it('stripPartExternalLinks & isNavigationScript giữ HTML/CSS/UI JS và loại liên kết chuyển trang', () => {
    const dirty =
      '<nav><a href="/Product" asp-controller="Product" asp-action="Index" routerlink="/p" hx-get="/api" onclick="window.location=\'/x\'">Kho</a>' +
      '<button onclick="this.classList.toggle(\'open\')">Mở</button>' +
      '<form action="/Auth/Login"><input name="u" /></form></nav>'
    const clean = stripPartExternalLinks(dirty)
    assert.equal(clean.includes('/Product'), false)
    assert.equal(clean.includes('asp-controller'), false)
    assert.equal(clean.includes('routerlink'), false)
    assert.equal(clean.includes('hx-get'), false)
    assert.equal(clean.includes('window.location'), false)
    assert.equal(clean.includes('/Auth/Login'), false)
    assert.match(clean, /classList\.toggle/)

    assert.equal(isNavigationScript('window.location.href = "/login"'), true)
    assert.equal(isNavigationScript('el.classList.toggle("active")'), false)

    assert.equal(escapeRazor('@keyframes fade { from { opacity: 0; } }').startsWith('@@keyframes'), true)
    assert.match(htmlToJsx('<label for="a" class="lbl"><br></label>'), /htmlFor="a" className="lbl"/)
  })

  it('biến thể Part (variants/props) thay thế placeholder nhất quán giữa parser và buildPartInsertItem', () => {
    const part = {
      id: 'cta',
      name: 'Nút CTA',
      html: '<button class="btn {{tone}}">{{label}}</button>',
      css: '.btn { background: {{bg}}; }',
      props: [
        { key: 'label', label: 'Nhãn', defaultValue: 'Bắt đầu' },
        { key: 'tone', label: 'Kiểu', defaultValue: 'primary' },
        { key: 'bg', label: 'Nền', defaultValue: '#2563eb' },
      ],
      variants: [{ id: 'danger', name: 'Cảnh báo', values: { label: 'Xoá', tone: 'danger', bg: '#dc2626' } }],
    }
    const resolved = resolvePartVariant(part, 'danger')
    assert.match(resolved.html, /class="btn danger">Xoá</)
    assert.match(resolved.css, /#dc2626/)

    const item = buildPartInsertItem(part, 'danger')
    assert.equal(item.html, resolved.html)
    assert.equal(item.css, resolved.css)

    const okParsed = parsePartVariantJson(
      JSON.stringify({ props: [{ name: 'a', label: 'A', defaultValue: '0' }], variants: [{ id: 'v1', name: 'V1', values: { a: '1' } }] }),
    )
    assert.equal(okParsed.ok, true)
    if (okParsed.ok) assert.equal(okParsed.variants.length, 1)
    assert.equal(parsePartVariantJson('not-json').ok, false)
  })

  it('customParts CRUD kiểm tra mã độc, dọn liên kết ngoài và chịu được tệp JSON hỏng', async () => {
    assert.equal(inspectSuspiciousCode('<img src=x onerror="eval(1)">').suspicious, true)
    assert.equal(inspectSuspiciousCode('<div class="card">An toàn</div>').suspicious, false)
    assert.match(sanitizeHtmlForXml('<img src="a.png"><br>A & B'), /<img src="a\.png" \/>[\s\S]*A &amp; B/)
    assert.ok(generatePartPreviewSvg('<div>Hi</div>').startsWith('data:image/svg+xml'))

    await withTempDir('pm-cparts-', async (dir) => {
      // Tệp hỏng không làm crash listCustomParts
      await fs.mkdir(join(dir, '.pixelmind'), { recursive: true })
      await fs.writeFile(join(dir, '.pixelmind', 'custom-parts.json'), '{broken json', 'utf8')
      const empty = await listCustomParts(dir)
      assert.deepEqual(empty.parts, [])

      const saved = await saveCustomPart(dir, {
        name: 'Hero Button',
        html: '<a class="btn" href="/checkout" asp-action="Buy">Mua ngay</a>',
        css: '.btn { color: #fff; }',
      })
      assert.equal(saved.success, true)
      assert.ok(saved.part)
      assert.equal(saved.part.html.includes('/checkout'), false)
      assert.equal(saved.part.html.includes('asp-action'), false)

      const listed = await listCustomParts(dir)
      assert.equal(listed.parts.length, 1)

      const del = await deleteCustomPart(dir, saved.part.id)
      assert.equal(del.success, true)
      assert.equal((await listCustomParts(dir)).parts.length, 0)
    })
  })

  it('partCapture lọc đúng selector token & giữ :root sau @import; partPreview sinh iframe sandbox chặt', () => {
    const matcher = buildSelectorMatcher(new Set(['btn']), new Set(['cta']))
    assert.equal(matcher('.btn'), true)
    assert.equal(matcher('.btn-primary'), false)
    assert.equal(matcher('#cta'), true)
    assert.equal(matcher(':root'), true)

    const css = `@import './vars.css';\n:root { --accent: #f00; }\n.btn { color: var(--accent); }\n.other { color: blue; }`
    const rules = extractMatchedRules(css, matcher)
    assert.ok(rules.some((r) => r.startsWith(':root')))
    assert.ok(rules.some((r) => r.startsWith('.btn')))
    assert.equal(rules.some((r) => r.includes('.other')), false)

    assert.equal(enclosingHtml([]), '')

    const sanitized = sanitizePreviewMarkup(
      '<div>Test</div><script>alert(1)</script><iframe src="https://evil.test"></iframe><object data="x"></object>',
      '@import url("https://evil.test/x.css"); a { color: red; }</style><script>x</script>',
    )
    assert.equal(sanitized.html.includes('<script>'), false)
    assert.equal(sanitized.html.includes('<iframe'), false)
    assert.equal(sanitized.html.includes('<object'), false)
    assert.equal(sanitized.css.includes('@import'), false)
    assert.equal(sanitized.css.includes('</style>'), false)

    const preview = buildPartPreviewDocument('<button class="btn">Chạy thử</button>', '.btn { background: #111; color: #fff; }')
    assert.match(preview.srcDoc, /Content-Security-Policy/i)
    assert.match(preview.srcDoc, /default-src 'none'/)
    assert.ok(preview.virtualWidth > 0)
    assert.equal(detectPartTheme('<div style="background:#0f172a;color:#fff">Dark</div>', ''), 'dark')
    assert.ok(detectPartLayout('<header><nav>A</nav></header>', '').width >= 320)
    assert.equal(shouldUseLivePartPreview({ html: '<div>Hi</div>', preview: '/assets/parts/btn.png', isCustom: false }), true)
    assert.equal(shouldUseLivePartPreview({ html: '<div>Hi</div>', preview: 'data:image/png;base64,AAA', isCustom: true }), false)
    assert.equal(
      shouldUseLivePartPreview({ html: '<div>Hi</div>', preview: 'data:image/png;base64,AAA', isCustom: true, hasVariantOverride: true }),
      true,
    )
  })
})
