;(function () {
  'use strict'

  /* global fetch, lunr */

  function init () {
    var input = document.getElementById('search-query')
    var docSearch = document.getElementById('search-script')
    if (!input || (docSearch && docSearch.dataset.apiKey)) return

    var config = (document.getElementById('site-script') || { dataset: {} }).dataset
    var root = siteRoot(config)
    var results = document.createElement('div')
    results.className = 'search-results'
    results.setAttribute('aria-live', 'polite')
    hide()
    input.closest('.search').appendChild(results)

    var index
    var loading
    var titlesOnly = false
    var documents = new Map()

    input.addEventListener('input', search)
    input.addEventListener('focus', search)
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') hide()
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
      results.style.display = 'none'
    }

    function search () {
      var query = input.value.trim()
      if (query.length < 2) return hide()
      results.textContent = ''
      results.style.display = 'block'

      if (!loading) {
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
        // Sites without the index generator can still search the current navigation.
        console.warn('Using navigation search:', error.message)
        titlesOnly = true
        documents.clear()
        document.querySelectorAll('.nav-menu a.nav-link[href]').forEach(function (link) {
          if (inSite(link, root)) documents.set(link.href, { url: link.href, title: link.textContent.trim() })
        })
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

  function excerpt (content, query) {
    var position = content.toLowerCase().indexOf(query.toLowerCase())
    var start = position > 60 ? content.lastIndexOf(' ', position - 50) + 1 : 0
    return (start ? '…' : '') + content.slice(start, start + 150) + (content.length > start + 150 ? '…' : '')
  }

  function append (parent, tag, className, text) {
    var element = document.createElement(tag)
    if (className) element.className = className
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
