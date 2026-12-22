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

// Two layers, six tetrahedra per layer and three nonuniform sample times.
function phaseArchive (change = () => {}) {
  const xy = [[0, 0], [1, 0], [1, 1], [0, 1]]
  const xyz = [0, 0.5, 1].flatMap((z) => xy.flatMap(([x, y]) => [x, y, z]))
  const slab = [0, 1, 2, 6, 0, 2, 3, 6, 0, 3, 7, 6, 0, 7, 4, 6, 0, 4, 5, 6, 0, 5, 1, 6]
  const meta = {
    dimension: 3,
    nodes: 12,
    cells: 12,
    columns: ['time', 'mass', 'bulk', 'gradient', 'energy', 'min_c', 'max_c', 'min_mu', 'max_mu'],
    history: [
      [0, 0.5, 2, 0, 2, 0.5, 0.5, 0, 0],
      [0.001, 0.5, 1, 0.5, 1.5, 0.25, 0.75, -1, 1],
      [0.004, 0.5, 0.25, 0.75, 1, 0, 1, -2, 2],
    ],
  }
  const fields = [0, 1, 2].flatMap((i) => [
    ...Array.from({ length: 12 }, (_, v) => 0.5 + (xyz[3 * v + 2] - 0.5) * i / 2),
    ...Array.from({ length: 12 }, (_, v) => (xyz[3 * v] * 2 - 1) * i),
  ])
  change(meta, xyz, fields)
  return zipSync({
    'meta.json': json(meta),
    'xyz.f32': floats(...xyz),
    'cells.u32': ids(...slab, ...slab.map((v) => v + 4)),
    'fields.f32': floats(...fields),
  })
}

const studyLink = 'link:/data/index.json[Study data,role=study-view]'
// A ZIP carries its creation time. Serve exactly the bytes used for the digest.
const plateBytes = zipSync(plate)
const guideRoot = resolve(__dirname, '../docs/modules/ROOT')
const guide = readFileSync(resolve(guideRoot, 'pages/simulation-fields.adoc'), 'utf8')
function guideIndex (file) {
  return JSON.parse(readFileSync(resolve(guideRoot, 'attachments/fields', file + '.json'), 'utf8'))
}

async function setup (t, options = {}, source = studyLink + '\n\n' + studyLink, index) {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 900 }, ...options })
  page.setDefaultTimeout(15000)
  const errors = []
  const loads = []
  page.on('pageerror', (err) => errors.push(err.message))
  const files = { step: zipSync(step), plate: plateBytes }
  const runs = index || {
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

function twoParts (files) {
  files.surface = require('./surface-fixture')(true)
  const scene = { ...asset('surface', files.surface), format: 'surface-1' }
  const extra = {
    format: 'coupled-1', sceneSha256: scene.sha256, coordinateUnit: 'm', time: 9.975,
    fields: [
      { name: 'Displacement', unit: 'mm', association: 'point' },
      { name: 'Stress', unit: 'MPa', association: 'cell' },
    ],
    regions: [{ name: 'A', nodes: 3, cells: 1 }, { name: 'B', nodes: 3, cells: 1 }],
  }
  function run (name, view, change = {}) {
    files[name] = json({ ...extra, ...change })
    return { scene, coupling: asset(name, files[name]), view }
  }
  return run
}

test('coupled panes share a probe and keep the two traces at an interface', async (t) => {
  const { page, first, toggle, files, runs, ticks, errors } = await setup(t, { hasTouch: true }, studyLink, {})
  runs.pair = twoParts(files)('pair.json', { probe: true, pair: ['Stress', 'Displacement'] })
  await toggle.click()
  const probe = first.locator('.sim-local')
  await probe.waitFor()
  assert.deepEqual(await ticks.allTextContents(), ['-10', '10', '30', '0', '1', '2'])
  assert.match(await probe.innerText(), /Stress \(cell\) 30 MPa/)
  await first.getByText('Max Displacement', { exact: true }).click()
  assert.match(await probe.innerText(), /Stress \(cell\) -10 MPa · Displacement \(nodal\) 2 mm/)
  const region = first.getByLabel('Element', { exact: true })
  await region.selectOption({ index: 1 })
  assert.match(await probe.innerText(), /Stress \(cell\) 30 MPa · Displacement \(nodal\) 2 mm/)
  const canvas = first.locator('.sim-canvas')
  await first.locator('.sim-stack').waitFor()
  assert.equal(await first.locator('.sim-probe-mark:visible').count(), 2)
  const { width, height } = await canvas.boundingBox()
  await canvas.tap({ position: { x: width / 2, y: height * 0.75 } })
  assert.match(await first.locator('.sim-position').innerText(), /Selected point/)
  assert.match(await probe.innerText(), /Displacement \(nodal\) (0\.9|1)/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1440, height: 900 })
  await first.locator('.sim-stack').waitFor({ state: 'detached' })
  await canvas.click({ position: { x: 2, y: 2 } })
  assert.match(await probe.innerText(), /Outside/)
  assert.deepEqual(errors, [])
})

test('coupled profiles drive a vector probe and reject mismatched companions', async (t) => {
  const { first, toggle, select, files, runs, errors } = await setup(t, {}, studyLink, {})
  const run = twoParts(files)
  const vector = { id: 'v', components: 2, association: 'point', regions: ['B'], unit: 'm/s', values: [1, 1, 1, 1, 1, 1] }
  const view = { probe: true, streamlines: { field: 'v', x: 0.5, seeds: 5, visible: true } }
  files.csv = strToU8('position,p\n0,1\n1,2')
  runs.good = {
    ...run('data.json', view, { vector }),
    samples: {
      ...asset('csv', files.csv), axis: 'position',
      curves: [{ column: 'p', label: 'Cut', coordinate: 'y', at: 0.25 }],
    },
  }
  runs.bad = run('bad.json', view, { vector, sceneSha256: '0'.repeat(64) })
  runs.time = run('time.json', view, { vector, time: 1 })
  runs.region = run('part.json', view, { vector, regions: [{ name: 'B', cells: 1, nodes: 6 }] })
  runs.vector = run('vec.json', view, { vector: { ...vector, values: [1] } })
  runs.cell = run('cell.json', { probe: true, isolines: { field: 'Stress', value: 1 } })
  runs.path = run('../file.json', view, { vector })
  await toggle.click()
  const slider = first.getByLabel('Probe position')
  await slider.waitFor()
  assert.match(await first.locator('.sim-local').innerText(), /v x 1 m\/s/)
  await slider.press('Home')
  assert.match(await first.locator('.sim-position').innerText(), /Profile · \(0\.25, 0\)/)
  assert.doesNotMatch(await first.locator('.sim-local').innerText(), /v x/)
  for (const key of ['bad', 'time', 'region', 'vector', 'cell', 'path']) {
    await select.selectOption(key)
    await first.getByText(/Cannot display/).waitFor()
    assert.equal(await first.locator('canvas').count(), 0)
  }
  assert.deepEqual(errors, [])
})

test('surface histories leave the field time, deformation and cell extrema unchanged', async (t) => {
  const { page, first, toggle, files, runs, ticks, errors } = await setup(t, {}, studyLink, {})
  files.surface = require('./surface-fixture')()
  files.history = strToU8('time,peak,mean\n0,0,0\n3,7,3\n9.975,2,1')
  runs.solid = {
    title: 'Moving body',
    scene: { ...asset('surface', files.surface), format: 'surface-1' },
    components: [{ name: 'Norm', unit: 'mm', component: 'norm', scale: 1000 }],
    samples: {
      ...asset('history', files.history), axis: 'time',
      curves: [{ column: 'peak', label: 'Peak (mm)' }, { column: 'mean', label: 'Mean (mm)' }],
    },
  }
  await toggle.click()
  await first.getByLabel('Measurement time').waitFor()
  await first.getByLabel('Field', { exact: true }).selectOption({ label: 'Stress (MPa)' })
  assert.deepEqual(await ticks.allTextContents(), ['-10', '10', '30'])
  const canvas = first.locator('.sim-canvas')
  const before = await canvas.screenshot()
  await first.getByRole('button', { name: 'Previous' }).click()
  assert.match(await first.locator('.sim-values').innerText(), /Peak \(mm\) 7/)
  assert.equal(await first.locator('.sim-time').innerText(), 't = 9.975 s')
  assert.ok(before.equals(await canvas.screenshot()))
  await first.getByRole('button', { name: 'True scale' }).click()
  assert.equal(await first.getByLabel('Deformation multiplier').inputValue(), '1')
  assert.ok(!before.equals(await canvas.screenshot()))
  assert.deepEqual(await ticks.allTextContents(), ['-10', '10', '30'])
  await first.getByLabel('Field', { exact: true }).selectOption({ label: 'Norm (mm)' })
  assert.deepEqual(await ticks.allTextContents(), ['0', '10', '20'])
  await first.getByRole('button', { name: 'Original' }).click()
  assert.equal(await first.locator('.sim-warp span').innerText(), '0×')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
})

test('surface profiles use declared columns and reject mismatched histories', async (t) => {
  const { first, toggle, select, files, runs, errors } = await setup(t, {}, studyLink, {})
  files.surface = require('./surface-fixture')()
  files.cut = strToU8('position,p,v\n0,0,0\n0.5,2,3\n1,4,5')
  const scene = { ...asset('surface', files.surface), format: 'surface-1' }
  const samples = {
    ...asset('cut', files.cut), axis: 'position',
    curves: [{ column: 'p', label: 'Potential (V)', coordinate: 'Angle', reference: 'v' }],
  }
  runs.cut = { scene, samples, steady: true }
  runs.bad = { scene, samples: { ...samples, curves: [{ column: 'absent', label: 'Unknown' }] } }
  files.wrong = strToU8('time,p,v\n0,0,0\n9,2,3')
  runs.wrong = { scene, samples: { ...samples, ...asset('wrong', files.wrong), axis: 'time' } }
  await toggle.click()
  await first.locator('.sim-values').waitFor()
  assert.match(await first.locator('.sim-values').innerText(), /Potential \(V\) = 2\n┅ Exact 3/)
  assert.equal(await first.locator('.sim-time').count(), 0)
  for (const key of ['bad', 'wrong']) {
    await select.selectOption(key)
    await first.getByText(/Cannot display/).waitFor()
    assert.equal(await first.locator('canvas').count(), 0)
  }
  assert.deepEqual(errors, [])
})

test('comparison seeks to common physical times and preserves the time when changing runs', async (t) => {
  const { first, toggle, files, runs, errors } = await setup(t, {}, studyLink, {})
  function tracer (name, times) {
    files[name] = zipSync({
      'meta.json': json({
        dimension: 2, nodes: 4, cells: 2,
        columns: ['time', 'mass', 'retained_pct', 'l2', 'outflux', 'minimum', 'maximum'],
        history: times.map((x) => [x, 1, 100, 1, 0, 0, 1]),
      }),
      'xyz.f32': points,
      'cells.u32': ids(0, 1, 2, 0, 2, 3),
      'fields.f32': floats(...times.flatMap((x) => [0, x, 1, x])),
    })
    return { title: name, dim: 2, group: 'square', scene: { ...asset(name, files[name]), format: 'tracer-1' } }
  }
  runs.fine = { ...tracer('fine', [0, 0.1, 0.2, 0.3]), compare: 'coarse' }
  runs.coarse = tracer('coarse', [0, 0.2])
  await toggle.click()
  const slider = first.getByLabel('Saved time')
  await slider.waitFor()
  assert.equal(await first.locator('.sim-member').count(), 2)
  assert.equal(await slider.getAttribute('max'), '1')
  assert.equal(await slider.getAttribute('aria-valuetext'), 't = 0.2')
  await first.locator('.sim-compare select').selectOption('')
  await slider.waitFor()
  assert.equal(await first.locator('.sim-member').count(), 0)
  assert.equal(await slider.getAttribute('max'), '3')
  assert.equal(await slider.inputValue(), '2')
  assert.deepEqual(errors, [])
})

test('the guide mounts a viewer for each example outside the source listings', async (t) => {
  const { page, loads } = await setup(t, {}, guide)
  const links = page.locator('article a.study-view')
  const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')))
  const examples = [['plate', 'plate-1', 1], ['step', 'step-1', 4], ['phase', 'phase-1', 3]]
  assert.equal(hrefs.length, examples.length)
  assert.equal(await page.getByRole('button', { name: 'Explore fields' }).count(), examples.length)
  assert.deepEqual(loads, [])
  for (const [file, format, count] of examples) {
    const path = `fields/${file}.json`
    assert.ok(hrefs.includes('attachment$' + path))
    const runs = Object.values(guideIndex(file))
    assert.equal(runs.filter((run) => run.scene).length, count)
    assert.equal(runs.length, count + (file === 'plate' ? 1 : 0))
    for (const { scene, archive, view } of runs) {
      if (scene) assert.equal(scene.format, format)
      else assert.equal(view, undefined)
      const asset = scene || archive
      assert.match(asset.file_id, /^[0-9a-f]{24}$/)
      assert.match(asset.sha256, /^[0-9a-f]{64}$/)
      assert.ok(Number.isInteger(asset.size) && asset.size > 0)
    }
  }
})

test('the plate recipe drops the field for a probe archive and restores it on return', async (t) => {
  const index = guideIndex('plate')
  // Use the documented view and menu with a small local field fixture.
  index['stokes-layer'].scene = { ...asset('plate', plateBytes), format: 'plate-1' }
  const { first, toggle, select, loads, errors } = await setup(t, {}, studyLink, index)
  const file = index['stokes-coarse'].archive.file_id
  await toggle.press('Enter')
  const isolines = first.getByLabel('Isolines', { exact: true })
  await isolines.waitFor()
  assert.equal(await select.inputValue(), 'stokes-layer')
  await select.selectOption('stokes-coarse')
  const link = first.getByRole('link', { name: 'Download run' })
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), 'https://girder.math.unistra.fr/api/v1/file/' + file + '/download')
  assert.equal(await first.locator('canvas, .sim-playback, .sim-charts').count(), 0)
  assert.deepEqual(loads, ['/_/js/vtk-scene.js', '/data/index.json', '/data/plate'])
  await select.selectOption('stokes-layer')
  await isolines.waitFor()
  assert.equal(await first.getByRole('link', { name: 'Download fields' }).getAttribute('href'), 'https://study.test/data/plate')
  assert.deepEqual(errors, [])
})

test('the author examples work when copied into a page without JavaScript', async (t) => {
  const examples = Array.from(guide.matchAll(/^\[source,asciidoc\]\n----\n([\s\S]*?)\n----$/gm), (m) => m[1])
  const minimal = examples.find((text) => text.includes('role=study-view'))
  const download = examples.find((text) => text.includes('Download the probe histories'))
  assert.ok(minimal && download)
  const { page, loads } = await setup(t, { javaScriptEnabled: false }, minimal + '\n\n' + download)
  const links = page.locator('article a')
  assert.equal(await links.count(), 2)
  assert.equal(await links.first().getAttribute('href'), 'attachment$fields/plate.json')
  const file = guideIndex('plate')['stokes-coarse'].archive.file_id
  assert.equal(await links.last().getAttribute('href'), 'https://girder.math.unistra.fr/api/v1/file/' + file + '/download')
  assert.deepEqual(loads, [])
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

test('step pressure can use local, full and fixed limits without losing signed data', async (t) => {
  const { first, toggle, select, ticks, files, runs, errors } = await setup(t)
  files.focus = zipSync({
    ...step,
    'xyz.f32': floats(0, 0, 0, 1, 0, 0, 3, 1, 0, 0, 1, 0),
    'pressure.f32': floats(1, 10, -1, 100),
  })
  runs.focus = { xr: 1, mean: 2, scene: asset('focus', files.focus) }
  await toggle.click()
  await select.selectOption('focus')
  const field = first.getByLabel('Field', { exact: true })
  const scale = first.getByLabel('Scale', { exact: true })
  const range = first.getByLabel('Range', { exact: true })
  const canvas = first.locator('.sim-canvas')
  await field.selectOption('Pressure (Pa)')
  assert.equal(await range.inputValue(), 'region')
  assert.deepEqual(await ticks.allTextContents(), ['1', '50.5', '100'])
  const linear = await canvas.screenshot()
  await scale.selectOption('log')
  assert.deepEqual(await ticks.allTextContents(), ['1', '10', '100'])
  assert.ok(!linear.equals(await canvas.screenshot()), 'a new scale must recolor the mesh')
  await first.getByText('Full domain', { exact: true }).click()
  assert.equal(await range.inputValue(), 'full')
  assert.equal(await scale.inputValue(), 'symlog')
  assert.ok(await scale.locator('[value=log]').isDisabled())
  assert.equal(await ticks.first().innerText(), '-1')
  assert.equal(await ticks.last().innerText(), '100')
  await first.getByText('Reattachment', { exact: true }).click()
  assert.equal(await scale.inputValue(), 'log')
  await range.selectOption('custom')
  const max = first.getByLabel('Max', { exact: true })
  const apply = first.getByRole('button', { name: 'Apply' })
  await max.fill('1')
  await apply.click()
  assert.ok(await max.evaluate((el) => !el.validity.valid))
  assert.deepEqual(await ticks.allTextContents(), ['1', '10', '100'])
  await max.fill('1000')
  await apply.click()
  assert.deepEqual(await ticks.allTextContents(), ['1', '31.6', '1000'])
  assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await field.selectOption('Speed (m/s)')
  assert.equal(await scale.inputValue(), 'linear')
  await field.selectOption('Pressure (Pa)')
  await select.selectOption('steady')
  await field.waitFor()
  assert.equal(await range.inputValue(), 'custom')
  assert.deepEqual(await ticks.allTextContents(), ['1', '31.6', '1000'])
  await range.selectOption('full')
  assert.equal(await scale.inputValue(), 'symlog')
  assert.equal(await ticks.first().innerText(), '0')
  assert.deepEqual(errors, [])
})

test('frame limits handle rest, positive and negative velocities without changing the probes', async (t) => {
  const { first, toggle, select, ticks, errors } = await setup(t)
  await toggle.click()
  await select.selectOption('transient')
  const slider = first.getByLabel('Saved time')
  const range = first.getByLabel('Range', { exact: true })
  const scale = first.getByLabel('Scale', { exact: true })
  await slider.press('Home')
  assert.equal(await range.inputValue(), 'full')
  await range.selectOption('frame')
  assert.deepEqual(await ticks.allTextContents(), ['0'])
  assert.ok(await scale.locator('[value=log]').isDisabled())
  await slider.press('ArrowRight')
  assert.deepEqual(await ticks.allTextContents(), ['0.5', '0.75', '1'])
  await scale.selectOption('log')
  assert.deepEqual(await ticks.allTextContents(), ['0.5', '0.707', '1'])
  await slider.press('End')
  assert.equal(await scale.inputValue(), 'symlog')
  assert.equal(await ticks.first().innerText(), '-1')
  assert.equal(await ticks.last().innerText(), '-0.5')
  const value = await first.locator('.sim-measured').innerText()
  await range.selectOption('full')
  assert.deepEqual(await ticks.allTextContents(), ['-1', '0', '1'])
  assert.equal(await first.locator('.sim-measured').innerText(), value)
  assert.deepEqual(errors, [])
})

test('paired fields share saved times, section height and full-domain measurements', async (t) => {
  const { page, first, toggle, select, files, runs, errors } = await setup(t)
  files.phase = phaseArchive()
  runs.phase = { scene: { ...asset('phase', files.phase), format: 'phase-1' } }
  await toggle.click()
  await select.selectOption('phase')
  const time = first.getByLabel('Saved time')
  const energy = first.locator('.sim-quantities strong').last()
  await time.waitFor()
  assert.equal(await first.locator('.sim-canvas canvas').count(), 1)
  const captions = first.locator('.sim-legend strong')
  assert.deepEqual(await captions.allTextContents(), ['Concentration c', 'Chemical potential μ'])
  const ticks = first.locator('.sim-ticks span')
  const scales = ['0', '0.5', '1', '-2', '0', '2']
  assert.deepEqual(await ticks.allTextContents(), scales)
  await first.getByRole('button', { name: 'Previous' }).click()
  assert.equal(await time.getAttribute('aria-valuetext'), 't = 0.001')
  assert.equal(await energy.innerText(), '1.5')
  const geometry = first.getByRole('combobox', { name: 'View' })
  await geometry.selectOption('Section')
  const height = first.getByLabel('Section height')
  const top = await first.locator('.sim-canvas').screenshot()
  await height.press('ArrowLeft')
  assert.equal(await height.getAttribute('aria-valuetext'), 'z = 0.5')
  assert.ok(!top.equals(await first.locator('.sim-canvas').screenshot()))
  assert.equal(await energy.innerText(), '1.5')
  assert.deepEqual(await ticks.allTextContents(), scales)
  const contrast = first.getByRole('button', { name: 'Rescale each frame' })
  const concentration = first.getByLabel('Concentration c range', { exact: true })
  const potential = first.getByLabel('Chemical potential μ scale', { exact: true })
  await potential.selectOption('symlog')
  await concentration.selectOption('frame')
  assert.equal(await contrast.getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await ticks.allTextContents(), ['0.25', '0.5', '0.75', '-2', '0', '2'])
  assert.equal(await energy.innerText(), '1.5')
  await contrast.click()
  assert.deepEqual(await ticks.allTextContents(), ['0.25', '0.5', '0.75', '-1', '0', '1'])
  assert.equal(await contrast.getAttribute('aria-pressed'), 'true')
  await contrast.click()
  assert.equal(await concentration.inputValue(), 'full')
  assert.equal(await potential.inputValue(), 'symlog')
  await first.locator('.sim-charts canvas').first().click({ position: { x: 61, y: 30 } })
  assert.equal(await energy.innerText(), '2')
  await first.getByRole('button', { name: 'Last' }).click()
  assert.equal(await energy.innerText(), '1')
  await first.getByLabel('Playback rate in frames per second').selectOption('20')
  await first.getByRole('button', { name: 'Play' }).click()
  await first.getByRole('button', { name: 'Play' }).waitFor()
  assert.equal(await time.inputValue(), '2')
  assert.deepEqual(await ticks.allTextContents(), scales)
  assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
  const download = page.waitForEvent('download')
  await first.getByText('History (CSV)').click()
  const csv = readFileSync(await (await download).path(), 'utf8')
  assert.match(csv, /\n0\.001,0\.5,1,0\.5,1\.5,0\.25,0\.75,-1,1\n/)
  await select.selectOption('steady')
  await first.locator('.sim-field').waitFor()
  assert.equal(await first.locator('.sim-section, .sim-quantities').count(), 0)
  assert.deepEqual(errors, [])
})

test('a data index enables independent vector and scalar tools on a single mesh', async (t) => {
  const { first, toggle, select, ticks, runs, errors } = await setup(t)
  const label = (name) => first.getByLabel(name, { exact: true })
  runs.layers = {
    ...runs.steady,
    view: {
      field: 'pressure',
      streamlines: { field: 'velocity', x: 0.6, seeds: 3, visible: true },
      isolines: { field: 'pressure', value: 15 },
    },
  }
  runs.invalid = { ...runs.steady, view: { streamlines: { field: 'speed', x: 0.5, seeds: 2 } } }
  await toggle.click()
  await ticks.first().waitFor()
  assert.equal(await first.locator('.sim-field-tools').count(), 0)
  await select.selectOption('layers')
  const flow = label('Streamlines')
  await flow.waitFor()
  assert.equal(await label('Field').inputValue(), 'Pressure (Pa)')
  assert.equal(await label('Seeds').inputValue(), '3')
  assert.ok(await flow.isChecked())
  const canvas = first.locator('.sim-canvas')
  const before = await canvas.screenshot()
  await flow.uncheck()
  const plain = await canvas.screenshot()
  assert.ok(!plain.equals(before))
  await label('Isolines').check()
  assert.ok(!plain.equals(await canvas.screenshot()))
  await label('Pressure (Pa)').fill('10')
  await label('Scale').selectOption('symlog')
  assert.equal(await label('Pressure (Pa) value').inputValue(), '10')
  await flow.check()
  await label('Seeds').press('ArrowRight')
  assert.equal(await label('Seeds value').inputValue(), '4')
  assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await select.selectOption('invalid')
  await first.getByText(/Cannot display/).waitFor()
  assert.ok(await first.getByText('Download fields').isVisible())
  await select.selectOption('steady')
  await ticks.first().waitFor()
  assert.equal(await first.locator('.sim-field-tools').count(), 0)
  assert.deepEqual(errors, [])
})

test('an isosurface follows saved frames while levels, color fields and cuts stay independent', async (t) => {
  const { first, toggle, select, files, runs, errors } = await setup(t)
  files.phase = phaseArchive()
  runs.volume = {
    scene: asset('phase', files.phase),
    view: { isosurface: { field: 'concentration', value: 0.5, colorBy: 'chemical-potential', visible: true } },
  }
  await toggle.click()
  await select.selectOption('volume')
  const label = (name) => first.getByLabel(name, { exact: true })
  const color = label('Color by')
  const mode = label('View')
  const level = label('Concentration c')
  const time = label('Saved time')
  const legend = first.locator('.sim-legend:visible strong')
  const canvas = first.locator('.sim-canvas')
  const energy = first.locator('.sim-quantities strong').last()
  const message = first.locator('.sim-level-empty')
  await color.waitFor()
  assert.equal(await mode.inputValue(), 'Isosurface')
  assert.equal(await label('Section height').isVisible(), false)
  assert.deepEqual(await legend.allTextContents(), ['Chemical potential μ'])
  const initial = await canvas.screenshot()
  await level.fill('0.875')
  assert.ok(!initial.equals(await canvas.screenshot()))
  const opaque = await canvas.screenshot()
  await label('Opacity').fill('0.4')
  assert.ok(!opaque.equals(await canvas.screenshot()))
  assert.equal(await energy.innerText(), '1')
  await time.press('ArrowLeft')
  assert.ok(await message.isVisible())
  assert.match(await message.innerText(), /0.25 to 0.75/)
  assert.equal(await energy.innerText(), '1.5')
  await level.fill('0.5')
  assert.ok(await message.isHidden())
  await color.selectOption('')
  assert.deepEqual(await legend.allTextContents(), ['Concentration c', 'Chemical potential μ'])
  await mode.selectOption('Section')
  await label('Section height').press('ArrowLeft')
  assert.equal(await label('Section height').getAttribute('aria-valuetext'), 'z = 0.5')
  assert.ok(await level.isHidden())
  await mode.selectOption('Isosurface')
  assert.equal(await level.inputValue(), '0.5')
  assert.equal(await time.inputValue(), '1')
  assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await toggle.click()
  assert.equal(await first.locator('canvas').count(), 0)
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
    columns: (meta) => { meta.columns.reverse() },
    duplicateTime: (meta) => { meta.history[2][0] = 0.001 },
    energy: (meta) => { meta.history[1][4] = 1 },
    concentration: (meta, xyz, fields) => { fields[0] = 1 },
    potential: (meta, xyz, fields) => { fields[13] = -1 },
    incompleteLayer: (meta, xyz) => { xyz[3] = 0.5 },
  })) {
    files[key] = phaseArchive(change)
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
