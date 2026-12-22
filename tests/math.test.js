'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const { compile } = require('handlebars')
const { chromium } = require('playwright')

const assets = resolve(__dirname, '../public/_')
const helpers = { eq: require('../public/_/helpers/eq') }

test('a nested page typesets TeX and loads math fonts without a CDN', async t => {
  const head = compile(readFileSync(resolve(assets, 'partials/head-meta.hbs'), 'utf8'))
  const meta = head({ uiRootPath: '../../../../_', page: { attributes: {} } }, { helpers })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const url = 'https://docs.example.org/toolbox/toolboxes/latest/heat/building/index.html'
  const root = new URL('/toolbox/_/', url).href
  const loaded = []
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', route => {
    const target = route.request().url()
    if (target === url) {
      return route.fulfill({ contentType: 'text/html', body: String.raw`<!doctype html>
        <head>${meta}<link rel="stylesheet" href="../../../../_/css/site.css"></head>
        <body><article class="doc">
          <p>Relative tolerance \(10^{-11}\), mesh \(\calTh\), molecule \(\ce{H2O}\).</p>
          <div class="stemblock"><div class="content">
            \[P_j=\int_\Omega k\nabla T_h\cdot\nabla\phi_j\,\mathrm{d}V.\]
          </div></div>
        </article></body>` })
    }
    if (!target.startsWith(root)) {
      // The site's text fonts may be unavailable. Math must work without them.
      if (new URL(target).hostname !== 'fonts.googleapis.com') errors.push(target)
      return route.abort()
    }
    const file = target.slice(root.length).split('?')[0]
    loaded.push(file)
    return route.fulfill({ path: resolve(assets, file) })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.MathJax?.isReady, null, { timeout: 10000 })
  await page.evaluate(() => new Promise(resolve => MathJax.Hub.Queue(() => resolve(true))))
  await page.evaluate(() => document.fonts.ready)
  assert.deepEqual(errors, [])
  assert.ok(loaded.includes('mathjax/config/TeX-AMS_CHTML.js'))
  assert.ok(loaded.some(name => name.startsWith('mathjax/fonts/') && name.endsWith('.woff')))
  assert.equal(await page.locator('.doc p .MathJax_CHTML:visible').count(), 3)
  assert.equal(await page.locator('.stemblock .MathJax_CHTML:visible').count(), 1)
  assert.equal(await page.locator('.MathJax_Error, .mjx-merror, .mjx-mtext[style*="color: red"]').count(), 0)
  assert.doesNotMatch(await page.locator('.doc').innerText(), /\\(?:[([]|calTh|ce|int)/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})
