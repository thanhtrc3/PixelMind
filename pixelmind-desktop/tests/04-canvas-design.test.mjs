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
})
