'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolve } = require('node:path')
const asciidoctor = require('@asciidoctor/core')()
const { chromium } = require('playwright')

test('manual credits wrap by author and preserve links on small screens', async t => {
  const content = asciidoctor.convert(`= Command reference

[unstyled.manpage-authors]
* Alice Example https://example.org/alice[@alice]
* Benjamin Example https://example.org/benjamin[@benjamin]

== Options

* Ordinary list item
* Another item`)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`<!DOCTYPE html><html lang="en"><body><article class="doc">${content}</article></body></html>`)
  await page.addStyleTag({ path: resolve(__dirname, '../public/_/css/site.css') })
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const credits = page.locator('.manpage-authors')
    const rows = await credits.locator('li').evaluateAll(items => items.map(item => item.offsetTop))
    assert.equal(rows.length, 2)
    assert.equal(rows[0] === rows[1], width === 1440)
    assert.equal(await credits.locator('a').first().getAttribute('href'), 'https://example.org/alice')
    assert.ok(await credits.evaluate(el => el.scrollWidth <= el.clientWidth))
    assert.notEqual(await page.locator('.ulist:not(.manpage-authors) ul').evaluate(el => getComputedStyle(el).display), 'flex')
  }
})
