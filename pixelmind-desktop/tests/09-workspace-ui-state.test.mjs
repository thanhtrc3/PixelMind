import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  LAYOUT_KEYS,
  PANEL_SIZE_DEFAULTS,
  PANEL_SIZE_LIMITS,
  PROP_WINDOW_LIMITS,
  clampFloatingRect,
  positionFloatingAvoidingTarget,
  sanitizePanelPixels,
} from '../src/lib/layoutPrefs.ts'
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  normalizeWindowState,
  parseRect,
  readWindowStateFile,
  writeWindowStateFile,
} from '../electron/main/windowState.ts'
import {
  parseWorkspaceTabs,
  restoreWorkspaceTabs,
  serializeWorkspaceTabs,
} from '../src/lib/workspaceTabs.ts'
import {
  buildAskAiAttachment,
  disambiguateTabLabels,
  extractChangedRangesFromDiff,
  findLinkedTagRanges,
  formatRelativeFileLabel,
  nextTabCycle,
  toRelativeProjectPath,
} from '../src/lib/workspaceQol.ts'
import {
  MAX_NOTIFICATIONS,
  countUnread,
  createNotification,
  filterNotifications,
  markAsRead,
  parseNotifications,
  prependNotification,
  serializeNotifications,
} from '../src/lib/notifications.ts'
import { parseRepoNameFromUrl } from '../src/lib/gitUrl.ts'
import { layoutGitGraph } from '../src/lib/gitGraph.ts'
import { elementClipboard } from '../src/lib/elementClipboard.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('09. Trạng thái giao diện Workspace: Layout, Cửa sổ, Tab, Thông báo, Git & Clipboard', () => {
  it('layoutPrefs ép kích thước panel & cửa sổ nổi nằm gọn trong khung nhìn và tránh che phần tử đang chọn', () => {
    assert.ok(LAYOUT_KEYS.sidebar.includes('v2'))
    assert.equal(
      sanitizePanelPixels(50, PANEL_SIZE_LIMITS.sidebar, PANEL_SIZE_DEFAULTS.sidebar),
      PANEL_SIZE_LIMITS.sidebar.min,
    )
    assert.equal(
      sanitizePanelPixels(9999, PANEL_SIZE_LIMITS.sidebar, PANEL_SIZE_DEFAULTS.sidebar),
      PANEL_SIZE_LIMITS.sidebar.max,
    )
    assert.equal(
      sanitizePanelPixels(Number.NaN, PANEL_SIZE_LIMITS.sidebar, PANEL_SIZE_DEFAULTS.sidebar),
      PANEL_SIZE_DEFAULTS.sidebar,
    )
    assert.ok(PANEL_SIZE_DEFAULTS.sidebar >= PANEL_SIZE_LIMITS.sidebar.min)

    const clamped = clampFloatingRect({ x: 3000, y: -100, width: 900, height: 100 }, 1280, 720)
    assert.ok(clamped.x >= 8 && clamped.x + clamped.width <= 1280)
    assert.ok(clamped.y >= 8 && clamped.y + clamped.height <= 720)
    assert.ok(clamped.height >= PROP_WINDOW_LIMITS.minHeight)

    const placed = positionFloatingAvoidingTarget(
      { x: 150, y: 120, width: 340, height: 420 },
      { left: 100, top: 100, right: 300, bottom: 250 },
      1280,
      720,
    )
    assert.ok(placed.x >= 300 || placed.x + placed.width <= 100, 'cửa sổ nổi phải tránh đè lên phần tử đang chọn')
  })

  it('windowState khôi phục vị trí khi màn hình ngoài bị ngắt, ép kích thước tối thiểu và đọc/ghi atomic', async () => {
    assert.equal(parseRect({ x: 10, y: 20, width: 1000, height: 700 })?.width, 1000)
    assert.equal(parseRect({ x: 'bad' }), null)

    const workAreas = [{ x: 0, y: 0, width: 1920, height: 1040 }]
    // Cửa sổ lưu ngoài màn hình đã ngắt (x = 3000) → trả null để Electron mở mới giữa màn hình chính
    const offscreen = normalizeWindowState(
      { bounds: { x: 3000, y: 2000, width: 1200, height: 800 }, isMaximized: false },
      workAreas,
    )
    assert.equal(offscreen, null)

    // Cửa sổ nằm một phần trên màn hình chính nhưng nhỏ hơn minWidth/minHeight → ép lên kích thước tối thiểu & giữ trong vùng nhìn
    const norm = normalizeWindowState(
      { bounds: { x: 1700, y: 800, width: 400, height: 300 }, isMaximized: false },
      workAreas,
    )
    assert.ok(norm)
    assert.ok(norm.bounds.width >= MIN_WINDOW_WIDTH)
    assert.ok(norm.bounds.height >= MIN_WINDOW_HEIGHT)
    assert.ok(norm.bounds.x >= 0 && norm.bounds.x + norm.bounds.width <= 1920)
    assert.ok(norm.bounds.y >= 0 && norm.bounds.y + norm.bounds.height <= 1040)

    await withTempDir('pm-winstate-', async (dir) => {
      const file = join(dir, 'window-state.json')
      writeWindowStateFile(file, norm)
      const readBack = readWindowStateFile(file)
      assert.deepEqual(normalizeWindowState(readBack, workAreas), norm)

      await fs.writeFile(file, '{broken', 'utf8')
      assert.equal(readWindowStateFile(file), null)
    })
  })

  it('workspaceTabs lưu/khôi phục đúng thứ tự tab, tự loại tệp đã bị xoá và chọn tab thay thế', async () => {
    const raw = serializeWorkspaceTabs(['a.ts', 'b.ts', 'c.ts'], 'b.ts', 'file')
    const parsed = parseWorkspaceTabs(raw)
    assert.deepEqual(parsed, { paths: ['a.ts', 'b.ts', 'c.ts'], selectedPath: 'b.ts', activeTab: 'file' })
    assert.deepEqual(parseWorkspaceTabs('bad-json'), { paths: [], selectedPath: null, activeTab: 'preview' })

    const disk = new Map([
      ['a.ts', 'const a = 1'],
      ['c.ts', 'const c = 3'],
    ])
    const restored = await restoreWorkspaceTabs(parsed, {
      exists: async (p) => disk.has(p),
      read: async (p) => {
        if (!disk.has(p)) throw new Error('ENOENT')
        return { path: p, content: disk.get(p) }
      },
    })
    assert.deepEqual(restored.paths, ['a.ts', 'c.ts'])
    assert.equal(restored.selectedPath, 'c.ts')
    assert.equal(restored.file?.path, 'c.ts')
  })

  it('notifications giới hạn tối đa MAX_NOTIFICATIONS, đếm chưa đọc, lọc theo loại và tuần tự hóa', () => {
    let list = []
    for (let i = 0; i < MAX_NOTIFICATIONS + 10; i++) {
      list = prependNotification(list, createNotification(i % 2 === 0 ? 'info' : 'err', `Msg ${i}`))
    }
    assert.equal(list.length, MAX_NOTIFICATIONS)
    assert.equal(countUnread(list), MAX_NOTIFICATIONS)

    const marked = markAsRead(list, list[0].id)
    assert.equal(countUnread(marked), MAX_NOTIFICATIONS - 1)
    assert.equal(filterNotifications(marked, 'all').length, MAX_NOTIFICATIONS)
    assert.ok(filterNotifications(marked, 'err').every((n) => n.kind === 'err'))
    assert.ok(filterNotifications(marked, 'err').length > 0)

    const roundtrip = parseNotifications(serializeNotifications(marked.slice(0, 3)))
    assert.equal(roundtrip.length, 3)
    assert.deepEqual(parseNotifications('corrupt'), [])
  })

  it('gitUrl, gitGraph và elementClipboard xử lý chính xác URL SSH/HTTPS, nhánh merge và bộ nhớ tạm phần tử', () => {
    assert.equal(parseRepoNameFromUrl('https://github.com/thanhtrc3/PixelMind.git'), 'PixelMind')
    assert.equal(parseRepoNameFromUrl('git@github.com:org/my-repo.git'), 'my-repo')

    const graph = layoutGitGraph([
      { hash: 'c3', shortHash: 'c3', parents: ['c2', 'c1b'], subject: 'Merge', author: 'A', date: '2026-12-06', refs: ['HEAD -> main'] },
      { hash: 'c2', shortHash: 'c2', parents: ['c1'], subject: 'Main work', author: 'A', date: '2026-12-05', refs: [] },
      { hash: 'c1b', shortHash: 'c1b', parents: ['c1'], subject: 'Branch work', author: 'B', date: '2026-12-05', refs: ['feat'] },
      { hash: 'c1', shortHash: 'c1', parents: [], subject: 'Init', author: 'A', date: '2026-12-04', refs: [] },
    ])
    assert.equal(graph.rows.length, 4)
    assert.ok(graph.maxLanes >= 2)
    assert.ok(graph.edges.length >= 3)

    elementClipboard.clear()
    assert.equal(elementClipboard.has(), false)
    elementClipboard.set({ html: '<button>OK</button>', tagName: 'button' })
    assert.equal(elementClipboard.has(), true)
    assert.equal(elementClipboard.get()?.tagName, 'button')
    elementClipboard.clear()
    assert.equal(elementClipboard.has(), false)
  })

  it('workspaceQol phân biệt tab trùng tên, xoay vòng Ctrl+Tab, tách khoảng dòng từ AI diff và tạo đính kèm Hỏi AI', () => {
    // 1. Phân biệt 2 tab trùng tên ở các cấp thư mục khác nhau (kể cả Windows backslash & khác hoa thường)
    const root = 'D:\\Code\\Shop'
    const p1 = 'D:\\Code\\Shop\\Views\\Home\\Index.cshtml'
    const p2 = 'D:\\Code\\Shop\\Views\\Tets\\Index.cshtml'
    const p3 = 'D:\\Code\\Shop\\wwwroot\\css\\site.css'
    const labels = disambiguateTabLabels([p1, p2, p3], root)
    assert.deepEqual(labels[p1], { name: 'Index.cshtml', dirHint: 'Home' })
    assert.deepEqual(labels[p2], { name: 'Index.cshtml', dirHint: 'Tets' })
    assert.deepEqual(labels[p3], { name: 'site.css', dirHint: '' })

    // Cùng tên thư mục cha gần nhất → phải lùi sâu thêm 1 cấp
    const deepA = 'D:/Code/Shop/Areas/Admin/Home/Index.cshtml'
    const deepB = 'D:/Code/Shop/Areas/User/Home/Index.cshtml'
    const deepLabels = disambiguateTabLabels([deepA, deepB], root)
    assert.deepEqual(deepLabels[deepA], { name: 'Index.cshtml', dirHint: 'Admin/Home' })
    assert.deepEqual(deepLabels[deepB], { name: 'Index.cshtml', dirHint: 'User/Home' })

    assert.equal(toRelativeProjectPath('d:/code/shop/Views/Home/Index.cshtml', root), 'Views/Home/Index.cshtml')
    assert.deepEqual(formatRelativeFileLabel('Views/Home/Index.cshtml'), {
      name: 'Index.cshtml',
      parentDir: 'Views/Home',
    })
    assert.deepEqual(formatRelativeFileLabel('index.html'), { name: 'index.html', parentDir: '' })

    // 2. Xoay vòng Ctrl+Tab / Ctrl+Shift+Tab
    assert.deepEqual(nextTabCycle('preview', null, []), { tab: 'preview', path: null })
    assert.deepEqual(nextTabCycle('preview', p2, [p1, p2]), { tab: 'file', path: p2 })
    assert.deepEqual(nextTabCycle('file', p1, [p1, p2]), { tab: 'file', path: p2 })
    assert.deepEqual(nextTabCycle('file', p2, [p1, p2]), { tab: 'preview', path: null })
    assert.deepEqual(nextTabCycle('preview', p1, [p1, p2], true), { tab: 'file', path: p2 })
    assert.deepEqual(nextTabCycle('file', p1, [p1, p2], true), { tab: 'preview', path: null })

    // 3. Trích xuất khoảng dòng đã sửa từ unified diff AI (hunk + add + del)
    const ranges = extractChangedRangesFromDiff([
      { kind: 'hunk', text: '@@ -10,4 +10,5 @@' },
      { kind: 'ctx', text: '<div>' },
      { kind: 'del', text: '  <h1>Cũ</h1>' },
      { kind: 'add', text: '  <h1>Mới 1</h1>' },
      { kind: 'add', text: '  <p>Mới 2</p>' },
      { kind: 'ctx', text: '</div>' },
      { kind: 'hunk', text: '@@ -25,2 +26,1 @@' },
      { kind: 'del', text: '/* xoá dòng này */' },
      { kind: 'ctx', text: '.btn {}' },
    ])
    assert.deepEqual(ranges, [
      { startLine: 11, endLine: 12 },
      { startLine: 26, endLine: 26 },
    ])

    // 4. Đính kèm đoạn mã "Hỏi AI về đoạn code này"
    const att = buildAskAiAttachment({
      filePath: p1,
      relPath: 'Views/Home/Index.cshtml',
      startLine: 11,
      endLine: 14,
      code: '<h1>Xin chào</h1>',
      language: 'razor',
    })
    assert.equal(att.name, 'Index.cshtml:L11-14')
    assert.equal(att.path, 'Views/Home/Index.cshtml (L11-14)')
    assert.ok(att.content.includes('<h1>Xin chào</h1>'))

    // 5. findLinkedTagRanges khớp thẻ mở ↔ thẻ đóng trên Razor (.cshtml), thẻ lồng nhau, comment, void tag và JSX
    const razorDoc = [
      '@{ ViewData["Title"] = "Shop"; }',
      '@* <section>comment bỏ qua</section> *@',
      '<section class="hero">',
      '  <div title="a > b">',
      '    <br>',
      '    <div class="inner">Hi</div>',
      '  </div>',
      '</section>',
    ].join('\n')
    const openSecIdx = razorDoc.indexOf('<section class="hero">') + 1
    const closeSecIdx = razorDoc.lastIndexOf('</section>') + 2
    const secPair = findLinkedTagRanges(razorDoc, openSecIdx + 3)
    assert.deepEqual(secPair, [
      { start: openSecIdx, end: openSecIdx + 'section'.length },
      { start: closeSecIdx, end: closeSecIdx + 'section'.length },
    ])
    // Dò ngược từ thẻ đóng </section> về đúng <section>
    assert.deepEqual(findLinkedTagRanges(razorDoc, closeSecIdx + 2), secPair)
    // Thẻ <div> lồng nhau khớp đúng cặp ngoài ↔ ngoài và trong ↔ trong
    const outerDivOpen = razorDoc.indexOf('<div title="a > b">') + 1
    const innerDivOpen = razorDoc.indexOf('<div class="inner">') + 1
    const innerDivClose = razorDoc.indexOf('</div>') + 2
    const outerDivClose = razorDoc.lastIndexOf('</div>') + 2
    assert.deepEqual(findLinkedTagRanges(razorDoc, outerDivOpen + 1), [
      { start: outerDivOpen, end: outerDivOpen + 3 },
      { start: outerDivClose, end: outerDivClose + 3 },
    ])
    assert.deepEqual(findLinkedTagRanges(razorDoc, innerDivOpen + 1), [
      { start: innerDivOpen, end: innerDivOpen + 3 },
      { start: innerDivClose, end: innerDivClose + 3 },
    ])
    // Void tag (<br>) không trả về cặp
    assert.equal(findLinkedTagRanges(razorDoc, razorDoc.indexOf('<br>') + 1), null)
    // JSX component chấm (<Card.Header>...</Card.Header>)
    const jsxDoc = 'const x = <Card.Header onClick={() => a < b && c > d}><Icon /><span>OK</span></Card.Header>'
    const jsxOpen = jsxDoc.indexOf('Card.Header')
    const jsxClose = jsxDoc.lastIndexOf('Card.Header')
    assert.deepEqual(findLinkedTagRanges(jsxDoc, jsxOpen + 4), [
      { start: jsxOpen, end: jsxOpen + 'Card.Header'.length },
      { start: jsxClose, end: jsxClose + 'Card.Header'.length },
    ])
  })
})
