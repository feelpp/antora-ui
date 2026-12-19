;(function () {
  'use strict'

  var links = document.querySelectorAll('.doc a.citation[href^="#ref-"]')
  if (!links.length) return

  // Keep the preview outside scrollable tables and other clipping containers.
  var preview = document.createElement('div')
  preview.id = 'citation-preview'
  preview.className = 'citation-preview'
  preview.setAttribute('role', 'tooltip')
  preview.setAttribute('data-pagefind-ignore', '')
  preview.hidden = true
  document.body.appendChild(preview)

  var active
  var timer
  var touchLink
  var tapped
  var toolbar = document.querySelector('.toolbar')

  links.forEach(function (link) {
    var entry = document.getElementById(link.hash.slice(1))
    if (!entry || !entry.matches('ol.references > li') || entry.closest('.doc') !== link.closest('.doc')) return

    link.addEventListener('pointerenter', function (event) {
      if (event.pointerType !== 'touch') show(link, entry)
    })
    link.addEventListener('pointerleave', function (event) {
      if (event.pointerType !== 'touch' && link === active) scheduleHide()
    })
    link.addEventListener('focus', function () {
      if (link === touchLink) return
      show(link, entry)
    })
    link.addEventListener('blur', function () {
      if (link === active) hide()
    })
    link.addEventListener('click', function (event) {
      if (link === touchLink && event.detail && tapped !== link) {
        event.preventDefault()
        show(link, entry)
        tapped = link
      } else {
        hide()
      }
      touchLink = null
    })
  })

  document.addEventListener('pointerdown', function (event) {
    touchLink = event.pointerType === 'touch' ? event.target.closest('a.citation') : null
    if (active && !active.contains(event.target) && !preview.contains(event.target)) hide()
  })
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') hide()
  })
  preview.addEventListener('pointerenter', function () { clearTimeout(timer) })
  preview.addEventListener('pointerleave', function (event) {
    if (event.pointerType !== 'touch') scheduleHide()
  })
  window.addEventListener('resize', position)
  document.addEventListener('scroll', position, true)

  // Galleries and fonts can change the layout after a fragment jump.
  // Keep the initial citation in view only until the reader takes control.
  window.addEventListener('load', function () {
    var target = document.querySelector('.doc a.citation:target')
    if (!target || !window.ResizeObserver) return
    var events = ['keydown', 'pointerdown', 'wheel', 'touchstart']
    var observer = new window.ResizeObserver(function () {
      if (target !== document.activeElement) return stop()
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      position()
    })
    observer.observe(target.closest('.doc'))
    target.addEventListener('blur', stop)
    events.forEach(function (name) { window.addEventListener(name, stop, true) })

    function stop () {
      observer.disconnect()
      target.removeEventListener('blur', stop)
      events.forEach(function (name) { window.removeEventListener(name, stop, true) })
    }
  })

  function show (link, entry) {
    clearTimeout(timer)
    if (link === active) return
    hide()
    active = link
    // Reuse the formatted bibliography, excluding all return links. Render only text.
    var copy = entry.cloneNode(true)
    copy.querySelectorAll('a[href^="#cite-"]').forEach(function (back) { back.remove() })
    var source = copy.querySelector('a[href^="https://"]')
    if (source) source.remove()
    preview.textContent = ''
    var heading = document.createElement('strong')
    heading.textContent = 'Reference ' + link.textContent
    preview.appendChild(heading)
    preview.appendChild(document.createTextNode(copy.textContent.trim()))
    if (source) {
      var detail = document.createElement('span')
      detail.textContent = source.textContent.startsWith('doi:') ? source.textContent : source.href
      preview.appendChild(detail)
    }
    active.setAttribute('aria-describedby', preview.id)
    position()
  }

  function position () {
    if (!active) return
    var rect = active.getBoundingClientRect()
    var gap = 8
    var top = Math.max(0, toolbar ? toolbar.getBoundingClientRect().bottom : 0)
    var height = document.documentElement.clientHeight
    var width = document.documentElement.clientWidth
    // Focus precedes smooth scrolling. Keep tracking the link until it comes into view.
    preview.hidden = rect.bottom <= top || rect.top >= height || rect.right <= 0 || rect.left >= width
    if (preview.hidden) return
    var above = rect.top - top - 2 * gap
    var below = height - rect.bottom - 2 * gap
    var left = rect.left + (rect.width - preview.offsetWidth) / 2
    preview.style.left = Math.max(12, Math.min(left, width - preview.offsetWidth - 12)) + 'px'
    preview.style.maxHeight = Math.max(above, below) + 'px'
    var y = below >= above || below >= preview.offsetHeight ? rect.bottom + gap : rect.top - gap - preview.offsetHeight
    preview.style.top = y + 'px'
  }

  function scheduleHide () {
    clearTimeout(timer)
    timer = setTimeout(hide, 180)
  }

  function hide () {
    clearTimeout(timer)
    if (!active) return
    active.removeAttribute('aria-describedby')
    tapped = null
    active = null
    preview.hidden = true
  }
})()
