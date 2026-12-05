import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  inspectSuspiciousCode,
  generatePartPreviewSvg,
  listCustomParts,
  saveCustomPart,
  deleteCustomPart,
} from '../electron/main/customParts.ts'
import { isNavigationScript, stripPartExternalLinks } from '../shared/toolbox.ts'

test('inspectSuspiciousCode detects dangerous scripts and patterns', () => {
  // Safe HTML
  assert.equal(inspectSuspiciousCode('<div class="card"><h1>Hello</h1></div>').suspicious, false)
  assert.equal(inspectSuspiciousCode('<button onclick="alert(1)">Click</button>').suspicious, false)

  // Dangerous scripts
  const scriptTest = inspectSuspiciousCode('<div class="box"><script>alert("hack")</script></div>')
  assert.equal(scriptTest.suspicious, true)
  assert.ok(scriptTest.reasons.some((r) => r.includes('<script>')))

  // Dangerous javascript: URL
  const jsUrlTest = inspectSuspiciousCode('<a href="javascript:doSomething()">Link</a>')
  assert.equal(jsUrlTest.suspicious, true)
  assert.ok(jsUrlTest.reasons.some((r) => r.includes('javascript:')))

  // Dangerous eval or cookie theft in event handler
  const evalTest = inspectSuspiciousCode('<img src="x" onerror="eval(atob(\'xyz\'))" />')
  assert.equal(evalTest.suspicious, true)
  assert.ok(evalTest.reasons.some((r) => r.includes('eval()') || r.includes('trình xử lý sự kiện')))
})

test('generatePartPreviewSvg generates a valid SVG data URI with void tags self-closing', () => {
  const svgData = generatePartPreviewSvg('<input class="form-control" placeholder="Tìm kiếm">', '.form-control { color: red; }')
  assert.ok(svgData.startsWith('data:image/svg+xml;base64,'))
  const decoded = Buffer.from(svgData.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8')
  assert.ok(decoded.includes('<input class="form-control" placeholder="Tìm kiếm" />'))
  assert.ok(decoded.includes('.form-control { color: red; }'))
})

test('save, list and delete custom parts workflow', async () => {
  const tempDir = await fs.mkdtemp(join(tmpdir(), 'pm-parts-test-'))
  try {
    // 1. Initial list is empty
    const initList = await listCustomParts(tempDir)
    assert.equal(initList.success, true)
    assert.equal(initList.parts.length, 0)

    // 2. Reject empty name or html
    const emptyNameRes = await saveCustomPart(tempDir, { name: '', html: '<div>test</div>' })
    assert.equal(emptyNameRes.success, false)

    const emptyHtmlRes = await saveCustomPart(tempDir, { name: 'Card', html: '' })
    assert.equal(emptyHtmlRes.success, false)

    // 3. Reject suspicious code
    const dangerRes = await saveCustomPart(tempDir, {
      name: 'Bad Part',
      html: '<script>document.cookie = "stolen"</script>',
    })
    assert.equal(dangerRes.success, false)
    assert.ok(dangerRes.error.includes('Phát hiện mã đáng nghi'))

    // 4. Save valid part
    const saveRes = await saveCustomPart(tempDir, {
      name: 'Thẻ bài viết (Card)',
      description: 'Khối card giới thiệu sản phẩm',
      html: '<div class="product-card"><h3>Sản phẩm A</h3><p>Giá: 100k</p></div>',
      css: '.product-card { padding: 16px; border: 1px solid #ccc; }',
    })
    assert.equal(saveRes.success, true)
    assert.ok(saveRes.part?.id)
    assert.equal(saveRes.part?.name, 'Thẻ bài viết (Card)')
    assert.ok(saveRes.part?.preview?.startsWith('data:image/svg+xml;base64,'))

    // 5. List parts
    const listRes = await listCustomParts(tempDir)
    assert.equal(listRes.success, true)
    assert.equal(listRes.parts.length, 1)
    assert.equal(listRes.parts[0].name, 'Thẻ bài viết (Card)')

    // 6. Delete part
    const delRes = await deleteCustomPart(tempDir, saveRes.part.id)
    assert.equal(delRes.success, true)

    // 7. Verify deletion
    const postDelList = await listCustomParts(tempDir)
    assert.equal(postDelList.parts.length, 0)
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
})

test('luu va doc lai duoc props/variants cua Part', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-parts-variants-'))
  const saved = await saveCustomPart(dir, {
    name: 'Nút',
    html: '<button class="btn {{tone}}">{{label}}</button>',
    props: [{ name: 'tone', defaultValue: 'primary' }, { name: 'label', defaultValue: 'Mua' }],
    variants: [{ id: 'danger', name: 'Nguy hiểm', values: { tone: 'danger' } }],
  })
  assert.equal(saved.success, true)
  const listed = await listCustomParts(dir)
  const part = listed.parts.find((p) => p.id === saved.part.id)
  assert.equal(part.variants.length, 1)
  assert.equal(part.variants[0].id, 'danger')
  assert.equal(part.props.length, 2)
})

test('Part cu khong co props/variants van doc duoc', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-parts-legacy-'))
  await fs.mkdir(join(dir, '.pixelmind'), { recursive: true })
  await fs.writeFile(
    join(dir, '.pixelmind', 'custom-parts.json'),
    JSON.stringify({
      version: 1,
      parts: [{ id: 'old_1', name: 'Cũ', description: '', html: '<div>{{x}}</div>', language: 'html', tags: [], createdAt: 1, updatedAt: 1 }],
    }),
  )
  const listed = await listCustomParts(dir, dir)
  assert.equal(listed.parts.length, 1)
  assert.equal(listed.parts[0].variants, undefined)
  assert.equal(listed.parts[0].html, '<div>{{x}}</div>')
})

test('tu choi bien the chua ma nguy hiem hoac ten prop sai', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-parts-bad-'))
  const bad = await saveCustomPart(dir, {
    name: 'Xấu',
    html: '<div>{{v}}</div>',
    props: [{ name: 'v', defaultValue: 'ok' }],
    variants: [{ id: 'a', name: 'A', values: { v: '<script>alert(1)</script>' } }],
  })
  assert.equal(bad.success, false)
  assert.match(bad.error, /đáng nghi|nguy hiểm/i)

  const badName = await saveCustomPart(dir, {
    name: 'Sai tên',
    html: '<div></div>',
    props: [{ name: '1 bad', defaultValue: 'x' }],
  })
  assert.equal(badName.success, false)
})

test('stripPartExternalLinks và saveCustomPart tách sạch liên kết trang/controller, giữ nguyên HTML/CSS/UI', async () => {
  const raw = [
    '<div class="nav-wrap">',
    '  <a href="/Auth/Login" asp-controller="Auth" asp-action="Login" target="_blank" rel="noopener" class="btn-login">Đăng nhập</a>',
    '  <a href="{{ctaUrl}}" class="btn-dyn">{{label}}</a>',
    '  <form action="/Product/Create" method="post"><button formaction="/Product/Draft" onclick="window.location.href=\'/home\'">Gửi</button></form>',
    '  <button routerlink="/cart" hx-get="/api/cart" data-href="/cart" onclick="alert(1)">UI</button>',
    '  <img src="/img/logo.png" alt="Logo" />',
    '</div>',
  ].join('\n')

  const cleaned = stripPartExternalLinks(raw)
  assert.ok(!cleaned.includes('/Auth/Login'), 'phải trung hoà href dẫn sang trang khác')
  assert.ok(!cleaned.includes('asp-controller'), 'phải gỡ asp-controller')
  assert.ok(!cleaned.includes('asp-action'), 'phải gỡ asp-action')
  assert.ok(!cleaned.includes('target="_blank"'), 'phải gỡ target="_blank" trên link đã trung hoà')
  assert.ok(cleaned.includes('href="#"'), 'giữ href="#" để bảo toàn style thẻ <a>')
  assert.ok(cleaned.includes('href="{{ctaUrl}}"'), 'giữ placeholder biến thể {{...}}')
  assert.ok(!cleaned.includes('/Product/Create'), 'phải trung hoà form action')
  assert.ok(!cleaned.includes('formaction='), 'phải gỡ formaction')
  assert.ok(!cleaned.includes('window.location'), 'phải gỡ onclick chuyển trang')
  assert.ok(!cleaned.includes('routerlink='), 'phải gỡ routerlink')
  assert.ok(!cleaned.includes('hx-get='), 'phải gỡ hx-get')
  assert.ok(!cleaned.includes('data-href='), 'phải gỡ data-href')
  assert.ok(cleaned.includes('onclick="alert(1)"'), 'giữ nguyên handler UI không chuyển trang')
  assert.ok(cleaned.includes('src="/img/logo.png"'), 'giữ nguyên thẻ ảnh')

  assert.equal(isNavigationScript('window.location.href = "/login"'), true)
  assert.equal(isNavigationScript('el.classList.toggle("open")'), false)

  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-parts-clean-links-'))
  try {
    const saved = await saveCustomPart(dir, {
      name: 'Nút đăng nhập',
      html: '<a href="/Auth/Login" asp-action="Login" class="btn-login">Đăng nhập</a>',
      css: '.btn-login { background: red; }',
    })
    assert.equal(saved.success, true)
    assert.ok(!saved.part.html.includes('/Auth/Login'))
    assert.ok(!saved.part.html.includes('asp-action'))
    assert.ok(saved.part.html.includes('href="#"'))
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})

