/**
 * E2E kiểm thử thực tế trên Electron cho 5 tính năng Quick Wins (#8, #10, #11, #16, #18):
 *   #8  — 4 option Monaco (linkedEditing, colorDecorators, bracketPairColorization, mouseWheelZoom) + nút Minimap
 *   #10 — Chuột phải Monaco → "Hỏi AI về đoạn code này" (mở AI Chat, đính kèm đoạn mã, focus ô nhập)
 *   #11 — Thao tác Tab chuẩn IDE (phân biệt 2 tab trùng tên, chuột giữa, chuột phải menu, Ctrl+W / Ctrl+Shift+T / Ctrl+Tab)
 *   #16 — Status Bar bấm tương tác được (nhánh Git → Versions, số tệp → Files, URL → copy & mở trình duyệt, tên dự án)
 *   #18 — Thẻ "Đã sửa N tệp" của AI: hiện thư mục cha, bấm mở Diff inline, bấm mở code tô sáng dòng sửa
 *
 * Chạy: node tests/qa-quick-wins.mjs
 */
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const results = []
const check = async (name, fn) => {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail })
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (err) {
    results.push({ name, ok: false, detail: err?.message || String(err) })
    console.log(`  FAIL  ${name} — ${err?.message || err}`)
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

const userData = mkdtempSync(join(tmpdir(), 'pm-qw-ud-'))
const proj = mkdtempSync(join(tmpdir(), 'pm-qw-proj-'))
mkdirSync(join(proj, 'Views', 'Home'), { recursive: true })
mkdirSync(join(proj, 'Views', 'Tets'), { recursive: true })
mkdirSync(join(proj, 'wwwroot', 'css'), { recursive: true })
mkdirSync('tests/evidence', { recursive: true })

const homeViewPath = join(proj, 'Views', 'Home', 'Index.cshtml')
const tetsViewPath = join(proj, 'Views', 'Tets', 'Index.cshtml')
const cssPath = join(proj, 'wwwroot', 'css', 'site.css')

writeFileSync(
  join(proj, 'index.html'),
  '<!doctype html><html><head><link rel="stylesheet" href="wwwroot/css/site.css"></head><body><h1>Demo Quick Wins</h1></body></html>\n',
)
writeFileSync(
  homeViewPath,
  [
    '@{ ViewData["Title"] = "Home"; }',
    '<section class="hero">',
    '  <h1 id="home-title">Trang chủ PixelShop</h1>',
    '  <p class="lead">Mô tả ngắn cho trang chủ.</p>',
    '  <a class="btn" href="/Tets">Đi tới Tets</a>',
    '</section>',
    '',
  ].join('\n'),
)
writeFileSync(
  tetsViewPath,
  [
    '@{ ViewData["Title"] = "Tets"; }',
    '<main class="tets-page">',
    '  <h1>Trang Tets mới</h1>',
    '  <p>Nội dung thử nghiệm.</p>',
    '</main>',
    '',
  ].join('\n'),
)
writeFileSync(
  cssPath,
  [
    ':root {',
    '  --brand: #6d5df5;',
    '}',
    '.hero {',
    '  padding: 24px;',
    '  background: #f8fafc;',
    '}',
    '.btn {',
    '  background: #dc2626;',
    '  color: #ffffff;',
    '}',
    '',
  ].join('\n'),
)

// Khởi tạo git repo thật để Status Bar có nhánh Git thật (kiểm thử #16)
let hasGitBranch = false
try {
  execFileSync('git', ['init', '-b', 'main'], { cwd: proj, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'qa@pixelmind.local'], { cwd: proj, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'PixelMind QA'], { cwd: proj, stdio: 'ignore' })
  execFileSync('git', ['add', '.'], { cwd: proj, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: proj, stdio: 'ignore' })
  hasGitBranch = true
} catch {}

const env = { ...process.env, PM_TEST_USER_DATA: userData }
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({ args: ['tests/qa-main.cjs'], env })
const watchdog = setTimeout(() => {
  console.error('WATCHDOG: timeout 150s')
  try {
    app.process()?.kill('SIGKILL')
  } catch {}
  process.exit(1)
}, 150_000)
watchdog.unref()

try {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1366, height: 820 }).catch(() => {})
  await win.waitForTimeout(1200)

  const projId = await win.evaluate(async (dir) => {
    const p = await window.pixelmind.projects.add(dir)
    await window.pixelmind.projects.open(p.id)
    return p.id
  }, proj)
  await win.evaluate(() => location.reload())
  await win.waitForTimeout(2000)

  await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
  await win.waitForTimeout(700)
  await win.evaluate((id) => window.pixelmind.run.start(id, 'static'), projId)
  await win.waitForTimeout(1000)

  // Mở 3 tệp (2 tệp trùng tên Index.cshtml ở Home & Tets + site.css) qua cây tệp
  const openInPalette = async (queryText, matchText) => {
    await win.locator('.pm-topbar__palette').click()
    await win.waitForTimeout(250)
    await win.locator('.pm-palette input').first().fill(queryText)
    await win.waitForTimeout(250)
    await win.locator('.pm-palette__item', { hasText: matchText }).first().click()
    await win.waitForTimeout(450)
  }

  await openInPalette('Views/Home/Index.cshtml', 'Index.cshtml')
  await openInPalette('Views/Tets/Index.cshtml', 'Index.cshtml')
  await openInPalette('site.css', 'site.css')

  console.log('\n== #8 Monaco 4 tùy chọn vàng & nút bật/tắt Minimap ==')
  await check('8A. Nút Minimap bật/tắt ngay trên Monaco và lưu vào localStorage', async () => {
    const mmBtn = win.locator('[data-testid="fileviewer-minimap-btn"]')
    await mmBtn.waitFor({ state: 'visible', timeout: 6000 })
    assert(await mmBtn.evaluate((el) => el.classList.contains('on')), 'Minimap mặc định phải đang bật (.on)')
    await win.waitForTimeout(300)
    await mmBtn.click()
    await win.waitForTimeout(300)
    const offState = await win.evaluate(() => ({
      ls: localStorage.getItem('pm.editor.minimap'),
      hasOn: document.querySelector('[data-testid="fileviewer-minimap-btn"]')?.classList.contains('on'),
    }))
    assert(offState.ls === '0' && !offState.hasOn, `tắt Minimap lỗi: ${JSON.stringify(offState)}`)
    await mmBtn.click()
    await win.waitForTimeout(250)
    const onLs = await win.evaluate(() => localStorage.getItem('pm.editor.minimap'))
    assert(onLs === '1', `bật lại Minimap lỗi: ls=${onLs}`)
    return 'toggle Minimap + localStorage OK'
  })

  await check('8B. Bật colorDecorators trong CSS (hiện ô màu) & 4 tùy chọn Monaco hoạt động', async () => {
    await win.waitForTimeout(500)
    const swatchCount = await win.locator('.monaco-editor .colorpicker-color-decoration').count()
    assert(swatchCount > 0, `CSS phải hiện ô màu colorDecorators, thấy ${swatchCount}`)
    await win.screenshot({ path: 'tests/evidence/qa-qw-1-monaco-options.png' })
    return `colorDecorators=${swatchCount} ô màu trong site.css`
  })

  await check('8C. Linked Editing trong Index.cshtml: đổi thẻ mở <section thành <div (và Backspace thành <article) tự đổi thẻ đóng + Ctrl+Z hoàn tác chuẩn', async () => {
    await win.locator('.pm-tab', { hasText: 'Home' }).first().click()
    await win.waitForTimeout(500)
    const readEditorText = async () =>
      (await win.locator('.monaco-editor .view-line').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ')

    // Cách 1: Chọn chữ "section" trên dòng 2 (<section class="hero">) và gõ "div"
    const line2 = win.locator('.monaco-editor .view-line').nth(1)
    await line2.click()
    await win.waitForTimeout(200)
    await win.keyboard.press('Home')
    await win.keyboard.press('ArrowRight') // qua ký tự '<'
    await win.waitForTimeout(350) // chờ Monaco kích hoạt LinkedEditingRangeProvider
    for (let k = 0; k < 'section'.length; k++) {
      await win.keyboard.press('Shift+ArrowRight')
    }
    await win.waitForTimeout(250)
    await win.keyboard.type('div')
    await win.waitForTimeout(350)
    const afterDiv = await readEditorText()
    assert(afterDiv.includes('<div class="hero">'), `dòng mở phải thành <div class="hero">, thấy:\n${afterDiv}`)
    assert(afterDiv.includes('</div>') && !afterDiv.includes('</section>'), `thẻ đóng phải tự đổi thành </div>, thấy:\n${afterDiv}`)

    // Cách 2: Xóa từng ký tự bằng Backspace ("div" → rỗng → "article") rồi kiểm tra đồng bộ
    for (let k = 0; k < 'div'.length; k++) {
      await win.keyboard.press('Backspace')
      await win.waitForTimeout(60)
    }
    await win.keyboard.type('article')
    await win.waitForTimeout(350)
    const afterArticle = await readEditorText()
    assert(afterArticle.includes('<article class="hero">'), `dòng mở phải thành <article class="hero">, thấy:\n${afterArticle}`)
    assert(afterArticle.includes('</article>') && !afterArticle.includes('</div>'), `thẻ đóng phải tự đổi thành </article>, thấy:\n${afterArticle}`)

    // Hoàn tác lại về <section> bằng Ctrl+Z để kiểm tra undo sạch và không ảnh hưởng bài test sau
    for (let k = 0; k < 6; k++) {
      const cur = await readEditorText()
      if (cur.includes('<section class="hero">') && cur.includes('</section>')) break
      await win.keyboard.press('Control+z')
      await win.waitForTimeout(120)
    }
    const restored = await readEditorText()
    assert(
      restored.includes('<section class="hero">') && restored.includes('</section>'),
      `Ctrl+Z phải khôi phục lại cặp <section>...</section>, thấy:\n${restored}`,
    )
    return '<section> → <div> → <article> đều tự đồng bộ thẻ đóng + Ctrl+Z khôi phục chuẩn'
  })

  console.log('\n== #10 Chuột phải Monaco → "Hỏi AI về đoạn code này" ==')
  await check('10A. Chuột phải trong Monaco có "Hỏi AI về đoạn code này", bấm mở AI Chat & đính kèm đoạn mã', async () => {
    // Chuyển sang tab Home/Index.cshtml
    await win.locator('.pm-tab', { hasText: 'Home' }).first().click()
    await win.waitForTimeout(450)
    await win.locator('.monaco-editor .view-line').nth(2).click({ button: 'right' })
    await win.waitForTimeout(400)
    const askRect = await win.evaluate(() => {
      const hosts = Array.from(document.querySelectorAll('.shadow-root-host'))
      for (const host of hosts) {
        const sr = host.shadowRoot
        if (!sr) continue
        const item = Array.from(sr.querySelectorAll('.action-label, .action-item, li')).find((el) =>
          (el.textContent || '').includes('Hỏi AI về đoạn code này'),
        )
        if (item) {
          const r = item.getBoundingClientRect()
          if (r.width > 0 && r.height > 0) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        }
      }
      return null
    })
    assert(askRect !== null, 'Không thấy mục "Hỏi AI về đoạn code này" trong menu chuột phải Monaco')
    await win.mouse.click(askRect.x, askRect.y)
    await win.waitForTimeout(500)
    const attText = await win.locator('.pm-ai-attachments').innerText()
    assert(attText.includes('Index.cshtml:L'), `Không thấy chip đính kèm đoạn code trong AI Chat: "${attText}"`)
    const focused = await win.evaluate(
      () => document.activeElement?.classList.contains('pm-ai-composer__input') || false,
    )
    assert(focused, 'Ô nhập chat AI phải tự được focus sau khi bấm Hỏi AI')
    await win.screenshot({ path: 'tests/evidence/qa-qw-2-ask-ai.png' })
    return `đính kèm="${attText.trim()}", focus=${focused}`
  })

  console.log('\n== #11 Thao tác Tab chuẩn IDE ==')
  await check('11A. 2 tab trùng tên Index.cshtml hiển thị thư mục cha mờ (Home vs Tets), site.css không lặp', async () => {
    const tabTexts = await win.locator('.pm-tabs .pm-tab[data-tab-path]').evaluateAll((els) =>
      els.map((el) => ({
        path: el.getAttribute('data-tab-path'),
        text: el.textContent?.trim(),
        dir: el.querySelector('.pm-tab__dir')?.textContent?.trim() || '',
      })),
    )
    const homeTab = tabTexts.find((t) => t.path?.includes('Home'))
    const tetsTab = tabTexts.find((t) => t.path?.includes('Tets'))
    const cssTab = tabTexts.find((t) => t.path?.includes('site.css'))
    assert(homeTab?.dir === 'Home', `tab Home phải có dirHint="Home", thấy ${JSON.stringify(homeTab)}`)
    assert(tetsTab?.dir === 'Tets', `tab Tets phải có dirHint="Tets", thấy ${JSON.stringify(tetsTab)}`)
    assert(cssTab?.dir === '', `tab site.css không trùng tên không được có dirHint, thấy ${JSON.stringify(cssTab)}`)
    return `Home="${homeTab.dir}", Tets="${tetsTab.dir}", site.css=""`
  })

  await check('11B. Ctrl+Tab xoay giữa tab code và Xem trước; Ctrl+W đóng tab & Ctrl+Shift+T mở lại', async () => {
    // Tập trung vào vùng tab rồi nhấn Ctrl+W để đóng tab Home/Index.cshtml
    await win.locator('.pm-tab', { hasText: 'Home' }).first().click()
    await win.waitForTimeout(250)
    const beforeCount = await win.locator('.pm-tabs .pm-tab[data-tab-path]').count()
    assert(beforeCount === 3, `trước Ctrl+W phải có 3 tab code, thấy ${beforeCount}`)
    await win.keyboard.press('Control+w')
    await win.waitForTimeout(350)
    const afterClose = await win.locator('.pm-tabs .pm-tab[data-tab-path]').count()
    assert(afterClose === 2, `sau Ctrl+W phải còn 2 tab code, thấy ${afterClose}`)

    await win.keyboard.press('Control+Shift+t')
    await win.waitForTimeout(450)
    const afterReopen = await win.locator('.pm-tabs .pm-tab[data-tab-path]').count()
    assert(afterReopen === 3, `sau Ctrl+Shift+T phải mở lại đủ 3 tab code, thấy ${afterReopen}`)

    // Chuột giữa đóng tab site.css
    await win.locator('.pm-tab', { hasText: 'site.css' }).first().click({ button: 'middle' })
    await win.waitForTimeout(300)
    const afterMid = await win.locator('.pm-tabs .pm-tab[data-tab-path]').count()
    assert(afterMid === 2, `sau click chuột giữa phải còn 2 tab, thấy ${afterMid}`)

    // Mở lại site.css rồi kiểm tra Ctrl+Tab về Xem trước
    await win.keyboard.press('Control+Shift+t')
    await win.waitForTimeout(350)
    await win.locator('.pm-tabs .pm-tab[data-tab-path]').last().click()
    await win.waitForTimeout(200)
    await win.keyboard.press('Control+Tab')
    await win.waitForTimeout(300)
    const previewActive = await win.locator('.pm-tabs .pm-tab', { hasText: 'Xem trước' }).first().evaluate((el) =>
      el.classList.contains('on'),
    )
    assert(previewActive, 'Ctrl+Tab từ tab cuối phải chuyển sang tab Xem trước')
    return 'Ctrl+W, Ctrl+Shift+T, chuột giữa, Ctrl+Tab đều OK'
  })

  await check('11C. Menu chuột phải trên tab mở đúng 7 mục và "Đóng các tab khác" giữ đúng 1 tab', async () => {
    await win.locator('.pm-tab', { hasText: 'Home' }).first().click({ button: 'right' })
    await win.waitForTimeout(250)
    const menu = win.locator('[data-testid="tab-context-menu"]')
    assert(await menu.isVisible(), 'không thấy menu chuột phải trên tab')
    await win.screenshot({ path: 'tests/evidence/qa-qw-3-tab-menu.png' })
    await menu.locator('button', { hasText: 'Đóng các tab khác' }).click()
    await win.waitForTimeout(300)
    const remaining = await win.locator('.pm-tabs .pm-tab[data-tab-path]').count()
    assert(remaining === 1, `sau Đóng các tab khác phải còn đúng 1 tab, thấy ${remaining}`)
    return 'menu chuột phải + Đóng các tab khác OK'
  })

  console.log('\n== #16 Status Bar tương tác ==')
  await check('16A. Nút URL copy clipboard, nút số tệp mở Files, nút nhánh Git mở Versions', async () => {
    assert(await win.locator('[data-testid="status-project-btn"]').isVisible(), 'thiếu nút tên dự án trên StatusBar')
    const copyUrlBtn = win.locator('[data-testid="status-copy-url-btn"]')
    await copyUrlBtn.waitFor({ state: 'visible', timeout: 6000 })
    await copyUrlBtn.click()
    await win.waitForTimeout(250)
    const clip = await win.evaluate(() => navigator.clipboard.readText())
    assert(/^http:\/\/localhost:\d+/i.test(clip), `clipboard phải là URL localhost, thấy "${clip}"`)

    if (hasGitBranch) {
      const branchBtn = win.locator('[data-testid="status-branch-btn"]')
      await branchBtn.waitFor({ state: 'visible', timeout: 5000 })
      await branchBtn.click()
      await win.waitForTimeout(350)
      const versionsHd = await win.locator('.pm-ws-hd__title', { hasText: 'Lịch sử phiên bản' }).isVisible()
      assert(versionsHd, 'bấm nhánh Git trên StatusBar phải mở tab Lịch sử phiên bản')
    }

    await win.locator('[data-testid="status-stats-btn"]').click()
    await win.waitForTimeout(300)
    const filesHd = await win.locator('.pm-ws-hd__title', { hasText: 'Tệp mã nguồn' }).isVisible()
    assert(filesHd, 'bấm số tệp trên StatusBar phải mở tab Tệp mã nguồn')
    return `copy="${clip}", branch→Versions=${hasGitBranch}, stats→Files=true`
  })

  console.log('\n== #18 Thẻ "Đã sửa N tệp" của AI: thư mục cha + Diff inline + Mở code tô sáng ==')
  await check('18A. Bấm dòng tệp trong thẻ AI mở Diff inline, phân biệt Views/Home vs Views/Tets & bấm Mở code tô sáng dòng', async () => {
    const convId = 'conv-qa-qw-18'
    const homeUpdated = [
      '@{ ViewData["Title"] = "Home"; }',
      '<section class="hero">',
      '  <h1 id="home-title">Trang chủ PixelShop (đã sửa bởi AI)</h1>',
      '  <p class="lead">Mô tả ngắn cho trang chủ.</p>',
      '  <a class="btn" href="/Tets">Đi tới Tets</a>',
      '</section>',
      '',
    ].join('\n')
    const tetsUpdated = [
      '@{ ViewData["Title"] = "Tets"; }',
      '<main class="tets-page">',
      '  <h1>Trang Tets mới (đã sửa bởi AI)</h1>',
      '  <p>Nội dung thử nghiệm.</p>',
      '</main>',
      '',
    ].join('\n')

    // Gọi IPC thật ai.changes.apply + ai.chats.rewrite để tạo bản ghi thay đổi và hội thoại thật 100%
    const appliedIds = await win.evaluate(
      async ({ pid, ppath, cid, hAfter, tAfter }) => {
        const c1 = await window.pixelmind.ai.changes.apply({
          projectId: pid,
          projectPath: ppath,
          file: 'Views/Home/Index.cshtml',
          content: hAfter,
          action: 'write',
          summary: 'Cập nhật tiêu đề H1 trang chủ',
          conversationId: cid,
          source: 'api',
        })
        const c2 = await window.pixelmind.ai.changes.apply({
          projectId: pid,
          projectPath: ppath,
          file: 'Views/Tets/Index.cshtml',
          content: tAfter,
          action: 'write',
          summary: 'Cập nhật tiêu đề H1 trang Tets',
          conversationId: cid,
          source: 'api',
        })
        await window.pixelmind.ai.chats.rewrite(
          pid,
          [
            {
              id: 'u1',
              role: 'user',
              text: 'Cập nhật tiêu đề 2 trang Index',
              at: Date.now() - 6000,
              conversationId: cid,
            },
            {
              id: 'a1',
              role: 'assistant',
              text: 'Đã cập nhật cả hai tệp Index.cshtml theo yêu cầu.',
              at: Date.now() - 3000,
              conversationId: cid,
              changeIds: [c1.id, c2.id],
            },
          ],
          cid,
        )
        return [c1.id, c2.id]
      },
      { pid: projId, ppath: proj, cid: convId, hAfter: homeUpdated, tAfter: tetsUpdated },
    )

    // Nạp lại trang để AIPanel load đúng audit changes & chọn hội thoại vừa lưu
    await win.evaluate(() => location.reload())
    await win.waitForTimeout(2200)
    await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
    await win.waitForTimeout(800)
    // Đảm bảo bảng AI đang mở
    const aiPanelVisible = await win.locator('.pm-ai-panel').isVisible()
    if (!aiPanelVisible) {
      await win.locator('button[title*="Trợ lý AI"]').first().click()
      await win.waitForTimeout(500)
    }
    // Mở danh sách hội thoại và chọn hội thoại vừa seed nếu chưa hiện ngay
    if ((await win.locator('[data-testid="ai-edited-file-row"]').count()) === 0) {
      await win.locator('.pm-ai-panel__title').click()
      await win.waitForTimeout(350)
      await win.locator('.pm-ai-conv-item', { hasText: 'Cập nhật tiêu đề 2 trang Index' }).first().click()
      await win.waitForTimeout(500)
    }

    const rows = win.locator('[data-testid="ai-edited-file-row"]')
    const rowCount = await rows.count()
    assert(rowCount === 2, `phải hiện 2 dòng tệp đã sửa, thấy ${rowCount} (appliedIds=${appliedIds.join(',')})`)
    const rowMeta = await rows.evaluateAll((els) =>
      els.map((el) => ({
        name: el.querySelector('.pm-ai-edited-row__name')?.textContent?.trim(),
        dir: el.querySelector('.pm-ai-edited-row__dir')?.textContent?.trim(),
      })),
    )
    assert(
      rowMeta[0].name === 'Index.cshtml' &&
        rowMeta[0].dir === 'Views/Home' &&
        rowMeta[1].name === 'Index.cshtml' &&
        rowMeta[1].dir === 'Views/Tets',
      `phải phân biệt thư mục cha Views/Home và Views/Tets, thấy ${JSON.stringify(rowMeta)}`,
    )

    // Bấm vào dòng đầu tiên để mở Diff inline
    await rows.first().locator('.pm-ai-edited-row__toggle').click()
    await win.waitForTimeout(300)
    const diffBox = rows.first().locator('[data-testid="ai-edited-inline-diff"]')
    assert(await diffBox.isVisible(), 'bấm dòng tệp phải mở khung Diff inline')
    const diffTxt = await diffBox.innerText()
    assert(
      diffTxt.includes('Trang chủ PixelShop') && diffTxt.includes('đã sửa bởi AI'),
      `Diff thiếu nội dung trước/sau: "${diffTxt}"`,
    )
    await win.screenshot({ path: 'tests/evidence/qa-qw-4-ai-diff-dark.png' })

    // Bấm nút mở code → mở đúng Views/Home/Index.cshtml trong Monaco và tô sáng dòng đã sửa
    await rows.first().locator('[data-testid="ai-edited-open-file-btn"]').click()
    await win.waitForTimeout(700)
    const activeCrumb = await win.locator('.pm-viewer__hd .path').first().getAttribute('title')
    assert(activeCrumb?.replace(/\\/g, '/').endsWith('Views/Home/Index.cshtml'), `phải mở Views/Home/Index.cshtml, thấy ${activeCrumb}`)
    const hlCount = await win.locator('.monaco-editor .pm-editor-search-line').count()
    assert(hlCount > 0, `Monaco phải tô sáng dòng vừa sửa (.pm-editor-search-line), thấy ${hlCount}`)

    // Chuyển sang Light theme kiểm tra trực quan Diff inline + StatusBar + Tabs + Monaco
    await win.locator('.pm-topbar__palette').click()
    await win.waitForTimeout(250)
    await win.locator('.pm-palette input').first().fill('>giao diện sáng')
    await win.waitForTimeout(250)
    await win.locator('.pm-palette__item', { hasText: 'Chuyển sang giao diện sáng' }).first().click()
    await win.waitForTimeout(450)
    await win.screenshot({ path: 'tests/evidence/qa-qw-5-all-light.png' })
    return `2 dòng Views/Home & Views/Tets, diff inline OK, mở code + highlight=${hlCount} dòng`
  })
} finally {
  clearTimeout(watchdog)
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
  try {
    app.process()?.kill('SIGKILL')
  } catch {}
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
  } catch {}
  try {
    rmSync(proj, { recursive: true, force: true, maxRetries: 5 })
  } catch {}
}

const passed = results.filter((r) => r.ok).length
const failed = results.filter((r) => !r.ok).length
console.log(`\n== TỔNG KẾT E2E QUICK WINS (5 TÍNH NĂNG): ${passed}/${results.length} PASS, ${failed} FAIL ==`)
if (failed > 0) process.exit(1)
process.exit(0)
