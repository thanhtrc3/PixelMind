/* Kiểm thử trực quan & end-to-end trên app Electron thật cho 5 hạng mục Căn lề / Bố cục (Figma + NetBeans).
   Yêu cầu: đã chạy `npm run build`.
   Chạy: node tests/qa-alignment-check.mjs */
import { _electron as electron } from 'playwright'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

setTimeout(() => { console.error('WATCHDOG TIMEOUT'); process.exit(1) }, 180000).unref()

const results = []
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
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
const userData = mkdtempSync(join(tmpdir(), 'pm-align-ud-'))
const proj = mkdtempSync(join(tmpdir(), 'pm-align-proj-'))
const htmlFile = join(proj, 'index.html')

writeFileSync(htmlFile, [
  '<!doctype html>',
  '<html><head><meta charset="utf-8"><style>',
  'body { margin: 0; padding: 24px; font-family: sans-serif; background: #f8fafc; }',
  '#padded-parent { width: 520px; height: 220px; padding: 30px 40px; border: 4px solid #334155; background: #ffffff; box-sizing: border-box; margin-bottom: 18px; }',
  '#cta-btn { display: inline-block; width: 220px; height: 64px; background: #b91c1c; color: #ffffff; text-decoration: none; margin-left: 80px; }',
  '#flex-col-box { display: flex; flex-direction: column; width: 320px; height: 100px; background: #e0e7ff; margin-bottom: 14px; }',
  '#grid-box { display: grid; grid-template-columns: 1fr 1fr; width: 300px; height: 70px; padding: 14px; box-sizing: border-box; background: #dcfce7; margin-bottom: 18px; }',
  '#multi-wrap { position: relative; width: 520px; height: 120px; background: #f1f5f9; padding: 12px; }',
  '.m-item { display: inline-block; width: 70px; height: 40px; background: #2563eb; color: #fff; margin-right: 12px; }',
  '#m2 { margin-left: 24px; }',
  '#m3 { margin-left: 110px; }',
  '</style></head><body>',
  '<section id="padded-parent">',
  '  <a id="cta-btn" class="btn">Khám phá kho hàng</a>',
  '</section>',
  '<div id="flex-col-box">',
  '  <span>Dòng con 1</span>',
  '  <span>Dòng con 2</span>',
  '</div>',
  '<div id="grid-box">',
  '  <span>Ô Grid 1</span>',
  '  <span>Ô Grid 2</span>',
  '</div>',
  '<div id="multi-wrap">',
  '  <div id="m1" class="m-item">Box 1</div>',
  '  <div id="m2" class="m-item">Box 2</div>',
  '  <div id="m3" class="m-item">Box 3</div>',
  '</div>',
  '</body></html>',
].join('\n'), 'utf8')

const launchEnv = { ...process.env, PM_TEST_USER_DATA: userData }
delete launchEnv.ELECTRON_RUN_AS_NODE
const app = await electron.launch({
  args: ['tests/qa-main.cjs'],
  env: launchEnv,
})

try {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 920 }).catch(() => {})
  const frameOf = () => win.frames().find((fr) => /^http:\/\/localhost:\d+\/?$/.test(fr.url()) && fr !== win.mainFrame())
  const waitFor = async (fn, timeout = 6000, step = 100) => {
    const end = Date.now() + timeout
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() > end) return v
      await win.waitForTimeout(step)
    }
  }

  await win.waitForTimeout(1200)
  const projId = await win.evaluate(async (dir) => {
    const p = await window.pixelmind.projects.add(dir)
    await window.pixelmind.projects.open(p.id)
    return p.id
  }, proj)
  await win.evaluate(() => location.reload())
  await win.waitForTimeout(2200)
  await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
  await win.waitForTimeout(800)
  const runState = await win.evaluate((id) => window.pixelmind.run.start(id, 'static'), projId)
  assert(runState.status === 'running', `server không chạy: ${JSON.stringify(runState)}`)
  const frame = await waitFor(() => frameOf(), 8000)
  assert(frame, 'không thấy iframe xem trước')
  await frame.waitForLoadState('domcontentloaded').catch(() => {})
  await win.waitForTimeout(700)

  // Bật chế độ Soi phần tử & mở cửa sổ Thuộc tính
  await win.locator('button[title*="chế độ Soi phần tử"]').first().click()
  await win.waitForTimeout(350)
  await frame.locator('#cta-btn').click()
  await win.waitForTimeout(600)
  await win.locator('button[title^="Mở cửa sổ Thuộc tính"]').first().click()
  await win.waitForTimeout(500)

  console.log('\n== Hạng mục 1 & 2: Tab Thuộc tính (lưới 3×3, textAlign 4 nút, inline-flex, grid justifyItems, left/top) ==')
  await check('1A. Tab Thuộc tính hiện mặc định nhóm Bố cục & Căn nội dung với lưới 3×3 và textAlign 4 nút', async () => {
    const gridCells = await win.locator('.pm-propwin .pm-align-matrix__cell').count()
    const textBtns = await win.locator('.pm-propwin [aria-label="Căn ngang chữ"] .pm-align-textbar__btn').count()
    assert(gridCells === 9, `kỳ vọng 9 ô lưới 3×3, thấy ${gridCells}`)
    assert(textBtns === 4, `kỳ vọng 4 nút textAlign, thấy ${textBtns}`)
    return `lưới 3×3 (${gridCells} ô), textAlign (${textBtns} nút)`
  })

  await check('1B & 2A. Bấm ô Giữa dọc – Giữa ngang trên nút inline-block (#cta-btn) giữ inline-flex & không bung 100% bề ngang', async () => {
    const widthBefore = await frameOf().evaluate(() => document.getElementById('cta-btn').getBoundingClientRect().width)
    await win.locator('.pm-propwin .pm-align-matrix__cell[title="Căn nội dung: Giữa dọc – Giữa ngang"]').first().click()
    await win.waitForTimeout(350)
    const st = await frameOf().evaluate(() => {
      const el = document.getElementById('cta-btn')
      const cs = getComputedStyle(el)
      return {
        display: cs.display,
        flexDirection: cs.flexDirection,
        alignItems: cs.alignItems,
        justifyContent: cs.justifyContent,
        textAlign: cs.textAlign,
        width: el.getBoundingClientRect().width,
      }
    })
    assert(st.display === 'inline-flex', `display phải là inline-flex, thực tế: ${st.display}`)
    assert(st.flexDirection === 'column', `flexDirection phải là column, thực tế: ${st.flexDirection}`)
    assert(st.alignItems === 'center' && st.justifyContent === 'center' && st.textAlign === 'center', `style căn giữa sai: ${JSON.stringify(st)}`)
    assert(Math.abs(st.width - widthBefore) <= 1, `nút bị bung rộng: ${widthBefore} → ${st.width}`)
    const isActive = await win.locator('.pm-propwin .pm-align-matrix__cell[title="Căn nội dung: Giữa dọc – Giữa ngang"]').first().evaluate((b) => b.classList.contains('active'))
    assert(isActive, 'ô giữa lưới 3×3 không sáng active')
    await win.screenshot({ path: 'tests/evidence/qa-align-1-propgrid.png' })
    return `display=${st.display}, width=${Math.round(st.width)}px (giữ nguyên)`
  })

  await check('1C. Chọn phần tử CSS Grid (#grid-box) tự hiện dòng justifyItems trong Tab Thuộc tính', async () => {
    await frameOf().locator('#grid-box').click({ position: { x: 4, y: 4 } })
    await win.waitForTimeout(450)
    const txt = await win.locator('.pm-propwin').first().innerText()
    assert(txt.includes('justifyItems'), `không thấy dòng justifyItems khi chọn phần tử grid (header: ${txt.split('\n')[0]})`)
    return 'justifyItems hiển thị đúng cho grid'
  })

  console.log('\n== Hạng mục 3 & 1D: Căn vị trí tôn trọng padding khung cha + hiện left(X)/top(Y) + Tab Thẻ & Bố cục ==')
  await check('3A. Căn lề trái #cta-btn trong #padded-parent (padding-left 40px + border 4px) nằm gọn trong content box', async () => {
    await frameOf().locator('#cta-btn').click()
    await win.waitForTimeout(450)
    // Mở tab Thẻ & Bố cục
    await win.locator('.pm-propwin__tab', { hasText: 'Thẻ & Bố cục' }).click()
    await win.waitForTimeout(400)
    const panelTxt = await win.locator('.pm-propwin').first().innerText()
    assert(panelTxt.includes('1. Căn vị trí phần tử trong khung cha'), 'thiếu mục 1. Căn vị trí phần tử')
    assert(panelTxt.includes('2. Căn nội dung bên trong'), 'thiếu mục 2. Căn nội dung bên trong')

    await win.locator('.pm-propwin button[title="Căn khối phần tử sang trái khung cha"]').click()
    await win.waitForTimeout(450)
    const pos = await frameOf().evaluate(() => {
      const el = document.getElementById('cta-btn')
      const p = document.getElementById('padded-parent')
      const pr = p.getBoundingClientRect()
      const er = el.getBoundingClientRect()
      const pcs = getComputedStyle(p)
      const expectedLeft = pr.left + parseFloat(pcs.borderLeftWidth) + parseFloat(pcs.paddingLeft)
      return { actualLeft: er.left, expectedLeft, parentBorderLeft: pr.left }
    })
    assert(
      Math.abs(pos.actualLeft - pos.expectedLeft) <= 1.5,
      `lệch vùng nội dung cha: actual=${pos.actualLeft}, expected=${pos.expectedLeft} (border=${pos.parentBorderLeft})`,
    )
    await win.locator('.pm-propwin__scroll-pane').first().evaluate((el) => { el.scrollTop = el.scrollHeight }).catch(() => {})
    await win.waitForTimeout(150)
    await win.screenshot({ path: 'tests/evidence/qa-align-2-attrs-tab.png' })
    return `actualLeft=${pos.actualLeft.toFixed(1)} ≈ expected=${pos.expectedLeft.toFixed(1)} (border=${pos.parentBorderLeft.toFixed(1)})`
  })

  await check('1E. Sau khi căn vị trí (position=relative), Tab Thuộc tính tự hiện dòng left (X) và top (Y)', async () => {
    await win.locator('.pm-propwin__tab', { hasText: 'Thuộc tính' }).click()
    await win.waitForTimeout(350)
    const txt = await win.locator('.pm-propwin').first().innerText()
    assert(txt.includes('left (X)') && txt.includes('top (Y)'), 'thiếu dòng left (X) hoặc top (Y) khi position != static')
    return 'left (X) và top (Y) hiển thị đầy đủ'
  })

  console.log('\n== Hạng mục 5: Điều kiện bật/tắt ô Nội dung văn bản ở Tab Thẻ & Bố cục ==')
  await check('5A. Phần tử lá (#cta-btn) bật ô sửa chữ; phần tử có con (#flex-col-box) khoá ô sửa chữ', async () => {
    await win.locator('.pm-propwin__tab', { hasText: 'Thẻ & Bố cục' }).click()
    await win.waitForTimeout(300)
    const leafDisabled = await win.locator('.pm-propwin textarea.canvas__inspector-field-input').first().isDisabled()
    assert(leafDisabled === false, 'ô sửa chữ của phần tử lá (#cta-btn) lại bị disabled')

    await frameOf().locator('#flex-col-box').click()
    await win.waitForTimeout(450)
    const parentDisabled = await win.locator('.pm-propwin textarea.canvas__inspector-field-input').first().isDisabled()
    assert(parentDisabled === true, 'ô sửa chữ của phần tử có con (#flex-col-box) không bị disabled')
    return 'leaf=enabled, non-leaf=disabled'
  })

  console.log('\n== Hạng mục 1F & 2B: Menu chuột phải tách 2 mục + Flex column không đảo trục ==')
  await check('2B. Chuột phải #flex-col-box (flex-direction: column) → Căn nội dung bên trong → Nội dung sang phải đặt alignItems=flex-end (không đụng justifyContent)', async () => {
    await frameOf().locator('#flex-col-box').click({ button: 'right' })
    await win.waitForTimeout(400)
    const ctxTxt = await win.locator('.pm-ctx').first().innerText()
    assert(ctxTxt.includes('Căn vị trí phần tử'), 'menu chuột phải thiếu "Căn vị trí phần tử"')
    assert(ctxTxt.includes('Căn nội dung bên trong'), 'menu chuột phải thiếu "Căn nội dung bên trong"')

    // Hover vào submenu Căn nội dung bên trong để mở & chụp ảnh
    const contentSub = win.locator('.pm-ctx__subwrap', { hasText: 'Căn nội dung bên trong' }).first()
    await contentSub.hover()
    await win.waitForTimeout(250)
    const subTxt = await contentSub.locator('.pm-ctx__submenu').innerText()
    assert(subTxt.includes('Chính giữa (Ngang + Dọc)'), 'thiếu nút Chính giữa (Ngang + Dọc)')
    await win.screenshot({ path: 'tests/evidence/qa-align-3-context-menu.png' })

    const beforeJustify = await frameOf().evaluate(() => getComputedStyle(document.getElementById('flex-col-box')).justifyContent)
    await contentSub.locator('button', { hasText: 'Nội dung sang phải' }).click()
    await win.waitForTimeout(350)
    const after = await frameOf().evaluate(() => {
      const cs = getComputedStyle(document.getElementById('flex-col-box'))
      return { alignItems: cs.alignItems, justifyContent: cs.justifyContent, textAlign: cs.textAlign }
    })
    assert(after.alignItems === 'flex-end', `flex-column căn phải phải đổi alignItems=flex-end, thực tế: ${after.alignItems}`)
    assert(after.justifyContent === beforeJustify, `flex-column căn phải KHÔNG được đổi justifyContent (${beforeJustify} → ${after.justifyContent})`)
    return `alignItems=${after.alignItems}, justifyContent giữ nguyên (${after.justifyContent})`
  })

  console.log('\n== Hạng mục 4: Đa chọn Căn lề & Phân bổ khoảng cách → Lưu mã nguồn (Ctrl+S) & Hoàn tác (Ctrl+Z) ==')
  await check('4A. Chọn 3 hộp (#m1, #m2, #m3) → Phân bổ ngang đều → Lưu xuống index.html & Ctrl+Z hoàn tác chuẩn', async () => {
    await frameOf().locator('#m1').click()
    await win.waitForTimeout(250)
    await frameOf().locator('#m2').click({ modifiers: ['Shift'] })
    await win.waitForTimeout(250)
    await frameOf().locator('#m3').click({ modifiers: ['Shift'] })
    await win.waitForTimeout(500)

    const beforeM2Left = await frameOf().evaluate(() => getComputedStyle(document.getElementById('m2')).left)
    await win.locator('.pm-propwin__tab', { hasText: 'Thẻ & Bố cục' }).click()
    await win.waitForTimeout(300)
    await win.locator('.pm-propwin button', { hasText: 'Cách đều ngang' }).click()
    await win.waitForTimeout(600)

    const afterM2Left = await frameOf().evaluate(() => getComputedStyle(document.getElementById('m2')).left)
    assert(afterM2Left !== beforeM2Left, `m2 không dịch sau phân bổ ngang (${beforeM2Left} → ${afterM2Left})`)

    // Kiểm tra trạng thái dirty buffer & bấm Lưu
    const footerTxt = await win.locator('.pm-propwin__footer').first().innerText()
    assert(footerTxt.includes('Chưa lưu RAM') || footerTxt.includes('Lưu (Ctrl+S)'), `buffer không đánh dấu dirty sau phân bổ đa chọn: "${footerTxt}"`)
    await win.locator('.pm-propwin__footer button', { hasText: 'Lưu' }).click()
    await win.waitForTimeout(800)

    const savedDisk = readFileSync(htmlFile, 'utf8')
    const m2Line = savedDisk.split(/\r?\n/).find((l) => l.includes('id="m2"')) || ''
    assert(m2Line.includes('left:') && m2Line.includes('position:'), `thay đổi phân bổ #m2 chưa được ghi vào index.html: ${m2Line}`)

    // Test Undo (Ctrl+Z)
    await win.keyboard.press('Control+z')
    await win.waitForTimeout(450)
    const undoneM2Left = await frameOf().evaluate(() => getComputedStyle(document.getElementById('m2')).left)
    assert(undoneM2Left === beforeM2Left || undoneM2Left === '0px' || undoneM2Left === 'auto', `Ctrl+Z không hoàn tác #m2: ${undoneM2Left} (gốc: ${beforeM2Left})`)
    return `m2: ${beforeM2Left} → ${afterM2Left} → saved="${m2Line.trim()}" → undo=${undoneM2Left}`
  })

  await win.evaluate((id) => window.pixelmind.run.stop(id), projId).catch(() => {})
  const passed = results.filter((r) => r.ok).length
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n== TỔNG KẾT E2E ELECTRON: ${passed}/${results.length} PASS, ${failed} FAIL ==`)
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
  process.exit(failed > 0 ? 1 : 0)
} finally {
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
}
