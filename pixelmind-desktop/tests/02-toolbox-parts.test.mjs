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

  it('PM-QA-006: writeToolboxFile bắt buộc projectPath + realpath, chặn traversal qua target.currentPath và symlink/junction thoát dự án', async () => {
    await withTempDir('pm-tb-sec-', async (outerDir) => {
      const projDir = join(outerDir, 'project')
      const outsideDir = join(outerDir, 'outside')
      await fs.mkdir(projDir, { recursive: true })
      await fs.mkdir(outsideDir, { recursive: true })

      const outsideHtml = join(outsideDir, 'index.html')
      const outsideSib = join(outerDir, 'outside.html')
      await fs.writeFile(outsideHtml, '<html><body><h1>Outside</h1></body></html>\n', 'utf8')
      await fs.writeFile(outsideSib, '<html><body><h1>OutsideSib</h1></body></html>\n', 'utf8')
      await fs.writeFile(join(projDir, 'index.html'), '<html><body><h1>Inside</h1></body></html>\n', 'utf8')

      // 1. writeToolboxFile thiếu hoặc rỗng projectPath phải bị từ chối tuyệt đối
      const noProjTarget = join(outsideDir, 'pwn-no-proj.txt')
      const noProjRes = await writeToolboxFile({ fullPath: noProjTarget, text: 'pwned' })
      assert.equal(noProjRes.success, false)
      await assert.rejects(() => fs.access(noProjTarget))

      const emptyProjRes = await writeToolboxFile({ projectPath: '', fullPath: noProjTarget, text: 'pwned' })
      assert.equal(emptyProjRes.success, false)
      await assert.rejects(() => fs.access(noProjTarget))

      // 2. writeToolboxFile chặn NTFS ADS và ghi trực tiếp lên root
      const adsRes = await writeToolboxFile({ projectPath: projDir, fullPath: join(projDir, 'index.html:evil'), text: 'x' })
      assert.equal(adsRes.success, false)
      const rootRes = await writeToolboxFile({ projectPath: projDir, fullPath: projDir, text: 'x' })
      assert.equal(rootRes.success, false)

      // 3. toolbox:mutate với target.currentPath='/../outside' không được đọc/ghi ra ngoài projectPath
      const routeTravRes = await runToolboxMutation({
        kind: 'insert',
        projectPath: projDir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '/../outside' },
        html: '<div class="pwn">PWN</div>',
        dryRun: false,
      })
      assert.equal(routeTravRes.success, false)
      assert.equal((await fs.readFile(outsideHtml, 'utf8')).includes('PWN'), false)
      assert.equal((await fs.readFile(outsideSib, 'utf8')).includes('PWN'), false)

      const winSlashTrav = await runToolboxMutation({
        kind: 'insert',
        projectPath: projDir,
        target: { uid: 'pm_body', placement: 'inside', currentPath: '\\..\\outside' },
        html: '<div class="pwn">PWN</div>',
        dryRun: false,
      })
      assert.equal(winSlashTrav.success, false)
      assert.equal((await fs.readFile(outsideHtml, 'utf8')).includes('PWN'), false)

      // 4. Junction / symlink bên trong dự án trỏ ra ngoài dự án phải bị chặn ở cả writeToolboxFile lẫn runToolboxMutation
      const linkDir = join(projDir, 'linked-out')
      await fs.symlink(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
      const linkedFile = join(linkDir, 'index.html')

      const symWriteRes = await writeToolboxFile({
        projectPath: projDir,
        fullPath: linkedFile,
        text: '<html><body>HACKED</body></html>',
      })
      assert.equal(symWriteRes.success, false)
      assert.equal((await fs.readFile(outsideHtml, 'utf8')).includes('HACKED'), false)

      const symMutateRes = await runToolboxMutation({
        kind: 'insert',
        projectPath: projDir,
        target: { uid: 'pm_body', placement: 'inside', fullPath: linkedFile, currentPath: '/linked-out' },
        html: '<div class="sym-pwn">PWN</div>',
        dryRun: false,
      })
      assert.equal(symMutateRes.success, false)
      assert.equal((await fs.readFile(outsideHtml, 'utf8')).includes('sym-pwn'), false)

      const symBatchRes = await runToolboxMutation({
        kind: 'delete-batch',
        projectPath: projDir,
        targets: [{ tagName: 'h1', textSnippet: 'Outside', fullPath: linkedFile }],
        dryRun: false,
      })
      assert.equal(symBatchRes.success, false)
      assert.match(await fs.readFile(outsideHtml, 'utf8'), /Outside/)

      // 5. Nếu .pixelmind là symlink/junction trỏ ra ngoài dự án, backupFile không được mkdir ngoài dự án và backupPath phải là undefined
      const symMetaProj = join(outerDir, 'sym-meta-proj')
      const symMetaOutside = join(outerDir, 'sym-meta-outside')
      await fs.mkdir(symMetaProj, { recursive: true })
      await fs.mkdir(symMetaOutside, { recursive: true })
      await fs.symlink(symMetaOutside, join(symMetaProj, '.pixelmind'), process.platform === 'win32' ? 'junction' : 'dir')
      const symMetaPage = join(symMetaProj, 'index.html')
      await fs.writeFile(symMetaPage, '<p>V1</p>\n', 'utf8')
      const symMetaRes = await writeToolboxFile({
        projectPath: symMetaProj,
        fullPath: symMetaPage,
        text: '<p>V2</p>\n',
        backup: true,
      })
      assert.equal(symMetaRes.success, true)
      assert.equal(symMetaRes.backupPath, undefined, 'khi backup bị chặn phải trả undefined thay vì chuỗi rỗng')
      await assert.rejects(() => fs.access(join(symMetaOutside, 'backups')), 'không được mkdir backups ngoài dự án qua symlink .pixelmind')
    })
  })

  it('PM-QA-025: sửa xoá thẻ inline, giá trị $1, JSX style={{}}, reparent vào con, comment Razor @* *@ và outlet {children}/@Body/<slot>', async () => {
    await withTempDir('pm-tb-mut-', async (dir) => {
      // 1. Xoá thẻ inline không xoá trọn dòng chứa thẻ khác
      const inlineHtml = join(dir, 'inline.html')
      await fs.writeFile(inlineHtml, '<article><h3>Title</h3><p>Body</p></article>\n', 'utf8')
      const delInline = await runToolboxMutation({
        kind: 'delete',
        projectPath: dir,
        target: { tagName: 'h3', textSnippet: 'Title', fullPath: inlineHtml },
        dryRun: false,
      })
      assert.equal(delInline.success, true)
      assert.equal(await fs.readFile(inlineHtml, 'utf8'), '<article><p>Body</p></article>\n')

      // delete-batch trên nhiều thẻ cùng dòng chỉ xoá đúng các thẻ được chọn
      const batchInline = join(dir, 'batch-inline.html')
      await fs.writeFile(batchInline, '<div><span id="s1">A</span><span id="s2">B</span><span id="s3">C</span></div>\n', 'utf8')
      const delBatchInline = await runToolboxMutation({
        kind: 'delete-batch',
        projectPath: dir,
        targets: [
          { tagName: 'span', id: 's1', fullPath: batchInline },
          { tagName: 'span', id: 's2', fullPath: batchInline },
        ],
        dryRun: false,
      })
      assert.equal(delBatchInline.success, true)
      assert.equal(await fs.readFile(batchInline, 'utf8'), '<div><span id="s3">C</span></div>\n')

      // 2. Giá trị thuộc tính chứa $1 / $& không bị diễn giải nhầm bởi String.prototype.replace
      const formHtml = join(dir, 'form.html')
      await fs.writeFile(formHtml, '<input id="price" placeholder="old" />\n', 'utf8')
      const dollarAttr = await runToolboxMutation({
        kind: 'attributes',
        projectPath: dir,
        target: { tagName: 'input', id: 'price', fullPath: formHtml },
        attributes: { placeholder: '$100 & $& price' },
        dryRun: false,
      })
      assert.equal(dollarAttr.success, true)
      assert.equal(await fs.readFile(formHtml, 'utf8'), '<input id="price" placeholder="$100 & $& price" />\n')

      // 3. Sửa và xoá JSX style={{ ... }} có ngoặc lồng nhau không để thừa dấu }
      const jsxFile = join(dir, 'Card.tsx')
      await fs.writeFile(
        jsxFile,
        'export function Card() {\n  return <div id="box" className="p-2" style={{ color: "red", padding: 8 }}>Hi</div>\n}\n',
        'utf8',
      )
      const updateStyle = await runToolboxMutation({
        kind: 'attributes',
        projectPath: dir,
        target: { tagName: 'div', id: 'box', fullPath: jsxFile },
        attributes: { style: '{{ color: "blue", margin: 4 }}' },
        dryRun: false,
      })
      assert.equal(updateStyle.success, true)
      assert.equal(
        await fs.readFile(jsxFile, 'utf8'),
        'export function Card() {\n  return <div id="box" className="p-2" style={{ color: "blue", margin: 4 }}>Hi</div>\n}\n',
      )

      const removeStyle = await runToolboxMutation({
        kind: 'attributes',
        projectPath: dir,
        target: { tagName: 'div', id: 'box', fullPath: jsxFile },
        attributes: { style: null },
        dryRun: false,
      })
      assert.equal(removeStyle.success, true)
      assert.equal(
        await fs.readFile(jsxFile, 'utf8'),
        'export function Card() {\n  return <div id="box" className="p-2">Hi</div>\n}\n',
      )

      // 4. Chặn reparent phần tử cha vào chính phần tử con của nó
      const nestedHtml = join(dir, 'nested.html')
      const nestedBefore = '<html><body>\n  <section id="outer">\n    <div id="inner"><p>Hi</p></div>\n  </section>\n</body></html>\n'
      await fs.writeFile(nestedHtml, nestedBefore, 'utf8')
      const badReparent = await runToolboxMutation({
        kind: 'reparent',
        projectPath: dir,
        target: { tagName: 'section', id: 'outer', fullPath: nestedHtml },
        targetParent: { tagName: 'div', id: 'inner', fullPath: nestedHtml },
        dryRun: false,
      })
      assert.equal(badReparent.success, false)
      assert.equal(await fs.readFile(nestedHtml, 'utf8'), nestedBefore)

      // 5. Comment Razor @* </main> *@ trước @RenderBody() không được làm vượt bảo vệ Layout Outlet
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      const razorLayout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
      await fs.writeFile(
        razorLayout,
        '<html><body>\n  <main class="shell">\n    @* </main> *@\n    @RenderBody()\n  </main>\n</body></html>\n',
        'utf8',
      )
      const delRazorOutlet = await runToolboxMutation({
        kind: 'delete',
        projectPath: dir,
        target: { tagName: 'main', className: 'shell', fullPath: razorLayout },
        dryRun: false,
      })
      assert.equal(delRazorOutlet.success, false)

      // 6. Bảo vệ layout outlet cho Next.js {children}, Blazor @Body và Vue/Astro <slot>
      for (const [name, markup] of [
        ['layout.tsx', 'export default function Layout({ children }: any) { return <main className="app">{children}</main> }\n'],
        ['MainLayout.razor', '<main class="blazor">@Body</main>\n'],
        ['BaseLayout.astro', '<main class="astro"><slot /></main>\n'],
      ]) {
        const f = join(dir, name)
        await fs.writeFile(f, markup, 'utf8')
        const res = await runToolboxMutation({
          kind: 'delete',
          projectPath: dir,
          target: { tagName: 'main', fullPath: f },
          dryRun: false,
        })
        assert.equal(res.success, false, `phải chặn xoá thẻ chứa outlet trong ${name}`)
      }

      // 7. Inline insert (before/after), duplicate, reparent trên markup 1 dòng (pages.ts:541)
      const oneLine = join(dir, 'one-line.html')
      const oneLineInit = '<article><h3>Title</h3><p>Body text</p><button>OK</button></article>\n'
      await fs.writeFile(oneLine, oneLineInit, 'utf8')

      const dupInline = await runToolboxMutation({
        kind: 'duplicate',
        projectPath: dir,
        target: { tagName: 'h3', textSnippet: 'Title', fullPath: oneLine },
        dryRun: false,
      })
      assert.equal(dupInline.success, true)
      assert.equal(
        await fs.readFile(oneLine, 'utf8'),
        '<article><h3>Title</h3><h3>Title</h3><p>Body text</p><button>OK</button></article>\n',
      )

      await fs.writeFile(oneLine, oneLineInit, 'utf8')
      const insBefore = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { tagName: 'h3', textSnippet: 'Title', placement: 'before', fullPath: oneLine },
        html: '<p>NEW</p>',
        dryRun: false,
      })
      assert.equal(insBefore.success, true)
      assert.equal(
        await fs.readFile(oneLine, 'utf8'),
        '<article><p>NEW</p><h3>Title</h3><p>Body text</p><button>OK</button></article>\n',
      )

      await fs.writeFile(oneLine, oneLineInit, 'utf8')
      const insAfter = await runToolboxMutation({
        kind: 'insert',
        projectPath: dir,
        target: { tagName: 'h3', textSnippet: 'Title', placement: 'after', fullPath: oneLine },
        html: '<p>AFTER</p>',
        dryRun: false,
      })
      assert.equal(insAfter.success, true)
      assert.equal(
        await fs.readFile(oneLine, 'utf8'),
        '<article><h3>Title</h3><p>AFTER</p><p>Body text</p><button>OK</button></article>\n',
      )

      await fs.writeFile(oneLine, oneLineInit, 'utf8')
      const reparentInlineSib = await runToolboxMutation({
        kind: 'reparent',
        projectPath: dir,
        target: { tagName: 'button', textSnippet: 'OK', fullPath: oneLine },
        targetSibling: { tagName: 'h3', textSnippet: 'Title', fullPath: oneLine },
        placement: 'before',
        dryRun: false,
      })
      assert.equal(reparentInlineSib.success, true)
      assert.equal(
        await fs.readFile(oneLine, 'utf8'),
        '<article><button>OK</button><h3>Title</h3><p>Body text</p></article>\n',
      )

      const inlineParentFile = join(dir, 'inline-parent.html')
      await fs.writeFile(inlineParentFile, '<section><div id="box"></div><span id="s1">Hi</span></section>\n', 'utf8')
      const reparentInlineParent = await runToolboxMutation({
        kind: 'reparent',
        projectPath: dir,
        target: { tagName: 'span', id: 's1', fullPath: inlineParentFile },
        targetParent: { tagName: 'div', id: 'box', fullPath: inlineParentFile },
        dryRun: false,
      })
      assert.equal(reparentInlineParent.success, true)
      assert.equal(
        await fs.readFile(inlineParentFile, 'utf8'),
        '<section><div id="box"><span id="s1">Hi</span></div></section>\n',
      )

      // 8. Không chặn nhầm {children} ở component thường (Card.tsx) hoặc text chứa @Body trong MainLayout.razor
      const cardComp = join(dir, 'Card.tsx')
      await fs.writeFile(cardComp, 'export function Card({ children }: any) {\n  return <div className="card">{children}</div>\n}\n', 'utf8')
      const delCard = await runToolboxMutation({
        kind: 'delete',
        projectPath: dir,
        target: { tagName: 'div', className: 'card', fullPath: cardComp },
        dryRun: false,
      })
      assert.equal(delCard.success, true, 'component thường dùng {children} phải xoá được bình thường')

      const docRazor = join(dir, 'MainLayout.razor')
      await fs.writeFile(docRazor, '<section><p id="hint">Dùng @Body trong Blazor</p><main>@Body</main></section>\n', 'utf8')
      const delProseBody = await runToolboxMutation({
        kind: 'delete',
        projectPath: dir,
        target: { tagName: 'p', id: 'hint', fullPath: docRazor },
        dryRun: false,
      })
      assert.equal(delProseBody.success, true, 'văn bản chứa chữ @Body không được bị chặn nhầm là outlet')

      // 9. backup: true tạo bản sao thật trong .pixelmind/backups/ chứa nội dung gốc trước khi ghi
      const backupTarget = join(dir, 'backup-demo.html')
      await fs.writeFile(backupTarget, '<p>Original V1</p>\n', 'utf8')
      const writeWithBackup = await writeToolboxFile({
        projectPath: dir,
        fullPath: backupTarget,
        text: '<p>Updated V2</p>\n',
        backup: true,
      })
      assert.equal(writeWithBackup.success, true)
      assert.ok(writeWithBackup.backupPath, 'phải trả về backupPath thật khi backup=true')
      assert.match(writeWithBackup.backupPath.replace(/\\/g, '/'), /\.pixelmind\/backups\//)
      assert.equal(await fs.readFile(writeWithBackup.backupPath, 'utf8'), '<p>Original V1</p>\n')

      // 10. findAttributeSpan hỗ trợ thuộc tính framework (@click, [disabled]) không chèn trùng
      const vueFile = join(dir, 'Btn.vue')
      await fs.writeFile(vueFile, '<template><button id="b1" @click="oldFn" [disabled]="false">Go</button></template>\n', 'utf8')
      const updFrameworkAttrs = await runToolboxMutation({
        kind: 'attributes',
        projectPath: dir,
        target: { tagName: 'button', id: 'b1', fullPath: vueFile },
        attributes: { '@click': 'newFn', '[disabled]': 'true' },
        dryRun: false,
      })
      assert.equal(updFrameworkAttrs.success, true)
      assert.equal(
        await fs.readFile(vueFile, 'utf8'),
        '<template><button id="b1" @click="newFn" [disabled]="true">Go</button></template>\n',
      )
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

  it('runToolboxMutation kind="wrap" bọc standalone/inline, giữ CRLF, lọc tagName và chặn @RenderBody()', async () => {
    // 1. Standalone có thụt lề + CRLF
    await withTempDir('pm-tb-wrap-', async (dir) => {
      const file = join(dir, 'index.html')
      await fs.writeFile(
        file,
        '<!doctype html>\r\n<html>\r\n<body>\r\n  <section id="s">\r\n    <h1 id="t">Tiêu đề</h1>\r\n  </section>\r\n</body>\r\n</html>\r\n',
        'utf8',
      )
      const res = await runToolboxMutation({
        kind: 'wrap',
        projectPath: dir,
        target: { tagName: 'h1', id: 't', textSnippet: 'Tiêu đề', currentPath: '/' },
        tagName: 'div',
        dryRun: false,
      })
      assert.equal(res.success, true)
      const after = await fs.readFile(file, 'utf8')
      assert.equal(
        after.includes('    <div>\r\n      <h1 id="t">Tiêu đề</h1>\r\n    </div>'),
        true,
        `CRLF wrap sai:\n${JSON.stringify(after)}`,
      )

      // 2. TagName không hợp lệ phải rơi về div
      const badTag = await runToolboxMutation({
        kind: 'wrap',
        projectPath: dir,
        target: { tagName: 'section', id: 's', currentPath: '/' },
        tagName: 'div><script',
        dryRun: true,
      })
      assert.equal(badTag.success, true)
      assert.equal(badTag.newText, undefined)
      assert.equal(typeof badTag.newBlock, 'string')
      assert.equal(badTag.newBlock.includes('<script'), false)
      assert.equal(badTag.newBlock.includes('<div>\r\n    <section id="s">'), true)
    })

    // 3. Inline giữ nguyên chữ anh em
    await withTempDir('pm-tb-wrap-inline-', async (dir) => {
      const file = join(dir, 'index.html')
      await fs.writeFile(file, '<body><p>Xin <span id="hi">chào</span> bạn</p></body>\n', 'utf8')
      const res = await runToolboxMutation({
        kind: 'wrap',
        projectPath: dir,
        target: { tagName: 'span', id: 'hi', textSnippet: 'chào', currentPath: '/' },
        tagName: 'section',
        dryRun: false,
      })
      assert.equal(res.success, true)
      const after = await fs.readFile(file, 'utf8')
      assert.equal(after, '<body><p>Xin <section><span id="hi">chào</span></section> bạn</p></body>\n')
    })

    // 4. Chặn bọc vùng chứa @RenderBody() trong _Layout.cshtml
    await withTempDir('pm-tb-wrap-layout-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      const layout = join(dir, 'Views', 'Shared', '_Layout.cshtml')
      await fs.writeFile(layout, '<body>\n  <main id="outlet">\n    @RenderBody()\n  </main>\n</body>\n', 'utf8')
      const res = await runToolboxMutation({
        kind: 'wrap',
        projectPath: dir,
        target: { tagName: 'main', id: 'outlet', fullPath: layout, lineNumber: 2 },
        dryRun: false,
      })
      assert.equal(res.success, false)
      assert.match(res.error || '', /RenderBody|layout/i)
    })
  })
})
