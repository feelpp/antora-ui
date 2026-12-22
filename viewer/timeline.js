// SPDX-License-Identifier: MPL-2.0
/* global ResizeObserver, Option, Blob */
import { playback } from './playback.js'

const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 })
const colors = ['#006878', '#b74916', '#754c99', '#2f7632']
export function chart (canvas, xMax, min, max, pad = 32) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  const ctx = canvas.getContext('2d')
  ctx.scale(ratio, ratio)
  ctx.font = '12px system-ui'
  const ticks = min < 0 && max > 0 ? [min, 0, max] : [min, max]
  const precision = pad === 32 ? 5 : 3
  const formatLabels = (digits) => ticks.map((value) => {
    const rounded = Number(value.toPrecision(digits))
    const label = pad === 32 && digits === precision ? number.format(value) : String(rounded)
    if (ctx.measureText(label).width <= pad - 6) return label
    const scientific = rounded.toExponential()
    return ctx.measureText(scientific).width < ctx.measureText(label).width ? scientific : label
  })
  let labels = formatLabels(precision)
  // Nearby endpoints need distinct labels even when the ordinary precision is insufficient.
  for (let digits = precision + 1; new Set(labels).size < ticks.length && digits <= 17; ++digits) {
    labels = formatLabels(digits)
  }
  const left = Math.min(Math.max(0, w - 24),
    Math.max(pad, ...labels.map((label) => Math.ceil(ctx.measureText(label).width) + 6)))
  const plotWidth = Math.max(1, w - left - 12)
  const x = (n) => left + plotWidth * n / xMax
  const valueAt = (offset) => xMax * (offset - left) / plotWidth
  const y = (v) => 12 + (h - 34) * (max - v) / (max - min)
  ctx.fillStyle = '#354f65'
  ctx.textAlign = 'right'
  for (const [i, value] of ticks.entries()) {
    // Keep the zero grid line but avoid painting its label over a nearby endpoint.
    const overlaps = ticks.length === 3 && i === 1 &&
      Math.min(Math.abs(y(value) - y(min)), Math.abs(y(value) - y(max))) < 14
    if (!overlaps) ctx.fillText(labels[i], left - 3, y(value) + 4, Math.max(1, left - 6))
    ctx.fillStyle = '#d7e1e9'
    ctx.fillRect(x(0), y(value), plotWidth, 1)
    ctx.fillStyle = '#354f65'
  }
  ctx.fillText(String(xMax), x(xMax), h - 4)
  ctx.textAlign = 'left'
  ctx.fillText('0', x(0), h - 4)
  function line (n, coord, value, style = 0) {
    ctx.beginPath()
    for (let i = 0; i < n; ++i) ctx.lineTo(x(coord(i)), y(value(i)))
    ctx.strokeStyle = colors[style]
    ctx.lineWidth = 1.6
    ctx.setLineDash([[], [4, 4], [2, 3], [7, 3, 2, 3]][style])
    ctx.stroke()
  }
  return { x, y, ctx, line, valueAt }
}

// Use one saved frame index for the mesh, the probe readout and both plots.
export function timeline (parent, series, drawFrame) {
  const { time, frames, probes, measured, reference, cut, points, range, unit } = series
  const last = frames - 1
  const end = time(last)
  const box = document.createElement('div')
  box.className = 'sim-series'
  box.innerHTML = `
    <div class="sim-readings">
      <label>Probe height <select></select></label>
      <span class="sim-measured"></span>
      <span class="sim-reference"></span>
    </div>
    <div class="sim-charts">
      <div>Vertical cut <canvas role="img"></canvas></div>
      <div>Probe history (s)<canvas role="img"></canvas></div>
    </div>`
  parent.append(box)
  const [profile, history] = box.querySelectorAll('canvas')
  const select = box.querySelector('select')
  for (const height of probes) select.add(new Option(height + ' m'))
  const sample = box.querySelector('.sim-measured')
  const exact = box.querySelector('.sim-reference')
  let frame = 0
  const ys = cut.map((i) => points[3 * i + 1])
  const cutLabel = 'Vertical cut at x = ' + number.format(points[3 * cut[0]]) + ' m'
  profile.previousSibling.textContent = cutLabel
  // During playback only the position on the history changes.
  const traces = document.createElement('canvas')
  let plottedProbe
  let profilePosition, historyPosition

  function plots (values, probe) {
    if (!profile.clientWidth || !history.clientWidth) return
    const p = chart(profile, ys[ys.length - 1], ...range)
    profilePosition = p.valueAt
    p.line(cut.length, (j) => ys[j], (j) => values[cut[j]])
    p.ctx.fillText('y (m)', p.x(ys[ys.length - 1] / 2) - 12, profile.clientHeight - 4)
    const at = (i) => i * probes.length + probe
    const h = chart(history, end, ...range)
    historyPosition = h.valueAt
    if (plottedProbe !== probe || traces.width !== history.width || traces.height !== history.height) {
      h.line(frames, time, (j) => measured[at(j)])
      h.line(frames, time, (j) => reference[at(j)], 1)
      traces.width = history.width
      traces.height = history.height
      traces.getContext('2d').drawImage(history, 0, 0)
      plottedProbe = probe
    } else {
      h.ctx.drawImage(traces, 0, 0, history.clientWidth, history.clientHeight)
    }
    h.ctx.fillRect(h.x(time(frame)), 8, 1, history.clientHeight - 25)
    for (const [graph, position] of [[p, probes[probe]], [h, time(frame)]]) {
      graph.ctx.fillStyle = colors[0]
      graph.ctx.beginPath()
      graph.ctx.arc(graph.x(position), graph.y(measured[at(frame)]), 4, 0, 2 * Math.PI)
      graph.ctx.fill()
    }
  }

  function update (i, label) {
    frame = i
    const values = series.frame(frame)
    const probe = select.selectedIndex
    const k = frame * probes.length + probe
    sample.textContent = 'Computed ' + number.format(measured[k]) + ' ' + unit
    exact.textContent = 'Reference ' + number.format(reference[k]) + ' ' + unit
    profile.setAttribute('aria-label', cutLabel + ' at ' + label + ', ' + sample.textContent)
    history.setAttribute('aria-label', 'Velocity at ' + probes[probe] + ' m over ' + end + ' s, ' + label +
      ', ' + sample.textContent + ', ' + exact.textContent)
    plots(values, probe)
    drawFrame(values)
  }
  const clock = playback(box, series, update)
  select.onchange = () => clock.seek(frame)
  history.onclick = (event) => {
    if (historyPosition) clock.seek(Math.round(historyPosition(event.offsetX) / end * last))
  }
  profile.onclick = (event) => {
    if (!profilePosition) return
    const y = profilePosition(event.offsetX)
    select.selectedIndex = probes.reduce((a, v, i) => Math.abs(v - y) < Math.abs(probes[a] - y) ? i : a, 0)
    clock.seek(frame)
  }
  const observer = new ResizeObserver(() => plots(series.frame(frame), select.selectedIndex))
  observer.observe(profile)
  observer.observe(history)
  return () => {
    clock.dispose()
    observer.disconnect()
  }
}

export function phaseTimeline (parent, series, drawFrame) {
  const { history, time, columns } = series
  const box = document.createElement('div')
  box.className = 'sim-series'
  box.innerHTML = `
    <div class="sim-quantities">
      <div>Mass <strong></strong></div>
      <div>Change in mass <strong></strong></div>
      <div>Free energy <strong></strong></div>
      <a download="history.csv">History (CSV)</a>
    </div>
    <div class="sim-charts">
      <div>Mass change from t = 0<canvas role="img"></canvas></div>
      <div>Free energy<canvas role="img"></canvas></div>
    </div>
    <div class="sim-readings"><span>Total</span><span class="sim-reference"></span>
      <span class="sim-gradient"></span></div>
    <div class="sim-help">Select a model time on either plot. Measurements cover the full domain.</div>`
  parent.append(box)
  const [mass, change, energy] = box.querySelectorAll('strong')
  const [drift, total] = box.querySelectorAll('canvas')
  const bulk = box.querySelector('.sim-reference')
  const gradient = box.querySelector('.sim-gradient')
  const end = time(history.length - 1)
  const delta = (i) => history[i][1] - history[0][1]
  const extent = history.reduce((max, row, i) => Math.max(max, Math.abs(delta(i))), 0)
  const peak = history.reduce((max, row) => Math.max(max, row[2], row[3], row[4]), 0)
  const pad = 61
  const positions = new Map()
  let index
  function plot (canvas, min, max, curves) {
    if (canvas.clientWidth <= pad + 12) return
    const graph = chart(canvas, end, min, max, pad)
    positions.set(canvas, graph.valueAt)
    curves.forEach((value, j) => graph.line(history.length, time, value, j))
    const x = graph.x(time(index))
    graph.ctx.fillRect(x, 8, 1, canvas.clientHeight - 25)
    graph.ctx.fillStyle = colors[0]
    graph.ctx.beginPath()
    graph.ctx.arc(x, graph.y(curves[0](index)), 4, 0, 2 * Math.PI)
    graph.ctx.fill()
  }
  function refresh () {
    const limit = extent || 1
    plot(drift, -limit, limit, [delta])
    plot(total, 0, peak || 1, [4, 2, 3].map((j) => (i) => history[i][j]))
  }
  const clock = playback(box, series, (i, label) => {
    index = i
    const row = history[i]
    mass.textContent = String(Number(row[1].toPrecision(10)))
    change.textContent = delta(i).toExponential(3)
    energy.textContent = number.format(row[4])
    bulk.textContent = 'Bulk ' + number.format(row[2])
    gradient.textContent = 'Gradient ' + number.format(row[3])
    drift.setAttribute('aria-label', 'Mass change at ' + label + ' is ' + change.textContent)
    total.setAttribute('aria-label', 'Free energy at ' + label + ' is ' + energy.textContent)
    refresh()
    drawFrame(i)
  })
  const observer = new ResizeObserver(refresh)
  for (const canvas of [drift, total]) {
    observer.observe(canvas)
    canvas.onclick = (event) => {
      const position = positions.get(canvas)
      if (!position) return
      const t = position(event.offsetX)
      const distance = (i) => Math.abs(time(i) - t)
      clock.seek(history.reduce((best, row, i) => distance(i) < distance(best) ? i : best, 0))
    }
  }
  const csv = [columns, ...history].map((row) => row.join(',')).join('\n') + '\n'
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  box.querySelector('a').href = url
  return () => {
    URL.revokeObjectURL(url)
    observer.disconnect()
    clock.dispose()
  }
}
