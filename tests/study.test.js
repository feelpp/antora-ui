// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const { chromium } = require('playwright')
const { strToU8, zipSync } = require('fflate')
const asciidoctor = require('@asciidoctor/core')()

const floats = (...values) => new Uint8Array(new Float32Array(values).buffer)
const ids = (...values) => new Uint8Array(new Uint32Array(values).buffer)
const json = (obj) => strToU8(JSON.stringify(obj))
const points = floats(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0)
const step = {
  'info.json': json({
    format: 'step-1', triangle_count: 2, vertices: 4, units: { xyz: 'S', velocity: 'm/s', pressure: 'Pa' },
  }),
  'xyz.f32': points,
  'triangles.u32': ids(0, 1, 2, 0, 2, 3),
  'pressure.f32': floats(20, 10, 0, 30),
  'velocity.f32': floats(0, 0, 0, 1, 0, 0, 2, 0, 0, -1, 0, 0),
}
const plate = {
  'meta.json': json({
    frames: 3, nodes: 4, dt: 0.125, probes: [0, 1], cut: [0, 3], time_unit: 's', velocity_unit: 'm/s',
  }),
  points,
  cells: ids(3, 0, 1, 2, 3, 0, 2, 3),
  velocity: floats(0, 0, 0, 0, 1, 1, 0.5, 0.5, -1, -1, -0.5, -0.5),
  probes: floats(0, 0, 1, 0.5, -1, -0.5),
  finite: floats(0, 0, 1, 0.4, -1, -0.4),
}
function asset (name, data) {
  return { href: name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
}

const studyLink = 'link:/data/index.json[Study data,role=study-view]'

async function setup (t, options = {}, source = studyLink + '\n\n' + studyLink) {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 900 }, ...options })
  page.setDefaultTimeout(15000)
  const errors = []
  const loads = []
  page.on('pageerror', (err) => errors.push(err.message))
  const files = { step: zipSync(step), plate: zipSync(plate) }
  const runs = {
    steady: { title: 'Steady run', mean: 2, scene: asset('step', files.step) },
    transient: { scene: asset('plate', files.plate) },
    measurements: { archive: { href: 'measurements.zip' } },
  }
  const body = asciidoctor.convert(source, { safe: 'secure' })
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">
        <link rel="stylesheet" href="/_/css/site.css">
        <button class="nav-toggle"></button><div class="nav-container"><nav class="nav"></nav></div>
        <main><article class="doc">${body}</article></main>
        <script id="site-script" src="/_/js/site.js"></script>`,
      })
    }
    if (pathname === '/_/js/vtk-scene.js' || pathname.startsWith('/data/')) loads.push(pathname)
    if (pathname.startsWith('/_/')) return route.fulfill({ path: resolve(__dirname, '../public' + pathname) })
    if (pathname === '/data/index.json') return route.fulfill({ json: runs })
    const data = files[pathname.slice(6)]
    return data ? route.fulfill({ body: Buffer.from(data) }) : route.fulfill({ status: 404 })
  })
  await page.goto('https://study.test/')
  const first = page.locator('.simulation-view').first()
  const toggle = first.locator('.sim-open')
  const select = first.locator('.sim-variant select')
  const ticks = first.locator('.sim-ticks span')
  return { page, first, toggle, select, ticks, files, runs, loads, errors }
}

test('the guide mounts a viewer for each example outside the source listings', async (t) => {
  const root = resolve(__dirname, '../docs/modules/ROOT')
  const source = readFileSync(resolve(root, 'pages/simulation-fields.adoc'), 'utf8')
  const { page, loads } = await setup(t, {}, source)
  const links = page.locator('article a.study-view')
  const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')))
  assert.equal(hrefs.length, 2)
  assert.equal(await page.getByRole('button', { name: 'Explore fields' }).count(), 2)
  assert.deepEqual(loads, [])
  for (const [file, format, count] of [['plate', 'plate-1', 1], ['step', 'step-1', 4]]) {
    const path = `fields/${file}.json`
    assert.ok(hrefs.includes('attachment$' + path))
    const runs = Object.values(JSON.parse(readFileSync(resolve(root, 'attachments', path), 'utf8')))
    assert.equal(runs.length, count)
    for (const { scene } of runs) {
      assert.equal(scene.format, format)
      assert.match(scene.file_id, /^[0-9a-f]{24}$/)
      assert.match(scene.sha256, /^[0-9a-f]{64}$/)
      assert.ok(Number.isInteger(scene.size) && scene.size > 0)
    }
  }
})

test('study links share a lazy bundle and keep run, field and playback state independent', async (t) => {
  const { page, first, toggle, select, ticks, loads, errors } = await setup(t)
  assert.deepEqual(loads, [])
  await toggle.press('Enter')
  await ticks.first().waitFor()
  assert.deepEqual(await ticks.allTextContents(), ['-0.5', '0.25', '1'])
  assert.equal(await first.locator('input[type=range]').count(), 0)
  await first.getByLabel('Field', { exact: true }).selectOption({ label: 'Pressure (Pa)' })
  assert.deepEqual(await ticks.allTextContents(), ['0', '15', '30'])
  const second = page.locator('.simulation-view').last()
  await second.locator('.sim-open').click()
  await second.locator('.sim-canvas canvas').waitFor()
  assert.equal(loads.filter((url) => url.endsWith('vtk-scene.js')).length, 1)
  await select.selectOption('transient')
  const slider = first.getByLabel('Saved time')
  await slider.press('Home')
  assert.equal(await slider.getAttribute('aria-valuetext'), '0 s')
  const canvas = first.locator('.sim-canvas')
  const atRest = await canvas.screenshot()
  await slider.press('ArrowRight')
  assert.equal(await first.locator('output').innerText(), '0.125 s · 2 / 3')
  assert.ok(!atRest.equals(await canvas.screenshot()))
  await first.getByLabel('Probe height').selectOption({ index: 1 })
  assert.equal(await first.locator('.sim-measured').innerText(), 'Computed 0.5 m/s')
  assert.equal(await first.locator('.sim-reference').innerText(), 'Reference 0.4 m/s')
  await slider.press('End')
  assert.equal(await first.locator('.sim-measured').innerText(), 'Computed -0.5 m/s')
  assert.deepEqual(await ticks.allTextContents(), ['-1', '0', '1'])
  await first.locator('.sim-charts canvas').last().click({ position: { x: 32, y: 30 } })
  assert.equal(await slider.inputValue(), '0')
  await first.getByRole('button', { name: 'Play' }).click()
  await first.locator('input[aria-valuetext="0.25 s"]').waitFor()
  assert.equal(await second.locator('select').first().inputValue(), 'steady')
  assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await select.selectOption('measurements')
  await first.getByText('Download run').waitFor()
  assert.equal(await first.locator('canvas').count(), 0)
  assert.match(await first.innerText(), /No field archive/)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await first.locator('select').count(), 0)
  assert.equal(await page.locator('a.study-view').count(), 2)
  assert.deepEqual(errors, [])
})

test('incomplete, mismatched and malformed archives keep the download and allow recovery', async (t) => {
  const { first, toggle, select, files, runs, ticks, errors } = await setup(t)
  const bad = {
    bounds: { ...step, 'triangles.u32': ids(0, 1, 9, 0, 2, 3) },
    missing: { ...plate, velocity: floats(1) },
    nonfinite: { ...plate, points: floats(NaN, ...new Array(11).fill(0)) },
    shifted: { ...plate, probes: floats(0, 0, 0.5, 1, -1, -0.5) },
  }
  for (const [key, entries] of Object.entries(bad)) {
    files[key] = zipSync(entries)
    runs[key] = { scene: asset(key, files[key]) }
  }
  for (const [key, change] of Object.entries({
    size: { size: 2 },
    checksum: { sha256: '0'.repeat(64) },
    format: { format: 'plate-1' },
    overBudget: { size: 33 * 1024 * 1024 },
  })) runs[key] = { scene: { ...runs.steady.scene, ...change } }
  await toggle.click()
  await ticks.first().waitFor()
  for (const key of Object.keys(runs).slice(3)) {
    await select.selectOption(key)
    await first.getByText(/Cannot display/).waitFor()
    assert.equal(await first.locator('canvas').count(), 0)
    assert.ok(await first.getByText('Download fields').isVisible())
  }
  await select.selectOption('steady')
  await ticks.first().waitFor()
  assert.deepEqual(errors, [])
})

test('switching or closing a study cancels stale loads and releases the scene', { timeout: 60000 }, async (t) => {
  const { page, first, toggle, select, ticks, errors } = await setup(t)
  await toggle.click()
  await ticks.first().waitFor()
  const old = await first.locator('canvas').elementHandle()
  await first.getByLabel('Field', { exact: true }).selectOption({ label: 'Pressure (Pa)' })
  for (const close of [false, true]) {
    let reply
    const blocked = new Promise((resolve) => { reply = resolve })
    await page.route('**/data/plate', reply, { times: 1 })
    await select.selectOption('transient')
    const route = await blocked
    if (close) await toggle.click()
    else await select.selectOption('steady')
    await route.abort()
    if (close) assert.equal(await first.locator('canvas').count(), 0)
    else {
      await ticks.first().waitFor()
      assert.deepEqual(await ticks.allTextContents(), ['0', '15', '30'])
    }
  }
  assert.equal(await old.evaluate((node) => node.isConnected), false)
  assert.deepEqual(errors, [])
})

test('the archive stays available when WebGL is disabled', async (t) => {
  const { page, first, toggle, errors } = await setup(t)
  await page.evaluate(() => {
    const canvas = window.HTMLCanvasElement.prototype
    const getContext = canvas.getContext
    canvas.getContext = function (kind, ...args) {
      return kind.includes('webgl') ? null : getContext.call(this, kind, ...args)
    }
  })
  await toggle.click()
  await first.getByText(/Cannot display/).waitFor()
  assert.ok(await first.getByText('Download fields').isVisible())
  assert.equal(await first.locator('canvas').count(), 0)
  assert.deepEqual(errors, [])
})

test('an index remains readable without scripts', async (t) => {
  const { page, loads } = await setup(t, { javaScriptEnabled: false })
  assert.equal(await page.locator('a.study-view').first().getAttribute('href'), '/data/index.json')
  assert.equal(await page.locator('.sim-open').count(), 0)
  assert.deepEqual(loads, [])
})
