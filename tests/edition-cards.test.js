'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const hbs = require('handlebars').create()
const { chromium } = require('playwright')
const source = path.resolve(__dirname, '../src')
for (const name of ['get-page-cards-multi', 'resolveResourceURL', 'imageSpec', 'relativize', 'category-from-tags', 'regexMatch', 'get-card-icon']) {
  hbs.registerHelper(name, require(path.join(source, 'helpers', name)))
}
hbs.registerHelper('or', (...args) => args.slice(0, -1).some(Boolean))
hbs.registerHelper('not', val => !val)
hbs.registerHelper('eq', (a, b) => a === b)
hbs.registerPartial('page-card', fs.readFileSync(path.join(source, 'partials/page-card.hbs'), 'utf8'))
const cards = hbs.compile('{{#each (get-page-cards-multi page "catalog" false)}}{{#each pages}}{{#unless empty}}{{> page-card this}}{{/unless}}{{/each}}{{/each}}')
const versions = hbs.compile(fs.readFileSync(path.join(source, 'partials/page-versions.hbs'), 'utf8'))

function makePage (component, version, module, relative, illustration) {
  return {
    src: { component, version, module, relative, family: 'page' },
    pub: { url: '/' + component + '/' + version + '/' + module + '/' + relative.replace('.adoc', '.html') },
    out: {},
    title: component + ' manual',
    asciidoc: { attributes: { 'page-tags': 'catalog', 'page-illustration': illustration } },
  }
}

function fixture () {
  const versions = [{ version: 'latest', displayVersion: 'latest' }, { version: '0.112', displayVersion: '0.112' }]
  const stable = versions[1]
  const component = { name: 'fluid', versions, latest: stable }
  const pages = versions.map(({ version }) => makePage('fluid', version, 'cfd', 'index.adoc', 'flow.png'))
  pages.push(makePage('solid', '0.112', 'ROOT', 'index.adoc', 'solid::geometry.svg'))
  for (const page of pages) Object.defineProperty(page, "title", { value: page.title, enumerable: false })
  const root = {
    page: { url: '/home/index.html', attributes: { 'cards-across-components': 'true' } },
    contentCatalog: {
      getPages: accept => pages.filter(accept),
      getComponent: name => name === 'fluid' ? component : { latest: stable, versions: [stable] },
      getById: ({ component, version, module, relative }) =>
        pages.find(p => p.src.component === component && p.src.version === version && p.src.module === module && p.src.relative === relative),
      resolveResource: (spec, context) => {
        if (spec === 'image$flow.png' && context.module === 'cfd') {
          return { pub: { url: '/fluid/' + context.version + '/cfd/_images/flow.png' } }
        }
        if (spec === '0.112@solid::image$geometry.svg') {
          return { pub: { url: '/solid/0.112/_images/geometry.svg' } }
        }
      },
    },
  }
  return root
}

test('cross-manual cards prefer the stable edition, retain edition links and resolve local illustrations', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
  await page.setContent(cards(fixture()))
  assert.equal(await page.locator('.page-card').count(), 2)
  assert.deepEqual(await page.locator('.page-card h4').allTextContents(), ["fluid manual", "solid manual"])
  assert.equal(await page.locator('.page-card').first().getAttribute('href'), '../fluid/0.112/cfd/index.html')
  assert.deepEqual(await page.locator('.page-card-editions a').allTextContents(), ['0.112', 'latest'])
  assert.equal(await page.locator('.page-card-editions a').nth(1).getAttribute('href'), '../fluid/latest/cfd/index.html')
  assert.equal(await page.locator('.page-card img').first().getAttribute('src'), '../fluid/0.112/cfd/_images/flow.png')
  assert.equal(await page.locator('.page-card img').nth(1).getAttribute('src'), '../solid/0.112/_images/geometry.svg')
  assert.equal(await page.locator('.page-card a').count(), 0)
})

test('the page edition menu exposes its expanded state on touch and desktop', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
  await page.setContent(versions({ page: {
    url: '/fluid/0.112/index.html', version: '0.112', componentVersion: { displayVersion: '0.112' },
    versions: [{ version: '0.112', displayVersion: '0.112', url: '/fluid/0.112/index.html' },
      { version: 'latest', displayVersion: 'latest', url: '/fluid/latest/index.html' }],
  } }))
  await page.addStyleTag({ path: path.join(source, 'css/page-versions.css') })
  await page.addScriptTag({ path: path.join(source, 'js/04-page-versions.js') })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const button = page.getByRole('button', { name: 'Page version, 0.112' })
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    await button.click()
    assert.equal(await button.getAttribute('aria-expanded'), 'true')
    assert.equal(await page.getByRole('link', { name: 'latest' }).getAttribute('href'), '../latest/index.html')
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
  }
})

test('the Toolbox overview can opt into a consistent icon collection without altering study cards', () => {
  const icon = require(path.join(source, 'helpers/get-card-icon'))
  const root = { page: { layout: 'toolboxes', attributes: { 'cards-icon-set': 'toolboxes' } }, uiRootPath: '../../_' }
  const modules = ['cfpdes', 'cfd', 'csm', 'electric', 'fsi', 'heatfluid', 'heat', 'hdg', 'maxwell', 'multifluid', 'thermoelectric']
  for (const module of modules) {
    const card = { src: { module, relative: 'index.adoc' } }
    assert.equal(icon(card, { data: { root } }), `../../_/img/toolboxes/${module}.svg`)
    assert.match(fs.readFileSync(path.join(source, 'img/toolboxes', module + '.svg'), 'utf8'), /viewBox="0 0 160 112"/)
  }
  assert.equal(icon({ src: { module: 'ROOT', relative: 'core.adoc' } }, { data: { root } }), '../../_/img/toolboxes/core.svg')
  root.page.layout = 'manuals'
  assert.equal(icon({ src: { module: 'cfd', relative: 'index.adoc' } }, { data: { root } }), undefined)
})
