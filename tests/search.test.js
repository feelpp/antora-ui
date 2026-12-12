'use strict'

const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { existsSync, readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { compile } = require('handlebars')
const { chromium } = require('playwright')

const assets = resolve(__dirname, '../public/_')
const footer = compile(readFileSync(resolve(assets, 'partials/footer-scripts.hbs'), 'utf8'))
const origin = 'https://preview.example'
let browser

before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

function index (prefix = '') {
  return {
    documents: [
      { id: 1, title: 'Decision trees', content: 'Splitting a forest', url: prefix + '/course/trees.html' },
      { id: 2, title: 'PCA', content: 'Reconstruction', url: prefix + '/course/topics/pca.html' },
    ],
  }
}

async function preview (t, { mount, siteUrl, legacy, serve, keys }) {
  const page = await browser.newPage()
  const errors = []
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  const requests = []
  const dir = legacy ? '_' : 'assets/theme'
  const scripts = legacy
    ? '<script id="site-script" data-ui-root-path="../../_" src="../../_/js/site.js"></script>' +
      '<script src="../../_/js/vendor/lunr.js"></script>'
    : footer({ site: { url: siteUrl, keys }, uiRootPath: '../../' + dir, siteRootPath: '../..' })
  const body = `<!doctype html><meta charset="utf-8"><button class="nav-toggle"></button>
    <div class="nav-container"><nav class="nav nav-menu">
      <a class="nav-link" href="../trees.html">Decision trees</a>
      <a class="nav-link" href="https://elsewhere.example/">External trees</a>
    </nav></div>
    <form class="search"><input id="search-query"></form>` + scripts

  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/trees.html')) return route.fulfill({ contentType: 'text/html', body: 'Trees' })
    if (path.endsWith('/pca.html')) return route.fulfill({ contentType: 'text/html', body })
    if (path.endsWith('.json')) {
      requests.push(path)
      return route.fulfill(await serve())
    }
    const base = mount + '/' + dir + '/'
    if (!path.startsWith(base)) return route.fulfill({ status: 404 })
    const asset = path.slice(base.length)
    if (asset === 'js/vendor/docsearch.js') return route.fulfill({ contentType: 'text/javascript', body: '' })
    return route.fulfill({ path: resolve(assets, asset) })
  })
  await page.goto(origin + mount + '/course/topics/pca.html')
  assert.deepEqual(requests, [])
  assert.equal(await page.locator('.search-results').isVisible(), false)
  return { page, requests, input: page.locator('#search-query'), result: page.locator('.search-result-item a') }
}

for (const [label, mount, siteUrl, prefix, legacy] of [
  ['domain root', '', undefined, ''],
  ['project and component of the same name', '/course', 'https://host.example/course/', '/course'],
  ['local preview of a deployed project', '', 'https://host.example/course', '/course'],
  ['different preview path', '/pr/123', 'https://host.example/team/docs', '/team/docs'],
  ['unprefixed index and matching component name', '/course', 'https://host.example/course', ''],
  ['legacy footer and index', '/course', undefined, '', true],
]) {
  test('search resolves the active site root for ' + label, async (t) => {
    const { input, result, requests, page } = await preview(t, {
      mount, siteUrl, legacy, serve: () => ({ json: index(prefix) }),
    })
    await input.fill('trees')
    assert.equal(await result.textContent(), 'Decision trees')
    await input.fill('fores')
    await result.waitFor()
    assert.deepEqual(requests, [mount + '/search-index.json'])
    await result.click()
    assert.equal(page.url(), origin + mount + '/course/trees.html')
  })
}

test('the first search uses the latest input as soon as the index arrives', async (t) => {
  const pending = Promise.withResolvers()
  const { page, input, result } = await preview(t, { mount: '', serve: () => pending.promise })
  await input.fill('PCA')
  await page.getByText('Loading search…').waitFor()
  await input.fill('tr')
  pending.resolve({ json: index() })
  assert.equal(await result.textContent(), 'Decision trees')
  await input.press('Enter')
  await page.waitForURL(origin + '/course/trees.html')
})

test('slow loading respects dismissal', async (t) => {
  const pending = Promise.withResolvers()
  const { page, input, result, requests } = await preview(t, { mount: '', serve: () => pending.promise })
  await input.fill('tr')
  await page.getByText('Loading search…').waitFor()
  await input.fill('PCA')
  await input.press('Escape')
  const response = page.waitForResponse('**/search-index.json')
  pending.resolve({ json: index() })
  await (await response).finished()
  assert.equal(await page.locator('.search-results').isVisible(), false)
  await input.fill('reconstr')
  assert.equal(await result.textContent(), 'PCA')
  assert.deepEqual(requests, ['/search-index.json'])
})

for (const response of [{ status: 404 }, { body: '<html>Not found</html>' }, { json: { documents: [] } }]) {
  test('navigation titles work without a usable index ' + JSON.stringify(response), async (t) => {
    const { page, requests, input, result } = await preview(t, { mount: '/docs', serve: () => response })
    await input.fill('tree')
    assert.equal(await result.textContent(), 'Decision trees')
    assert.match(await page.locator('.search-results-header').innerText(), /navigation titles/)
    assert.deepEqual(requests, ['/docs/search-index.json'])
    assert.equal(await result.getAttribute('href'), origin + '/docs/course/trees.html')
  })
}

test('DocSearch uses its bundled assets and leaves Lunr disabled', async (t) => {
  const { page, input, requests } = await preview(t, { mount: '', keys: { 'docsearch-api-key': 'test' } })
  const script = page.locator('#search-script')
  for (const attr of ['src', 'data-stylesheet']) {
    const name = (await script.getAttribute(attr)).replace('../../assets/theme/', '')
    assert.ok(existsSync(resolve(assets, name)), name)
  }
  await input.fill('trees')
  assert.equal(await page.locator('.search-results').count(), 0)
  assert.deepEqual(requests, [])
})

test('search shows matching text and keeps links inside the project', async (t) => {
  const title = 'Decision trees'
  const content = 'Edit this Page Download as .pdf .ipynb ' + title + ' ' + 'Methods '.repeat(30) + 'split criterion'
  const documents = [
    { title: title + ' :: Example', url: '/course/trees.html', content },
    { title, url: 'https://other.example/trees.html', content },
    { title, url: '../other/trees.html', content },
    { title, url: '/404.html', content },
  ]
  const { page, input, result } = await preview(t, { mount: '/docs', serve: () => ({ json: { documents } }) })
  await input.fill('trees')
  assert.equal(await result.textContent(), title)
  const excerpt = page.locator('.search-result-item p')
  assert.match(await excerpt.textContent(), /^Methods /)
  await input.fill('split')
  assert.match(await excerpt.textContent(), /split criterion/)
})
