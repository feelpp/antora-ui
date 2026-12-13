'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolve } = require('node:path')
const { chromium } = require('playwright')

test('a wide Python plot fits the article and keeps its aspect ratio', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const plot = '<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="700"></svg>'
  await page.setContent(`<!doctype html><main><div class="content">
    <article class="doc">
      <details class="dynamic-py-result dynamic-py-result-matplotlib" open>
        <summary>Result</summary>
        <div class="content"><figure class="dynamic-py-figure">
          <img alt="Plot" src="data:image/svg+xml,${encodeURIComponent(plot)}">
        </figure></div>
      </details>
    </article>
    <aside class="toc sidebar">Contents</aside>
  </div></main>`)
  await page.addStyleTag({ path: resolve(__dirname, '../public/_/css/site.css') })
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const article = await page.locator('article').boundingBox()
    const figure = await page.locator('figure').boundingBox()
    const img = await page.locator('img').boundingBox()
    assert.ok(figure.x >= article.x && figure.x + figure.width <= article.x + article.width + 1)
    assert.ok(img.x >= figure.x && img.x + img.width <= figure.x + figure.width + 1)
    assert.ok(img.width > 0 && Math.abs(img.width - 2 * img.height) < 1)
  }
})
