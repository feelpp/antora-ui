/*
 * SPDX-FileContributor: Christophe Prud'homme <christophe.prudhomme@feelpp.org>
 * SPDX-FileCopyrightText: 2026 University of Strasbourg
 * SPDX-License-Identifier: MPL-2.0
 */

'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { after, before, test } = require('node:test')
const { resolve } = require('node:path')
const { chromium } = require('playwright')

const files = resolve(__dirname, '../docs/modules/ROOT/attachments/plots')
const assets = resolve(__dirname, '../public/_')
const tex = readFileSync(resolve(files, 'signal.tex'), 'utf8')
const typ = readFileSync(resolve(files, 'signal.typ'), 'utf8')
const drawing = tex.slice(tex.indexOf('\\begin{tikzpicture}'), tex.indexOf('\\end{document}'))
const block = typ.slice(typ.indexOf('#block'))
let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser.close() })

async function fixture (t) {
  const page = await browser.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(5000)
  await page.route('https://**/*', (route) => route.fulfill({ contentType: 'text/css', body: '' }))
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/report/topic/') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(`<!doctype html>
        <button class="nav-toggle"></button><div class="nav-container"><nav class="nav"></nav></div>
        <article class="doc">
          <div class="paragraph figure-exports" id="a"><p>
            <a href="../files/sample.csv">CSV</a>
            <a href="../files/one.tex?v=3">LaTeX file</a>
            <a href="../files/one.typ">Typst file</a>
          </p></div>
          <div class="paragraph figure-exports" id="b"><p>
            <a href="../files/two.typ">Other Typst file</a>
          </p></div>
          <div class="paragraph figure-exports" id="c"><p>
            <a href="https://elsewhere.test/one.tex">External</a>
            <a href="../files/one.csv">Table</a>
          </p></div>
          <div class="paragraph"><a id="plain" href="../files/one.typ">Other link</a></div>
        </article>`)
    }
    if (!/\.(?:tex|typ|csv)$/.test(path)) return res.writeHead(404).end()
    requests.push(path)
    if (path.endsWith('.csv')) return res.writeHead(200, { 'Content-Type': 'text/csv' }).end('x,y\n0,1\n')
    if (path.endsWith('broken.tex')) return res.end('truncated')
    if (path.endsWith('login.typ')) return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Login</p>')
    if (path.endsWith('missing.typ')) return res.writeHead(404).end()
    const body = path.endsWith('one.tex') ? tex : path.endsWith('one.typ') ? typ : '#block(width: 100%)[B]\n'
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  await page.goto('http://127.0.0.1:' + server.address().port + '/report/topic/')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          if (window.deny) throw new Error('Permission denied')
          window.copied = value
        },
      },
    })
  })
  await page.addStyleTag({ path: resolve(assets, 'css/site.css') })
  await page.addScriptTag({ path: resolve(assets, 'js/site.js') })
  return { page, requests }
}

test('copy is opt-in, local, lazy and scoped to one figure', async (t) => {
  const { page, requests } = await fixture(t)
  assert.deepEqual(requests, [])
  assert.equal(await page.locator('.figure-copy').count(), 2)
  assert.equal(await page.locator('#a a[download]').count(), 3)
  assert.equal(await page.locator('#c a[download]').count(), 1)
  assert.equal(await page.locator('#plain[download]').count(), 0)
  await page.locator('#a button').first().focus()
  await page.keyboard.press('Enter')
  await page.getByText('LaTeX copied.', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.copied), drawing)
  await page.locator('#b button').click()
  await page.locator('#b').getByText('Typst copied.').waitFor()
  assert.equal(await page.evaluate(() => window.copied), '#block(width: 100%)[B]\n')
  await page.locator('#a button').last().click()
  await page.locator('#a').getByText('Typst copied.').waitFor()
  assert.equal(await page.evaluate(() => window.copied), block)
  assert.deepEqual(requests, ['/report/files/one.tex', '/report/files/two.typ', '/report/files/one.typ'])
})

test('denied clipboard selects only the block and the full source remains downloadable', async (t) => {
  const { page } = await fixture(t)
  await page.evaluate(() => { window.deny = true })
  await page.locator('#a button').last().click()
  const area = page.getByLabel('Typst figure source')
  assert.equal(await area.inputValue(), block)
  assert.equal(await area.evaluate((el) => document.activeElement === el &&
    el.selectionStart === 0 && el.selectionEnd === el.value.length), true)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#a a').last().click()])
  assert.equal(readFileSync(await file.path(), 'utf8'), typ)
})

test('bad files leave the links usable and never replace the clipboard', async (t) => {
  const { page } = await fixture(t)
  for (const name of ['broken.tex', 'login.typ', 'missing.typ']) {
    const ext = name.split('.')[1]
    await page.locator('#a a[href*=".' + ext + '"]').evaluate((el, path) => { el.href = path }, name)
    await page.locator('#a button').nth(ext === 'tex' ? 0 : 1).click()
    await page.locator('#a .figure-copy:not([aria-busy])').waitFor()
    assert.match(await page.locator('#a [role=status]').innerText(), /Use the file link/)
    assert.equal(await page.evaluate(() => window.copied), undefined)
    assert.equal(await page.locator('#a a[download]').count(), 3)
  }
})
