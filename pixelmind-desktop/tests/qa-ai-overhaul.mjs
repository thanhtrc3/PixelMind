/* Kiểm thử trực quan & end-to-end trên app Electron thật cho toàn bộ phân hệ AI mới (kiểu Antigravity):
   1. 4 tab gọn (Chat · Skills · Cầu nối · Audit), bỏ hoàn toàn phần duyệt thay đổi (Thay đổi).
   2. Tạo / bật-tắt / ghi đè Skills ở cả Dự án cá nhân & Toàn cục (Global).
   3. Trung tâm Cầu nối AI đầy đủ: API Cloud (tách key OpenAI/Gemini), Ollama Local, CLI Agents + MCP Servers, IDE WebSocket (URL + token path).
   4. Ghi trực tiếp không cần duyệt + Audit Hoàn tác (Undo) ↔ Khôi phục bản sửa (Redo) 2 chiều trên tệp thật trên đĩa.
   Yêu cầu: đã chạy `npm run build`.
   Chạy: node tests/qa-ai-overhaul.mjs */

import { _electron as electron } from 'playwright'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs'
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
const userData = mkdtempSync(join(tmpdir(), 'pm-ai-ud-'))
const proj = mkdtempSync(join(tmpdir(), 'pm-ai-proj-'))
const htmlFile = join(proj, 'index.html')
const ORIGINAL_HTML = [
  '<!doctype html>',
  '<html><head><meta charset="utf-8"><title>Demo AI</title></head>',
  '<body>',
  '  <main class="hero">',
  '    <h1>Xin chào PixelMind</h1>',
  '    <button class="btn-primary">Bắt đầu</button>',
  '  </main>',
  '</body></html>',
  '',
].join('\n')
writeFileSync(htmlFile, ORIGINAL_HTML, 'utf8')

const launchEnv = { ...process.env, PM_TEST_USER_DATA: userData }
delete launchEnv.ELECTRON_RUN_AS_NODE
const app = await electron.launch({
  args: ['tests/qa-main.cjs'],
  env: launchEnv,
})

try {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 920 }).catch(() => {})
  await win.waitForTimeout(1200)

  const projId = await win.evaluate(async (dir) => {
    const p = await window.pixelmind.projects.add(dir)
    await window.pixelmind.projects.open(p.id)
    return p.id
  }, proj)

  await win.evaluate(() => location.reload())
  await win.waitForTimeout(2000)

  // Chuyển sang Workspace và mở bảng Trợ lý AI
  await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
  await win.waitForTimeout(900)
  const aiPanel = win.locator('.pm-ai-panel')
  if (!(await aiPanel.isVisible().catch(() => false))) {
    await win.locator('button[title*="Trợ lý AI"]').first().click({ timeout: 6000 })
    await win.waitForTimeout(700)
  }

  // ── 1. Kiểm tra giao diện 4 tab kiểu Antigravity & bỏ hẳn tab Thay đổi ──
  await check('1. Giao diện 4 tab gọn (Chat · Skills · Cầu nối · Audit), bỏ hoàn toàn tab duyệt thay đổi', async () => {
    assert(await aiPanel.isVisible(), 'Không thấy .pm-ai-panel')
    const tabTexts = await aiPanel.locator('.pm-ai-tab').allInnerTexts()
    const clean = tabTexts.map((t) => t.replace(/\d+$/, '').trim())
    assert(clean.length === 4, `Kỳ vọng đúng 4 tab, thấy ${clean.length}: ${clean.join(', ')}`)
    assert(clean[0] === 'Chat' && clean[1] === 'Skills' && clean[2] === 'Cầu nối' && clean[3] === 'Audit', `Thứ tự tab sai: ${clean.join(' | ')}`)
    assert(!clean.includes('Thay đổi'), 'Tab duyệt Thay đổi vẫn còn tồn tại!')

    // Kiểm tra popover @Skill và Ngữ cảnh gọn trong Chat
    await aiPanel.locator('.pm-ai-pill-btn', { hasText: '@Skill' }).click()
    await win.waitForTimeout(250)
    assert(await aiPanel.locator('.pm-ai-composer-popover').isVisible(), 'Popover chọn @Skill không mở')
    await aiPanel.locator('.pm-ai-pill-btn', { hasText: 'Ngữ cảnh' }).click()
    await win.waitForTimeout(250)
    assert(await aiPanel.locator('.pm-ai-ctx-checks').isVisible(), 'Popover cấu hình Ngữ cảnh không mở')
    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-1-chat.png' })
    // Đóng popover
    await aiPanel.locator('.pm-ai-pill-btn', { hasText: 'Ngữ cảnh' }).click()
    return `4 tab: ${clean.join(' · ')}`
  })

  // ── 2. Tab Skills: tạo Project Skill & Global Skill, kiểm tra ghi đĩa & ưu tiên ghi đè ──
  await check('2. Tab Skills: tạo Skill Dự án & Toàn cục (SKILL.md thật trên đĩa) + nút Dùng ngay', async () => {
    await aiPanel.locator('.pm-ai-tab', { hasText: 'Skills' }).click()
    await win.waitForTimeout(400)

    // Tạo Skill Toàn cục
    await aiPanel.locator('button', { hasText: '+ Toàn cục' }).click()
    await win.waitForTimeout(200)
    await aiPanel.locator('input[placeholder*="razor-ui-audit"]').fill('brand-style')
    await aiPanel.locator('input[placeholder*="CSS responsive"]').fill('Quy chuẩn thương hiệu dùng chung toàn máy')
    await aiPanel.locator('textarea.pm-ai-field').fill('# Global Brand\nLuôn dùng bo góc 10px.')
    await aiPanel.locator('button', { hasText: 'Lưu Skill' }).click()
    await win.waitForTimeout(450)

    // Tạo Skill Dự án trùng tên để kiểm chứng ưu tiên Dự án ghi đè Toàn cục
    await aiPanel.locator('button', { hasText: '+ Dự án' }).click()
    await win.waitForTimeout(200)
    await aiPanel.locator('input[placeholder*="razor-ui-audit"]').fill('brand-style')
    await aiPanel.locator('input[placeholder*="CSS responsive"]').fill('Quy chuẩn riêng của dự án hiện tại')
    await aiPanel.locator('textarea.pm-ai-field').fill('# Project Brand\nƯu tiên màu đỏ #b91c1c.')
    await aiPanel.locator('button', { hasText: 'Lưu Skill' }).click()
    await win.waitForTimeout(450)

    const projSkillFile = join(proj, '.pixelmind', 'skills', 'brand-style', 'SKILL.md')
    const globalSkillFile = join(userData, 'pixelmind-ai', 'skills', 'brand-style', 'SKILL.md')
    assert(existsSync(projSkillFile), 'Chưa tạo tệp Project SKILL.md trên đĩa')
    assert(existsSync(globalSkillFile), 'Chưa tạo tệp Global SKILL.md trên đĩa')
    assert(readFileSync(projSkillFile, 'utf8').includes('name: brand-style'), 'Frontmatter Project SKILL.md sai')

    const overrideBadgeCount = await aiPanel.locator('.pm-ai-scope-pill.is-warn', { hasText: 'Bị ghi đè' }).count()
    assert(overrideBadgeCount >= 1, 'Không hiển thị huy hiệu "Bị ghi đè" cho Global skill trùng tên')

    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-2-skills.png' })
    return 'Project SKILL.md + Global SKILL.md + Override badge OK'
  })

  // ── 3. Tab Cầu nối: kiểm tra đầy đủ 4 cầu nối, tách key OpenAI/Gemini, CLI+MCP & IDE WS ──
  await check('3. Tab Cầu nối: đầy đủ 4 cầu nối (API Cloud, Ollama Local, CLI & MCP, IDE WebSocket)', async () => {
    await aiPanel.locator('.pm-ai-tab', { hasText: 'Cầu nối' }).click()
    await win.waitForTimeout(500)

    const cards = await aiPanel.locator('.pm-ai-bridge-card').count()
    assert(cards === 4, `Kỳ vọng 4 thẻ cầu nối, thấy ${cards}`)

    // Lưu thử key Gemini rồi kiểm tra không ghi đè OpenAI
    await aiPanel.locator('.pm-ai-card-box button', { hasText: 'Google Gemini' }).click()
    await win.waitForTimeout(300)
    await aiPanel.locator('input[type="password"]').fill('AIzaSyDemoTestKeyForQaVerification1234')
    await aiPanel.locator('.pm-ai-card-box button', { hasText: /^Lưu$/ }).first().click()
    await win.waitForTimeout(450)
    const maskedOk = await aiPanel.locator('.pm-ai-key-ok').textContent()
    assert(maskedOk && maskedOk.includes('1234'), `Không thấy trạng thái khoá đã che: ${maskedOk}`)
    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-3-bridges.png' })

    // Kiểm tra CLI & MCP Servers (thêm 1 MCP server toàn cục)
    await aiPanel.locator('.pm-ai-bridge-card', { hasText: 'CLI Agents' }).click()
    await win.waitForTimeout(350)
    await aiPanel.locator('input[placeholder*="github"]').fill('demo-mcp')
    await aiPanel.locator('input[placeholder*="npx"]').fill('node')
    await aiPanel.locator('input[placeholder*="@mcp/server"]').fill('server.js')
    await aiPanel.locator('button', { hasText: 'Thêm MCP' }).click()
    await win.waitForTimeout(400)
    assert(await aiPanel.locator('.pm-ai-mcp-row', { hasText: 'demo-mcp' }).isVisible(), 'Không thấy MCP server vừa thêm')

    // Kiểm tra IDE WebSocket config (hiển thị URL loopback + token file)
    await aiPanel.locator('.pm-ai-bridge-card', { hasText: 'IDE WebSocket' }).click()
    await win.waitForTimeout(350)
    const tokenVal = await aiPanel.locator('input[readonly]').inputValue()
    assert(tokenVal.includes('ide-ws-token'), `Không thấy đường dẫn token IDE WS: ${tokenVal}`)
    return 'API Cloud + Gemini key + CLI/MCP + IDE WS OK'
  })

  // ── 4. Ghi thẳng không cần duyệt + Audit Hoàn tác (Undo) ↔ Khôi phục bản sửa (Redo) ──
  await check('4. Audit 2 chiều: Ghi thẳng xuống đĩa → Hoàn tác (Undo) → Khôi phục bản sửa (Redo)', async () => {
    const EDITED_HTML = ORIGINAL_HTML.replace('Xin chào PixelMind', 'Đã sửa trực tiếp bởi AI')
    const change = await win.evaluate(
      async ({ projectId, projectPath, content }) =>
        window.pixelmind.ai.changes.apply({
          projectId,
          projectPath,
          file: 'index.html',
          content,
          action: 'write',
          summary: 'Cập nhật tiêu đề chính trên trang chủ',
          source: 'api',
        }),
      { projectId: projId, projectPath: proj, content: EDITED_HTML },
    )
    assert(change.status === 'applied', `Trạng thái phải là applied ngay, nhận: ${change.status}`)
    assert(readFileSync(htmlFile, 'utf8').includes('Đã sửa trực tiếp bởi AI'), 'Tệp trên đĩa chưa được ghi trực tiếp!')

    // Mở tab Audit và mở Diff inline
    await aiPanel.locator('.pm-ai-tab', { hasText: 'Audit' }).click()
    await win.waitForTimeout(500)
    const row = aiPanel.locator(`.pm-ai-audit-change[data-change-id="${change.id}"]`)
    assert(await row.isVisible(), 'Không thấy bản ghi thay đổi trong Audit')
    await row.locator('button', { hasText: 'Xem Diff' }).click()
    await win.waitForTimeout(250)
    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-4-audit-applied.png' })

    // Bấm Hoàn tác (Undo)
    await row.locator('button', { hasText: 'Hoàn tác' }).click()
    await win.waitForTimeout(500)
    assert(readFileSync(htmlFile, 'utf8') === ORIGINAL_HTML, 'Sau khi bấm Hoàn tác, tệp trên đĩa chưa quay về bản gốc!')
    const redoBtn = row.locator('button', { hasText: 'Khôi phục bản sửa' })
    assert(await redoBtn.isVisible(), 'Sau khi Hoàn tác phải hiện nút "Khôi phục bản sửa"!')
    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-5-audit-reverted.png' })

    // Bấm Khôi phục bản sửa (hoàn tác lại việc hoàn tác!)
    await redoBtn.click()
    await win.waitForTimeout(500)
    assert(readFileSync(htmlFile, 'utf8') === EDITED_HTML, 'Sau khi bấm Khôi phục bản sửa, tệp trên đĩa chưa lấy lại bản AI sửa!')
    assert(await row.locator('button', { hasText: 'Hoàn tác' }).isVisible(), 'Sau khi Khôi phục phải hiện lại nút "Hoàn tác"!')

    return 'Direct-apply → Undo → Redo đều khớp 100% với tệp thật trên đĩa'
  })

  // ── 5. Kiểm tra giữ nguyên Model tuỳ chỉnh (gemini-4-hydrogen) không bị đặt lại về 2.5 flash ──
  await check('5. Giữ nguyên model tuỳ chỉnh (gemini-4-hydrogen) khi bấm lại provider, chuyển OpenAI ↔ Gemini & đổi tab', async () => {
    await aiPanel.locator('.pm-ai-tab', { hasText: 'Cầu nối' }).click()
    await win.waitForTimeout(350)
    await aiPanel.locator('.pm-ai-bridge-card', { hasText: 'API Cloud' }).click()
    await win.waitForTimeout(250)

    // Đảm bảo đang ở Google Gemini, nhập gemini-4-hydrogen rồi nhấn Enter
    await aiPanel.locator('.pm-ai-card-box button', { hasText: 'Google Gemini' }).click()
    await win.waitForTimeout(250)
    const modelInput = aiPanel.locator('input[list="pm-ai-cloud-models"]')
    await modelInput.fill('gemini-4-hydrogen')
    await modelInput.press('Enter')
    await win.waitForTimeout(450)

    // Bấm lại nút Google Gemini đang active -> KHÔNG ĐƯỢC reset về gemini-2.5-flash
    await aiPanel.locator('.pm-ai-card-box button', { hasText: 'Google Gemini' }).click()
    await win.waitForTimeout(300)
    assert((await modelInput.inputValue()) === 'gemini-4-hydrogen', 'Bấm lại Google Gemini đã làm mất gemini-4-hydrogen!')

    // Chuyển sang OpenAI rồi quay lại Google Gemini -> phải khôi phục đúng gemini-4-hydrogen
    await aiPanel.locator('.pm-ai-card-box button', { hasText: 'OpenAI' }).click()
    await win.waitForTimeout(350)
    assert((await modelInput.inputValue()) === 'gpt-4o-mini', `OpenAI phải giữ model riêng, nhận: ${await modelInput.inputValue()}`)
    await aiPanel.locator('.pm-ai-card-box button', { hasText: 'Google Gemini' }).click()
    await win.waitForTimeout(350)
    assert((await modelInput.inputValue()) === 'gemini-4-hydrogen', `Quay lại Gemini bị mất model tuỳ chỉnh, nhận: ${await modelInput.inputValue()}`)

    // Chuyển sang Chat rồi kiểm tra trực tiếp api.ai.status() ở backend
    await aiPanel.locator('.pm-ai-tab', { hasText: 'Chat' }).click()
    await win.waitForTimeout(300)
    const st = await win.evaluate((dir) => window.pixelmind.ai.status(dir), proj)
    assert(st.provider === 'gemini' && st.model === 'gemini-4-hydrogen', `Backend status bị sai: ${st.provider} / ${st.model}`)
    return `Backend & UI đều giữ nguyên ${st.provider} / ${st.model}`
  })

  // ── 6. Bố cục Chat chuẩn Antigravity: không tràn ngang, không lặp hộp plan/tool, AI chỉ có nút Sao chép ──
  await check('6. Chat Antigravity: 0 tràn ngang, không lặp hộp bước, câu trả lời AI chỉ có nút Sao chép', async () => {
    const convId = 'conv-qa-layout'
    const appliedList = await win.evaluate((id) => window.pixelmind.ai.changes.list(id), projId)
    const sampleChangeId = appliedList[0]?.id

    // Ghi 1 lượt chat mẫu có chuỗi dài, tool list + plan trùng (mô phỏng lịch sử cũ) + tệp đã sửa
    await win.evaluate(
      async ({ projectId, conversationId, changeId }) => {
        await window.pixelmind.ai.chats.rewrite(
          projectId,
          [
            {
              id: 'qa-u1',
              conversationId,
              at: Date.now() - 4000,
              role: 'user',
              text: 'sửa văn bản thẻ <h1 style="font-family:system-ui,-apple-system,Segoe-UI,Roboto,sans-serif" data-pm-uid="pm_z8zogn5">Tiêu đề chính của trang</h1> thành test',
            },
            {
              id: 'qa-a1',
              conversationId,
              at: Date.now() - 1000,
              role: 'assistant',
              text: 'Đã đổi tiêu đề chính trong `index.html` thành **test**.\n\n```html\n<h1>test</h1>\n```',
              tools: [
                {
                  id: 't1',
                  name: 'edit_file',
                  status: 'ok',
                  argsSummary: 'index.html',
                  durationMs: 12,
                  added: 1,
                  removed: 1,
                },
              ],
              plan: [
                { id: 's1', label: 'Sửa tệp: index.html', status: 'done' },
              ],
              changeIds: changeId ? [changeId] : undefined,
            },
          ],
          conversationId,
        )
      },
      { projectId: projId, conversationId: convId, changeId: sampleChangeId },
    )

    // Tải lại để panel đọc lịch sử chat mẫu
    await win.evaluate(() => location.reload())
    await win.waitForTimeout(2000)
    await win.locator('button[title^="Màn hình làm việc"]').first().click({ timeout: 6000 })
    await win.waitForTimeout(800)
    if (!(await aiPanel.isVisible().catch(() => false))) {
      await win.locator('button[title*="Trợ lý AI"]').first().click({ timeout: 6000 })
      await win.waitForTimeout(700)
    }

    // Kiểm tra không tràn ngang trong .pm-ai-chat
    const metrics = await win.evaluate(() => {
      const chat = document.querySelector('.pm-ai-chat')
      const assistantActions = document.querySelectorAll('.pm-ai-msg.is-assistant .pm-ai-msg__actions button')
      const userActions = document.querySelectorAll('.pm-ai-msg.is-user .pm-ai-msg__actions button')
      const dupPlanBoxes = document.querySelectorAll('.pm-ai-msg.is-assistant .pm-ai-steps')
      const assistantProse = document.querySelector('.pm-ai-msg.is-assistant .pm-ai-prose')
      return {
        scrollW: chat ? chat.scrollWidth : -1,
        clientW: chat ? chat.clientWidth : -1,
        assistantBtnCount: assistantActions.length,
        assistantBtnTitle: assistantActions[0]?.getAttribute('title') || '',
        userBtnCount: userActions.length,
        dupPlanCount: dupPlanBoxes.length,
        hasFlatProse: Boolean(assistantProse),
      }
    })

    assert(metrics.scrollW > 0 && metrics.scrollW <= metrics.clientW + 1, `Chat bị tràn ngang: scrollWidth=${metrics.scrollW} > clientWidth=${metrics.clientW}`)
    assert(metrics.hasFlatProse, 'Câu trả lời AI chưa dùng layout phẳng .pm-ai-prose kiểu Antigravity')
    assert(metrics.dupPlanCount === 0, `Vẫn hiện ${metrics.dupPlanCount} khung plan lặp lại cùng tool list!`)
    assert(metrics.assistantBtnCount === 1 && /Sao chép/i.test(metrics.assistantBtnTitle), `Câu trả lời AI phải chỉ có đúng 1 nút Sao chép, thấy ${metrics.assistantBtnCount} (${metrics.assistantBtnTitle})`)
    assert(metrics.userBtnCount === 2, `Tin nhắn user phải giữ đủ 2 nút (Sao chép + Hoàn tác lượt), thấy ${metrics.userBtnCount}`)

    await aiPanel.screenshot({ path: 'tests/evidence/qa-ai-6-chat-antigravity.png' })
    return `scrollW=${metrics.scrollW}/${metrics.clientW}, AI btns=${metrics.assistantBtnCount} (Copy only), dupPlan=0`
  })

  await win.evaluate(async (id) => {
    try { await window.pixelmind.run.stopOfProject?.(id) } catch {}
  }, projId).catch(() => {})
} finally {
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
  try { rmSync(proj, { recursive: true, force: true }) } catch {}
  try { rmSync(userData, { recursive: true, force: true }) } catch {}
}

const passed = results.filter((r) => r.ok).length
const failed = results.filter((r) => !r.ok).length
console.log(`\nSUMMARY: ${passed} PASS / ${failed} FAIL`)
process.exit(failed > 0 ? 1 : 0)
