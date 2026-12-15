;(function () {
  'use strict'
  /* global IntersectionObserver */
  const links = document.querySelectorAll('a.vtk-scene[href]')
  if (!links.length || !window.IntersectionObserver) return
  const bundle = new URL('vtk-scene.js', document.getElementById('site-script').src)
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      load(entry.target)
    }
  }, { rootMargin: '100px 0px' })

  // Only enhance dedicated scene links. A plain link still works without WebGL.
  for (const link of links) observer.observe(link)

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
