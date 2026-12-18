import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  addDevScriptToPkg,
  createIndexHtmlFile,
  detectDotnetProject,
  detectPages,
  detectProject,
  gitCheckoutBranch,
  gitCloneRepository,
  gitCreateNewBranch,
  gitDiscardPaths,
  gitSetRemote,
  gitStagePaths,
  readFileContent,
  readGitStatus,
  readTree,
  searchProjectContent,
  statProject,
} from '../electron/main/projects.ts'

const execFileAsync = promisify(execFile)
import {
  buildTemplate,
  copyPageFile,
  normalizePageRoute,
  resolvePageTarget,
  scaffoldPageFile,
  trashPageFile,
} from '../electron/main/pages.ts'
import {
  addNavigation,
  detectFlavor,
  forceUnlinkAttrs,
  removeNavigation,
  resolveAspNavTarget,
} from '../electron/main/navSync.ts'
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

  it('PM-QA-007 & PM-QA-032: chặn xoá .git/ngoài dự án, tiêm cờ/URL Git, giữ tên tệp tiếng Việt trong Git & giới hạn đọc file lớn', async () => {
    await withTempDir('pm-git-sec-', async (outerDir) => {
      const repo = join(outerDir, 'repo')
      const sibling = join(outerDir, 'sibling-secret')
      await fs.mkdir(repo, { recursive: true })
      await fs.mkdir(sibling, { recursive: true })
      await fs.writeFile(join(sibling, 'important.txt'), 'DO NOT DELETE\n', 'utf8')

      await execFileAsync('git', ['init', '-b', 'main'], { cwd: repo, windowsHide: true })
      await execFileAsync('git', ['config', 'user.email', 'qa@pixelmind.test'], { cwd: repo, windowsHide: true })
      await execFileAsync('git', ['config', 'user.name', 'PixelMind QA'], { cwd: repo, windowsHide: true })
      await fs.writeFile(join(repo, 'keep.txt'), 'v1\n', 'utf8')
      await execFileAsync('git', ['add', 'keep.txt'], { cwd: repo, windowsHide: true })
      await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repo, windowsHide: true })

      // 1. gitDiscardPaths tuyệt đối không được xoá .git, ., thư mục cha hay qua symlink cha / alias 8.3 (GIT~1)
      const subLink = join(repo, 'sub-link')
      await fs.symlink(sibling, subLink, process.platform === 'win32' ? 'junction' : 'dir')
      const gitLink = join(repo, 'link-to-git')
      await fs.symlink(join(repo, '.git'), gitLink, process.platform === 'win32' ? 'junction' : 'dir')

      const badPaths = [
        '.git',
        '.git/HEAD',
        '.git.',
        '.',
        '../sibling-secret',
        'sub-link/important.txt',
        'link-to-git/config',
      ]
      // Trên Windows NTFS bật tên ngắn 8.3, kiểm tra trực tiếp alias GIT~1 và GIT~1/config
      if (process.platform === 'win32') {
        const shortReal = await fs.realpath(join(repo, 'GIT~1')).catch(() => null)
        if (shortReal && shortReal.toLowerCase().endsWith('.git')) {
          badPaths.push('GIT~1', 'GIT~1/config')
        }
      }

      for (const badPath of badPaths) {
        const res = await gitDiscardPaths(repo, [badPath])
        assert.equal(res.ok, false, `gitDiscardPaths phải chặn đường dẫn nguy hiểm: ${badPath}`)
      }
      await fs.access(join(repo, '.git', 'HEAD'))
      await fs.access(join(repo, '.git', 'config'))
      await fs.access(join(repo, 'keep.txt'))
      assert.equal(await fs.readFile(join(sibling, 'important.txt'), 'utf8'), 'DO NOT DELETE\n')

      // Đường dẫn untracked hợp lệ bên trong dự án vẫn xoá được bình thường
      const tempUntracked = join(repo, 'untracked-ok.txt')
      await fs.writeFile(tempUntracked, 'bye\n', 'utf8')
      const okDiscard = await gitDiscardPaths(repo, ['untracked-ok.txt'])
      assert.equal(okDiscard.ok, true)
      await assert.rejects(() => fs.access(tempUntracked))

      // 2. gitCloneRepository chặn option injection (--upload-pack), giao thức lạ (ext::/file://) và folderName traversal
      const cloneParent = join(outerDir, 'clones')
      await fs.mkdir(cloneParent, { recursive: true })
      for (const [url, folder] of [
        ['--upload-pack=calc.exe', undefined],
        ['ext::sh -c calc', undefined],
        ['file:///C:/Windows', undefined],
        ['ssh://-oProxyCommand=calc@github.com/org/repo.git', undefined],
        ['https://github.com/org/repo.git', '../../escape'],
        ['https://github.com/org/repo.git', '../escape'],
        ['https://github.com/org/repo.git', '-evil'],
        ['https://github.com/org/repo.git', '.'],
      ]) {
        const res = await gitCloneRepository(url, cloneParent, folder)
        assert.equal(res.ok, false, `gitCloneRepository phải chặn (${url}, ${folder})`)
      }

      // 3. gitSetRemote / gitCheckoutBranch / gitCreateNewBranch chặn cờ -* và URL không hợp lệ
      assert.equal((await gitSetRemote(repo, '--upload-pack=calc.exe')).ok, false)
      assert.equal((await gitSetRemote(repo, 'ext::sh -c id')).ok, false)
      assert.equal((await gitSetRemote(repo, 'https://github.com/org/repo.git', '--push')).ok, false)
      assert.equal((await gitSetRemote(repo, 'https://github.com/org/repo.git', 'origin')).ok, true)

      assert.equal((await gitCheckoutBranch(repo, '--force')).ok, false)
      assert.equal((await gitCheckoutBranch(repo, '-b')).ok, false)
      assert.equal((await gitCreateNewBranch(repo, '-D')).ok, false)
      assert.equal((await gitCreateNewBranch(repo, '--track=origin/main')).ok, false)
      assert.equal((await gitCreateNewBranch(repo, 'feature/safe-branch', true)).ok, true)
      assert.equal((await gitCheckoutBranch(repo, 'main')).ok, true)

      // 4. PM-QA-032: tên tệp tiếng Việt trong readGitStatus không bị thoát bát phân
      const vnName = 'báo-cáo.html'
      await fs.writeFile(join(repo, vnName), '<h1>Báo cáo</h1>\n', 'utf8')
      const status = await readGitStatus(repo)
      assert.ok(
        status.untracked.some((f) => f.path === vnName),
        `readGitStatus phải trả đúng tên UTF-8 "${vnName}", thực tế: ${JSON.stringify(status.untracked)}`,
      )
      assert.equal((await gitStagePaths(repo, [vnName])).ok, true)
      const afterStage = await readGitStatus(repo)
      assert.ok(afterStage.staged.some((f) => f.path === vnName))

      // 5. PM-QA-032: readFileContent giới hạn đọc MAX_FILE_BYTES thay vì nạp toàn file lớn
      const bigFile = join(outerDir, 'big.txt')
      await fs.writeFile(bigFile, 'A'.repeat(1024 * 1024 + 50_000), 'utf8')
      const bigRes = await readFileContent(bigFile)
      assert.equal(bigRes.binary, false)
      assert.equal(bigRes.truncated, true)
      assert.equal(bigRes.text.length, 1024 * 1024)
      assert.equal(bigRes.size, 1024 * 1024 + 50_000)

      const binFile = join(outerDir, 'archive.bin')
      await fs.writeFile(binFile, Buffer.from([0, 1, 2, 3]))
      const binRes = await readFileContent(binFile)
      assert.equal(binRes.binary, true)
      assert.equal(binRes.text, '')
    })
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

describe('01c. Đồng bộ liên kết điều hướng ASP.NET MVC / Razor Pages / Blazor (navSync)', () => {
  it('ASP.NET Core MVC nối route 1 phân đoạn (/Tets, /Product) sang đúng Controller/Index thay vì Home/<Name>', async () => {
    await withTempDir('pm-navsync-mvc-', async (dir) => {
      await fs.mkdir(join(dir, 'Controllers'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Tets'), { recursive: true })
      await fs.mkdir(join(dir, 'Views', 'Product'), { recursive: true })
      await fs.mkdir(join(dir, 'Areas', 'Admin', 'Views', 'Users'), { recursive: true })
      await fs.writeFile(join(dir, 'Controllers', 'HomeController.cs'), 'public class HomeController { public IActionResult Index() => View(); public IActionResult Privacy() => View(); }\n', 'utf8')
      await fs.writeFile(join(dir, 'Controllers', 'TetsController.cs'), 'public class TetsController { [HttpGet("/tets")] public IActionResult Index() => View(); }\n', 'utf8')
      await fs.writeFile(join(dir, 'Controllers', 'ProductController.cs'), 'public class ProductController { public IActionResult Index() => View(); }\n', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Home', 'Index.cshtml'), '<h1>Home</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Home', 'Privacy.cshtml'), '<h1>Privacy</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Tets', 'Index.cshtml'), '<h1>Tets</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Product', 'Index.cshtml'), '<h1>Product</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Views', 'Product', 'Create.cshtml'), '<h1>Create</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Areas', 'Admin', 'Views', 'Users', 'Index.cshtml'), '<h1>Users</h1>', 'utf8')

      // 1. Trường hợp của người dùng: nút Test đang bị nối sai sang Home/Tets -> nối lại /Tets phải ra Tets/Index
      const tetsTarget = await resolveAspNavTarget(dir, '/Tets')
      assert.deepEqual(tetsTarget, { kind: 'mvc', area: '', controller: 'Tets', action: 'Index' })
      const fixedAttrs = addNavigation(
        ' style="left: 5px; top: 1px; position: relative;" asp-area="" asp-controller="Home" asp-action="Tets"',
        'a',
        '/Tets',
        detectFlavor('Views/Shared/_Layout.cshtml'),
        tetsTarget,
      )
      assert.match(fixedAttrs, /asp-controller="Tets"/)
      assert.match(fixedAttrs, /asp-action="Index"/)
      assert.doesNotMatch(fixedAttrs, /asp-controller="Home"/)

      // 2. /product (chữ thường) khớp PascalCase ProductController -> Product/Index
      assert.deepEqual(await resolveAspNavTarget(dir, '/product'), {
        kind: 'mvc',
        area: '',
        controller: 'Product',
        action: 'Index',
      })

      // 3. /Product/Create và /Product/Edit/42
      assert.deepEqual(await resolveAspNavTarget(dir, '/Product/Create'), {
        kind: 'mvc',
        area: '',
        controller: 'Product',
        action: 'Create',
        id: undefined,
      })
      assert.deepEqual(await resolveAspNavTarget(dir, '/Product/Edit/42'), {
        kind: 'mvc',
        area: '',
        controller: 'Product',
        action: 'Edit',
        id: '42',
      })

      // 4. Action nằm trong HomeController (/Privacy) vẫn giữ Home/Privacy
      assert.deepEqual(await resolveAspNavTarget(dir, '/Privacy'), {
        kind: 'mvc',
        area: '',
        controller: 'Home',
        action: 'Privacy',
      })

      // 5. Area route (/Admin/Users)
      assert.deepEqual(await resolveAspNavTarget(dir, '/Admin/Users'), {
        kind: 'mvc',
        area: 'Admin',
        controller: 'Users',
        action: 'Index',
        id: undefined,
      })

      // 6. Ngắt liên kết gỡ sạch cả dạng đúng (Tets/Index) lẫn dạng cũ bị lỗi (Home/Tets)
      const unlinkedNew = removeNavigation(fixedAttrs, '/Tets', 'a', tetsTarget)
      assert.doesNotMatch(unlinkedNew, /asp-controller|asp-action|asp-area/)
      assert.match(unlinkedNew, /href="#"/)

      const unlinkedLegacy = removeNavigation(
        ' asp-area="" asp-controller="Home" asp-action="Tets"',
        '/Tets',
        'a',
        tetsTarget,
      )
      assert.doesNotMatch(unlinkedLegacy, /asp-controller|asp-action|asp-area/)
      assert.match(unlinkedLegacy, /href="#"/)

      // 7. Thẻ <button> trong .cshtml dùng onclick thay vì asp-controller vô tác dụng, và khi gỡ không thêm href="#"
      const btnAttrs = addNavigation(' class="btn"', 'button', '/Tets', 'cshtml', tetsTarget)
      assert.doesNotMatch(btnAttrs, /asp-controller|asp-action/)
      assert.match(btnAttrs, /onclick="window\.location\.href='\/Tets'"/)
      const btnUnlinked = removeNavigation(btnAttrs, '/Tets', 'button', tetsTarget)
      assert.doesNotMatch(btnUnlinked, /href=|onclick=/)
      assert.doesNotMatch(forceUnlinkAttrs(' class="btn" asp-controller="Tets" asp-action="Index"', 'button'), /href=/)
    })
  })

  it('Razor Pages dùng asp-page, Blazor (.razor) dùng href, và route có query/hash giữ nguyên href', async () => {
    await withTempDir('pm-navsync-rp-', async (dir) => {
      await fs.mkdir(join(dir, 'Pages', 'Pricing'), { recursive: true })
      await fs.writeFile(join(dir, 'Pages', 'About.cshtml'), '@page\n<h1>About</h1>', 'utf8')
      await fs.writeFile(join(dir, 'Pages', 'Pricing', 'Index.cshtml'), '@page\n<h1>Pricing</h1>', 'utf8')

      const aboutTarget = await resolveAspNavTarget(dir, '/about')
      assert.deepEqual(aboutTarget, { kind: 'razor-page', page: '/About' })
      const aboutAttrs = addNavigation(' class="nav-link"', 'a', '/about', 'cshtml', aboutTarget)
      assert.match(aboutAttrs, /asp-page="\/About"/)
      assert.doesNotMatch(aboutAttrs, /asp-controller/)

      const pricingTarget = await resolveAspNavTarget(dir, '/pricing')
      assert.deepEqual(pricingTarget, { kind: 'razor-page', page: '/Pricing' })

      const queryTarget = await resolveAspNavTarget(dir, '/Product/Edit?id=5#top')
      assert.deepEqual(queryTarget, { kind: 'href', href: '/Product/Edit?id=5#top' })
      const queryAttrs = addNavigation(' class="btn"', 'a', '/Product/Edit?id=5#top', 'cshtml', queryTarget)
      assert.match(queryAttrs, /href="\/Product\/Edit\?id=5#top"/)

      // Blazor (.razor) dùng href, không sinh asp-controller
      const blazorAttrs = addNavigation(' class="nav-link"', 'NavLink', '/Tets', detectFlavor('Components/Nav.razor'))
      assert.match(blazorAttrs, /href="\/Tets"/)
      assert.doesNotMatch(blazorAttrs, /asp-controller/)
    })
  })
})
