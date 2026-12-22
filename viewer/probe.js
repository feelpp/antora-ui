// SPDX-License-Identifier: MPL-2.0
/* global Option, requestAnimationFrame, cancelAnimationFrame */
import { maximumLocation, traces } from './coupled.js'

const number = (v) => String(Number(v.toPrecision(6)))
const reading = ({ label, value, unit }) => label + ' ' + number(value) + (unit ? ' ' + unit : '')

function contains (renderer, x, y) {
  const [x0, y0, x1, y1] = renderer.getViewport()
  return x0 <= x && x <= x1 && y0 <= y && y <= y1
}

// The scene uses one camera, but each viewport has its own display transform.
// The cursor is an overlay and never enters the bounds, picking or color maps.
export function probe (canvas, controls, data, panes, api, cleanup) {
  const { fields, points, coupling } = data
  const box = document.createElement('div')
  box.className = 'sim-probe'
  box.innerHTML = '<div class="sim-locations"><strong>Probe</strong></div>' +
    '<div class="sim-position"></div><label>Element <select></select></label>' +
    '<div class="sim-local" role="status"></div><div class="sim-integrals"></div>'
  controls.after(box)
  const locations = box.firstChild
  const select = box.querySelector('select')
  select.setAttribute('aria-label', 'Element')
  const position = box.querySelector('.sim-position')
  const local = box.querySelector('.sim-local')
  const totals = box.querySelector('.sim-integrals')
  const markers = panes.map(() => {
    const marker = document.createElement('span')
    marker.className = 'sim-probe-mark'
    marker.hidden = true
    canvas.append(marker)
    return marker
  })
  let location
  let hits
  let frame
  function redraw () {
    const [w, h] = api.getSize()
    panes.forEach(({ renderer }, i) => {
      const marker = markers[i]
      marker.hidden = true
      if (!location || !w || !h) return
      const [x, y] = api.worldToDisplay(...location, points[2], renderer)
      if (!contains(renderer, x / w, y / h)) return
      marker.style.left = 100 * x / w + '%'
      marker.style.top = 100 * (1 - y / h) + '%'
      marker.hidden = false
    })
  }
  function schedule () {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(redraw)
  }
  const camera = panes[0].renderer.getActiveCamera()
  const subscription = camera.onModified(schedule)
  const resize = api.onModified(schedule)
  select.onchange = () => {
    const { readings, region } = hits[select.selectedIndex]
    local.textContent = readings.map(reading).join(' · ')
    totals.textContent = region.measurements.length
      ? region.name + ' · ' + region.measurements.map(reading).join(' · ')
      : ''
  }
  function move (xy, source) {
    hits = traces(data, xy)
    location = hits.length ? xy : null
    schedule()
    position.textContent = source + ' · (' + xy.map(number).join(', ') + ') ' + coupling.unit
    select.replaceChildren()
    select.parentElement.hidden = !location
    if (!location) {
      local.textContent = 'Outside the mesh. Choose a point inside the surface.'
      totals.textContent = ''
      return
    }
    for (const { region, cell } of hits) select.add(new Option(region.name + ' · ' + cell))
    select.disabled = hits.length === 1
    select.onchange()
  }
  for (const field of fields) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Max ' + field.name
    button.onclick = () => move(maximumLocation(data, field), button.textContent)
    locations.append(button)
  }
  let down
  function start (e) {
    down = e.isPrimary && e.button === 0 ? e : null
  }
  function pick (e) {
    const origin = down
    down = null
    if (!origin || origin.pointerId !== e.pointerId || Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) > 5) return
    const rect = canvas.getBoundingClientRect()
    const [w, h] = api.getSize()
    const x = (e.clientX - rect.left) / rect.width
    const y = (rect.bottom - e.clientY) / rect.height
    const pane = panes.find((p) => contains(p.renderer, x, y))
    if (!pane) return
    const a = api.displayToWorld(w * x, h * y, 0, pane.renderer)
    const b = api.displayToWorld(w * x, h * y, 1, pane.renderer)
    if (Math.abs(b[2] - a[2]) < 1e-12) return
    const t = (points[2] - a[2]) / (b[2] - a[2])
    move([0, 1].map((k) => a[k] + t * (b[k] - a[k])), 'Selected point')
  }
  canvas.addEventListener('pointerdown', start, true)
  canvas.addEventListener('pointerup', pick, true)
  coupling.move = move
  cleanup.push(() => {
    subscription.unsubscribe()
    resize.unsubscribe()
    cancelAnimationFrame(frame)
    canvas.removeEventListener('pointerdown', start, true)
    canvas.removeEventListener('pointerup', pick, true)
    delete coupling.move
  })
  locations.querySelector('button').click()
}
