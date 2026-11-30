'use strict'

const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { resolve } = require('node:path')
const asciidoctor = require('@asciidoctor/core')()
const { chromium } = require('playwright')

const fixtures = [
  ['grid-fit', 5],
  ['grid-2', 2],
  ['grid-3', 3],
  ['grid-4', 4],
  ['grid-main-sidebar', 2],
  ['grid-sidebar-main', 2],
]
const blocks = fixtures.flatMap(([role, count]) => {
  const cards = Array.from({ length: count }, (_, index) => `[quote]\n____\nCard ${index + 1}\n____`).join('\n\n')
  const example = `[#example-${role}.grid.${role}.gap-2]\n====\n${cards}\n====`
  return role === 'grid-fit'
    ? [`.News cards\n${example}`]
    : [example, `[#open-${role}.grid.${role}.gap-2]\n--\n${cards}\n--`]
})
const content = asciidoctor.convert(['= Layout tests', '== Cards', ...blocks].join('\n\n'))
const stylesheet = resolve(__dirname, '../public/_/css/site.css')
let browser

before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

async function render (t, width, alternatingSections = false) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  t.after(() => page.close())
  const bodyClass = alternatingSections ? 'alternating-sections' : ''
  await page.setContent(`<!DOCTYPE html><html lang="en"><body class="${bodyClass}">
    <main><div class="content"><article class="doc">${content}</article></div></main>
    </body></html>`)
  await page.addStyleTag({ path: stylesheet })
  return page
}

function measure (page, id) {
  return page.locator(`#${id}`).evaluate((block) => {
    const content = block.querySelector(':scope > .content')
    const title = block.querySelector(':scope > .title')
    const layout = block.classList.contains('exampleblock') ? content : block
    const { defaultView, documentElement } = block.ownerDocument
    const cards = [...content.children].map((item) => item.getBoundingClientRect())
    const bounds = layout.getBoundingClientRect()
    return {
      columns: cards.filter((card) => Math.abs(card.top - cards[0].top) < 1).length,
      width: bounds.width,
      outerWidth: block.getBoundingClientRect().width,
      cardWidths: cards.map((card) => card.width),
      trackWidths: defaultView.getComputedStyle(layout).gridTemplateColumns.split(' ').map(parseFloat),
      titleAbove: !title || title.getBoundingClientRect().bottom <= cards[0].top,
      fits: cards.every((card) => card.left >= bounds.left - 1 && card.right <= bounds.right + 1),
      hasClearfix: defaultView.getComputedStyle(content, '::after').content !== 'none',
      rem: parseFloat(defaultView.getComputedStyle(documentElement).fontSize),
    }
  })
}

test('adaptive example grids use the available width and stop at four columns', async (t) => {
  const page = await render(t, 2560, true)
  const grid = page.locator('#example-grid-fit')
  for (const [width, columns] of [[14, 1], [40, 2], [58, 3], [75, 4], [110, 4]]) {
    await grid.evaluate((block, width) => { block.parentElement.style.width = `${width}rem` }, width)
    const layout = await measure(page, 'example-grid-fit')
    assert.equal(layout.columns, columns, `at ${width}rem`)
    assert.ok(Math.abs(layout.width / layout.rem - Math.min(width, 80)) < 0.1, `grid width at ${width}rem`)
    assert.ok(layout.fits, `cards fit at ${width}rem`)
    assert.ok(layout.titleAbove, 'block title sits above cards')
    assert.ok(!layout.hasClearfix, 'the grid has no empty item from the example block clearfix')
  }
})

test('fixed grids keep their columns and stack at the documented breakpoints', async (t) => {
  const page = await render(t, 767, true)
  for (const width of [767, 768, 1023, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [role, count] of fixtures.slice(1)) {
      const sidebar = role.includes('sidebar')
      const columns = width >= (sidebar ? 1024 : 768) ? count : 1
      for (const block of ['example', 'open']) {
        const id = `${block}-${role}`
        const layout = await measure(page, id)
        assert.equal(layout.columns, columns, `${id} at ${width}px`)
        assert.ok(layout.fits, `${id} fits at ${width}px`)
        assert.ok(Math.abs(layout.width - layout.outerWidth) < 1, `${id} fills its block at ${width}px`)
        if (block === 'example' && width < 768) {
          assert.ok(layout.cardWidths.every((card) => Math.abs(card - layout.width) < 1), `${id} cards fill the row`)
        }
        if (sidebar && columns === 2) {
          const index = role === 'grid-main-sidebar' ? 1 : 0
          assert.equal(layout.trackWidths[index], block === 'example' ? 300 : 280, `${id} sidebar width`)
        }
      }
    }
  }
})
