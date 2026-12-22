// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict')
const { test } = require('node:test')

test('measurement chart labels fit the margin and clicks use the drawn axis', async () => {
  const { chart } = await import('../viewer/timeline.js')
  // Model the measured width of a 12 px system font at CSS pixel scale.
  global.window = { devicePixelRatio: 2 }
  const calls = []
  const ctx = {
    scale () {},
    fillRect () {},
    measureText: (label) => ({ width: String(label).length * 7 }),
    fillText (label, x, y, maxWidth) {
      calls.push({ label, x, y, maxWidth, align: this.textAlign })
    },
  }
  const canvas = {
    clientWidth: 250,
    clientHeight: 160,
    getContext: () => ctx,
  }
  for (const width of [250, 720]) {
    canvas.clientWidth = width
    for (const pad of [32, 52, 61]) {
      calls.length = 0
      const axis = chart(canvas, 3, -0.000196, 0.174, pad)
      const vertical = calls.slice(0, 2)
      assert.equal(vertical[0].label, '-1.96e-4')
      assert.equal(vertical[1].label, '0.174')
      for (const tick of vertical) {
        assert.equal(tick.align, 'right')
        assert(tick.x > ctx.measureText(tick.label).width)
        assert(tick.maxWidth >= ctx.measureText(tick.label).width)
      }
      assert(Math.abs(axis.valueAt(axis.x(0)) - 0) < 1e-12)
      assert(Math.abs(axis.valueAt(axis.x(1.5)) - 1.5) < 1e-12)
      assert(Math.abs(axis.valueAt(axis.x(3)) - 3) < 1e-12)
      assert.equal(canvas.width, 2 * width)
      calls.length = 0
      chart(canvas, 3, 0.99734, 0.99735, pad)
      assert.notEqual(calls[0].label, calls[1].label)
      assert.equal(Number(calls[0].label.replaceAll(',', '')), 0.99734)
      assert.equal(Number(calls[1].label.replaceAll(',', '')), 0.99735)
    }
  }
  delete global.window
})
