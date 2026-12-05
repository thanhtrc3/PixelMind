import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  clampFloatingRect,
  LAYOUT_KEYS,
  PANEL_SIZE_DEFAULTS,
  PANEL_SIZE_LIMITS,
  positionFloatingAvoidingTarget,
  PROP_WINDOW_LIMITS,
  sanitizePanelPixels,
} from '../src/lib/layoutPrefs.ts'

describe('layoutPrefs compact defaults and floating properties window', () => {
  it('uses compact defaults and v2 layout keys', () => {
    assert.equal(PANEL_SIZE_DEFAULTS.sidebar, 248)
    assert.equal(PANEL_SIZE_DEFAULTS.rightPanel, 260)
    assert.equal(PANEL_SIZE_DEFAULTS.aiPanel, 330)
    assert.equal(PROP_WINDOW_LIMITS.defaultWidth, 360)
    assert.equal(PANEL_SIZE_LIMITS.sidebar.min, 220)
    assert.equal(PANEL_SIZE_LIMITS.rightPanel.min, 220)
    assert.match(LAYOUT_KEYS.rightPanel, /\.v2\./)
    assert.match(LAYOUT_KEYS.logCollapsed, /\.v2\./)
  })

  it('clamps stored panel pixel sizes into compact bounds', () => {
    assert.equal(sanitizePanelPixels(120, PANEL_SIZE_LIMITS.sidebar, PANEL_SIZE_DEFAULTS.sidebar), 220)
    assert.equal(sanitizePanelPixels(999, PANEL_SIZE_LIMITS.rightPanel, PANEL_SIZE_DEFAULTS.rightPanel), 460)
    assert.equal(sanitizePanelPixels(Number.NaN, PANEL_SIZE_LIMITS.aiPanel, PANEL_SIZE_DEFAULTS.aiPanel), 330)
  })

  it('clamps floating Properties window inside viewport bounds', () => {
    const outOfBounds = clampFloatingRect({ x: -100, y: -50, width: 999, height: 999 }, 1280, 720)
    assert.equal(outOfBounds.x, 8)
    assert.equal(outOfBounds.y, 40)
    assert.equal(outOfBounds.width, PROP_WINDOW_LIMITS.maxWidth)
    assert.equal(outOfBounds.height, 720 - 64)

    const offRightBottom = clampFloatingRect({ x: 2000, y: 2000, width: 120, height: 120 }, 1280, 720)
    assert.equal(offRightBottom.width, PROP_WINDOW_LIMITS.minWidth)
    assert.equal(offRightBottom.height, PROP_WINDOW_LIMITS.minHeight)
    assert.equal(offRightBottom.x, 1280 - PROP_WINDOW_LIMITS.minWidth - 8)
    assert.equal(offRightBottom.y, 720 - PROP_WINDOW_LIMITS.minHeight - 32)
  })

  it('auto-dodges away from a selected element on the right, left, or top navbar', () => {
    const startRight = { x: 868, y: 96, width: 360, height: 520 }
    // Top-right button like "Đăng nhập"
    const rightBtn = { left: 980, top: 115, right: 1080, bottom: 149 }
    const dodgedLeft = positionFloatingAvoidingTarget(startRight, rightBtn, 1280, 720)
    assert.ok(dodgedLeft.x + dodgedLeft.width <= rightBtn.left - 18)

    // Left element does not move a window already sitting cleanly on the right
    const leftBtn = { left: 260, top: 120, right: 360, bottom: 154 }
    const stayedRight = positionFloatingAvoidingTarget(startRight, leftBtn, 1280, 720)
    assert.deepEqual(stayedRight, startRight)

    // Wide top navbar pushes the window cleanly below it
    const topNav = { left: 240, top: 80, right: 1240, bottom: 136 }
    const dodgedBelow = positionFloatingAvoidingTarget(startRight, topNav, 1280, 720)
    assert.ok(dodgedBelow.y >= topNav.bottom + 18)
  })
})
