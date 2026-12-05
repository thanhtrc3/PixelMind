import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runToolboxMutation } from '../electron/main/toolbox.ts'
import { detectPages } from '../electron/main/projects.ts'
import { pageFileForRoute, isSharedLayoutFile } from '../src/lib/toolboxBridge.ts'
import { buildSelectorMatcher, enclosingHtml, extractMatchedRules } from '../src/lib/partCapture.ts'

const pageTemplate = (title) => `<!doctype html>
<html lang="vi">
  <head><title>${title}</title></head>
  <body>
    <main><h1>${title}</h1></main>
  </body>
</html>
`

async function makeProject() {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-'))
  await fs.mkdir(join(dir, 'about'), { recursive: true })
  await fs.writeFile(join(dir, 'index.html'), pageTemplate('Trang chủ'), 'utf8')
  await fs.writeFile(join(dir, 'about', 'index.html'), pageTemplate('Giới thiệu'), 'utf8')
  return dir
}

test('chèn part vào trang mới ghi đúng tệp trang đó, kèm HTML + CSS + JS', async () => {
  const projectPath = await makeProject()
  const pageFile = join(projectPath, 'about', 'index.html')

  const result = await runToolboxMutation({
    kind: 'insert',
    projectPath,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/about', fullPath: pageFile },
    html: '<div class="pm-card">Xin chào</div>',
    css: '.pm-card{color:red}',
    js: 'console.log("card")',
    dryRun: false,
  })

  assert.equal(result.success, true)
  assert.equal(result.filePath, 'about/index.html')

  const written = await fs.readFile(pageFile, 'utf8')
  assert.ok(written.includes('class="pm-card"'), 'HTML phải nằm trong trang mới')
  assert.ok(written.includes('<style data-pm-toolbox>'), 'CSS phải nằm trong trang mới')
  assert.ok(written.includes('.pm-card{color:red}'), 'Nội dung CSS phải được giữ nguyên')
  assert.ok(written.includes('<script data-pm-toolbox>'), 'JS phải nằm trong trang mới')

  const home = await fs.readFile(join(projectPath, 'index.html'), 'utf8')
  assert.ok(!home.includes('pm-card'), 'Không được ghi part sang trang chủ')
})

test('chèn part vào trang mới chỉ có route (không có fullPath) vẫn đúng trang', async () => {
  const projectPath = await makeProject()

  const htmlResult = await runToolboxMutation({
    kind: 'insert',
    projectPath,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/about' },
    html: '<div class="pm-route-card">Theo route</div>',
    css: '.pm-route-card{margin:0}',
    dryRun: false,
  })
  assert.equal(htmlResult.filePath, 'about/index.html')
  assert.ok((await fs.readFile(join(projectPath, 'about', 'index.html'), 'utf8')).includes('pm-route-card'))

  // Next.js App Router: route /about nằm ở app/about/page.tsx
  const nextPath = await fs.mkdtemp(join(tmpdir(), 'pm-insert-next-'))
  await fs.mkdir(join(nextPath, 'app', 'about'), { recursive: true })
  await fs.writeFile(
    join(nextPath, 'package.json'),
    JSON.stringify({ dependencies: { next: '15.0.0' } }),
    'utf8',
  )
  const tsx = (title) => `export default function Page() {\n  return (\n    <main>\n      <h1>${title}</h1>\n    </main>\n  )\n}\n`
  await fs.writeFile(join(nextPath, 'app', 'page.tsx'), tsx('Trang chủ'), 'utf8')
  await fs.writeFile(join(nextPath, 'app', 'about', 'page.tsx'), tsx('Giới thiệu'), 'utf8')

  const nextResult = await runToolboxMutation({
    kind: 'insert',
    projectPath: nextPath,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/about' },
    html: '<div class="pm-next-card">Next</div>',
    css: '.pm-next-card{color:blue}',
    dryRun: false,
  })
  assert.equal(nextResult.filePath, 'app/about/page.tsx')
  const aboutPage = await fs.readFile(join(nextPath, 'app', 'about', 'page.tsx'), 'utf8')
  assert.ok(aboutPage.includes('className="pm-next-card"'))
  assert.ok(aboutPage.includes('.pm-next-card{color:blue}'))
  assert.ok(!(await fs.readFile(join(nextPath, 'app', 'page.tsx'), 'utf8')).includes('pm-next-card'))
})

test('pageFileForRoute khớp route của trang đang mở', () => {
  const pages = [
    { id: '1', route: '/', title: 'Trang chủ', filePath: 'index.html' },
    { id: '2', route: '/about', title: 'Giới thiệu', filePath: 'about/index.html' },
    { id: '3', route: '/lien-he', title: 'Liên hệ' },
  ]
  assert.equal(pageFileForRoute(pages, '/about'), 'about/index.html')
  assert.equal(pageFileForRoute(pages, '/about/?preview=true'), 'about/index.html')
  assert.equal(pageFileForRoute(pages, '/ABOUT'), 'about/index.html')
  assert.equal(pageFileForRoute(pages, '/lien-he'), '', 'trang chỉ có metadata thì không có tệp')
  assert.equal(pageFileForRoute(pages, '/khong-ton-tai'), '')
  assert.equal(pageFileForRoute(undefined, '/'), '')
})

test('trang không có tệp nguồn thì báo lỗi, không chèn bừa sang trang/layout khác', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-razor-'))
  await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const home = join(dir, 'Views', 'Home', 'Index.cshtml')
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  await fs.writeFile(home, '<main><h1>Trang chủ</h1></main>\n', 'utf8')
  await fs.writeFile(layout, '<html><body>@RenderBody()</body></html>\n', 'utf8')

  const result = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/Home/test' },
    html: '<div class="pm-card">Part</div>',
    css: '.pm-card{color:red}',
    dryRun: false,
  })

  assert.equal(result.success, false)
  assert.match(result.error, /chưa có tệp/)
  assert.ok(!(await fs.readFile(home, 'utf8')).includes('pm-card'), 'không được ghi vào trang chủ')
  assert.ok(!(await fs.readFile(layout, 'utf8')).includes('pm-card'), 'không được ghi vào layout')
})

test('không chèn part vào view dùng chung (_Layout) khi không khớp phần tử', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-layout-'))
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  await fs.writeFile(layout, '<html><body>@RenderBody()</body></html>\n', 'utf8')

  const result = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/Account', fullPath: layout },
    html: '<div class="pm-card">Part</div>',
    dryRun: false,
  })

  assert.equal(result.success, false)
  assert.ok(!(await fs.readFile(layout, 'utf8')).includes('pm-card'))
})

test('buildSelectorMatcher khớp trọn token, tránh Bootstrap chiếm hết CSS của part', () => {
  const hit = buildSelectorMatcher(new Set(['btn', 'auth-card']), new Set(['auth-title']))
  assert.equal(hit('.btn'), true)
  assert.equal(hit('.btn:hover'), true)
  assert.equal(hit('.btn-primary'), false, '.btn không được khớp .btn-primary')
  assert.equal(hit('.auth-card h2'), true)
  assert.equal(hit('.btn-group > .btn'), true)
  assert.equal(hit('#auth-title'), true)
  assert.equal(hit('h2'), false)
  assert.equal(hit(':root'), true, 'biến CSS của design token phải được giữ')
})

test('extractMatchedRules giữ :root design token đứng sau @import', () => {
  // site.css bắt đầu bằng 2 @import; nếu không lọc, `@import ...;` dính vào selector `:root`
  // và mất biến --gold/--ink khiến part không style được.
  const css = `@import './variables.css';
@import url('https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&display=swap');
@import url("https://fonts.example.com/x.css?v=1;2");

/* comment */
:root {
  --gold: #e6bd75;
  --ink: #f7f2e8;
}
.auth-card { color: var(--ink); }
.unrelated { color: red; }
`
  const hit = buildSelectorMatcher(new Set(['auth-card']), new Set())
  const rules = extractMatchedRules(css, hit)
  assert.ok(rules.some((rule) => rule.startsWith(':root {')), ':root phải được giữ')
  assert.ok(rules.some((rule) => rule.startsWith('.auth-card {')), 'rule của part phải được giữ')
  assert.ok(!rules.some((rule) => rule.includes('.unrelated')), 'rule không liên quan phải bị bỏ')
})

test('enclosingHtml giữ tổ tiên chung để CSS phụ thuộc ancestor còn khớp', () => {
  const doc = { body: null, documentElement: null }
  const el = (tag, children = []) => {
    const node = {
      nodeType: 1,
      tag,
      children: [],
      parentElement: null,
      ownerDocument: doc,
      get childNodes() {
        return node.children
      },
      appendChild(child) {
        child.parentElement = node
        node.children.push(child)
        return child
      },
      contains(other) {
        return other === node || node.children.some((child) => child.contains?.(other))
      },
      cloneNode(deep) {
        const copy = el(tag)
        if (deep) for (const child of node.children) copy.appendChild(child.cloneNode(true))
        return copy
      },
      get outerHTML() {
        return `<${tag}>${node.children.map((child) => child.outerHTML).join('')}</${tag}>`
      },
    }
    for (const child of children) node.appendChild(child)
    return node
  }

  const heading = el('div')
  const title = el('h2')
  const subtitle = el('p')
  heading.appendChild(title)
  heading.appendChild(subtitle)
  const form = el('form')
  const label = el('label')
  const input = el('input')
  form.appendChild(label)
  form.appendChild(input)
  const card = el('section', [heading, form])
  doc.body = el('body', [card])
  doc.documentElement = el('html', [doc.body])

  const html = enclosingHtml([title, label, input])
  assert.ok(html.startsWith('<section>'), 'phải giữ wrapper .auth-card/section')
  assert.ok(html.includes('<h2></h2>'), 'phải giữ phần tử được chọn')
  assert.ok(html.includes('<form><label></label><input></input></form>'), 'phải giữ chuỗi tổ tiên của vùng chọn')
  assert.ok(!html.includes('<p>'), 'không kéo theo phần tử không được chọn')

  assert.equal(enclosingHtml([title]), '', 'một phần tử thì giữ nguyên outerHTML như cũ')

  const outside = el('footer')
  doc.body.appendChild(outside)
  assert.equal(enclosingHtml([title, outside]), '', 'tổ tiên chung là body thì không bọc')
})

test('reparent khớp đúng thẻ anh em trong <nav> (không bắt nhầm <a> đứng trước nó) và gỡ offset kéo tự do', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-reparent-nav-'))
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  await fs.writeFile(
    layout,
    [
      '<header class="topbar">',
      '  <div class="topbar-in">',
      '    <a class="logo" href="/">PixelShop</a>',
      '    <a style="position: relative; left: 48px; top: 2px;" href="/">Trang chủ</a>',
      '    <nav>',
      '      <a href="/Product">Kho hàng</a>',
      '    </nav>',
      '  </div>',
      '</header>',
      '',
    ].join('\n'),
    'utf8',
  )

  const result = await runToolboxMutation({
    kind: 'reparent',
    projectPath: dir,
    target: { tagName: 'a', textSnippet: 'Trang chủ', fullPath: layout },
    targetParent: { tagName: 'nav', textSnippet: 'Trang chủ Kho hàng' },
    targetSibling: { tagName: 'a', textSnippet: 'Kho hàng' },
    placement: 'before',
    dryRun: false,
  })

  assert.equal(result.success, true)
  const updated = await fs.readFile(layout, 'utf8')
  const navMatch = updated.match(/<nav>([\s\S]*?)<\/nav>/)
  assert.ok(navMatch, 'phải giữ thẻ <nav>')
  assert.ok(navMatch[1].includes('Trang chủ'), 'Trang chủ phải nằm bên trong <nav>')
  assert.ok(navMatch[1].indexOf('Trang chủ') < navMatch[1].indexOf('Kho hàng'), 'Trang chủ phải đứng trước Kho hàng trong <nav>')
  assert.ok(!navMatch[1].includes('left: 48px'), 'phải gỡ tọa độ kéo tự do cũ khi đổi khung cha')
})

test('delete và delete-batch tuyệt đối không được xoá vùng <main>@RenderBody()</main> trong _Layout.cshtml', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-protect-renderbody-'))
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  const original = [
    '<body>',
    '  <header>Header</header>',
    '  <main>',
    '    @RenderBody()',
    '  </main>',
    '  <footer>Footer</footer>',
    '</body>',
    '',
  ].join('\n')
  await fs.writeFile(layout, original, 'utf8')

  const resSingle = await runToolboxMutation({
    kind: 'delete',
    projectPath: dir,
    target: { tagName: 'main', fullPath: layout, lineNumber: 3 },
    dryRun: false,
  })
  assert.equal(resSingle.success, false)
  assert.match(resSingle.error, /@RenderBody/, 'Phải báo rõ lý do bảo vệ @RenderBody thay vì báo không tìm thấy')

  const resWithoutFullPath = await runToolboxMutation({
    kind: 'delete',
    projectPath: dir,
    target: { tagName: 'main', currentPath: '/' },
    dryRun: false,
  })
  assert.equal(resWithoutFullPath.success, false)
  assert.match(resWithoutFullPath.error, /@RenderBody/)

  const resDup = await runToolboxMutation({
    kind: 'duplicate',
    projectPath: dir,
    target: { tagName: 'main', fullPath: layout, lineNumber: 3 },
    dryRun: false,
  })
  assert.equal(resDup.success, false)
  assert.match(resDup.error, /@RenderBody/)

  const resBatch = await runToolboxMutation({
    kind: 'delete-batch',
    projectPath: dir,
    targets: [{ tagName: 'main', fullPath: layout, lineNumber: 3 }],
    dryRun: false,
  })
  assert.equal(resBatch.success, false)
  assert.match(resBatch.error, /@RenderBody/)
  assert.equal(await fs.readFile(layout, 'utf8'), original, 'phải giữ nguyên @RenderBody()')

  // Sửa class/id trên thẻ mở <main> vẫn an toàn và giữ nguyên @RenderBody(), còn ghi đè text thì bị chặn
  const resText = await runToolboxMutation({
    kind: 'attributes',
    projectPath: dir,
    target: { tagName: 'main', fullPath: layout, lineNumber: 3 },
    text: 'Ghi đè mất RenderBody',
    dryRun: false,
  })
  assert.equal(resText.success, false)
  assert.match(resText.error, /@RenderBody/)

  const resAttr = await runToolboxMutation({
    kind: 'attributes',
    projectPath: dir,
    target: { tagName: 'main', fullPath: layout, lineNumber: 3 },
    attributes: { class: 'page-main' },
    dryRun: false,
  })
  assert.equal(resAttr.success, true)
  const afterAttr = await fs.readFile(layout, 'utf8')
  assert.ok(afterAttr.includes('<main class="page-main">'))
  assert.ok(afterAttr.includes('@RenderBody()'))
})

test('chèn part khi target.fullPath trỏ nhầm vào _Layout.cshtml vẫn ghi đúng vào Views/Tests.cshtml theo route', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-razor-layout-fallback-'))
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  const testView = join(dir, 'Views', 'Tests.cshtml')
  const layoutContent = '<html><body><header><a class="btn-login">Đăng nhập</a></header><main>@RenderBody()</main></body></html>\n'
  await fs.writeFile(layout, layoutContent, 'utf8')
  await fs.writeFile(testView, '@{\n    ViewData["Title"] = "Tests";\n}\n', 'utf8')

  const result = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: {
      tagName: 'a',
      className: 'btn-login',
      textSnippet: 'Đăng nhập',
      currentPath: '/tests',
      fullPath: layout,
      placement: 'after',
    },
    html: '<p class="pm-inserted-p">Đoạn văn mới</p>',
    css: '.pm-inserted-p { color: #111; }',
    js: 'const email = "a@b.com";',
    dryRun: false,
  })

  assert.equal(result.success, true)
  assert.equal(result.filePath, 'Views/Tests.cshtml')
  const written = await fs.readFile(testView, 'utf8')
  assert.ok(written.includes('pm-inserted-p'), 'HTML phải được ghi vào Views/Tests.cshtml')
  assert.ok(written.includes('<style data-pm-toolbox>'), 'CSS phải được ghi vào Views/Tests.cshtml')
  assert.ok(written.includes('a@@b.com'), 'JS trong Razor phải được escape ký tự @')
  assert.equal(await fs.readFile(layout, 'utf8'), layoutContent, '_Layout.cshtml tuyệt đối không được bị sửa')
})

test('chèn part vào dự án ASP.NET lồng thư mục con và route chi tiết có ID ở cuối', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-razor-nested-'))
  await fs.mkdir(join(dir, 'ToanVanShop', 'Views', 'Product'), { recursive: true })
  const nestedTest = join(dir, 'ToanVanShop', 'Views', 'Tests.cshtml')
  const detailView = join(dir, 'ToanVanShop', 'Views', 'Product', 'Details.cshtml')
  await fs.writeFile(nestedTest, '@{\n    ViewData["Title"] = "Tests";\n}\n', 'utf8')
  await fs.writeFile(detailView, '<main><h1>Chi tiết</h1></main>\n', 'utf8')

  const nestedRes = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/tests#section-1' },
    html: '<div class="pm-nested-part">Nested</div>',
    dryRun: false,
  })
  assert.equal(nestedRes.success, true)
  assert.equal(nestedRes.filePath, 'ToanVanShop/Views/Tests.cshtml')
  assert.ok((await fs.readFile(nestedTest, 'utf8')).includes('pm-nested-part'))

  const detailRes = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: { uid: 'pm_body', placement: 'inside', currentPath: '/Product/Details/42' },
    html: '<div class="pm-detail-part">Detail</div>',
    dryRun: false,
  })
  assert.equal(detailRes.success, true)
  assert.equal(detailRes.filePath, 'ToanVanShop/Views/Product/Details.cshtml')
  assert.ok((await fs.readFile(detailView, 'utf8')).includes('pm-detail-part'))
})

test('route không có tệp nguồn vẫn báo lỗi dù target khớp text ở trang chủ và _Layout', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-insert-missing-route-'))
  await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
  await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
  const home = join(dir, 'Views', 'Home', 'Index.cshtml')
  const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
  const homeContent = '<main><a class="btn-login">Đăng nhập</a></main>\n'
  const layoutContent = '<html><body><header><a class="btn-login">Đăng nhập</a></header>@RenderBody()</body></html>\n'
  await fs.writeFile(home, homeContent, 'utf8')
  await fs.writeFile(layout, layoutContent, 'utf8')

  const res = await runToolboxMutation({
    kind: 'insert',
    projectPath: dir,
    target: { tagName: 'a', className: 'btn-login', textSnippet: 'Đăng nhập', currentPath: '/missing' },
    html: '<div class="pm-should-not-leak">Leak</div>',
    dryRun: false,
  })

  assert.equal(res.success, false)
  assert.equal(await fs.readFile(home, 'utf8'), homeContent, 'không được ghi nhầm sang Views/Home/Index.cshtml')
  assert.equal(await fs.readFile(layout, 'utf8'), layoutContent, 'không được ghi nhầm sang _Layout.cshtml')
})

test('pageFileForRoute hỗ trợ hash/tham số động và isSharedLayoutFile nhận diện tệp layout dùng chung', () => {
  const pages = [
    { id: '0', route: '/Home', title: 'Home', filePath: 'Views/Home/Index.cshtml' },
    { id: '1', route: '/tests', title: 'Tests', filePath: 'Views/Tests.cshtml' },
    { id: '2', route: '/Product/Details', title: 'Details', filePath: 'Views/Product/Details.cshtml', sampleParams: ['1', '2'] },
    { id: '3', route: '/Product/Edit/:id', title: 'Edit', filePath: 'Views/Product/Edit.cshtml' },
  ]
  assert.equal(pageFileForRoute(pages, '/'), 'Views/Home/Index.cshtml')
  assert.equal(pageFileForRoute(pages, '/Home'), 'Views/Home/Index.cshtml')
  assert.equal(pageFileForRoute(pages, 'tests#top'), 'Views/Tests.cshtml')
  assert.equal(pageFileForRoute(pages, '/Product/Details/99'), 'Views/Product/Details.cshtml')
  assert.equal(pageFileForRoute(pages, '/Product/Edit/7'), 'Views/Product/Edit.cshtml')
  assert.equal(pageFileForRoute(pages, '/tests/other'), '')

  assert.equal(isSharedLayoutFile('Views/Shared/_Layout.cshtml'), true)
  assert.equal(isSharedLayoutFile('D:\\Proj\\Views\\Shared\\_Header.cshtml'), true)
  assert.equal(isSharedLayoutFile('Views/Tests.cshtml'), false)
  assert.equal(isSharedLayoutFile(undefined), false)
})

test('ASP.NET Core MVC có sẵn index.html ở gốc không bị index.html chiếm route / hoặc hút mất part khi chèn', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-aspnet-root-html-'))
  await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
  const homeView = join(dir, 'Views', 'Home', 'Index.cshtml')
  const strayHtml = join(dir, 'index.html')
  const strayOriginal = '<!doctype html><html><body><h1>Static leftover</h1></body></html>\n'
  await fs.writeFile(homeView, '<section class="hero"><h1>PixelShop</h1></section>\n', 'utf8')
  await fs.writeFile(strayHtml, strayOriginal, 'utf8')

  try {
    // 1. detectPages không thêm root index.html vào danh sách trang của ASP.NET Core MVC
    const detected = await detectPages(dir)
    assert.equal(
      detected.some((p) => p.route === '/Home' && p.filePath === 'Views/Home/Index.cshtml'),
      true,
    )
    assert.equal(
      detected.some((p) => (p.filePath || '').toLowerCase() === 'index.html'),
      false,
      'index.html ở gốc dự án ASP.NET Core không được đăng ký làm trang /',
    )

    // 2. Ngay cả khi store cũ còn lưu cả / -> index.html lẫn /Home -> Views/Home/Index.cshtml,
    // pageFileForRoute('/') vẫn ưu tiên Views/Home/Index.cshtml
    const staleCachedPages = [
      { id: '1', route: '/Home', title: 'Home', filePath: 'Views/Home/Index.cshtml' },
      { id: '2', route: '/', title: 'Legacy', filePath: 'index.html' },
    ]
    assert.equal(pageFileForRoute(staleCachedPages, '/'), 'Views/Home/Index.cshtml')
    assert.equal(pageFileForRoute(staleCachedPages, '/Home'), 'Views/Home/Index.cshtml')

    // 3. runToolboxMutation bỏ qua stale fullPath trỏ về root index.html và ghi đúng vào Views/Home/Index.cshtml
    const res = await runToolboxMutation({
      kind: 'insert',
      projectPath: dir,
      target: { uid: 'pm_body', placement: 'inside', currentPath: '/', fullPath: strayHtml },
      html: '<section class="pm-inserted"><h2>Tiêu đề section</h2></section>',
      dryRun: false,
    })
    assert.equal(res.success, true)
    assert.equal(res.filePath, 'Views/Home/Index.cshtml')
    assert.ok((await fs.readFile(homeView, 'utf8')).includes('Tiêu đề section'))
    assert.equal(await fs.readFile(strayHtml, 'utf8'), strayOriginal, 'không được ghi part vào index.html gốc')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('dự án web tĩnh thuần vẫn nhận diện index.html ở gốc như bình thường', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-static-detect-'))
  await fs.writeFile(join(dir, 'index.html'), '<html><head><title>Static</title></head><body>Hi</body></html>', 'utf8')
  try {
    const detected = await detectPages(dir)
    assert.equal(detected.some((p) => p.route === '/' && p.filePath === 'index.html'), true)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
