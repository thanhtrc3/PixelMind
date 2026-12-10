/* Kiểm thử thật trên Electron: PM-QA-001 (bảo mật IPC/iframe) + hồi quy tương tác Canvas qua iframeBridge.
   Yêu cầu: chạy `npm run build` trước để có out/main + out/renderer mới nhất.
   Chạy: node tests/pm-qa-001-electron-check.mjs  (hoặc npm run test:e2e)
   Dùng userData + dự án tạm, không đụng dữ liệu thật của người dùng. */
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

setTimeout(() => { console.log('WATCHDOG TIMEOUT'); process.exit(1) }, 240000).unref()

const log = (...a) => console.log(...a)
const results = []
const check = async (name, fn) => {
  try {
    const detail = await fn()
    results.push({ name, ok: true })
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (err) {
    results.push({ name, ok: false })
    console.log(`  FAIL  ${name} — ${err.message}`)
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

const userData = mkdtempSync(join(tmpdir(), 'pm-userdata-'))
const proj = mkdtempSync(join(tmpdir(), 'pm-proj-'))
writeFileSync(join(proj, 'index.html'), `<!doctype html><html><head><style>
body{margin:0;font-family:sans-serif;background:#f6f7fb}
#a{width:120px;height:60px;background:#3b82f6;color:#fff;margin:20px}
#b{width:160px;height:60px;background:#22c55e;margin:20px}
#c{width:100px;height:100px;background:#ef4444;margin:20px}
</style></head><body>
<div id="a">Alpha</div><div id="b">Beta</div><div id="c">Gamma</div>
<button id="btn">Go</button>
<div style="height:2400px"></div>
</body></html>`)

const app = await electron.launch({ args: ['tests/qa-main.cjs'], env: { ...process.env, PM_TEST_USER_DATA: userData } })
const win = await app.firstWindow()
const frameOf = () => win.frames().find((fr) => /^http:\/\/localhost:\d+\/?$/.test(fr.url()) && fr !== win.mainFrame())
const shot = (name) => win.screenshot({ path: `tests/evidence/${name}.png` })
const waitFor = async (fn, timeout = 5000, step = 100) => {
  const end = Date.now() + timeout
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return v
    await win.waitForTimeout(step)
  }
}

log('\n== Chuẩn bị: dự án tĩnh tạm, mở màn hình làm việc ==')
await win.waitForTimeout(1200)
const projId = await win.evaluate(async (dir) => {
  const p = await window.pixelmind.projects.add(dir)
  await window.pixelmind.projects.open(p.id)
  return p.id
}, proj)
await win.evaluate(() => location.reload())
await win.waitForTimeout(2500)
await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 5000 })
await win.waitForTimeout(800)
const runState = await win.evaluate((id) => window.pixelmind.run.start(id, 'static'), projId)
assert(runState.status === 'running', 'server không chạy')
const f = await waitFor(() => frameOf(), 8000)
assert(f, 'không thấy iframe xem trước')
await f.waitForLoadState('domcontentloaded').catch(() => {})
await win.waitForTimeout(800)
log('   preview:', f.url())

log('\n== Phần 1: bảo mật PM-QA-001 ==')
await check('S1 fs.read ngoài dự án bị chặn', async () => {
  const msg = await win.evaluate(async () => {
    try { await window.pixelmind.fs.read('C:\\\\Windows\\\\win.ini'); return 'KHÔNG BỊ CHẶN' }
    catch (e) { return String(e.message) }
  })
  assert(/ngoài dự án/i.test(msg), `thông điệp: ${msg}`)
  return msg
})

await check('S2 path traversal ../../Windows bị chặn', async () => {
  const msg = await win.evaluate(async (p) => {
    try { await window.pixelmind.fs.read(p + '\\\\..\\\\..\\\\Windows\\\\win.ini'); return 'KHÔNG BỊ CHẶN' }
    catch (e) { return String(e.message) }
  }, proj)
  assert(/ngoài dự án|không hợp lệ/i.test(msg), `thông điệp: ${msg}`)
  return msg
})

await check('S3 junction trỏ ra C:\\Windows bị chặn', async () => {
  const link = join(proj, 'escape-link')
  if (!existsSync(link)) symlinkSync('C:\\\\Windows', link, 'junction')
  const msg = await win.evaluate(async (target) => {
    try { await window.pixelmind.fs.read(target); return 'KHÔNG BỊ CHẶN' }
    catch (e) { return String(e.message) }
  }, join(link, 'win.ini'))
  assert(/ngoài dự án/i.test(msg), `thông điệp: ${msg}`)
  return msg
})

await check('S4 NTFS ADS (file.txt:evil) bị chặn', async () => {
  const msg = await win.evaluate(async (target) => {
    try { await window.pixelmind.fs.write(target, 'x'); return 'KHÔNG BỊ CHẶN' }
    catch (e) { return String(e.message) }
  }, join(proj, 'ads.txt:evil'))
  assert(/không hợp lệ/i.test(msg), `thông điệp: ${msg}`)
  return msg
})

await check('S5 mở tệp thực thi .bat qua fs.open bị chặn', async () => {
  const res = await win.evaluate(async (target) => {
    await window.pixelmind.fs.createFile(target, 'echo evil')
    return window.pixelmind.fs.openPath(target)
  }, join(proj, 'evil.bat'))
  assert(/không cho phép mở trực tiếp tệp thực thi/i.test(String(res)), `kết quả: ${res}`)
  return String(res)
})

await check('S6 ngoại lệ store:path vẫn đọc được', async () => {
  const ok = await win.evaluate(async () => {
    const p = await window.pixelmind.store.path()
    return window.pixelmind.fs.exists(p)
  })
  assert(ok === true, 'không đọc được store.json')
  return 'fs.exists(store.json) = true'
})

await check('S7 iframe xem trước không đọc được window.top.pixelmind', async () => {
  const fr = frameOf()
  const res = await fr.evaluate(() => {
    try { return { le: typeof window.top.pixelmind } }
    catch (e) { return { blocked: e.name } }
  })
  assert(res.blocked === 'SecurityError', `kết quả: ${JSON.stringify(res)}`)
  return 'SecurityError'
})

await check('S8 iframe xem trước không có window.pixelmind', async () => {
  const t = await frameOf().evaluate(() => typeof window.pixelmind)
  assert(t === 'undefined', `typeof = ${t}`)
  return 'undefined'
})

await check('S9 subframe điều hướng file:// bị chặn', async () => {
  const res = await win.evaluate(async () => {
    const ifr = document.createElement('iframe')
    ifr.src = 'file:///C:/Windows/win.ini'
    document.body.appendChild(ifr)
    await new Promise((r) => setTimeout(r, 1200))
    let href = '', text = ''
    try { href = ifr.contentWindow.location.href } catch (e) { href = 'ERR:' + e.name }
    try { text = (ifr.contentDocument?.body?.innerText || '').slice(0, 60) } catch (e) { text = 'ERR:' + e.name }
    ifr.remove()
    return { href, text }
  })
  assert(!/win\.ini/i.test(res.href) && !/\[fonts\]/i.test(res.text), `đã điều hướng: ${JSON.stringify(res)}`)
  return `href=${res.href}`
})

await check('S10 popup localhost không kế thừa preload', async () => {
  const previewUrl = frameOf().url()
  const popupPromise = app.waitForEvent('window', { timeout: 8000 })
  await win.evaluate((u) => { window.open(u, '_blank', 'width=800,height=600') }, previewUrl)
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded').catch(() => {})
  await popup.waitForTimeout(500)
  const apiType = await popup.evaluate(() => typeof window.pixelmind)
  await popup.close().catch(() => {})
  assert(apiType === 'undefined', `popup vẫn có window.pixelmind (typeof = ${apiType})`)
  return 'window.pixelmind = undefined'
})

await check('S11 PM-QA-006: toolbox:write-file qua IPC thật bắt buộc projectPath & chặn ghi ngoài dự án', async () => {
  const outsideFile = join(tmpdir(), `pm-qa006-outside-${Date.now()}.txt`)
  const noProj = await win.evaluate(
    (fullPath) => window.pixelmind.toolbox.writeFile({ fullPath, text: 'pwn' }),
    outsideFile,
  )
  assert(noProj.success === false && /thiếu đường dẫn dự án/i.test(String(noProj.error || '')), `thiếu projectPath phải bị chặn rõ ràng: ${JSON.stringify(noProj)}`)
  assert(!existsSync(outsideFile), 'không được tạo file ngoài dự án')

  const validFile = join(proj, 'tb-ipc-ok.html')
  const okRes = await win.evaluate(
    ({ projectPath, fullPath }) => window.pixelmind.toolbox.writeFile({ projectPath, fullPath, text: '<p>ok</p>', backup: false }),
    { projectPath: proj, fullPath: validFile },
  )
  assert(okRes.success === true, `ghi trong dự án phải thành công: ${JSON.stringify(okRes)}`)
  return `blocked="${noProj.error}", valid=true`
})

await check('S12 PM-QA-006: toolbox:mutate qua IPC thật chặn traversal currentPath ra file thật ngoài dự án', async () => {
  const outsideSlug = `pm-qa006-trav-${Date.now()}`
  const outsideHtml = join(tmpdir(), `${outsideSlug}.html`)
  const original = '<html><body><h1>Untouched</h1></body></html>\n'
  writeFileSync(outsideHtml, original)
  try {
    const res = await win.evaluate(
      ({ projectPath, slug }) =>
        window.pixelmind.toolbox.mutate({
          kind: 'insert',
          projectPath,
          target: { uid: 'pm_body', placement: 'inside', currentPath: `/../${slug}` },
          html: '<p>PWNED</p>',
          dryRun: false,
        }),
      { projectPath: proj, slug: outsideSlug },
    )
    assert(res.success === false, `traversal currentPath phải bị chặn: ${JSON.stringify(res)}`)
    const after = readFileSync(outsideHtml, 'utf8')
    assert(after === original, `file thật ngoài dự án đã bị thay đổi: ${after}`)
    return `blocked, external file untouched`
  } finally {
    rmSync(outsideHtml, { force: true })
  }
})

await check('S13 PM-QA-008: ai:cli:run chặn NODE_OPTIONS/--yolo và ai:ws:send từ chối khi chưa xác thực', async () => {
  const res = await win.evaluate(async (projectPath) => {
    const captureCliError = (req) =>
      new Promise((resolve) => {
        let errorText = ''
        const unsub = window.pixelmind.ai.cli.onEvent((ev) => {
          if (ev.type === 'error' && ev.text) errorText = ev.text
          if (ev.type === 'exit') {
            unsub()
            resolve({ code: ev.code, errorText })
          }
        })
        void window.pixelmind.ai.cli.run(req)
      })

    const badEnv = await captureCliError({
      binary: 'claude',
      args: ['--version'],
      projectPath,
      env: { NODE_OPTIONS: '--require ./evil.js' },
    })
    const badArg = await captureCliError({
      binary: 'claude',
      args: ['--yolo'],
      projectPath,
    })
    const wsSent = await window.pixelmind.ai.ws.send({ type: 'context', message: 'secret' })
    return { badEnv, badArg, wsSent }
  }, proj)
  assert(res.badEnv.code === 1 && /môi trường|không được phép/i.test(res.badEnv.errorText), `env không bị chặn: ${JSON.stringify(res.badEnv)}`)
  assert(res.badArg.code === 1 && /cờ|tham số|không được phép/i.test(res.badArg.errorText), `flag không bị chặn: ${JSON.stringify(res.badArg)}`)
  assert(res.wsSent === false, `ai:ws:send không được gửi khi chưa xác thực: ${res.wsSent}`)
  return 'env blocked, --yolo blocked, ws unauthenticated=false'
})

log('\n== Phần 2: tương tác Canvas qua cầu postMessage (inspector thật) ==')
await win.locator('button[title*="chế độ Soi phần tử"]').first().click()
await win.waitForTimeout(400)
const f2 = frameOf()
await f2.locator('#a').click()
await win.waitForTimeout(1000)
await check('C1 chọn phần tử hiện đúng thông tin (div#a)', async () => {
  const body = await win.locator('body').innerText()
  assert(body.includes('div#a · 120×60'), 'không thấy nhãn div#a · 120×60')
  return 'div#a · 120×60'
})

await win.locator('button[title^="Mở cửa sổ Thuộc tính"]').first().click()
await win.waitForTimeout(600)
await check('C2 mở cửa sổ Thuộc tính (F4)', async () => {
  const vis = await win.locator('.pm-propwin').first().isVisible()
  assert(vis, '.pm-propwin không hiển thị')
  const txt = await win.locator('.pm-propwin').first().innerText()
  assert(/background/i.test(txt) && /color/i.test(txt), 'thiếu hàng background/color')
  return 'có hàng background & color'
})

await check('C3 đổi màu nền áp dụng thật vào iframe', async () => {
  const before = await frameOf().evaluate(() => getComputedStyle(document.getElementById('a')).backgroundColor)
  await win.locator('.pm-propwin input[title="Chọn màu background"]').first().evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, '#ff00ff')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const after = await waitFor(async () => {
    const v = await frameOf().evaluate(() => getComputedStyle(document.getElementById('a')).backgroundColor)
    return v === 'rgb(255, 0, 255)' ? v : null
  }, 4000)
  assert(after === 'rgb(255, 0, 255)', `màu sau khi đổi: ${after} (trước: ${before})`)
  return `${before} → ${after}`
})

await check('C3b PM-QA-004: modifiedStyles & originalStyles giữ qua sửa/cuộn, khớp màu hex, không trôi baseline & không bắn sự kiện khi cuộn', async () => {
  const setBgHex = (hex) =>
    win.locator('.pm-propwin input[title="Chọn màu background"]').first().evaluate((el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, hex)

  // 1. Sau C3 đổi màu nền #a → badge "1 sửa" phải tồn tại
  const modBadge = win.locator('.pm-propgrid__mod-count').first()
  assert(await modBadge.isVisible().catch(() => false), 'không thấy badge .pm-propgrid__mod-count sau khi đổi màu')
  const badgeText1 = (await modBadge.innerText()).trim()
  assert(badgeText1.includes('1'), `badge sau đổi màu kỳ vọng chứa "1", thực tế: "${badgeText1}"`)

  // 2. Cuộn iframe (gửi PM_SCROLL cập nhật selectedEl.rect) → modifiedStyles vẫn giữ & KHÔNG bắn pm:selected-element-changed
  await win.evaluate(() => {
    window.__pmScrollSelEvents = 0
    window.__pmScrollSelHandler = () => { window.__pmScrollSelEvents += 1 }
    window.addEventListener('pm:selected-element-changed', window.__pmScrollSelHandler)
  })
  await frameOf().evaluate(() => window.scrollTo(0, 150))
  await win.waitForTimeout(450)
  const scrollEvents = await win.evaluate(() => {
    window.removeEventListener('pm:selected-element-changed', window.__pmScrollSelHandler)
    return window.__pmScrollSelEvents
  })
  assert(scrollEvents === 0, `PM_SCROLL vẫn bắn pm:selected-element-changed ${scrollEvents} lần`)
  assert(await modBadge.isVisible().catch(() => false), 'badge modifiedStyles bị xoá sau khi cuộn iframe (PM_SCROLL)')
  await frameOf().evaluate(() => window.scrollTo(0, 0))
  await win.waitForTimeout(250)

  // 3. Nhập lại đúng màu gốc bằng mã hex (#3b82f6 ↔ rgb(59, 130, 246)) → badge bẩn phải biến mất
  await setBgHex('#3b82f6')
  await win.waitForTimeout(350)
  assert(!(await modBadge.isVisible().catch(() => false)), 'nhập lại đúng màu gốc #3b82f6 vẫn hiện badge bẩn')

  // 4. Đổi màu #a sang #ff00ff (chưa lưu) → chuyển sang #b → đổi/reset #b → quay lại #a: baseline gốc của #a không bị trôi
  // Đồng thời: đổi style của CHÍNH phần tử đang chọn vẫn phải phát sự kiện (sidebar/Design Tokens cần dữ liệu mới)
  await win.evaluate(() => {
    window.__pmStyleSelEvents = 0
    window.__pmStyleHandler = () => { window.__pmStyleSelEvents += 1 }
    window.addEventListener('pm:selected-element-changed', window.__pmStyleHandler)
  })
  await setBgHex('#ff00ff')
  await win.waitForTimeout(300)
  const styleEvents = await win.evaluate(() => {
    window.removeEventListener('pm:selected-element-changed', window.__pmStyleHandler)
    return window.__pmStyleSelEvents
  })
  assert(styleEvents >= 1, 'đổi style cùng phần tử không phát pm:selected-element-changed → sidebar bị dữ liệu cũ')
  assert(await modBadge.isVisible().catch(() => false), 'badge không hiện ở lần đổi màu thứ 2')

  await win.evaluate(() => {
    window.__pmSelEvents = 0
    window.__pmSelHandler = () => { window.__pmSelEvents += 1 }
    window.addEventListener('pm:selected-element-changed', window.__pmSelHandler)
  })
  await frameOf().locator('#b').click()
  await win.waitForTimeout(500)
  const selEvents = await win.evaluate(() => {
    window.removeEventListener('pm:selected-element-changed', window.__pmSelHandler)
    return window.__pmSelEvents
  })
  assert(selEvents === 1, `pm:selected-element-changed bị phát ${selEvents} lần thay vì 1 lần`)
  assert(!(await modBadge.isVisible().catch(() => false)), 'chuyển #a → #b không reset modifiedStyles')

  // Đổi màu #b rồi khôi phục từng dòng → về đúng màu gốc của #b (rgb(34, 197, 94))
  await setBgHex('#112233')
  await win.waitForTimeout(350)
  await win.locator('.pm-propgrid__row.is-modified .pm-propgrid__row-reset').first().click()
  const revertedB = await waitFor(async () => {
    const v = await frameOf().evaluate(() => getComputedStyle(document.getElementById('b')).backgroundColor)
    return v === 'rgb(34, 197, 94)' ? v : null
  }, 4000)
  assert(revertedB === 'rgb(34, 197, 94)', `khôi phục từng dòng cho #b thất bại (dính mốc gốc cũ?): ${revertedB}`)

  // Chọn lại #a (vẫn đang có #ff00ff chưa lưu) → badge 1 sửa khôi phục lại & bấm reset phải về rgb(59, 130, 246) (không trôi về #ff00ff)
  await frameOf().locator('#a').click()
  await win.waitForTimeout(450)
  assert(await modBadge.isVisible().catch(() => false), 'quay lại #a (đang sửa chưa lưu) bị mất badge 1 sửa')
  await win.locator('.pm-propgrid__row.is-modified .pm-propgrid__row-reset').first().click()
  const revertedA = await waitFor(async () => {
    const v = await frameOf().evaluate(() => getComputedStyle(document.getElementById('a')).backgroundColor)
    return v === 'rgb(59, 130, 246)' ? v : null
  }, 4000)
  assert(revertedA === 'rgb(59, 130, 246)', `quay lại #a rồi reset bị trôi baseline: ${revertedA}`)
  await win.waitForTimeout(250)
  assert(!(await modBadge.isVisible().catch(() => false)), 'badge vẫn hiện sau khi reset #a về gốc')

  return `scrollEvents=${scrollEvents}, styleEvents=${styleEvents}, hex-eq OK, A→B→A baseline giữ nguyên (rgb(59,130,246)), events=${selEvents}`
})

await check('C3c Undo chéo phần tử không tràn/mất modifiedStyles & Undo 1 bước giữa 2 lần sửa vẫn giữ badge', async () => {
  const setColorInput = (title, hex) =>
    win.locator(`.pm-propwin input[title="${title}"]`).first().evaluate((el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, hex)
  const modBadge = win.locator('.pm-propgrid__mod-count').first()
  const undoBtn = win.locator('button[title^="Hoàn tác"]').first()

  // 1. Sửa nền #a (Action 1), sang #b sửa màu chữ (Action 2), về #a sửa màu chữ (Action 3)
  await setColorInput('Chọn màu background', '#ff00ff')
  await win.waitForTimeout(300)
  await frameOf().locator('#b').click()
  await win.waitForTimeout(400)
  await setColorInput('Chọn màu color', '#112233')
  await win.waitForTimeout(300)
  await frameOf().locator('#a').click()
  await win.waitForTimeout(400)
  await setColorInput('Chọn màu color', '#223344')
  await win.waitForTimeout(300)

  // 2. Chọn #b (đang bẩn color=#112233) rồi bấm Undo 1 lần → hoàn tác Action 3 (#a color)
  await frameOf().locator('#b').click()
  await win.waitForTimeout(400)
  await undoBtn.click()
  await win.waitForTimeout(450)

  // #a vẫn còn nền #ff00ff chưa lưu → badge phải giữ "1 sửa", KHÔNG bị ghi đè bằng state của #b
  assert(await modBadge.isVisible().catch(() => false), 'Undo chéo phần tử đã xoá mất modifiedStyles của #a')
  const badgeAfterCrossUndo = (await modBadge.innerText()).trim()
  assert(badgeAfterCrossUndo.includes('1'), `kỳ vọng "1 sửa" trên #a sau Undo chéo, thực tế: "${badgeAfterCrossUndo}"`)

  // Kiểm tra #b vẫn giữ đúng 1 sửa (color=#112233)
  await frameOf().locator('#b').click()
  await win.waitForTimeout(400)
  assert(await modBadge.isVisible().catch(() => false), 'Undo chéo trên #a làm mất badge của #b')

  // 3. Quay lại #a (nền đang #ff00ff), sửa nền lần 2 sang #00aa88 rồi Undo 1 lần → nền về #ff00ff, badge VẪN phải là "1 sửa"
  await frameOf().locator('#a').click()
  await win.waitForTimeout(400)
  await setColorInput('Chọn màu background', '#00aa88')
  await win.waitForTimeout(300)
  await undoBtn.click()
  await win.waitForTimeout(450)
  assert(await modBadge.isVisible().catch(() => false), 'Undo từ #00aa88 về #ff00ff (chưa về gốc) bị xoá mất badge bẩn')

  // Dọn về sạch cho C4: Undo #b (Action 2) & #a nền (Action 1) rồi chọn lại #a
  await undoBtn.click() // hoàn tác #b color
  await win.waitForTimeout(350)
  await undoBtn.click() // hoàn tác #a background → về gốc rgb(59,130,246)
  await win.waitForTimeout(450)
  assert(!(await modBadge.isVisible().catch(() => false)), 'Undo về hẳn màu gốc #a nhưng badge vẫn hiện')
  await frameOf().locator('#a').click()
  await win.waitForTimeout(400)
  return `Undo chéo giữ "${badgeAfterCrossUndo}" trên #a & giữ bẩn #b; Undo 2 bước giữ/xoá badge chính xác`
})

await check('C4 Shift+Click lần đầu gộp với phần tử đang chọn & toggle bỏ chọn', async () => {
  // Sau C1–C3, #a đang là lastSelected (multiSelected rỗng).
  // Shift+Click 1 lần duy nhất lên #b phải gộp ngay thành 2 phần tử (#a + #b).
  const shiftClick = (elId) =>
    frameOf().evaluate((id) => {
      const el = document.getElementById(id)
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    }, elId)

  await shiftClick('b')
  await win.waitForTimeout(500)
  const afterFirst = await frameOf().evaluate(() =>
    Array.from(document.querySelectorAll('[data-pm-multi]')).map((el) => el.id).sort(),
  )
  assert(
    afterFirst.length === 2 && afterFirst[0] === 'a' && afterFirst[1] === 'b',
    `Shift+Click lần đầu lên #b kỳ vọng [a,b], thực tế: ${JSON.stringify(afterFirst)}`,
  )

  // Shift+Click lại #b để bỏ chọn #b (còn lại #a), rồi Shift+Click lại #b để gộp lại 2 phần tử cho C5
  await shiftClick('b')
  await win.waitForTimeout(300)
  const afterToggleOff = await frameOf().evaluate(() =>
    Array.from(document.querySelectorAll('[data-pm-multi]')).map((el) => el.id),
  )
  assert(
    afterToggleOff.length === 1 && afterToggleOff[0] === 'a',
    `Shift+Click bỏ chọn #b kỳ vọng [a], thực tế: ${JSON.stringify(afterToggleOff)}`,
  )

  await shiftClick('b')
  await win.waitForTimeout(700)
  const marked = await frameOf().evaluate(() => document.querySelectorAll('[data-pm-multi]').length)
  const propText = await win.locator('.pm-propwin').first().innerText().catch(() => '')
  assert(marked >= 2 || /\+1|2 phần tử/.test(propText), `data-pm-multi=${marked}; propwin="${propText.slice(0, 120)}"`)
  return `Shift+Click lần đầu → [a,b], toggle → [a] → [a,b] (data-pm-multi=${marked})`
})

await check('C4b đa chọn: áp đúng màu đang có của phần tử chính vẫn ghi nhận thay đổi của phần tử còn lại', async () => {
  const bgInput = win.locator('.pm-propwin input[title="Chọn màu background"]').first()
  const primaryBg = await bgInput.inputValue()
  assert(/^#[0-9a-f]{6}$/i.test(primaryBg), `ô màu không trả về hex: "${primaryBg}"`)
  const setBg = (hex) =>
    bgInput.evaluate((el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, hex)
  const bgs = () =>
    frameOf().evaluate(() => ['a', 'b'].map((id) => getComputedStyle(document.getElementById(id)).backgroundColor))

  await setBg('#112233')
  await win.waitForTimeout(400)
  const darkened = await bgs()
  assert(darkened.every((v) => v === 'rgb(17, 34, 51)'), `đa chọn không áp màu cho cả 2: ${JSON.stringify(darkened)}`)

  // Trả cả nhóm về đúng màu gốc của phần tử chính: #chính không đổi, #còn lại đổi → vẫn phải là "1 sửa"
  await setBg(primaryBg)
  await win.waitForTimeout(450)
  const restored = await bgs()
  const badge = win.locator('.pm-propgrid__mod-count').first()
  assert(
    await badge.isVisible().catch(() => false),
    `áp màu gốc của phần tử chính (${primaryBg}) bị bỏ khỏi modifiedStyles; #a/#b=${JSON.stringify(restored)}`,
  )
  return `màu chính=${primaryBg}, #a/#b=${JSON.stringify(restored)}`
})

await check('C5 Căn giữa ngang đưa 2 phần tử về cùng tâm', async () => {
  const rects = () => frameOf().evaluate(() => ['a', 'b'].map((id) => {
    const r = document.getElementById(id).getBoundingClientRect()
    return r.left + r.width / 2
  }))
  const before = await rects()
  await win.locator('.pm-propwin__tab', { hasText: 'Thẻ' }).first().click()
  await win.waitForTimeout(400)
  await win.locator('button[title="Căn giữa ngang các phần tử"]').first().click()
  await win.waitForTimeout(1200)
  const after = await rects()
  const gapBefore = Math.abs(before[0] - before[1])
  const gapAfter = Math.abs(after[0] - after[1])
  assert(gapAfter < 3 && gapAfter < gapBefore, `lệch tâm trước ${gapBefore.toFixed(1)}px, sau ${gapAfter.toFixed(1)}px`)
  return `lệch tâm ${gapBefore.toFixed(1)}px → ${gapAfter.toFixed(1)}px`
})

await check('C5b Marquee rỗng xoá lastSelected nên Shift+Click sau đó không kéo phần tử cũ vào', async () => {
  const result = await frameOf().evaluate(() => {
    const c = document.getElementById('c')
    c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 420, clientY: 25 }))
    document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: 490, clientY: 75 }))
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 490, clientY: 75 }))
    // Tiêu cờ suppressClickOnce sau khi kết thúc marquee
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    const a = document.getElementById('a')
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    return Array.from(document.querySelectorAll('[data-pm-multi]')).map((el) => el.id).sort()
  })
  assert(result.length === 1 && result[0] === 'a', `kỳ vọng ["a"], thực tế: ${JSON.stringify(result)}`)
  return `marquee rỗng → Shift+Click #a → ${JSON.stringify(result)}`
})

await win.locator('button[title^="Đóng cửa sổ Thuộc tính"]').first().click({ force: true }).catch(() => {})
await win.waitForTimeout(400)

await shot('qa-canvas-select-align')

await check('C6 AI Theme: chọn theme đổi CSS iframe, đóng thì hoàn nguyên', async () => {
  const themeBtn = win.locator('button.pm-ai-ft-btn[title="Sinh theme và nội dung mẫu"]').first()
  await themeBtn.evaluate((el) => el.click())
  await win.waitForTimeout(800)
  assert(await win.locator('.pm-ai-theme').first().isVisible(), 'không mở dialog AI Theme')
  const cards = win.locator('.pm-ai-theme__grid button')
  assert((await cards.count()) >= 2, 'không có danh sách theme')
  await cards.nth(1).click()
  const injected = await waitFor(() => frameOf().evaluate(() => {
    const el = document.getElementById('pm-canvas-project-theme')
    return el ? el.textContent.slice(0, 120) : null
  }), 4000)
  assert(injected && injected.includes('--accent'), `không thấy style xem trước: ${injected}`)
  const closeBtn = win.locator('.pm-modal__ft button').filter({ hasText: 'Đóng' }).first()
  if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click()
  else await win.keyboard.press('Escape')
  const cleared = await waitFor(() => frameOf().evaluate(() => !document.getElementById('pm-canvas-project-theme')), 4000)
  assert(cleared, 'style xem trước không bị xoá sau khi đóng')
  return 'đã tiêm & đã xoá style xem trước'
})

await check('C7 MultiViewport: cuộn 1 khung, khung khác cuộn theo', async () => {
  await win.waitForTimeout(600)
  await win.locator('button[title^="Song song"]').first().click()
  await win.waitForTimeout(2500)
  const frames = win.frames().filter((fr) => /localhost:\d+/.test(fr.url()))
  assert(frames.length >= 2, `chỉ có ${frames.length} khung xem trước`)
  await frames[0].evaluate(() => window.scrollTo(0, 500))
  const synced = await waitFor(async () => {
    const y = await frames[1].evaluate(() => window.scrollY)
    return y > 100 ? y : null
  }, 5000)
  assert(synced, `khung thứ 2 scrollY = ${await frames[1].evaluate(() => window.scrollY)}`)
  return `${frames.length} khung, khung 2 scrollY=${synced}`
})

await shot('qa-multiviewport')

await check('C8 Terminal PTY mở trong dự án và chạy lệnh', async () => {
  const out = await win.evaluate(async (dir) => {
    window.__qaTermOut = ''
    const off = window.pixelmind.terminal.onData((ev) => { window.__qaTermOut += ev.data })
    const s = await window.pixelmind.terminal.create({ cwd: dir, cols: 80, rows: 20, title: 'QA' })
    await window.pixelmind.terminal.write(s.id, 'echo qa-ok\r')
    await new Promise((r) => setTimeout(r, 2500))
    await window.pixelmind.terminal.kill(s.id)
    off()
    return window.__qaTermOut
  }, proj)
  assert(out.includes('qa-ok'), `output: ${out.slice(-200)}`)
  return 'PTY chạy "echo qa-ok" trong dự án'
})

await check('C9 terminal:create cwd ngoài dự án bị chặn', async () => {
  const msg = await win.evaluate(async () => {
    try { await window.pixelmind.terminal.create({ cwd: 'C:\\\\Windows', cols: 80, rows: 20 }); return 'KHÔNG BỊ CHẶN' }
    catch (e) { return String(e.message) }
  })
  assert(/ngoài dự án/i.test(msg), `thông điệp: ${msg}`)
  return msg
})

await check('C10 fs tạo/đổi tên/xoá trong dự án vẫn hoạt động', async () => {
  const ok = await win.evaluate(async (dir) => {
    const f1 = dir + '\\\\qa-temp.txt'
    const f2 = dir + '\\\\qa-temp-renamed.txt'
    await window.pixelmind.fs.createFile(f1, 'qa')
    await window.pixelmind.fs.rename(f1, f2)
    const exists = await window.pixelmind.fs.exists(f2)
    await window.pixelmind.fs.trash(f2)
    return { exists, gone: !(await window.pixelmind.fs.exists(f2)) }
  }, proj)
  assert(ok.exists && ok.gone, JSON.stringify(ok))
  return 'tạo → đổi tên → thùng rác OK'
})

log('\n== Dọn dẹp ==')
await win.evaluate(() => window.pixelmind.terminal.killAll().catch(() => {})).catch(() => {})
await win.evaluate(() => window.pixelmind.run.stopAll().catch(() => {})).catch(() => {})
await win.waitForTimeout(800)
try { execFileSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { stdio: 'ignore' }) } catch {}

const failed = results.filter((r) => !r.ok)
log(`\nKẾT QUẢ: ${results.length - failed.length}/${results.length} PASS`)
if (failed.length) log(`FAIL: ${failed.map((r) => r.name).join(' | ')}`)
process.exit(failed.length ? 1 : 0)
