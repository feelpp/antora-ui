'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const { chromium } = require('playwright')
const hbs = require('handlebars').create()

const assets = resolve(__dirname, '../public/_')
const template = (name) => readFileSync(resolve(assets, name + '.hbs'), 'utf8')
for (const name of ['get-attr', 'get-page-cards-multi', 'has-page-attribute', 'category-from-tags',
  'eq', 'or', 'not', 'regexMatch', 'imageSpec', 'relativize']) {
  hbs.registerHelper(name, require(resolve(assets, 'helpers', name)))
}
hbs.registerHelper('resolveResourceURL', (spec) => spec.replace('image$', '/v1/fluid/_images/'))
for (const partial of ['head', 'header', 'nav', 'nav-toggle', 'breadcrumbs', 'page-versions', 'footer']) {
  hbs.registerPartial(partial, '')
}
hbs.registerHelper('get-gallery-illustration', require(resolve(assets, 'helpers', 'get-gallery-illustration')))
hbs.registerPartial('page-card', template('partials/page-card'))
const layout = hbs.compile(template('layouts/manuals'))

function study (name, tags, attributes = {}, moduleName = 'fluid') {
  return {
    title: name,
    src: { component: 'examples', version: 'v1', module: moduleName },
    pub: { url: '/v1/' + moduleName + '/' + name + '.html' },
    out: {},
    asciidoc: { attributes: { 'page-tags': tags, ...attributes } },
  }
}

function gallery (attributes, contents = '') {
  const studies = [
    study('Pipe', 'case, ducts', { 'page-cards-order': 2 }),
    study('Channel', 'case, ducts'),
    study('Plate', 'benchmark, ducts', {
      'page-card-title': 'Oscillating wall',
      'page-card-keywords': 'plate.cfg Péclet',
      'page-card-types': 'Results, Benchmarks',
      'page-card-label': 'Benchmark · Exact solution',
      'page-cards-order': 1,
      'page-illustration': 'speed.png',
      description: 'Compare five heights.',
    }),
    study('Cavity', 'benchmark, vortices'),
    study('Hidden', 'ducts', { 'page-cards-exclude': 'true' }),
    study('Heater', 'ducts', {}, 'heat'),
  ]
  return layout({
    site: {},
    page: {
      title: 'Studies',
      module: 'fluid',
      url: '/v1/fluid/index.html',
      contents,
      componentVersion: { name: 'examples', version: 'v1' },
      attributes: { 'cards-tag': 'ducts, empty, vortices', 'cards-ducts-title': 'Walls and ducts', ...attributes },
    },
    contentCatalog: { getPages: (accept) => studies.filter(accept) },
  })
}

test('topic galleries respect module scope and leave existing catalogs unchanged', () => {
  const original = gallery({})
  assert.match(original, /class="ducts"/)
  assert.match(original, /<h4>Plate<\/h4>/)
  assert.doesNotMatch(original, /topic-cards|Oscillating wall|page-card-label|Heater/)
  const all = gallery({ 'cards-layout': 'topics', 'cards-within-module': 'false' })
  assert.match(all, /href="\.\.\/heat\/Heater.html"/)
  assert.doesNotMatch(all, /Hidden|class="empty"/)
})

test('topic cards are keyboard links and wide tables scroll inside the article', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const cells = '<td>1234567890</td>'.repeat(6)
  const table = `<table class="tableblock stretch"><tbody><tr>${cells}</tr></tbody></table>`
  await page.setContent(gallery({ 'cards-layout': 'topics' }, table))
  await page.addStyleTag({ path: resolve(assets, 'css/site.css') })
  assert.deepEqual(await page.locator('h2').allTextContents(), ['Walls and ducts', 'vortices'])
  const cards = page.locator('.topic-cards a')
  assert.deepEqual(await cards.locator('h3').allTextContents(), ['Oscillating wall', 'Pipe', 'Channel', 'Cavity'])
  assert.equal(await cards.first().getAttribute('href'), 'Plate.html')
  assert.equal(await cards.first().locator('img').getAttribute('src'), '_images/speed.png')
  assert.equal(await cards.locator('.page-card-illustration').count(), 1)
  assert.equal(await cards.first().locator('.page-card-label').innerText(), 'Benchmark · Exact solution')
  assert.equal(await cards.first().locator('p').innerText(), 'Compare five heights.')
  await cards.first().focus()
  await page.keyboard.press('Tab')
  assert.equal(await page.locator(':focus').getAttribute('href'), 'Pipe.html')

  for (const [width, columns] of [[1440, 3], [760, 2], [320, 1]]) {
    await page.setViewportSize({ width, height: 900 })
    const count = await page.locator('.topic-cards').first().evaluate((grid) =>
      window.getComputedStyle(grid).gridTemplateColumns.split(' ').length)
    assert.equal(count, columns, `columns at ${width}px`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const scrollable = await page.locator('table').evaluate((el) =>
      el.scrollWidth > el.clientWidth && window.getComputedStyle(el).overflowX === 'auto')
    assert.equal(scrollable, width === 320)
  }
})
test('optional topic filters combine aliases and file names without duplicating multi-category cards', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 900 } })
  await page.setContent(gallery({ 'cards-layout': 'topics', 'cards-filter': 'true', 'cards-keywords': 'Flow CFD' }))
  await page.addStyleTag({ path: resolve(assets, 'css/site.css') })
  await page.addScriptTag({ path: resolve(__dirname, '../src/js/16-topic-filter.js') })
  const search = page.getByRole('searchbox')
  const type = page.getByLabel('Filter by study type')
  const count = page.locator('.topic-filter output')
  await search.fill('CFD peclet plate.cfg')
  assert.equal(await count.textContent(), '1 of 4 studies')
  assert.equal(await page.locator('.topic-heading:visible').count(), 1)
  for (const name of ['Results', 'Benchmarks']) {
    await type.selectOption({ label: name })
    assert.equal(await page.locator('.topic-cards a:visible').count(), 1)
  }
  await search.fill('cavity')
  assert.match(await count.textContent(), /^0 of 4/)
  await type.selectOption({ index: 0 })
  assert.equal(await page.locator('.topic-cards a:visible').innerText(), 'Cavity')
  await search.fill('')
  assert.equal(await count.textContent(), '4 of 4 studies')
})
