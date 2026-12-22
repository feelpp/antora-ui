'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { once } = require('node:events')
const buffer = require('vinyl-buffer')
const zip = require('gulp-vinyl-zip')
const { resolve } = require('node:path')
const { compile } = require('handlebars')
const { chromium } = require('playwright')

const assets = resolve(__dirname, '../public/_')
const helpers = { eq: require('../public/_/helpers/eq') }

test('the UI bundle contains the scripts and styles used by the default templates', async t => {
  const bundle = zip.src(resolve(__dirname, '../build/ui-bundle.zip')).pipe(buffer())
  const files = new Set()
  const renderers = []
  const templates = ['head-meta', 'head-styles', 'head-scripts', 'header-scripts', 'footer-scripts']
  bundle.on('data', file => {
    const path = file.relative.replaceAll('\\', '/')
    if (file.isDirectory()) return
    files.add('/_/' + path)
    if (templates.some(name => path === 'partials/' + name + '.hbs')) {
      renderers.push(compile(file.contents.toString('utf8')))
    }
  })
  await once(bundle, 'end')
  assert.equal(renderers.length, templates.length)

  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  for (const pagefind of [true, false]) {
    const data = { uiRootPath: '/_', env: { SITE_PAGEFIND: pagefind }, page: { attributes: { vtkjs: true } } }
    const html = renderers.map(render => render(data, { helpers })).join('\n')
    const paths = await page.evaluate(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return [...doc.querySelectorAll('script[src], link[rel="stylesheet"][href]')]
        .map(el => el.getAttribute('src') || el.getAttribute('href'))
        .filter(path => path.startsWith('/_/'))
        .map(path => new URL(path, 'https://docs.example.org').pathname)
    }, html)
    assert.ok(paths.includes('/_/js/site.js'))
    assert.ok(paths.includes('/_/css/site.css'))
    assert.ok(paths.includes('/_/mathjax/MathJax.js'))
    for (const asset of ['config/TeX-AMS_CHTML.js', 'extensions/TeX/mhchem3/mhchem.js',
      'fonts/HTML-CSS/TeX/woff/MathJax_Main-Regular.woff', 'LICENSE']) {
      assert.ok(files.has('/_/mathjax/' + asset), asset)
    }
    const missing = paths.filter(path => !files.has(path))
    assert.deepEqual(missing, [])
  }
})

test('the site script switches tabs without additional vendor scripts', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setContent(`<!doctype html><button class="nav-toggle"></button>
  <div class="nav-container"><nav class="nav"></nav></div>
  <article class="doc">
    <div class="tabset is-loading">
      <div class="ulist tabs"><ul><li id="ubuntu">Ubuntu</li><li id="debian">Debian</li></ul></div>
      <div class="content">
        <div class="tab-pane" aria-labelledby="ubuntu">First</div>
        <div class="tab-pane" aria-labelledby="debian">Second</div>
      </div>
    </div>
  </article>`)
  await page.addStyleTag({ path: resolve(assets, 'css/site.css') })
  await page.addScriptTag({ path: resolve(assets, 'js/site.js') })
  const visible = page.locator('.tab-pane:visible')
  assert.deepEqual(await visible.allTextContents(), ['First'])
  await page.locator('#debian').click()
  assert.deepEqual(await visible.allTextContents(), ['Second'])
  assert.deepEqual(errors, [])
})
