;(function () {
  'use strict'

  /* global fetch, lunr, Option */

  function init () {
    var input = document.getElementById('search-query')
    var docSearch = document.getElementById('search-script')
    if (!input || (docSearch && docSearch.dataset.apiKey)) return

    var config = (document.getElementById('site-script') || { dataset: {} }).dataset
    var root = siteRoot(config)
    var results = document.createElement('div')
    results.className = 'search-results'
    results.id = 'search-results'
    input.setAttribute('aria-controls', results.id)
    input.setAttribute('aria-expanded', 'false')
    results.setAttribute('aria-live', 'polite')
    hide()
    input.closest('.search').appendChild(results)

    var index
    var loading
    var titlesOnly = false
    var documents = new Map()

    var pagefind = config.search === 'pagefind' && pagefindSearch(root, results, fallback)
    input.addEventListener('input', search)
    input.addEventListener('focus', search)
    input.closest('.search').addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        input.focus()
        hide()
      } else if (event.key === 'ArrowDown' && event.target === input && results.style.display !== 'none') {
        var first = results.querySelector('h4 a')
        if (first) {
          event.preventDefault()
          first.focus()
        }
      }
    })
    if (input.form) {
      input.form.addEventListener('submit', function (event) {
        event.preventDefault()
        var first = results.querySelector('a')
        if (first && results.style.display !== 'none') first.click()
      })
    }
    document.addEventListener('click', function (event) {
      if (event.target !== input && !results.contains(event.target)) hide()
    })

    function hide () {
      if (pagefind) pagefind.cancel()
      results.style.display = 'none'
      input.setAttribute('aria-expanded', 'false')
    }

    function search () {
      var query = input.value.trim()
      if (query.length < 2) return hide()
      results.style.display = 'block'
      input.setAttribute('aria-expanded', 'true')
      if (pagefind && !titlesOnly) return pagefind.search(query)
      results.textContent = ''

      if (!titlesOnly && !loading) {
        loading = loadIndex().then(function () {
          // A slow response must not reopen a dismissed menu or replay an old query.
          if (results.style.display !== 'none') search()
        })
      }
      if (!index && !titlesOnly) return message('Loading search…')

      var matches
      if (titlesOnly) {
        matches = Array.from(documents.values()).filter(function (doc) {
          return doc.title.toLowerCase().includes(query.toLowerCase())
        })
      } else {
        // Match stemmed words (e.g. "trees") as well as a partially typed last word.
        var tokens = lunr.tokenizer(query.replace(/\*/g, ' '))
        matches = tokens.length ? index.query(function () {
          this.term(tokens)
          this.term(tokens[tokens.length - 1], { wildcard: lunr.Query.wildcard.TRAILING, usePipeline: false })
        }).map(function (match) { return documents.get(match.ref) }) : []
      }
      display(matches, query)
    }

    async function loadIndex () {
      try {
        var response = await fetch(new URL('search-index.json', root))
        if (!response.ok) throw new Error('HTTP ' + response.status)
        var data = await response.json()
        var pages = data.documents
        if (!Array.isArray(pages) || !pages.length) throw new Error('Empty search index')
        var prefix = indexPrefix(pages, config.siteUrl, root)
        pages.forEach(function (page) {
          if (!page.url || !page.title || /\/404\.html$/.test(page.url)) return
          var url = new URL(page.url.slice(prefix.length).replace(/^\//, ''), root)
          if (!inSite(url, root)) return
          // Older generators include the site title, toolbar and page heading in every hit.
          var title = page.title.split(' :: ')[0]
          var content = (page.content || '').replace(/^(Edit this Page\s+)?(Download as( \.\w+)+\s+)?/, '')
          if (content.startsWith(title)) content = content.slice(title.length).trim()
          documents.set(url.href, { url: url.href, title: title, content: content })
        })
        if (!documents.size) throw new Error('No searchable pages')
        index = lunr(function () {
          this.ref('url')
          this.field('title', { boost: 10 })
          this.field('content')
          documents.forEach(function (doc) { this.add(doc) }, this)
        })
      } catch (error) {
        fallback(error)
      }
    }

    function fallback (error) {
      console.warn('Using navigation search:', error.message)
      titlesOnly = true
      documents.clear()
      document.querySelectorAll('.nav-menu a.nav-link[href]').forEach(function (link) {
        if (inSite(link, root)) documents.set(link.href, { url: link.href, title: link.textContent.trim() })
      })
      if (pagefind) {
        results.classList.remove('pagefind-results')
        search()
      }
    }

    function message (text) {
      append(results, 'div', 'search-no-results', text)
    }

    function display (matches, query) {
      if (titlesOnly && !documents.size) return message('Search is unavailable on this page.')
      var scope = titlesOnly ? ' in navigation titles' : ''
      if (!matches.length) return message('No results' + scope + ' for "' + query + '"')
      var count = matches.length
      append(results, 'div', 'search-results-header', count + (count === 1 ? ' result' : ' results') + scope)
      matches.slice(0, 10).forEach(function (doc) {
        var item = append(results, 'div', 'search-result-item')
        var heading = append(item, 'h4')
        append(heading, 'a', '', doc.title).href = doc.url
        if (doc.content) append(item, 'p', '', excerpt(doc.content, query))
        append(item, 'div', 'search-result-url', new URL(doc.url).pathname)
      })
    }
  }

  // Load only the requested results. Filter before taking a page so a high
  // scoring archive can never displace a match from a current manual.
  function pagefindSearch (root, panel, fallback) {
    panel.classList.add('pagefind-results')
    var controls = append(panel, 'div', 'search-filters')
    var manual = selector('Manual', 'All manuals')
    var edition = selector('Version', 'Latest first')
    var body = append(panel, 'div', 'search-matches')
    var loading
    var revision = 0
    var timer
    var query

    function selector (label, placeholder) {
      var select = append(controls, 'select', 'search-filter')
      select.setAttribute('aria-label', label)
      select.add(new Option(placeholder, ''))
      select.addEventListener('change', function () { search(query) })
      return select
    }

    async function load () {
      var pf = await import(new URL('pagefind/pagefind.js', root).href)
      await pf.options({ baseUrl: root.pathname, excerptLength: 24 })
      var filters = await pf.filters()
      var components = Object.keys(filters.component || {}).sort()
      components.forEach(function (name) {
        var label = name.replace(/-/g, ' ')
        manual.add(new Option(label[0].toUpperCase() + label.slice(1), name))
      })
      manual.hidden = components.length < 2
      edition.add(new Option('Latest only', 'current'))
      edition.add(new Option('Archives only', 'archive'))
      Object.keys(filters.version || {}).filter(function (v) { return v !== 'latest' })
        .sort(function (a, b) { return b.localeCompare(a, undefined, { numeric: true }) })
        .forEach(function (v) { edition.add(new Option('Version ' + v, 'version:' + v)) })
      edition.hidden = !filters.release || !filters.release.archive
      controls.hidden = manual.hidden && edition.hidden
      return pf
    }

    function cancel () {
      revision++
      clearTimeout(timer)
    }

    function search (value) {
      cancel()
      query = value
      body.textContent = ''
      append(body, 'div', 'search-no-results', 'Searching…')
      var request = revision
      timer = setTimeout(function () {
        run(value, request).catch(function (error) {
          if (request === revision) fallback(error)
        })
      }, 120)
    }

    async function run (value, request) {
      if (!loading) loading = load()
      var pf = await loading
      if (request !== revision) return
      var filters = {}
      if (manual.value) filters.component = manual.value
      if (edition.value.startsWith('version:')) filters.version = edition.value.slice(8)
      var groups = edition.value === 'current' || edition.value === 'archive'
        ? [edition.value] : ['current', 'archive']
      var responses = await Promise.all(groups.map(function (release) {
        return pf.search(value, { filters: Object.assign({ release: release }, filters) })
      }))
      if (request !== revision) return
      var hits = responses.reduce(function (all, response) { return all.concat(response.results) }, [])
      var seen = new Set()
      var offset = 0
      body.textContent = ''
      if (!hits.length) return append(body, 'div', 'search-no-results', 'No results for “' + value + '”')
      var total = hits.length + (hits.length === 1 ? ' match' : ' matches')
      var header = append(body, 'div', 'search-results-header', total)
      var list = append(body, 'div', 'search-list')
      var more = append(body, 'button', 'search-more', 'Show more results')
      more.type = 'button'
      more.addEventListener('click', function () {
        next().catch(function (error) {
          if (request === revision) fallback(error)
        })
      })

      async function next () {
        more.hidden = true
        var start = seen.size
        do {
          var batch = hits.slice(offset, offset + 8)
          offset += batch.length
          var records = await Promise.all(batch.map(function (hit) { return hit.data() }))
          if (request !== revision) return
          records.forEach(function (record) {
            var url = new URL(record.url, root)
            var key = record.meta.group || url.href
            if (seen.has(key) || !inSite(url, root)) return
            seen.add(key)
            renderResult(list, record, url, root, !edition.value || edition.value === 'archive')
          })
        } while (offset < hits.length && seen.size === start)
        if (!seen.size) header.textContent = 'No results'
        more.hidden = offset >= hits.length
      }
      await next()
    }

    return { search: search, cancel: cancel }
  }

  function renderResult (list, record, url, root, showVersions) {
    var meta = record.meta
    var item = append(list, 'div', 'search-result-item')
    var source = append(item, 'div', 'search-source')
    append(source, 'span', 'search-manual', meta.manual || meta.component)
    var current = meta.release === 'current'
    var label = current ? 'Latest' : 'Archive'
    var version = meta.displayVersion || meta.version
    if (version && version !== 'latest') label = current ? version + ' · Latest' : version
    append(source, 'span', current ? 'search-current' : 'search-archive', label)
    var section = record.sub_results && record.sub_results[0]
    var targetUrl = section ? new URL(section.url, root) : url
    if (targetUrl.pathname !== url.pathname || !inSite(targetUrl, root)) targetUrl = url
    var heading = append(item, 'h4')
    append(heading, 'a', '', meta.title || url.pathname).href = targetUrl.href
    var excerpt = append(item, 'p')
    // Pagefind escapes text and wraps hits in <mark>. Never insert arbitrary HTML.
    var target = excerpt
    var text = (section && section.excerpt) || record.excerpt
    text.split(/(<\/?mark>)/).forEach(function (part) {
      if (part === '<mark>') target = append(excerpt, 'mark')
      else if (part === '</mark>') target = excerpt
      else {
        var decoder = document.createElement('textarea')
        decoder.innerHTML = part.replace(/</g, '&lt;')
        target.appendChild(document.createTextNode(decoder.value))
      }
    })
    if (!showVersions || !meta.alternates) return
    var editions = JSON.parse(meta.alternates)
    if (!editions.length) return
    var row = append(item, 'div', 'search-versions', 'Other versions')
    editions.forEach(function (other) {
      var link = new URL(other.url.replace(/^\//, ''), root)
      if (inSite(link, root)) append(row, 'a', '', other.version || 'Default').href = link.href
    })
  }

  function excerpt (content, query) {
    var position = content.toLowerCase().indexOf(query.toLowerCase())
    var start = position > 60 ? content.lastIndexOf(' ', position - 50) + 1 : 0
    return (start ? '…' : '') + content.slice(start, start + 150) + (content.length > start + 150 ? '…' : '')
  }

  function append (parent, tag, className, text) {
    var element = document.createElement(tag)
    if (className) if (className) element.className = className
    if (text) element.textContent = text
    parent.appendChild(element)
    return element
  }

  function siteRoot (config) {
    // Antora computes this path for each page, including custom UI output directories.
    if (config.siteRootPath != null) return new URL(config.siteRootPath + '/', document.baseURI)
    // Older footer overrides expose only the path to the default "_" directory.
    if (config.uiRootPath) return new URL('.', new URL(config.uiRootPath, document.baseURI))
    return new URL('/', document.baseURI)
  }

  function inSite (url, root) {
    return url.origin === root.origin && url.pathname.startsWith(root.pathname)
  }

  function indexPrefix (pages, siteUrl, root) {
    // Older extensions store output-relative URLs. Newer indexes include site.url's
    // pathname, which must be replaced with the actual mount point during preview.
    if (!siteUrl) return ''
    var prefix = new URL(siteUrl, document.baseURI).pathname.replace(/\/$/, '')
    if (!prefix) return ''
    var current = window.location.pathname.slice(root.pathname.length - 1).replace(/\/index\.html$/, '/')
    return pages.every(function (page) {
      return page.url && page.url !== current && page.url.startsWith(prefix + '/')
    }) ? prefix : ''
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
