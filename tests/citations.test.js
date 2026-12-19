'use strict'

const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { resolve } = require('node:path')
const { chromium } = require('playwright')

const assets = resolve(__dirname, '../public/_')
let browser

before(async () => { browser = await chromium.launch() })
after(async () => { await browser.close() })

async function fixture (t, touch = false) {
  const page = await browser.newPage({ hasTouch: touch, viewport: { width: 360, height: 640 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(3000)
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/css', body: '' }))
  await page.setContent(`<!doctype html>
    <button class="nav-toggle"></button><div class="nav-container"><nav class="nav"></nav></div>
    <article class="doc">
      <a class="citation" id="cite-a-1" href="#ref-a">[1]</a>
      <a class="citation" id="cite-b-1" href="#ref-b">[2]</a>
      <a class="citation" href="#ref-missing">[3]</a>
      <p style="margin-top:1100px;text-align:right">
        <a class="citation" id="cite-a-2" href="#ref-a">[1, p. 12]</a>
      </p>
      <ol class="references">
        <li id="ref-a"><p>A. &lt;img&gt; Sample paper. 1958. <a href="https://doi.org/10.1000/a">doi:10.1000/a</a>
          <a data-pagefind-ignore href="#cite-a-1">↩ 1</a> <a data-pagefind-ignore href="#cite-a-2">↩ 2</a></p></li>
        <li id="ref-b"><p>B. Dataset. <a href="https://example.org/data">Source</a></p></li>
      </ol>
    </article>`)
  await page.addStyleTag({ path: resolve(assets, 'css/site.css') })
  await page.addScriptTag({ path: resolve(assets, 'js/site.js') })
  return { page, first: page.locator('#cite-a-1'), tip: page.locator('[role="tooltip"]') }
}

test('hover shows the full entry as text and leaves citation links intact', async (t) => {
  const { page, first, tip } = await fixture(t)
  await first.hover()
  await tip.waitFor()
  assert.equal(await first.getAttribute('aria-describedby'), await tip.getAttribute('id'))
  assert.match(await tip.innerText(), /A\. <img> Sample paper\. 1958\.\s+doi:10\.1000\/a/)
  assert.equal(await tip.locator('a, img').count(), 0)
  assert.doesNotMatch(await tip.innerText(), /↩/)
  assert.equal(await page.locator('#ref-a a').count(), 3)
  await tip.hover()
  await page.waitForTimeout(250)
  assert.ok(await tip.isVisible())
  await page.keyboard.press('Escape')
  await tip.waitFor({ state: 'hidden' })
  assert.equal(await first.getAttribute('aria-describedby'), null)
  await page.locator('#cite-b-1').hover()
  assert.match(await tip.innerText(), /https:\/\/example.org\/data/)
  await page.locator('a[href="#ref-missing"]').hover()
  await tip.waitFor({ state: 'hidden' })
  await first.click()
  assert.equal(await page.evaluate(() => location.hash), '#ref-a')
})

test('keyboard focus previews a repeated citation at the viewport edge and Enter navigates', async (t) => {
  const { page, tip } = await fixture(t)
  await page.locator('a[href="#ref-missing"]').focus()
  await page.keyboard.press('Tab')
  await tip.waitFor()
  assert.match(await tip.innerText(), /\[1, p\. 12\]/)
  assert.match(await tip.innerText(), /doi:10\.1000\/a/)
  const box = await tip.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y > 0 && box.y + box.height <= 640)
  await page.emulateMedia({ media: 'print' })
  assert.ok(await tip.isHidden())
  await page.emulateMedia({ media: 'screen' })
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => location.hash), '#ref-a')
  await tip.waitFor({ state: 'hidden' })
})

test('touch previews on first tap and follows on second tap', async (t) => {
  const { page, first, tip } = await fixture(t, true)
  // A fragment URL can already have focused the first citation.
  await first.focus()
  await first.tap()
  await tip.waitFor()
  assert.equal(await page.evaluate(() => location.hash), '')
  for (const [width, height] of [[320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const box = await tip.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y > 0 && box.y + box.height <= height)
    assert.ok(await tip.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.setViewportSize({ width: 360, height: 640 })
  await page.touchscreen.tap(200, 400)
  await tip.waitFor({ state: 'hidden' })
  await first.tap()
  await first.tap()
  assert.equal(await page.evaluate(() => location.hash), '#ref-a')
})

test('opening a citation fragment keeps the link visible when a gallery collapses on load', async (t) => {
  const { page, first, tip } = await fixture(t)
  await page.route('https://example.org/site.js', (route) => route.fulfill({ path: resolve(assets, 'js/site.js') }))
  await page.route('https://example.org/paper', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><button class="nav-toggle"></button><div class="nav-container"><nav class="nav"></nav></div>
      <article class="doc" style="padding-bottom:1600px">
        <div id="gallery" style="height:1600px"></div>
        <a class="citation" id="cite-a-1" href="#ref-a">[1]</a>
        <ol class="references"><li id="ref-a">Paper</li></ol>
      </article>
      <script src="/site.js"></script>
      `,
  }))
  await page.goto('https://example.org/paper#cite-a-1')
  await page.waitForFunction(() => window.scrollY > 900)
  await page.locator('#gallery').evaluate((el) => { el.style.height = '240px' })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const box = await first.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= 640)
  await first.hover()
  assert.match(await tip.innerText(), /Paper/)
  await page.keyboard.press('Escape')
  await page.locator('#gallery').evaluate((el) => { el.style.height = '1600px' })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.evaluate(() => window.scrollY), 0)
})
