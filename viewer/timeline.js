// SPDX-License-Identifier: MPL-2.0
/* global ResizeObserver, Option, requestAnimationFrame, cancelAnimationFrame, performance */

// Use one saved frame index for the mesh, the probe readout and both plots.
export function timeline (parent, series, drawFrame) {
  const { dt, frames, probes, measured, reference, cut, points, range, unit } = series
  const last = frames - 1
  const time = (i) => Number((i * dt).toPrecision(12))
  const end = time(last)
  const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 })
  const box = document.createElement('div')
  box.className = 'sim-series'
  box.innerHTML = `
    <div class="sim-playback">
      <button type="button">Play</button>
      <input type="range" min="0" step="1" aria-label="Saved time">
      <output></output>
    </div>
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
  const slider = box.querySelector('input')
  slider.max = last
  const select = box.querySelector('select')
  for (const height of probes) select.add(new Option(height + ' m'))
  const play = box.querySelector('button')
  const output = box.querySelector('output')
  const sample = box.querySelector('.sim-measured')
  const exact = box.querySelector('.sim-reference')
  let frame = 0
  let animation
  const ys = cut.map((i) => points[3 * i + 1])
  const cutLabel = 'Vertical cut at x = ' + number.format(points[3 * cut[0]]) + ' m'
  profile.previousSibling.textContent = cutLabel
  const colors = ['#006878', '#b74916']
  // During playback only the position on the history changes.
  const traces = document.createElement('canvas')
  let plottedProbe

  function chart (canvas, xMax, min, max) {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
    const ctx = canvas.getContext('2d')
    ctx.scale(ratio, ratio)
    const x = (n) => 32 + (w - 44) * n / xMax
    const y = (v) => 12 + (h - 34) * (max - v) / (max - min)
    ctx.font = '12px system-ui'
    ctx.fillStyle = '#354f65'
    ctx.textAlign = 'right'
    for (const value of [min, 0, max]) {
      ctx.fillText(number.format(value), 29, y(value) + 4)
      ctx.fillStyle = '#d7e1e9'
      ctx.fillRect(x(0), y(value), w - 44, 1)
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
      ctx.setLineDash(style ? [4, 4] : [])
      ctx.stroke()
    }
    return { x, y, ctx, line }
  }

  function plots (values, probe) {
    if (!profile.clientWidth || !history.clientWidth) return
    const p = chart(profile, ys[ys.length - 1], ...range)
    p.line(cut.length, (j) => ys[j], (j) => values[cut[j]])
    p.ctx.fillText('y (m)', p.x(ys[ys.length - 1] / 2) - 12, profile.clientHeight - 4)
    const at = (i) => i * probes.length + probe
    const h = chart(history, end, ...range)
    if (plottedProbe !== probe || traces.width !== history.width || traces.height !== history.height) {
      h.line(frames, (j) => j * dt, (j) => measured[at(j)])
      h.line(frames, (j) => j * dt, (j) => reference[at(j)], 1)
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

  function show (i) {
    frame = Math.max(0, Math.min(last, i))
    const values = series.frame(frame)
    const probe = select.selectedIndex
    const k = frame * probes.length + probe
    const label = time(frame) + ' s'
    slider.value = frame
    slider.setAttribute('aria-valuetext', label)
    output.textContent = label + ' · ' + (frame + 1) + ' / ' + frames
    sample.textContent = 'Computed ' + number.format(measured[k]) + ' ' + unit
    exact.textContent = 'Reference ' + number.format(reference[k]) + ' ' + unit
    profile.setAttribute('aria-label', cutLabel + ' at ' + label + ', ' + sample.textContent)
    history.setAttribute('aria-label', 'Velocity at ' + probes[probe] + ' m over ' + end + ' s, ' + label +
      ', ' + sample.textContent + ', ' + exact.textContent)
    plots(values, probe)
    drawFrame(values)
  }
  function stop () {
    cancelAnimationFrame(animation)
    animation = null
    play.textContent = 'Play'
  }
  play.onclick = () => {
    if (animation != null) return stop()
    if (frame === last) show(0)
    const start = performance.now()
    const first = frame
    play.textContent = 'Pause'
    function tick (now) {
      const next = first + Math.floor(Math.max(0, now - start) / (dt * 1000))
      if (next !== frame) show(next)
      if (frame === last) stop()
      else animation = requestAnimationFrame(tick)
    }
    animation = requestAnimationFrame(tick)
  }
  slider.oninput = () => {
    stop()
    show(slider.valueAsNumber)
  }
  select.onchange = () => show(frame)
  history.onclick = (event) => {
    stop()
    show(Math.round((event.offsetX - 32) / (history.clientWidth - 44) * last))
  }
  profile.onclick = (event) => {
    const y = (event.offsetX - 32) * ys[ys.length - 1] / (profile.clientWidth - 44)
    select.selectedIndex = probes.reduce((a, v, i) => Math.abs(v - y) < Math.abs(probes[a] - y) ? i : a, 0)
    show(frame)
  }
  const observer = new ResizeObserver(() => plots(series.frame(frame), select.selectedIndex))
  observer.observe(profile)
  observer.observe(history)
  // Start at a saved nonzero phase rather than displaying a uniform field at rest.
  show(Math.max(1, Math.round(0.25 / dt)))
  return () => {
    stop()
    observer.disconnect()
  }
}
