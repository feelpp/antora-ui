// SPDX-License-Identifier: MPL-2.0
/* global ResizeObserver, Option */
import { matchSamples, sample } from './comparison.js'
import { playback } from './playback.js'
import { chart } from './timeline.js'

const pretty = (value) => Number(value.toPrecision(5))
const strokes = ['━', '┅', '┈', '┅']

// A single time or position cursor drives the readouts, graph and all scenes.
// Reference profiles have their own sampling coordinates.
export function measurements (parent, runs, updates, cleanup, cursor) {
  const profile = runs[0].profiles
  const tracks = runs.map((r) => r.track)
  const timed = !profile && tracks[0].rows.length > 1
  const indices = profile ? null : matchSamples(tracks.map((t) => t.rows.map((r) => r[0])))
  if (timed && indices.length < 2) throw new Error('No common interval')
  const box = document.createElement('div')
  box.className = 'sim-series'
  box.innerHTML = '<div class="sim-readings"><label>Plot <select></select></label></div>' +
    '<div class="sim-charts"><div><canvas height="160"></canvas></div></div><div class="sim-values"></div>'
  parent.append(box)
  const select = box.querySelector('select')
  const canvas = box.querySelector('canvas')
  const values = box.querySelector('.sim-values')
  const metrics = profile ? profile.map((p) => p.name) : tracks[0].metrics.map((m) => m[1])
  metrics.forEach((name) => select.add(new Option(name)))
  select.disabled = metrics.length === 1
  select.parentElement.hidden = canvas.parentElement.hidden = !profile && !timed
  const slider = document.createElement('input')
  slider.type = 'range'
  slider.min = 0
  slider.max = 1
  slider.step = 0.001
  slider.value = runs[0].probe ?? 0.5
  slider.setAttribute('aria-label', 'Probe position')
  if (profile) box.querySelector('.sim-readings').append(slider)
  let frame = 0
  let curves, markers, xmin, xmax, min, max, player, positionAt
  function selectMetric () {
    const k = select.selectedIndex
    const label = metrics[k]
    canvas.setAttribute('aria-label', profile ? label : label + ' over time')
    curves = runs.map((run, j) => {
      if (profile) return run.profiles[k].curve
      const col = run.track.metrics[k][0]
      return indices.map((ii) => {
        const row = run.track.rows[ii[j]]
        return [row[0], row[col]]
      })
    })
    markers = profile ? profile[k].markers : []
    if (profile && profile[k].exact) curves.push(profile[k].exact)
    const ref = !profile && tracks[0].metrics[k][2]
    if (ref) curves.push(indices.map(([i]) => [tracks[0].rows[i][0], tracks[0].rows[i][ref]]))
    xmin = curves[0][0][0]
    xmax = curves[0].at(-1)[0]
    min = Infinity
    max = -Infinity
    for (const line of [...curves, ...markers.map((m) => m.points)]) {
      for (const [, v] of line) {
        min = Math.min(min, v)
        max = Math.max(max, v)
      }
    }
    if (min === max) { min -= 1; max += 1 }
    draw()
  }
  function draw () {
    const position = profile ? slider.valueAsNumber : curves[0][frame][0]
    const notes = []
    const k = select.selectedIndex
    if (profile) {
      slider.setAttribute('aria-valuetext', String(position))
      notes.push('Position ' + position)
      const { axis, at } = profile[k]
      if (at !== undefined) {
        for (const run of runs) {
          if (run.coupling?.move) run.coupling.move(axis === 'x' ? [position, at] : [at, position], 'Profile')
        }
      }
    }
    for (const [j, run] of runs.entries()) {
      const row = !profile && run.track.rows[indices[frame][j]]
      const metrics = profile
        ? (profile[k].axis ? profile[k].name + ' = ' : k ? 'v = ' : 'u = ') + pretty(sample(curves[j], position))
        : run.track.metrics.filter(([col], n) => n === k || run.track.metrics.length <= 2 || n === 0)
          .map(([c, label]) => label + ' ' + pretty(row[c])).join(' · ')
      notes.push(strokes[j] + ' ' + run.title + ' · ' + metrics)
    }
    if (curves.length > runs.length) {
      const exact = curves.at(-1)
      notes.push('┅ Exact ' + pretty(profile ? sample(exact, position) : exact[frame][1]))
    }
    for (const [j, group] of markers.entries()) {
      const error = Math.max(...group.points.map((r) => Math.abs(r[3])))
      notes.push((j ? '▲ ' : '● ') + group.name + ' · max |Δ| ' + pretty(error))
    }
    values.textContent = notes.join('\n')
    if (!profile && !timed) return
    const { ctx, x, y, line, valueAt } = chart(canvas, xmax, min, max, 52)
    positionAt = valueAt
    for (const [j, points] of curves.entries()) {
      line(points.length, (i) => points[i][0], (i) => points[i][1], j)
    }
    for (const [j, group] of markers.entries()) {
      ctx.fillStyle = j ? '#754c99' : '#b74916'
      for (const [s, v] of group.points) {
        const a = x(s)
        const b = y(v)
        ctx.beginPath()
        if (j) {
          ctx.moveTo(a, b - 5)
          ctx.lineTo(a - 4, b + 3)
          ctx.lineTo(a + 4, b + 3)
        } else ctx.arc(a, b, 3.5, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
    ctx.fillStyle = '#584157'
    ctx.fillRect(x(position) - 1, 8, 2, canvas.clientHeight - 27)
    ctx.textAlign = 'center'
    ctx.fillText(profile ? (profile[k].axis || (k ? 'x' : 'y')) : 't' + (tracks[0].unit ? ' (' + tracks[0].unit + ')' : ''),
      x(xmax / 2), canvas.clientHeight - 4)
  }
  select.onchange = selectMetric
  slider.oninput = draw
  selectMetric()
  if (timed) {
    if (tracks[0].snapshot) {
      const note = document.createElement('p')
      note.textContent = 'Only the measurements change. Field fixed at t = ' + runs[0].time + ' s.'
      parent.insertBefore(note, box)
    }
    const same = indices.findIndex(([i]) => tracks[0].rows[i][0] === cursor.time)
    const initial = same >= 0 ? same : indices.findIndex(([i]) => i >= tracks[0].initial)
    player = playback(box, {
      frames: indices.length,
      history: true,
      interval: 0.1,
      initial: initial < 0 ? indices.length - 1 : initial,
      snapshot: tracks[0].snapshot,
      time: (i) => curves[0][i][0],
      unit: tracks[0].unit,
    }, (i) => {
      cursor.time = curves[0][i][0]
      frame = i
      // Paired views must compare the same sample, including their colour limits.
      if (runs.length === 2 && runs.every((r) => r.sections || r.fields[0].id === 'scalar')) {
        const limits = [Infinity, -Infinity]
        runs.forEach((r, j) => {
          for (const v of r.track.frame(indices[i][j], 0)) {
            limits[0] = Math.min(limits[0], v)
            limits[1] = Math.max(limits[1], v)
          }
          r.fields[0].frameRange = limits
        })
      }
      updates.forEach((update, j) => update(indices[i][j]))
      draw()
    })
    cleanup.push(() => player.dispose())
  }
  canvas.onclick = (event) => {
    if (!positionAt) return
    const pos = Math.min(xmax, Math.max(xmin, positionAt(event.offsetX)))
    if (profile) {
      slider.value = pos
      draw()
    } else {
      const distance = (i) => Math.abs(curves[0][i][0] - pos)
      player.seek(indices.reduce((best, _, i) => distance(i) < distance(best) ? i : best, 0))
    }
  }
  const observer = new ResizeObserver(draw)
  observer.observe(canvas)
  cleanup.push(() => observer.disconnect())
}
