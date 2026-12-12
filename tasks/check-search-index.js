'use strict'

// Verify the file written by @feelpp/antora-extensions before deploying the site.
const assert = require('node:assert/strict')
const { readFileSync, statSync } = require('node:fs')
const { resolve, sep } = require('node:path')
const yaml = require('js-yaml')

const playbook = yaml.safeLoad(readFileSync('site.yml', 'utf8'))
const output = resolve(playbook.output.dir)
// Antora lets URL override site.url, for example on a Netlify deploy preview.
const prefix = new URL(process.env.URL || playbook.site.url).pathname.replace(/\/?$/, '/')
const { documents } = JSON.parse(readFileSync(resolve(output, 'search-index.json'), 'utf8'))
assert.ok(Array.isArray(documents) && documents.length, 'Empty search index')
for (const { title, content, url } of documents) {
  assert.ok(title && content && url.startsWith(prefix), 'Invalid search entry: ' + url)
  const relative = decodeURIComponent(url.slice(prefix.length))
  const file = resolve(output, relative, relative.endsWith('/') ? 'index.html' : '')
  assert.ok(file.startsWith(output + sep) && file.endsWith('.html') && statSync(file).isFile(), url)
}
console.log('Verified ' + documents.length + ' indexed pages under ' + prefix)
