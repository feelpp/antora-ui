;(function () {
  'use strict'
  /* global IntersectionObserver */
  const links = document.querySelectorAll('a.vtk-scene[href]')
  const studies = document.querySelectorAll('a.study-view[href]')
  if (!links.length && !studies.length) return
  const bundle = new URL('vtk-scene.js', document.getElementById('site-script').src)
  // Keep the index and its alternative content available. In particular,
  // hidden tabs and long study lists should not allocate WebGL contexts.
  for (const link of studies) addStudy(link)
  if (!links.length || !window.IntersectionObserver) return
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      load(entry.target)
    }
  }, { rootMargin: '100px 0px' })

  // Only enhance dedicated scene links. A plain link still works without WebGL.
  for (const link of links) observer.observe(link)

  function addStudy (link) {
    const panel = document.createElement('section')
    panel.className = 'simulation-view'
    panel.setAttribute('aria-label', link.textContent)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'sim-open'
    button.setAttribute('aria-expanded', 'false')
    button.textContent = 'Explore fields'
    panel.append(button)
    const container = link.closest('.paragraph') || link.closest('p') || link
    container.before(panel)
    let active
    let dispose
    function close () {
      if (dispose) dispose()
      dispose = null
      active.remove()
      active = null
      button.textContent = 'Explore fields'
      button.setAttribute('aria-expanded', 'false')
    }
    button.addEventListener('click', async () => {
      if (active) return close()
      const target = document.createElement('div')
      target.textContent = 'Loading viewer…'
      active = target
      panel.append(target)
      button.textContent = 'Close fields'
      button.setAttribute('aria-expanded', 'true')
      try {
        const viewer = await import(bundle.href)
        if (target === active) dispose = viewer.showStudy(target, link.href)
      } catch (error) {
        target.textContent = 'Interactive view unavailable. Use the data index below.'
      }
    })
  }

  async function load (link) {
    const view = document.createElement('section')
    view.className = 'simulation-view'
    view.setAttribute('aria-label', 'Interactive simulation result')
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    status.textContent = 'Loading simulation…'
    view.append(status)
    const container = link.closest('.paragraph') || link.closest('p') || link
    container.before(view)
    try {
      const viewer = await import(bundle.href)
      await viewer.show(view, link.href)
    } catch (error) {
      status.textContent = 'Interactive view unavailable. Use the scene download below.'
      view.replaceChildren(status)
    }
  }
})()
