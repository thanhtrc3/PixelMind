import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { calculateMoveSnap, calculateResizeSnap } from '../src/lib/smartSnapping.ts'
import { hexToRgba, normalizeCssValueForCompare, normalizeHex, rgbaToHex } from '../src/lib/colorUtils.ts'
import { buildMergedText, computeLcsDiff, groupDiffIntoHunks } from '../src/lib/diff.ts'
import {
  extractElementCssVariables,
  extractVarName,
  formatVarReference,
  getAvailableDesignTokens,
  isCssVarReference,
} from '../src/lib/cssVariables.ts'
import { toWorkspaceCanvasSettings } from '../src/lib/canvasSettings.ts'
import {
  DEFAULT_DESIGN_TOKENS,
  stylesToTailwindClasses,
  tailwindClassesToStyles,
} from '../shared/designTokens.ts'
import { buildStyleUpdate, kebabToCamelKey, shouldUseTailwind } from '../electron/main/styleSync.ts'
import {
  calculateAbsolutePosition,
  calculateRelativePosition,
  filterAnnotations,
  normalizeRoute,
} from '../shared/annotation.ts'
import {
  addAnnotation,
  deleteAnnotation,
  listAnnotations,
  updateAnnotation,
} from '../electron/main/annotations.ts'
import { getInteractionsForElement, validateInteraction } from '../shared/prototype.ts'
import { listPrototypeInteractions, savePrototypeInteractions } from '../electron/main/prototype.ts'
import {
  expandTagBlockRange,
  findRelatedSources,
  pickCandidateByOccurrence,
} from '../electron/main/elementSources.ts'
import {
  buildContentAlignStyles,
  buildTextAlignStyles,
  computeSingleElementAlignStyles,
  readCurrentContentAlign,
} from '../src/lib/elementAlignment.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('04. Công cụ thiết kế Canvas: Smart Snapping, Màu sắc, Diff, CSS Vars & Tailwind Sync', () => {
  it('calculateMoveSnap & calculateResizeSnap hít đúng cạnh/tâm trong ngưỡng và tắt khi bypass=true', () => {
    const candidate = { left: 100, top: 100, width: 200, height: 100, right: 300, bottom: 200 }
    // Lệch 3px so với cạnh trái 100 → phải hít về 100 và phát guide dọc
    const snapped = calculateMoveSnap(
      { left: 103, top: 240, width: 120, height: 60, right: 223, bottom: 300 },
      [candidate],
      6,
      false,
    )
    assert.equal(snapped.left, 100)
    assert.ok(snapped.guides.length > 0)

    // Bật bypass (giữ Alt) → không được hít
    const bypassed = calculateMoveSnap(
      { left: 103, top: 240, width: 120, height: 60, right: 223, bottom: 300 },
      [candidate],
      6,
      true,
    )
    assert.equal(bypassed.left, 103)
    assert.deepEqual(bypassed.guides, [])

    // Resize cạnh phải (e) gần 300 → hít cạnh phải về 300
    const resized = calculateResizeSnap(
      'e',
      { left: 100, top: 240, width: 197, height: 60, right: 297, bottom: 300 },
      [candidate],
      6,
      false,
    )
    assert.equal(resized.width, 200)
  })

  it('colorUtils chuẩn hóa hex 3/6 ký tự, chuyển đổi qua lại hex <-> rgba an toàn', () => {
    assert.equal(normalizeHex('#abc'), '#aabbcc')
    assert.equal(normalizeHex('3B82F6'), '#3b82f6')
    assert.equal(hexToRgba('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)')
    assert.equal(rgbaToHex('rgb(59, 130, 246)'), '#3b82f6')
    assert.equal(rgbaToHex('rgba(255, 255, 255, 1)'), '#ffffff')
    assert.equal(normalizeCssValueForCompare('#3b82f6'), normalizeCssValueForCompare('rgb(59, 130, 246)'))
    assert.equal(normalizeCssValueForCompare('#FFF'), normalizeCssValueForCompare('rgba(255,255,255,1)'))
    assert.notEqual(normalizeCssValueForCompare('#3b82f6'), normalizeCssValueForCompare('rgba(59, 130, 246, 0.5)'))
  })

  it('LCS diff tính đúng dòng thêm/xoá, gom hunk và merge có chọn lọc chính xác', () => {
    const oldLines = ['a', 'b', 'c', 'd']
    const newLines = ['a', 'B', 'c', 'd', 'e']
    const diff = computeLcsDiff(oldLines, newLines)
    assert.ok(diff.some((d) => d.type === 'del' && d.text === 'b'))
    assert.ok(diff.some((d) => d.type === 'add' && d.text === 'B'))
    assert.ok(diff.some((d) => d.type === 'add' && d.text === 'e'))

    const hunks = groupDiffIntoHunks(diff, 1)
    assert.ok(hunks.length >= 1)
    // Giữ trạng thái mặc định (accepted) → phải tái tạo đúng văn bản mới
    const merged = buildMergedText(diff, hunks)
    assert.equal(merged, newLines.join('\n'))
  })

  it('CSS Variables nhận diện var(--token), tách tên biến, gợi ý token từ DesignTokens', () => {
    assert.equal(isCssVarReference('var(--accent)'), true)
    assert.equal(isCssVarReference('#3b82f6'), false)
    assert.equal(extractVarName('var(--accent, #000)'), '--accent')
    assert.equal(formatVarReference('brand-primary', '#111'), 'var(--brand-primary, #111)')
    assert.deepEqual(extractElementCssVariables(null), [])

    const tokens = getAvailableDesignTokens(DEFAULT_DESIGN_TOKENS)
    assert.ok(tokens.length > 0)
    assert.ok(tokens.every((t) => t.cssVarName.startsWith('--')))
  })

  it('Tailwind Sync & canvasSettings đồng bộ thuộc tính hai chiều giữa style và class', () => {
    assert.equal(kebabToCamelKey('background-color'), 'backgroundColor')
    assert.equal(shouldUseTailwind('auto', 'v4'), true)
    assert.equal(shouldUseTailwind('inline', 'v4'), false)
    assert.equal(shouldUseTailwind('tailwind', null), true)

    const classes = stylesToTailwindClasses({ display: 'flex', gap: '16px' }, DEFAULT_DESIGN_TOKENS)
    assert.ok(classes.classes.includes('flex'))
    const back = tailwindClassesToStyles(classes.classes.join(' '), DEFAULT_DESIGN_TOKENS)
    assert.equal(back.styles.display, 'flex')

    const update = buildStyleUpdate({
      line: '<div class="box">',
      isJsx: false,
      styles: { display: 'flex', gap: '16px' },
      allowTailwind: true,
      tokens: DEFAULT_DESIGN_TOKENS,
    })
    assert.equal(update.modified, true)
    assert.match(update.line, /flex/)

    const wsSettings = toWorkspaceCanvasSettings({
      smartGuides: true,
      syncCanvasToTree: false,
      hoverOutline: false,
      canvasStyleSync: 'tailwind',
    })
    assert.deepEqual(wsSettings, {
      smartGuides: true,
      syncCanvasToTree: false,
      hoverOutline: false,
      styleSync: 'tailwind',
    })
  })
})

describe('04b. Annotation Pins & Prototype Interaction State Machine', () => {
  it('tính toán toạ độ tương đối/tuyệt đối, lọc theo route và CRUD bền vững xuống .pixelmind/annotations.json', async () => {
    const rel = calculateRelativePosition(250, 150, { left: 100, top: 50, width: 300, height: 200 })
    assert.equal(rel.xPercent, 50)
    assert.equal(rel.yPercent, 50)
    const abs = calculateAbsolutePosition(rel.xPercent, rel.yPercent, 300, 200)
    assert.deepEqual(abs, { left: 150, top: 100 })
    assert.equal(normalizeRoute('/Home/'), '/home')

    await withTempDir('pm-ann-', async (dir) => {
      const p1 = await addAnnotation(dir, {
        route: '/Home',
        xPercent: 40,
        yPercent: 30,
        content: 'Đổi màu nút CTA',
        author: 'Reviewer',
      })
      const p2 = await addAnnotation(dir, {
        route: '/Product',
        xPercent: 60,
        yPercent: 40,
        content: 'Chỉnh khoảng cách',
        author: 'Reviewer',
      })
      assert.equal(p1.ok, true)
      assert.ok(p1.annotation && p2.annotation)

      const all = await listAnnotations(dir)
      assert.equal(all.length, 2)
      assert.equal(filterAnnotations(all, { route: '/home', showResolved: false }).length, 1)

      await updateAnnotation(dir, p1.annotation.id, { resolved: true, content: 'Đã xong' })
      const afterUpdate = await listAnnotations(dir)
      const updated = afterUpdate.find((a) => a.id === p1.annotation.id)
      assert.equal(updated?.resolved, true)
      assert.equal(updated?.content, 'Đã xong')
      assert.equal(filterAnnotations(afterUpdate, { route: '/home', showResolved: false }).length, 0)
      assert.equal(filterAnnotations(afterUpdate, { route: '/home', showResolved: true }).length, 1)

      await deleteAnnotation(dir, p2.annotation.id)
      assert.equal((await listAnnotations(dir)).length, 1)
    })
  })

  it('Prototype validateInteraction bắt dữ liệu sai và lưu/đọc tương tác bền vững', async () => {
    const bad = validateInteraction({
      id: 'i1',
      projectPath: '/tmp',
      sourceSelector: '#btn',
      trigger: 'click',
      action: 'route',
      target: '/khong-ton-tai',
    }, ['/Home', '/Product'])
    assert.equal(bad.isValid, false)

    const good = {
      id: 'i2',
      projectPath: '/tmp',
      sourceUid: 'pm_cta',
      sourceSelector: '#cta-btn',
      trigger: 'click',
      action: 'route',
      target: '/Product',
    }
    assert.equal(validateInteraction(good, ['/Home', '/Product']).isValid, true)
    assert.equal(getInteractionsForElement([good], 'pm_cta', '#cta-btn').length, 1)
    assert.equal(getInteractionsForElement([good], 'pm_other', '#other').length, 0)

    await withTempDir('pm-proto-', async (dir) => {
      await savePrototypeInteractions(dir, [{ ...good, projectPath: dir }])
      const loaded = await listPrototypeInteractions(dir)
      assert.equal(loaded.length, 1)
      assert.equal(loaded[0].target, '/Product')
    })
  })

  it('pickCandidateByOccurrence phân biệt chính xác 2 phần tử giống hệt nhau trong cùng tệp', () => {
    const candidates = [
      { filePath: 'Views/Home/Index.cshtml', fullPath: '/p/Views/Home/Index.cshtml', lineNumber: 247, lineContent: '<a class="btn">Khám phá kho hàng</a>', score: 210 },
      { filePath: 'Views/Home/Index.cshtml', fullPath: '/p/Views/Home/Index.cshtml', lineNumber: 251, lineContent: '<a class="btn">Khám phá kho hàng</a>', score: 210 },
    ]
    assert.equal(pickCandidateByOccurrence(candidates, 0)?.lineNumber, 247)
    assert.equal(pickCandidateByOccurrence(candidates, 1)?.lineNumber, 251)
    assert.equal(pickCandidateByOccurrence([candidates[0]], 1)?.lineNumber, 247)
  })

  it('findRelatedSources gom động đúng tệp HTML/CSS/JS liên quan và khoảng dòng cần highlight', async () => {
    await withTempDir('pm-related-src-', async (dir) => {
      await fs.mkdir(join(dir, 'Views', 'Home'), { recursive: true })
      await fs.mkdir(join(dir, 'wwwroot', 'css'), { recursive: true })
      await fs.mkdir(join(dir, 'wwwroot', 'lib', 'bootstrap'), { recursive: true })
      await fs.mkdir(join(dir, 'wwwroot', 'js'), { recursive: true })

      const viewPath = join(dir, 'Views', 'Home', 'Index.cshtml')
      await fs.writeFile(
        viewPath,
        [
          '<section class="hero">',
          '  <a id="cta-shop" class="btn" onclick="openShop()">',
          '    Khám phá kho hàng',
          '  </a>',
          '  <p class="plain-only">Chỉ có HTML</p>',
          '</section>',
        ].join('\n'),
        'utf8',
      )

      const cssPath = join(dir, 'wwwroot', 'css', 'site.css')
      await fs.writeFile(
        cssPath,
        [
          '.btn > span { opacity: 0.5; }',
          '.btn {',
          '  background: #b91c1c;',
          '  color: #fff;',
          '}',
          '#cta-shop:hover {',
          '  opacity: 0.9;',
          '}',
        ].join('\n'),
        'utf8',
      )

      // Tệp vendor phải bị bỏ qua
      await fs.writeFile(join(dir, 'wwwroot', 'lib', 'bootstrap', 'bootstrap.min.css'), '.btn{color:red}', 'utf8')

      const jsPath = join(dir, 'wwwroot', 'js', 'shop.js')
      await fs.writeFile(
        jsPath,
        [
          'function openShop() {',
          '  console.log("open")',
          '}',
          'document.getElementById("cta-shop")?.addEventListener("click", openShop)',
        ].join('\n'),
        'utf8',
      )

      const block = expandTagBlockRange(
        (await fs.readFile(viewPath, 'utf8')).split('\n'),
        2,
        'a',
      )
      assert.deepEqual(block, { startLine: 2, endLine: 4 })

      const found = await findRelatedSources(
        dir,
        {
          tagName: 'a',
          id: 'cta-shop',
          className: 'btn',
          textSnippet: 'Khám phá kho hàng',
          outerHTML: '<a id="cta-shop" class="btn" onclick="openShop()">Khám phá kho hàng</a>',
        },
        { filePath: 'Views/Home/Index.cshtml', fullPath: viewPath, lineNumber: 2, lineContent: '<a id="cta-shop" class="btn">' },
      )

      assert.equal(found.length, 3)
      assert.equal(found[0].kind, 'html')
      assert.deepEqual(found[0].ranges, [{ startLine: 2, endLine: 4 }])
      assert.equal(found[1].kind, 'css')
      assert.equal(found[1].filePath, 'wwwroot/css/site.css')
      assert.deepEqual(
        found[1].ranges.map((r) => [r.startLine, r.endLine]),
        [[2, 5], [6, 8]],
      )
      assert.equal(found[2].kind, 'js')
      assert.equal(found[2].filePath, 'wwwroot/js/shop.js')
      assert.equal(found[2].ranges[0].startLine, 1)
      assert.equal(found[2].ranges[0].endLine, 3)

      // Phần tử chỉ có HTML (không có CSS/JS khớp) chỉ trả về 1 mục HTML
      const htmlOnly = await findRelatedSources(
        dir,
        { tagName: 'p', className: 'plain-only', textSnippet: 'Chỉ có HTML' },
        { filePath: 'Views/Home/Index.cshtml', fullPath: viewPath, lineNumber: 5, lineContent: '<p class="plain-only">Chỉ có HTML</p>' },
      )
      assert.equal(htmlOnly.length, 1)
      assert.equal(htmlOnly[0].kind, 'html')
    })
  })

  it('elementAlignment tách đúng căn vị trí phần tử (tôn trọng padding cha) và căn nội dung chuẩn Figma/NetBeans', () => {
    // 1. Flex column: ngang là alignItems, dọc là justifyContent (không bị đảo trục)
    const flexCol = buildContentAlignStyles(
      { display: 'flex', flexDirection: 'column' },
      { horizontal: 'right', vertical: 'bottom' },
    )
    assert.deepEqual(flexCol, {
      textAlign: 'right',
      alignItems: 'flex-end',
      justifyContent: 'flex-end',
    })

    // 2. Flex row-reverse: ngang đảo đầu/cuối ở justifyContent, dọc vẫn là alignItems
    const flexRowRev = buildContentAlignStyles(
      { display: 'flex', flexDirection: 'row-reverse' },
      { horizontal: 'left', vertical: 'middle' },
    )
    assert.deepEqual(flexRowRev, {
      textAlign: 'left',
      justifyContent: 'flex-end',
      alignItems: 'center',
    })

    // 3. Nút inline-block căn giữa 2 chiều → giữ inline-flex để không bung 100% bề ngang
    const btnCenter = buildContentAlignStyles(
      { display: 'inline-block' },
      { horizontal: 'center', vertical: 'middle' },
    )
    assert.deepEqual(btnCenter, {
      display: 'inline-flex',
      flexDirection: 'column',
      textAlign: 'center',
      alignItems: 'center',
      justifyContent: 'center',
    })

    // 4. Đọc lại trạng thái căn hiện tại để sáng đúng ô lưới 3×3
    const readCol = readCurrentContentAlign({
      display: 'flex',
      flexDirection: 'column-reverse',
      alignItems: 'flex-end',
      justifyContent: 'flex-start',
      textAlign: 'right',
    })
    assert.deepEqual(readCol, { horizontal: 'right', vertical: 'bottom', textAlign: 'right' })

    // 5. buildTextAlignStyles không đổi display của thẻ block thường nhưng cập nhật trục flex
    assert.deepEqual(buildTextAlignStyles({ display: 'block' }, 'center'), { textAlign: 'center' })
    assert.deepEqual(
      buildTextAlignStyles({ display: 'flex', flexDirection: 'column' }, 'right'),
      { textAlign: 'right', alignItems: 'flex-end' },
    )

    // 6. Căn vị trí phần tử tôn trọng padding 32px của khung cha thay vì đẩy sát border
    const paddedParent = computeSingleElementAlignStyles(
      {
        uid: 'btn1',
        rect: { left: 100, top: 80, right: 200, bottom: 120, width: 100, height: 40 },
        curLeft: 0,
        curTop: 0,
        position: 'static',
        display: 'inline-block',
        flexDirection: 'row',
        isAbsolute: false,
        parentRect: { left: 20, top: 20, right: 420, bottom: 320, width: 400, height: 300 },
        parentClientWidth: 400,
        parentClientHeight: 300,
        parentContentWidth: 336,
        parentContentBox: { left: 52, top: 52, width: 336, height: 236 },
      },
      'left',
    )
    assert.equal(paddedParent.alignedContentFallback, false)
    assert.equal(paddedParent.styles.position, 'relative')
    assert.equal(paddedParent.styles.left, '-48px')

    // 7. Phần tử chiếm hết chiều ngang cha (flex column) → fallback đúng alignItems thay vì justifyContent
    const fullWidthCol = computeSingleElementAlignStyles(
      {
        uid: 'card1',
        rect: { left: 52, top: 52, right: 388, bottom: 152, width: 336, height: 100 },
        curLeft: 0,
        curTop: 0,
        position: 'static',
        display: 'flex',
        flexDirection: 'column',
        isAbsolute: false,
        parentRect: { left: 20, top: 20, right: 420, bottom: 320, width: 400, height: 300 },
        parentClientWidth: 400,
        parentClientHeight: 300,
        parentContentWidth: 336,
        parentContentBox: { left: 52, top: 52, width: 336, height: 236 },
      },
      'center',
    )
    assert.equal(fullWidthCol.alignedContentFallback, true)
    assert.deepEqual(fullWidthCol.styles, { textAlign: 'center', alignItems: 'center' })

    // 8. Đủ 6 hướng căn vị trí (left/center/right/top/middle/bottom) đều tôn trọng padding bất đối xứng của cha
    const asymMetric = {
      uid: 'box1',
      rect: { left: 110, top: 100, right: 210, bottom: 140, width: 100, height: 40 },
      curLeft: 10,
      curTop: 5,
      position: 'relative',
      display: 'block',
      flexDirection: 'row',
      isAbsolute: false,
      parentRect: { left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400 },
      parentClientWidth: 500,
      parentClientHeight: 400,
      parentContentWidth: 420,
      parentContentBox: { left: 60, top: 40, width: 420, height: 300 },
    }
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'left').styles.left, '-40px')
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'center').styles.left, '120px')
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'right').styles.left, '280px')
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'top').styles.top, '-55px')
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'middle').styles.top, '75px')
    assert.equal(computeSingleElementAlignStyles(asymMetric, 'bottom').styles.top, '205px')

    // 9. Grid container & inline element & full-height fallback
    assert.deepEqual(
      buildContentAlignStyles({ display: 'grid' }, { horizontal: 'center', vertical: 'bottom' }),
      {
        textAlign: 'center',
        justifyItems: 'center',
        justifyContent: 'center',
        alignItems: 'end',
        alignContent: 'end',
      },
    )
    assert.deepEqual(
      readCurrentContentAlign({ display: 'grid', justifyItems: 'center', alignItems: 'end', textAlign: 'center' }),
      { horizontal: 'center', vertical: 'bottom', textAlign: 'center' },
    )
    assert.equal(
      buildContentAlignStyles({ display: 'inline' }, { horizontal: 'left', vertical: 'top' }).display,
      'inline-flex',
    )
    const fullHeightBlock = computeSingleElementAlignStyles(
      { ...asymMetric, rect: { left: 60, top: 40, right: 160, bottom: 340, width: 100, height: 300 } },
      'middle',
    )
    assert.equal(fullHeightBlock.alignedContentFallback, true)
    assert.equal(fullHeightBlock.styles.justifyContent, 'center')
  })
})
