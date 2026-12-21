'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolve } = require('node:path')
const { chromium } = require('playwright')
const scene = require('./surface-fixture')
const asciidoctor = require('@asciidoctor/core')()

test('scene links load a surface on demand and remain usable on failure', async t => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let loads = 0
  const body = asciidoctor.convert('https://scene.test/file.vtkjs[Download the scene,role=vtk-scene]')
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
        <link rel="stylesheet" href="/_/css/site.css">
        <button class="nav-toggle"></button><div class="nav-container"><nav class="nav"></nav></div>
        <main><article class="doc"><div style="height:200vh"></div>${body}</article></main>
        <script id="site-script" src="/_/js/site.js"></script>` })
    }
    if (pathname === '/_/js/vtk-scene.js') loads++
    if (pathname === '/file.vtkjs') return route.fulfill({ body: scene() })
    if (!pathname.startsWith('/_/')) return route.fulfill({ body: '' })
    return route.fulfill({ path: resolve(__dirname, '../public' + pathname) })
  })
  await page.goto('https://scene.test/')
  const link = page.getByText('Download the scene')
  assert.equal(loads, 0)
  await link.scrollIntoViewIfNeeded()
  const ticks = page.locator('.sim-ticks span')
  await ticks.first().waitFor()
  assert.equal(loads, 1)
  assert.equal(await page.locator('.sim-time').innerText(), 't = 9.975 s')
  assert.deepEqual(await ticks.allTextContents(), ['0', '1', '2'])
  const canvas = page.locator('.sim-canvas')
  const before = await canvas.screenshot()
  await page.getByLabel('Field').selectOption({ label: 'Stress (MPa)' })
  assert.deepEqual(await ticks.allTextContents(), ['-10', '10', '30'])
  assert.ok(!before.equals(await canvas.screenshot()), 'switching fields must recolor the surface')
  const scale = page.getByLabel('Scale', { exact: true })
  await scale.selectOption('symlog')
  assert.equal(await ticks.first().innerText(), '-10')
  await page.getByLabel('Field').selectOption({ label: 'Displacement (mm)' })
  assert.equal(await scale.inputValue(), 'linear')
  assert.deepEqual(await ticks.allTextContents(), ['0', '1', '2'])
  await page.getByLabel('Deformation multiplier').fill('0')
  assert.equal(await page.locator('.sim-warp span').innerText(), '0×')
  const mesh = page.getByRole('button', { name: 'Mesh' })
  await mesh.click()
  assert.equal(await mesh.getAttribute('aria-pressed'), 'true')
  await canvas.press('ArrowLeft')
  await canvas.press('Home')
  await page.getByText('Reset view').click()
  await page.setViewportSize({ width: 320, height: 900 })
  assert.ok(await page.locator('.simulation-view').evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.ok(await link.isVisible())
  await page.route('**/file.vtkjs', route => route.fulfill({ body: 'invalid scene' }))
  await page.reload()
  await link.scrollIntoViewIfNeeded()
  await page.getByText(/Interactive view unavailable/).waitFor()
  assert.equal(await link.getAttribute('href'), 'https://scene.test/file.vtkjs')
  assert.deepEqual(errors, [])
})
