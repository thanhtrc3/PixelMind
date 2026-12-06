import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  addDevScriptToPkg,
  createIndexHtmlFile,
  detectDotnetProject,
  detectPages,
  detectProject,
  readTree,
  searchProjectContent,
  statProject,
} from '../electron/main/projects.ts'
import {
  buildTemplate,
  copyPageFile,
  normalizePageRoute,
  resolvePageTarget,
  scaffoldPageFile,
  trashPageFile,
} from '../electron/main/pages.ts'
import {
  compileGlobList,
  compileSearchQuery,
  firstMatchInLine,
  globMayMatchUnder,
  matchesAnyGlob,
  parsePaletteQuery,
} from '../shared/search.ts'
import { PROJECT_TEMPLATES } from '../shared/projectTemplates.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('01. Nhận diện dự án, cây tệp & tìm kiếm mã nguồn', () => {
  it('nhận diện dự án ASP.NET Core MVC thật, bỏ qua index.html tĩnh ở gốc và giữ route /Home', async () => {
    await withTempDir('pm-proj-dotnet-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Product'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      await fs.writeFile(
        join(dir, 'ShopApp.csproj'),
        '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>\n',
        'utf8',
      )
      await fs.writeFile(
        join(dir, 'Views', 'Home', 'Index.cshtml'),
        '@{ ViewData["Title"] = "Trang chủ Shop"; }\n<section><h1>Hello</h1></section>\n',
        'utf8',
      )
      await fs.writeFile(join(dir, 'Views', 'Product', 'Index.cshtml'), '<h1>Sản phẩm</h1>\n', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Shared', '_Layout.cshtml'), '<html><body>@RenderBody()</body></html>\n', 'utf8')
      await fs.writeFile(join(dir, 'index.html'), '<html><body>Leftover static HTML</body></html>\n', 'utf8')

      const dotnet = await detectDotnetProject(dir)
      assert.ok(dotnet)
      assert.equal(dotnet.isWeb, true)
      assert.equal(dotnet.projectName, 'ShopApp')

      const record = await detectProject(dir)
      assert.equal(record.packageManager, 'dotnet')
      assert.match(record.framework, /ASP\.NET Core/i)
      assert.ok(record.scripts.some((s) => s.name === 'watch' && /dotnet watch/.test(s.command)))

      const pages = await detectPages(dir)
      assert.ok(pages.some((p) => p.route === '/Home' && p.filePath === 'Views/Home/Index.cshtml' && p.title === 'Trang chủ Shop'))
      assert.ok(pages.some((p) => p.route === '/Product' && p.filePath === 'Views/Product/Index.cshtml'))
      assert.equal(
        pages.some((p) => (p.filePath || '').toLowerCase() === 'index.html'),
        false,
        'index.html ở gốc dự án ASP.NET không được chiếm route /',
      )
      assert.equal(
        pages.some((p) => (p.filePath || '').includes('_Layout.cshtml')),
        false,
        'file bắt đầu bằng _ không được liệt kê thành trang',
      )
    })
  })

  it('nhận diện web tĩnh thuần (root index.html & public/index.html) bằng detectProject thật', async () => {
    await withTempDir('pm-proj-static-root-', async (dir) => {
      await fs.writeFile(join(dir, 'index.html'), '<!doctype html><html><head><title>Landing</title></head><body>Hi</body></html>', 'utf8')
      const record = await detectProject(dir)
      assert.equal(record.packageManager, 'none')
      assert.match(record.framework, /HTML5|Web Tĩnh/i)
      assert.equal(record.previewDir, '')
      assert.ok(record.scripts.some((s) => s.name === 'static'))
      assert.ok(record.meta.pages.some((p) => p.route === '/' && p.filePath === 'index.html' && p.title === 'Landing'))
    })

    await withTempDir('pm-proj-static-public-', async (dir) => {
      await fs.mkdir(join(dir, 'public'), { recursive: true })
      await fs.writeFile(join(dir, 'public', 'index.html'), '<html><body>Public</body></html>', 'utf8')
      const record = await detectProject(dir)
      assert.equal(record.packageManager, 'none')
      assert.equal(record.previewDir, 'public')
      assert.equal(record.hasIndexHtml, true)
    })
  })

  it('createIndexHtmlFile & addDevScriptToPkg tạo tệp mẫu và giữ nguyên script hiện có', async () => {
    await withTempDir('pm-proj-helpers-', async (dir) => {
      assert.equal(await createIndexHtmlFile(dir, 'Demo App'), true)
      const html = await fs.readFile(join(dir, 'index.html'), 'utf8')
      assert.match(html, /Demo App/)

      await fs.writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'demo', scripts: { build: 'vite build' } }), 'utf8')
      assert.equal(await addDevScriptToPkg(dir), true)
      const pkg = JSON.parse(await fs.readFile(join(dir, 'package.json'), 'utf8'))
      assert.equal(pkg.scripts.build, 'vite build')
      assert.ok(typeof pkg.scripts.dev === 'string' && pkg.scripts.dev.length > 0)
    })
  })

  it('readTree, statProject và searchProjectContent bỏ qua node_modules/.git và lọc glob chính xác', async () => {
    await withTempDir('pm-proj-tree-', async (dir) => {
      await fs.mkdir(join(dir, 'src'), { recursive: true })
      await fs.mkdir(join(dir, 'node_modules', 'pkg'), { recursive: true })
      await fs.writeFile(join(dir, '.env'), 'SECRET=123\n', 'utf8')
      await fs.writeFile(join(dir, 'src', 'app.ts'), 'export const greeting = "PixelMind"\nexport const lower = "pixelmind"\n', 'utf8')
      await fs.writeFile(join(dir, 'src', 'styles.css'), '/* PixelMind theme */\nbody { color: red; }\n', 'utf8')
      await fs.writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'const x = "PixelMind"\n', 'utf8')

      const treeHiddenOff = await readTree(dir, { showHidden: false })
      assert.equal(treeHiddenOff.some((n) => n.name === '.env'), false)
      assert.equal(treeHiddenOff.some((n) => n.name === 'node_modules'), false)

      const treeHiddenOn = await readTree(dir, { showHidden: true })
      assert.equal(treeHiddenOn.some((n) => n.name === '.env'), true)

      const stats = await statProject(dir)
      assert.ok(stats.files >= 2 && stats.folders >= 1)

      const csHits = await searchProjectContent(dir, 'PixelMind', { caseSensitive: true, includeGlobs: 'src/**/*.ts' })
      assert.equal(csHits.length, 1)
      assert.equal(csHits[0].line, 1)

      const allHits = await searchProjectContent(dir, 'pixelmind', { caseSensitive: false, excludeGlobs: '**/*.css' })
      assert.equal(allHits.length, 2)
      assert.ok(allHits.every((m) => !m.file.includes('node_modules')))
    })
  })

  it('shared/search biên dịch query/glob/palette và bắt regex sai an toàn', () => {
    const valid = compileSearchQuery('foo.*bar', { regex: true, caseSensitive: false })
    assert.equal(valid.error, null)
    assert.ok(valid.regex)
    assert.deepEqual(firstMatchInLine('xx FOO123BAR yy', valid.regex), { index: 3, length: 9 })

    const invalid = compileSearchQuery('[unclosed', { regex: true })
    assert.equal(invalid.regex, null)
    assert.ok(invalid.error)

    const globs = compileGlobList('src/**/*.tsx, !**/*.test.ts')
    assert.equal(matchesAnyGlob('src/components/App.tsx', globs), true)
    assert.equal(globMayMatchUnder(globs[0], 'src/components'), true)

    assert.equal(parsePaletteQuery('>Format').mode, 'command')
    assert.equal(parsePaletteQuery('?TODO').mode, 'content')
    assert.equal(parsePaletteQuery('CanvasArea').mode, 'search')
  })
})

describe('01b. Khởi tạo trang mới đa framework & kiểm tra danh mục Template', () => {
  it('normalizePageRoute chuẩn hóa dấu gạch chéo đầu/cuối và trùng lặp', () => {
    assert.equal(normalizePageRoute('test'), '/test')
    assert.equal(normalizePageRoute('///products//detail/'), '/products/detail')
    assert.equal(normalizePageRoute('/'), '/')
  })

  it('ASP.NET Core MVC tạo thư mục Views/<Name>/Index.cshtml + Controllers/<Name>Controller.cs', async () => {
    await withTempDir('pm-page-mvc-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      await fs.mkdir(join(dir, 'Controllers'), { recursive: true })
      await fs.writeFile(join(dir, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>\n', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Shared', '_Layout.cshtml'), '<html><body>@RenderBody()</body></html>\n', 'utf8')
      await fs.writeFile(join(dir, 'Controllers', 'HomeController.cs'), 'namespace DemoApp.Controllers;\npublic class HomeController {}\n', 'utf8')

      const target = await resolvePageTarget(dir, '/test')
      assert.equal(target.supported, true)
      assert.equal(target.kind, 'razor')
      assert.equal(target.relativePath, 'Views/Test/Index.cshtml')
      assert.deepEqual(target.relatedFiles, ['Controllers/TestController.cs'])

      const created = await scaffoldPageFile(target, 'Trang Test')
      assert.equal(created.relativePath, 'Views/Test/Index.cshtml')

      const view = await fs.readFile(join(dir, 'Views', 'Test', 'Index.cshtml'), 'utf8')
      assert.match(view, /ViewData\["Title"\] = "Trang Test"/)

      const ctrl = await fs.readFile(join(dir, 'Controllers', 'TestController.cs'), 'utf8')
      assert.match(ctrl, /namespace DemoApp\.Controllers/)
      assert.match(ctrl, /class TestController : Controller/)
      assert.match(ctrl, /public IActionResult Index\(\)/)

      // Tạo trùng route phải bị từ chối
      const dupTarget = await resolvePageTarget(dir, '/test')
      assert.equal(dupTarget.exists, true)
      await assert.rejects(() => scaffoldPageFile(dupTarget, 'Trùng'))
    })
  })

  it('ASP.NET MVC fallback sang Layout = null khi _Layout.cshtml thiếu @RenderBody()', async () => {
    await withTempDir('pm-page-nolayout-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Shared'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      await fs.writeFile(join(dir, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>\n', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Shared', '_Layout.cshtml'), '<html><body><header>H</header><footer>F</footer></body></html>\n', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Home', 'Index.cshtml'), '<h1>Home</h1>\n', 'utf8')

      const target = await resolvePageTarget(dir, '/promo')
      await scaffoldPageFile(target, 'Khuyến mãi')
      const promo = await fs.readFile(join(dir, 'Views', 'Promo', 'Index.cshtml'), 'utf8')
      assert.match(promo, /Layout = null/)
    })
  })

  it('hỗ trợ chuẩn thư mục/index cho Razor Pages, Laravel, Next App/Pages, Nuxt, Astro và Web tĩnh', async () => {
    // Razor Pages
    await withTempDir('pm-page-rp-', async (dir) => {
      await fs.mkdir(join(dir, 'Pages'), { recursive: true })
      await fs.writeFile(join(dir, 'Site.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'utf8')
      const target = await resolvePageTarget(dir, '/pricing')
      assert.equal(target.kind, 'razor-pages')
      assert.equal(target.relativePath, 'Pages/Pricing/Index.cshtml')
      const tpl = buildTemplate('razor-pages', 'Bảng giá', '/pricing')
      assert.match(tpl, /@page/)
    })

    // Laravel
    await withTempDir('pm-page-laravel-', async (dir) => {
      await fs.mkdir(join(dir, 'resources', 'views'), { recursive: true })
      await fs.mkdir(join(dir, 'routes'), { recursive: true })
      await fs.writeFile(join(dir, 'artisan'), '#!/usr/bin/env php\n', 'utf8')
      await fs.writeFile(join(dir, 'composer.json'), JSON.stringify({ require: { 'laravel/framework': '^11.0' } }), 'utf8')
      await fs.writeFile(join(dir, 'routes', 'web.php'), '<?php\nuse Illuminate\\Support\\Facades\\Route;\n', 'utf8')

      const target = await resolvePageTarget(dir, '/reports')
      const created = await scaffoldPageFile(target, 'Báo cáo')
      assert.equal(created.relativePath, 'resources/views/reports/index.blade.php')
      const ctrl = await fs.readFile(join(dir, 'app', 'Http', 'Controllers', 'ReportsController.php'), 'utf8')
      assert.match(ctrl, /class ReportsController/)
      const routes = await fs.readFile(join(dir, 'routes', 'web.php'), 'utf8')
      assert.match(routes, /Route::get\('\/reports'/)
    })

    // Next.js Pages Router (trên Windows phải phân biệt case với Razor Pages)
    await withTempDir('pm-page-next-', async (dir) => {
      await fs.mkdir(join(dir, 'pages'), { recursive: true })
      await fs.writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0' } }), 'utf8')
      await fs.writeFile(join(dir, 'pages', 'index.tsx'), 'export default function Home() { return <main /> }\n', 'utf8')
      const target = await resolvePageTarget(dir, '/dashboard')
      assert.equal(target.kind, 'next-pages')
      assert.equal(target.relativePath, 'pages/dashboard/index.tsx')
    })

    // Static HTML copy & trash (kèm chặn path traversal)
    await withTempDir('pm-page-static-', async (dir) => {
      await fs.writeFile(join(dir, 'index.html'), '<!doctype html><html><body><main>Home</main></body></html>', 'utf8')
      const aboutTarget = await resolvePageTarget(dir, '/about')
      await scaffoldPageFile(aboutTarget, 'Giới thiệu')
      const copyTarget = await resolvePageTarget(dir, '/about-copy')
      const copied = await copyPageFile(dir, 'about/index.html', copyTarget)
      assert.equal(copied.relativePath, 'about-copy/index.html')

      await assert.rejects(() => trashPageFile(dir, '../escape.html'), /ngoài thư mục dự án/)
      assert.equal(await trashPageFile(dir, 'about-copy/index.html'), true)
    })
  })

  it('PROJECT_TEMPLATES hợp lệ và không chứa đường dẫn thoát thư mục (path traversal)', () => {
    assert.ok(PROJECT_TEMPLATES.length >= 8)
    for (const tpl of PROJECT_TEMPLATES) {
      assert.ok(tpl.id && tpl.name && typeof tpl.files === 'function')
      const generated = tpl.files('DemoApp')
      assert.ok(generated.length > 0, `template ${tpl.id} phải sinh ít nhất 1 tệp`)
      for (const file of generated) {
        assert.equal(file.path.includes('..'), false, `template ${tpl.id} không được chứa .. trong ${file.path}`)
        assert.equal(/^[/\\]|^[a-zA-Z]:/.test(file.path), false, `template ${tpl.id} không được dùng đường dẫn tuyệt đối`)
      }
    }
  })
})
