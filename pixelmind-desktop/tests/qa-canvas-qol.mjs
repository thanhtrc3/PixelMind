/* Kiểm thử end-to-end & trực quan trên app Electron thật cho Gói 2 — Canvas QoL (6 hạng mục).
   Yêu cầu: đã chạy `npm run build`.
   Chạy: node tests/qa-canvas-qol.mjs */
import { _electron as electron } from 'playwright'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

setTimeout(() => {
  console.error('WATCHDOG TIMEOUT')
  process.exit(1)
}, 210000).unref()

const results = []
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}
const check = async (name, fn) => {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail: detail || '' })
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (err) {
    results.push({ name, ok: false, detail: err.message })
    console.log(`  FAIL  ${name} — ${err.message}`)
  }
}

mkdirSync('tests/evidence', { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'pm-qol-ud-'))
const proj = mkdtempSync(join(tmpdir(), 'pm-qol-proj-'))
const htmlFile = join(proj, 'index.html')
const cssFile = join(proj, 'style.css')

writeFileSync(
  cssFile,
  [
    'body { margin: 0; padding: 24px; font-family: sans-serif; background: #f8fafc; }',
    '.hero-card {',
    '  background: #ffffff;',
    '  padding: 16px;',
    '  border: 1px solid #cbd5e1;',
    '  border-radius: 12px;',
    '  width: 480px;',
    '  margin-bottom: 16px;',
    '}',
    '#hero-title { margin: 0 0 8px 0; font-size: 24px; color: #0f172a; }',
    '.desc {',
    '  color: #475569;',
    '  font-size: 15px;',
    '  margin: 0 0 12px 0;',
    '}',
    '#btn-primary {',
    '  display: inline-block;',
    '  background: #dc2626;',
    '  color: #ffffff;',
    '  padding: 10px 20px;',
    '  border-radius: 8px;',
    '  font-weight: 700;',
    '  text-decoration: none;',
    '  margin-right: 12px;',
    '}',
    '#btn-primary:hover { background: #b91c1c; }',
    '#btn-secondary {',
    '  display: inline-block;',
    '  background: #e2e8f0;',
    '  color: #0f172a;',
    '  padding: 4px 8px;',
    '  text-decoration: none;',
    '}',
    '#nudge-box { width: 160px; height: 48px; background: #3b82f6; color: #fff; padding: 8px; margin-bottom: 12px; }',
    '#hide-me { width: 180px; height: 36px; background: #f59e0b; color: #111; padding: 6px; margin-bottom: 12px; }',
    '#wrap-target { width: 200px; height: 36px; background: #10b981; color: #fff; padding: 6px; }',
  ].join('\n') + '\n',
  'utf8',
)

writeFileSync(
  htmlFile,
  [
    '<!doctype html>',
    '<html lang="vi">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <title>QoL Demo</title>',
    '  <link rel="stylesheet" href="style.css">',
    '</head>',
    '<body>',
    '  <section id="hero">',
    '    <div class="hero-card">',
    '      <h1 id="hero-title" class="title">Xin chào PixelMind</h1>',
    '      <p id="hero-desc" class="desc">Đoạn mô tả mẫu kiểm thử</p>',
    '      <a id="btn-primary" class="btn primary">Mua ngay</a>',
    '      <a id="btn-secondary" class="btn">Xem thêm</a>',
    '    </div>',
    '  </section>',
    '  <div id="nudge-box">Hộp dịch chuyển</div>',
    '  <div id="hide-me">Khối sẽ ẩn tạm</div>',
    '  <div id="wrap-target">Khối sẽ bọc</div>',
    '</body>',
    '</html>',
  ].join('\n') + '\n',
  'utf8',
)

const launchEnv = { ...process.env, PM_TEST_USER_DATA: userData }
delete launchEnv.ELECTRON_RUN_AS_NODE
const app = await electron.launch({
  args: ['tests/qa-main.cjs'],
  env: launchEnv,
})

try {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 920 }).catch(() => {})
  const frameOf = () =>
    win.frames().find((fr) => /^http:\/\/localhost:\d+\/?$/.test(fr.url()) && fr !== win.mainFrame())
  const waitFor = async (fn, timeout = 8000, step = 100) => {
    const end = Date.now() + timeout
    for (;;) {
      try {
        const v = await fn()
        if (v) return v
      } catch {}
      if (Date.now() > end) return null
      await win.waitForTimeout(step)
    }
  }
  const waitFrame = async () => {
    const fr = await waitFor(async () => {
      const f = frameOf()
      if (!f) return null
      const ok = await f.evaluate(() => Boolean(document.getElementById('hero-title')))
      return ok ? f : null
    }, 10000)
    assert(fr, 'không thấy iframe xem trước')
    await win.waitForTimeout(550)
    return fr
  }
  const currentCrumb = async () =>
    (await win.locator('[data-testid="canvas-breadcrumb"] .canvas__crumb-btn.is-current').first().innerText()).trim()

  await win.waitForTimeout(1200)
  const projId = await win.evaluate(async (dir) => {
    const p = await window.pixelmind.projects.add(dir)
    await window.pixelmind.projects.open(p.id)
    return p.id
  }, proj)
  await win.evaluate(() => location.reload())
  await win.waitForTimeout(2200)
  await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
  await win.waitForTimeout(700)
  const runState = await win.evaluate((id) => window.pixelmind.run.start(id, 'static'), projId)
  assert(runState.status === 'running', `server không chạy: ${JSON.stringify(runState)}`)
  await waitFrame()

  // Bật chế độ Soi phần tử
  await win.locator('button[title*="chế độ Soi phần tử"]').first().click()
  await win.waitForTimeout(350)

  console.log('\n== #1 DOM Breadcrumb & Chọn thẻ cha ==')
  await check('1A. Chọn #hero-title hiện đủ chuỗi DOM Breadcrumb và hover làm sáng thẻ cha', async () => {
    await frameOf().locator('#hero-title').click()
    await win.waitForTimeout(450)
    const bar = win.locator('[data-testid="canvas-breadcrumb"]')
    assert(await bar.isVisible(), 'không thấy thanh DOM Breadcrumb ở đáy Canvas')
    const txt = await bar.innerText()
    assert(
      txt.includes('section#hero') && txt.includes('div.hero-card') && txt.includes('h1#hero-title'),
      `breadcrumb thiếu cấp thẻ: "${txt}"`,
    )
    await bar.locator('.canvas__crumb-btn', { hasText: 'div.hero-card' }).hover()
    await win.waitForTimeout(250)
    const hoverEl = win.locator('.canvas__inspect-hover').first()
    const hoverVisible = await hoverEl.isVisible()
    const hoverMeta = await hoverEl.evaluate((el) => ({
      text: el.textContent?.trim(),
      style: el.getAttribute('style'),
      rect: el.getBoundingClientRect().toJSON(),
      z: getComputedStyle(el).zIndex,
      bg: getComputedStyle(el).backgroundColor,
    })).catch(() => null)
    assert(hoverVisible, 'hover chip thẻ cha không hiện khung highlight')
    await win.screenshot({ path: 'tests/evidence/qa-qol-1-breadcrumb.png' })
    await bar.locator('.canvas__crumb-root').hover()
    return `${txt.replace(/\s+/g, ' ').trim()} | hover=${JSON.stringify(hoverMeta)}`
  })

  await check('1B. Nút mũi tên lên trên tag chọn, menu chuột phải Chọn thẻ cha, và bấm chip breadcrumb hoạt động', async () => {
    await win.locator('[data-testid="canvas-select-parent-btn"]').first().click()
    await win.waitForTimeout(400)
    assert((await currentCrumb()) === 'div.hero-card', `sau nút lên phải chọn div.hero-card, thấy ${await currentCrumb()}`)

    await win.locator('[data-testid="canvas-breadcrumb"] .canvas__crumb-btn', { hasText: 'section#hero' }).click()
    await win.waitForTimeout(400)
    assert((await currentCrumb()) === 'section#hero', `sau bấm chip phải chọn section#hero, thấy ${await currentCrumb()}`)

    await frameOf().locator('#hero-title').click({ button: 'right' })
    await win.waitForTimeout(350)
    await win.locator('.pm-ctx__item', { hasText: 'Chọn thẻ cha' }).first().click()
    await win.waitForTimeout(400)
    assert((await currentCrumb()) === 'div.hero-card', `sau menu Chọn thẻ cha phải chọn div.hero-card, thấy ${await currentCrumb()}`)
    return 'tag-bar ↑, chip breadcrumb & context menu đều OK'
  })

  console.log('\n== #2 Alt+Click / Code2 → Mã nguồn & Code → Canvas ==')
  await check('2A. Bấm nút <Code2> trên tag chọn nhảy thẳng sang index.html và tô sáng dòng', async () => {
    await frameOf().locator('#hero-title').click()
    await win.waitForTimeout(400)
    await win.locator('[data-testid="canvas-jump-code-btn"]').first().click()
    const pathEl = win.locator('.pm-viewer__hd .path').first()
    await pathEl.waitFor({ state: 'visible', timeout: 8000 })
    const filePath = ((await pathEl.getAttribute('title')) || (await pathEl.innerText())).trim()
    assert(filePath.toLowerCase().endsWith('index.html'), `kỳ vọng mở index.html, thấy ${filePath}`)
    const hasHighlight = await waitFor(
      async () => (await win.locator('.monaco-editor .pm-editor-search-line').count()) > 0,
      6000,
    )
    assert(hasHighlight, 'Monaco không tô sáng dòng khớp (.pm-editor-search-line)')
    // Kiểm tra menu chuột phải của Monaco có nền & chữ đúng theme (không trong suốt / chữ đen)
    await win.locator('.monaco-editor .view-line').first().click({ button: 'right' })
    await win.waitForTimeout(350)
    const menuStyle = await win.evaluate(() => {
      const host = document.querySelector('.shadow-root-host')
      const sr = host?.shadowRoot
      const opaqueEl = sr
        ? Array.from(sr.querySelectorAll('.monaco-menu-container, .monaco-menu, .monaco-action-bar, .monaco-scrollable-element, ul.actions-container'))
            .find((el) => {
              const bg = getComputedStyle(el).backgroundColor
              return bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent'
            })
        : null
      const item = sr?.querySelector('.action-menu-item')
      const label = sr?.textContent || ''
      return {
        bg: opaqueEl ? getComputedStyle(opaqueEl).backgroundColor : '',
        color: item ? getComputedStyle(item).color : '',
        hasLocate: label.includes('Soi phần tử này trên Canvas'),
      }
    })
    assert(menuStyle.hasLocate, 'menu chuột phải Monaco thiếu mục "Soi phần tử này trên Canvas"')
    assert(
      menuStyle.bg && menuStyle.bg !== 'rgba(0, 0, 0, 0)' && menuStyle.bg !== 'transparent',
      `menu chuột phải Monaco bị mất màu nền: ${JSON.stringify(menuStyle)}`,
    )
    assert(
      menuStyle.color && menuStyle.color !== 'rgb(0, 0, 0)',
      `menu chuột phải Monaco chữ bị đen trên nền tối: ${JSON.stringify(menuStyle)}`,
    )
    await win.screenshot({ path: 'tests/evidence/qa-qol-2a-code-viewer.png' })
    await win.keyboard.press('Escape')
    await win.waitForTimeout(150)
    return `mở ${filePath} kèm highlight, context menu ${menuStyle.bg} / ${menuStyle.color}`
  })

  await check('2B. Từ Monaco (HTML) bấm "Soi trên Canvas" chuyển về Canvas và chọn đúng #hero-desc', async () => {
    // Nhấn Ctrl+G nhảy tới dòng 12 (#hero-desc) trong Monaco
    await win.locator('.monaco-editor').first().click()
    await win.waitForTimeout(200)
    await win.keyboard.press('Control+g')
    await win.waitForTimeout(250)
    await win.keyboard.type('12')
    await win.keyboard.press('Enter')
    await win.waitForTimeout(250)
    await win.locator('[data-testid="fileviewer-locate-canvas-btn"]').first().click()

    const located = await waitFor(async () => {
      const cnt = await win.locator('[data-testid="canvas-breadcrumb"] .canvas__crumb-btn.is-current').count()
      if (!cnt) return false
      const txt = (await currentCrumb()).toLowerCase()
      return txt.includes('hero-desc')
    }, 10000)
    assert(located, `không định vị được p#hero-desc trên Canvas (hiện tại: ${await currentCrumb().catch(() => 'none')})`)
    await win.waitForTimeout(200)
    await win.screenshot({ path: 'tests/evidence/qa-qol-2b-located.png' })
    return 'HTML dòng 12 → p#hero-desc trên Canvas'
  })

  await check('2C. Alt+Click trên Canvas nhảy thẳng vào mã nguồn & CSS "Soi trên Canvas" định vị đúng #btn-primary', async () => {
    await frameOf().locator('#btn-primary').click({ modifiers: ['Alt'] })
    const pathEl = win.locator('.pm-viewer__hd .path').first()
    await pathEl.waitFor({ state: 'visible', timeout: 8000 })
    assert(
      (((await pathEl.getAttribute('title')) || (await pathEl.innerText())).toLowerCase().endsWith('index.html')),
      'Alt+Click không mở index.html',
    )

    // Mở style.css từ cây thư mục bên trái
    await win.locator('.pm-tree__item, [data-path$="style.css"], button, span', { hasText: /^style\.css$/ }).first().click({ timeout: 6000 })
    const cssOpened = await waitFor(
      async () => (((await pathEl.getAttribute('title')) || (await pathEl.innerText())).toLowerCase().endsWith('style.css')),
      6000,
    )
    assert(cssOpened, 'không mở được style.css từ cây tệp')
    await win.waitForTimeout(450)
    // Nhảy tới dòng #btn-primary:hover để kiểm tra strip pseudo-class khi soi ngược
    const hoverLine = readFileSync(cssFile, 'utf8')
      .split(/\r?\n/)
      .findIndex((l) => l.includes('#btn-primary:hover')) + 1
    await win.locator('.monaco-editor').first().click()
    await win.waitForTimeout(150)
    await win.keyboard.press('Control+g')
    await win.waitForTimeout(200)
    await win.keyboard.type(String(hoverLine))
    await win.keyboard.press('Enter')
    await win.waitForTimeout(200)
    await win.locator('[data-testid="fileviewer-locate-canvas-btn"]').first().click()
    const located = await waitFor(async () => {
      const cnt = await win.locator('[data-testid="canvas-breadcrumb"] .canvas__crumb-btn.is-current').count()
      if (!cnt) return false
      return (await currentCrumb()).toLowerCase().includes('btn-primary')
    }, 10000)
    assert(located, 'CSS #btn-primary:hover không định vị được a#btn-primary trên Canvas')
    return 'Alt+Click OK & CSS :hover → a#btn-primary OK'
  })

  // Đảm bảo đang ở tab Xem trước trước khi chạy các bài test #3–#6 (tránh 1 lỗi kéo dây chuyền)
  if (!frameOf()) {
    await win.locator('button', { hasText: 'Xem trước' }).first().click().catch(() => {})
    await waitFrame()
    await win.locator('button[title*="chế độ Soi phần tử"]').first().click().catch(() => {})
    await win.waitForTimeout(300)
  }

  console.log('\n== #3 Dịch chuyển tinh bằng phím mũi tên (1px / 10px), Undo/Redo & Lưu đĩa ==')
  await check('3A. ArrowRight (1px), Shift+ArrowDown (10px), Ctrl+Z/Y và Ctrl+S lưu xuống index.html (bền sau reload)', async () => {
    await frameOf().locator('#nudge-box').click()
    await win.waitForTimeout(450)
    await win.keyboard.press('ArrowRight')
    await win.waitForTimeout(150)
    await win.keyboard.press('Shift+ArrowDown')
    await win.waitForTimeout(150)
    await win.keyboard.press('Shift+ArrowDown')
    await win.waitForTimeout(250)

    const pos1 = await frameOf().evaluate(() => {
      const el = document.getElementById('nudge-box')
      return { pos: el.style.position, left: el.style.left, top: el.style.top }
    })
    assert(pos1.pos === 'relative' && pos1.left === '1px' && pos1.top === '20px', `nudge sai: ${JSON.stringify(pos1)}`)

    await win.keyboard.press('Control+z')
    await win.waitForTimeout(300)
    const afterUndo = await frameOf().evaluate(() => document.getElementById('nudge-box').style.top)
    assert(afterUndo === '10px', `Ctrl+Z phải về 10px, thấy ${afterUndo}`)

    await win.keyboard.press('Control+y')
    await win.waitForTimeout(300)
    const afterRedo = await frameOf().evaluate(() => document.getElementById('nudge-box').style.top)
    assert(afterRedo === '20px', `Ctrl+Y phải về 20px, thấy ${afterRedo}`)

    await win.keyboard.press('Control+s')
    await win.waitForTimeout(900)
    const disk = readFileSync(htmlFile, 'utf8')
    const line = disk.split(/\r?\n/).find((l) => l.includes('id="nudge-box"')) || ''
    assert(
      /position:\s*relative/.test(line) && /left:\s*1px/.test(line) && /top:\s*20px/.test(line),
      `chưa lưu nudge vào index.html: "${line}"`,
    )

    // Reload iframe để xác nhận bền vững
    await frameOf().evaluate(() => location.reload())
    await waitFrame()
    const reloaded = await frameOf().evaluate(() => {
      const cs = getComputedStyle(document.getElementById('nudge-box'))
      return { pos: cs.position, left: cs.left, top: cs.top }
    })
    assert(reloaded.left === '1px' && reloaded.top === '20px', `sau reload bị mất vị trí: ${JSON.stringify(reloaded)}`)
    return `1px / 20px → undo/redo → lưu đĩa → reload giữ nguyên`
  })

  await check('3B. Đa chọn #btn-primary + #btn-secondary bấm Shift+ArrowRight dịch cả 2 phần tử', async () => {
    await frameOf().locator('#btn-primary').click()
    await win.waitForTimeout(250)
    await frameOf().locator('#btn-secondary').click({ modifiers: ['Shift'] })
    await win.waitForTimeout(300)
    await win.keyboard.press('Shift+ArrowRight')
    await win.waitForTimeout(300)
    const both = await frameOf().evaluate(() => ({
      a: document.getElementById('btn-primary').style.left,
      b: document.getElementById('btn-secondary').style.left,
    }))
    assert(both.a === '10px' && both.b === '10px', `multi-nudge không dịch cả 2: ${JSON.stringify(both)}`)
    // Hoàn tác cả 2 hành động vừa đẩy để #btn-secondary về trạng thái gốc cho bài test #5
    await win.keyboard.press('Control+z')
    await win.waitForTimeout(250)
    await win.keyboard.press('Control+z')
    await win.waitForTimeout(250)
    return `cả 2 dịch +10px (${JSON.stringify(both)}) rồi hoàn tác`
  })

  console.log('\n== #4 Tăng/giảm số CSS (↑/↓), kéo chuột ngang (scrubbing) & Box Model ==')
  await check('4A. Ô fontSize hỗ trợ ArrowUp (+1), Shift+ArrowUp (+10) và kéo nhãn ngang (scrub)', async () => {
    await frameOf().locator('#hero-desc').click()
    await win.waitForTimeout(450)
    await win.locator('button[title^="Mở cửa sổ Thuộc tính"]').first().click()
    await win.waitForTimeout(450)

    const fsInput = win.locator('[data-testid="prop-input-fontSize"]').first()
    await fsInput.scrollIntoViewIfNeeded()
    await fsInput.focus()
    await win.keyboard.press('ArrowUp')
    await win.waitForTimeout(150)
    assert((await fsInput.inputValue()) === '16px', `ArrowUp từ 15px phải thành 16px, thấy ${await fsInput.inputValue()}`)
    await win.keyboard.press('Shift+ArrowUp')
    await win.waitForTimeout(200)
    assert((await fsInput.inputValue()) === '26px', `Shift+ArrowUp từ 16px phải thành 26px, thấy ${await fsInput.inputValue()}`)
    const domFs = await frameOf().evaluate(() => getComputedStyle(document.getElementById('hero-desc')).fontSize)
    assert(domFs === '26px', `DOM chưa cập nhật 26px, thấy ${domFs}`)

    // Drag scrub nhãn fontSize sang trái 24px (6 bước → 20px)
    const keyCell = win.locator('[data-testid="prop-key-fontSize"]').first()
    const box = await keyCell.boundingBox()
    assert(box, 'không đo được nhãn fontSize')
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await win.mouse.down()
    await win.mouse.move(box.x + box.width / 2 - 24, box.y + box.height / 2, { steps: 6 })
    await win.mouse.up()
    await win.waitForTimeout(250)
    const scrubbedFs = await frameOf().evaluate(() => getComputedStyle(document.getElementById('hero-desc')).fontSize)
    assert(scrubbedFs === '20px', `scrub -24px từ 26px phải thành 20px, thấy ${scrubbedFs}`)
    return '15px → 16px → 26px → scrub 20px'
  })

  await check('4B. Box Model hiển thị đầy đủ, sửa padding-top & margin-left đồng bộ ngay với DOM và dòng padding', async () => {
    const bm = win.locator('[data-testid="pm-boxmodel"]').first()
    await bm.scrollIntoViewIfNeeded()
    assert(await bm.isVisible(), 'không thấy sơ đồ Box Model')
    const padTop = win.locator('[data-testid="boxmodel-padding-top"]').first()
    await padTop.click()
    await padTop.fill('12')
    await padTop.press('Enter')
    await win.waitForTimeout(250)
    const domPadTop = await frameOf().evaluate(() => getComputedStyle(document.getElementById('hero-desc')).paddingTop)
    assert(domPadTop === '12px', `DOM paddingTop phải là 12px, thấy ${domPadTop}`)
    const padRowVal = await win.locator('[data-testid="prop-input-padding"]').first().inputValue()
    assert(padRowVal === '12px 0px 0px', `dòng padding chưa đồng bộ, thấy "${padRowVal}"`)

    const marLeft = win.locator('[data-testid="boxmodel-margin-left"]').first()
    await marLeft.click()
    await win.keyboard.press('Shift+ArrowUp')
    await marLeft.press('Enter')
    await win.waitForTimeout(250)
    const domMarLeft = await frameOf().evaluate(() => getComputedStyle(document.getElementById('hero-desc')).marginLeft)
    assert(domMarLeft === '10px', `DOM marginLeft phải là 10px, thấy ${domMarLeft}`)
    await win.screenshot({ path: 'tests/evidence/qa-qol-3-boxmodel.png' })

    // Đóng cửa sổ Thuộc tính cho gọn các bài test sau
    await win.locator('.pm-propwin button[title^="Đóng"], .pm-propwin__close').first().click().catch(async () => {
      await win.keyboard.press('F4')
    })
    await win.waitForTimeout(250)
    return `padding-top=12px (row="${padRowVal}"), margin-left=10px`
  })

  console.log('\n== #5 Sao chép CSS & Sao chép / Dán Style (Ctrl+Alt+C / V) ==')
  await check('5A. Sao chép CSS xuất block sạch không chứa toạ độ left/top', async () => {
    await frameOf().locator('#btn-primary').click()
    await win.waitForTimeout(350)
    // Đẩy #btn-primary sang phải 30px để kiểm chứng Copy/Paste Style bỏ qua left
    await win.keyboard.press('Shift+ArrowRight')
    await win.keyboard.press('Shift+ArrowRight')
    await win.keyboard.press('Shift+ArrowRight')
    await win.waitForTimeout(250)

    await frameOf().locator('#btn-primary').click({ button: 'right' })
    await win.waitForTimeout(350)
    const ctxTxt = await win.locator('.pm-ctx').first().innerText()
    for (const label of ['Chọn thẻ cha', 'Sao chép Style', 'Dán Style', 'Bọc trong <div>', 'Ẩn tạm']) {
      assert(ctxTxt.includes(label), `menu chuột phải thiếu mục "${label}"`)
    }
    await win.screenshot({ path: 'tests/evidence/qa-qol-4-context-menu.png' })

    const codeSub = win.locator('.pm-ctx__subwrap', { hasText: /^Mã nguồn/ }).first()
    await codeSub.hover()
    await win.waitForTimeout(250)
    await codeSub.locator('button', { hasText: /^Sao chép CSS$/ }).click()
    await win.waitForTimeout(300)

    const clipText = await app.evaluate(({ clipboard }) => clipboard.readText())
    assert(clipText.includes('#btn-primary {'), `CSS thiếu selector: ${clipText}`)
    assert(clipText.includes('background-color:'), `CSS thiếu background-color: ${clipText}`)
    assert(clipText.includes('border-radius: 8px;'), `CSS thiếu border-radius: ${clipText}`)
    assert(!/\bleft\s*:/.test(clipText), `CSS không được chép toạ độ left: ${clipText}`)
    return `clipboard ${clipText.split('\n').length} dòng, không có left/top`
  })

  await check('5B. Ctrl+Alt+C → chọn #btn-secondary → Ctrl+Alt+V dán màu & bo góc nhưng không nhảy toạ độ left', async () => {
    if ((await win.locator('.pm-ctx').count()) > 0) {
      await win.keyboard.press('Escape')
      await win.waitForTimeout(150)
    }
    await frameOf().locator('#btn-primary').click()
    await win.waitForTimeout(250)
    await win.keyboard.press('Control+Alt+c')
    await win.waitForTimeout(250)

    await frameOf().locator('#btn-secondary').click()
    await win.waitForTimeout(300)
    await win.keyboard.press('Control+Alt+v')
    await win.waitForTimeout(350)

    const st = await frameOf().evaluate(() => {
      const el = document.getElementById('btn-secondary')
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return { bg: cs.backgroundColor, radius: cs.borderRadius, left: el.style.left || cs.left, w: Math.round(r.width), h: Math.round(r.height) }
    })
    // Chuột đang trỏ trên #btn-primary khi click có thể kích hoạt :hover (#b91c1c = rgb(185, 28, 28)) thay vì #dc2626
    assert(
      st.bg === 'rgb(220, 38, 38)' || st.bg === 'rgb(185, 28, 28)',
      `background phải là màu đỏ của #btn-primary (220,38,38 hoặc hover 185,28,28), thấy ${st.bg}`,
    )
    assert(st.radius === '8px', `borderRadius phải là 8px, thấy ${st.radius}`)
    assert(st.left !== '30px', `#btn-secondary bị nhảy sang left=30px!`)
    const selTagTxt = await win.locator('.canvas__inspect-selected-tag').first().innerText()
    assert(selTagTxt.includes(`${st.w}×${st.h}`) || selTagTxt.includes(`${st.w + 1}×${st.h}`) || selTagTxt.includes(`${st.w - 1}×${st.h}`), `khung chọn chưa co giãn khớp kích thước mới ${st.w}×${st.h}: "${selTagTxt}"`)
    await win.screenshot({ path: 'tests/evidence/qa-qol-4b-pasted-style.png' })
    // Lưu sạch buffer của 5B (Paste Style) trước khi sang 6B để Auto-Save không ghi trễ đúng lúc kiểm tra Ẩn tạm
    await win.keyboard.press('Control+s')
    await win.waitForTimeout(900)
    return `bg=${st.bg}, radius=${st.radius}, left=${st.left}, box=${selTagTxt.trim()}`
  })

  console.log('\n== #6 X-Ray, Ẩn tạm trên xem trước & Bọc trong <div> ==')
  await check('6A. Bật/tắt chế độ X-Ray gắn đúng data-pm-xray="1" trên iframe và badge X-Ray', async () => {
    const btn = win.locator('[data-testid="canvas-xray-btn"]').first()
    await btn.click()
    await win.waitForTimeout(300)
    await frameOf().locator('#btn-primary').hover()
    await win.waitForTimeout(200)
    const onAttr = await frameOf().evaluate(() => document.documentElement.getAttribute('data-pm-xray'))
    const btnBgInXray = await frameOf().evaluate(() => getComputedStyle(document.getElementById('btn-primary')).backgroundColor)
    assert(onAttr === '1', `khi bật X-Ray phải có data-pm-xray="1", thấy ${onAttr}`)
    assert(
      btnBgInXray === 'rgb(220, 38, 38)' || btnBgInXray === 'rgb(185, 28, 28)',
      `X-Ray hover không được tẩy nền nút đỏ, thấy ${btnBgInXray}`,
    )
    assert(await win.locator('[data-testid="canvas-crumb-xray-badge"]').isVisible(), 'thiếu badge X-Ray ở breadcrumb')
    await win.screenshot({ path: 'tests/evidence/qa-qol-5-xray.png' })

    await btn.click()
    await win.waitForTimeout(250)
    const offAttr = await frameOf().evaluate(() => document.documentElement.getAttribute('data-pm-xray'))
    assert(offAttr === null, `khi tắt X-Ray phải bỏ data-pm-xray, thấy ${offAttr}`)
    return 'bật/tắt X-Ray hoạt động chuẩn'
  })

  await check('6B. Ẩn tạm #hide-me không sửa mã nguồn trên đĩa, hiện nút khôi phục và bấm hiện lại bình thường', async () => {
    const diskBefore = readFileSync(htmlFile, 'utf8')
    await frameOf().locator('#hide-me').click({ button: 'right' })
    await win.waitForTimeout(300)
    await win.locator('.pm-ctx__item', { hasText: 'Ẩn tạm' }).first().click()
    await win.waitForTimeout(350)

    const hiddenState = await frameOf().evaluate(() => {
      const el = document.getElementById('hide-me')
      return { attr: el.getAttribute('data-pm-hidden'), display: getComputedStyle(el).display }
    })
    assert(hiddenState.attr === '1' && hiddenState.display === 'none', `chưa ẩn #hide-me: ${JSON.stringify(hiddenState)}`)
    assert(readFileSync(htmlFile, 'utf8') === diskBefore, 'Ẩn tạm KHÔNG được sửa file index.html!')

    const tbBtn = win.locator('[data-testid="canvas-toolbar-unhide-btn"]')
    const cbBtn = win.locator('[data-testid="canvas-crumb-unhide-btn"]')
    assert((await tbBtn.count()) === 0, `nút Hiện lại ẩn trùng trên toolbar phải đã được dọn bỏ, thấy ${await tbBtn.count()}`)
    assert(await cbBtn.isVisible(), 'breadcrumb thiếu nút Hiện lại ẩn')
    assert((await cbBtn.innerText()).includes('1'), `số lượng ẩn sai: ${await cbBtn.innerText()}`)
    await win.screenshot({ path: 'tests/evidence/qa-qol-6-hidden.png' })

    await cbBtn.click()
    await win.waitForTimeout(300)
    const shownState = await frameOf().evaluate(() => {
      const el = document.getElementById('hide-me')
      return { attr: el.getAttribute('data-pm-hidden'), display: getComputedStyle(el).display }
    })
    assert(shownState.attr === null && shownState.display !== 'none', `không hiện lại được #hide-me: ${JSON.stringify(shownState)}`)
    return 'ẩn tạm giữ nguyên file đĩa, 1 nút khôi phục trên breadcrumb, khôi phục OK'
  })

  await check('6C. Bọc #wrap-target trong <div> mở Diff dialog, ghi vào index.html & Ctrl+Z tháo bọc sạch', async () => {
    const diskBefore = readFileSync(htmlFile, 'utf8')
    await frameOf().locator('#wrap-target').click({ button: 'right' })
    await win.waitForTimeout(300)
    await win.locator('.pm-ctx__item', { hasText: 'Bọc trong <div>' }).first().click({ timeout: 6000 })
    await win.waitForTimeout(600)

    const confirmBtn = win.locator('.pm-overlay button', { hasText: 'Bọc trong <div>' }).first()
    await confirmBtn.waitFor({ state: 'visible', timeout: 6000 })
    await win.screenshot({ path: 'tests/evidence/qa-qol-7-wrap-diff.png' })
    await confirmBtn.click()
    await win.waitForTimeout(700)

    const parentTag = await frameOf().evaluate(() => document.getElementById('wrap-target').parentElement.tagName)
    assert(parentTag === 'DIV', `trong DOM cha của #wrap-target phải là DIV, thấy ${parentTag}`)
    const diskWrapped = readFileSync(htmlFile, 'utf8')
    assert(
      /<div>\r?\n\s+<div id="wrap-target">Khối sẽ bọc<\/div>\r?\n\s+<\/div>/.test(diskWrapped),
      `index.html chưa bọc đúng chuẩn:\n${diskWrapped}`,
    )

    // Hoàn tác (Ctrl+Z) phải tháo bọc cả trên DOM lẫn trên đĩa
    await win.keyboard.press('Control+z')
    await win.waitForTimeout(700)
    const parentAfterUndo = await frameOf().evaluate(() => document.getElementById('wrap-target').parentElement.tagName)
    assert(parentAfterUndo === 'BODY', `sau Ctrl+Z cha của #wrap-target phải về BODY, thấy ${parentAfterUndo}`)
    assert(readFileSync(htmlFile, 'utf8') === diskBefore, 'sau Ctrl+Z file index.html không khớp bản trước khi bọc')
    return 'Diff dialog → wrap DOM + file → Ctrl+Z unwrap sạch'
  })

  await win.evaluate((id) => window.pixelmind.run.stop(id), projId).catch(() => {})
  const passed = results.filter((r) => r.ok).length
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n== TỔNG KẾT E2E GÓI 2 (CANVAS QOL): ${passed}/${results.length} PASS, ${failed} FAIL ==`)
  process.exitCode = failed > 0 ? 1 : 0
} finally {
  const proc = app.process()
  await Promise.race([
    app.close().catch(() => {}),
    new Promise((r) => setTimeout(r, 3000)),
  ])
  if (proc && !proc.killed) {
    try { proc.kill('SIGKILL') } catch {}
  }
  await new Promise((r) => setTimeout(r, 300))
  try { rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  try { rmSync(proj, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  process.exit(process.exitCode ?? 1)
}
