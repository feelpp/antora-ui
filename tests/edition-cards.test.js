'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const hbs = require('handlebars').create()
const { chromium } = require('playwright')
const source = path.resolve(__dirname, '../src')
for (const name of ['get-page-cards-multi', 'resolveResourceURL', 'imageSpec', 'relativize', 'category-from-tags', 'regexMatch', 'get-gallery-illustration']) {
  hbs.registerHelper(name, require(path.join(source, 'helpers', name)))
}
hbs.registerHelper('or', require(path.join(source, 'helpers/or')))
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
  for (const page of pages) Object.defineProperty(page, "title", { value: page.src.component === "solid" ? "Heat &amp; mechanics" : page.title, enumerable: false })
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
  assert.deepEqual(await page.locator('.page-card h4').allTextContents(), ["fluid manual", "Heat & mechanics"])
  assert.equal(await page.locator('.page-card').first().getAttribute('href'), '../fluid/0.112/cfd/index.html')
  assert.deepEqual(await page.locator('.page-card-editions a').allTextContents(), ['0.112', 'latest'])
  assert.equal(await page.locator('.page-card-editions a').nth(1).getAttribute('href'), '../fluid/latest/cfd/index.html')
  assert.equal(await page.locator('.page-card img').first().getAttribute('src'), '../fluid/0.112/cfd/_images/flow.png')
  assert.equal(await page.locator('.page-card img').nth(1).getAttribute('src'), '../solid/0.112/_images/geometry.svg')
  assert.equal(await page.locator('.page-card a').count(), 0)
})

test('explicit manual selection uses component start pages and fills absent gallery metadata', async (t) => {
  const root = fixture()
  const fluid = root.contentCatalog.getComponent('fluid')
  for (const version of fluid.versions) {
    version.startPage = makePage('fluid', version.version, 'ROOT', 'index.adoc', undefined)
  }
  fluid.versions[0].startPage.asciidoc.attributes['page-illustration'] = 'flow.png'
  fluid.versions[0].startPage.asciidoc.attributes.description = 'Fluid mechanics'
  const originalResolve = root.contentCatalog.resolveResource
  root.contentCatalog.resolveResource = (spec, context) => spec === 'image$flow.png' && context.module === 'ROOT' && context.version === 'latest'
    ? { pub: { url: '/fluid/latest/_images/flow.png' } } : originalResolve(spec, context)
  root.page.attributes['cards-components'] = 'fluid, fluid'
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(cards(root))
  assert.equal(await page.locator('.page-card').count(), 1)
  assert.equal(await page.locator('.page-card').getAttribute('href'), '../fluid/0.112/ROOT/index.html')
  assert.equal(await page.locator('.page-card img').getAttribute('src'), '../fluid/latest/_images/flow.png')
  assert.equal(await page.locator('.page-card-description').textContent(), 'Fluid mechanics')
  assert.deepEqual(await page.locator('.page-card-editions a').allTextContents(), ['0.112', 'latest'])
  assert.equal(fluid.latest.startPage.asciidoc.attributes['page-illustration'], undefined)
})

test('mobile downloads leave room for the edition selector and retain desktop labels', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<div class="toolbar"><div style="width:80px;flex-shrink:0"></div>' + versions({ page: {
    url: '/fluid/0.112/index.html', version: '0.112', componentVersion: { displayVersion: '0.112' },
    versions: [{ version: '0.112', displayVersion: '0.112', url: '/fluid/0.112/index.html' },
      { version: 'latest', displayVersion: 'latest', url: '/fluid/latest/index.html' }],
  } }) + '<div class="page-downloads"><span class="label">Download as</span><ul class="download-options"><li><a class="pdf-download">.pdf</a></li><li><a class="jupyter-download">.ipynb</a></li></ul></div></div>')
  await page.addStyleTag({ content: 'body { margin: 0; font: 16px sans-serif; } :root { --rem-base: 16; --toolbar-height: 48px; }' })
  await page.addStyleTag({ path: path.join(source, 'css/toolbar.css') })
  await page.addStyleTag({ path: path.join(source, 'css/page-versions.css') })
  for (const width of [320, 390, 768, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 })
    const downloads = page.locator('.page-downloads')
    assert.equal(await downloads.locator('.label').isVisible(), width >= 1024)
    const selectorBox = await page.locator('.page-versions').boundingBox()
    const downloadBox = await downloads.boundingBox()
    assert(selectorBox.x + selectorBox.width <= downloadBox.x)
    assert(downloadBox.x + downloadBox.width <= width)
  }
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

test('a configured gallery can use reviewed thumbnails and retain original fallback illustrations', () => {
  const illustration = require(path.join(source, 'helpers/get-gallery-illustration'))
  const card = { src: { module: 'cfd', relative: 'index.adoc' } }
  const root = {
    page: { layout: 'toolboxes', attributes: { 'cards-image-directory': 'contribute:ROOT:image$gallery' } },
    contentCatalog: {
      resolveResource: spec => spec === 'contribute:ROOT:image$gallery/cfd.png'
        ? { pub: { url: '/contribute/_images/gallery/cfd.png' } } : undefined,
    },
  }
  assert.equal(illustration(card, { data: { root } }), '/contribute/_images/gallery/cfd.png')
  assert.equal(illustration({ src: { module: 'csm', relative: 'index.adoc' } }, { data: { root } }), undefined)
  root.page.layout = 'manuals'
  assert.equal(illustration(card, { data: { root } }), undefined)
})
