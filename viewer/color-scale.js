// SPDX-License-Identifier: MPL-2.0
/* global Option */

// Use the physical x interval of the preset, independent of screen size and pan.
export function regionRange (values, points, [left, right]) {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < values.length; i++) {
    if (points[3 * i] < left || points[3 * i] > right) continue
    min = Math.min(min, values[i])
    max = Math.max(max, values[i])
  }
  return min < max ? [min, max] : null
}

// The ramp is linear in color coordinates. Its labels invert that same transform.
export function colorScale ([low, high], mode) {
  const size = Math.max(Math.abs(low), Math.abs(high))
  const knee = Math.max(Number.MIN_VALUE, size / 100)
  const log = mode === 'log' && low > 0
  const signed = mode === 'symlog' || (mode === 'log' && !log)
  const linear = (x) => x
  const forward = log ? Math.log : signed ? (x) => Math.sign(x) * Math.log1p(Math.abs(x) / knee) : linear
  const inverse = log ? Math.exp : signed ? (x) => Math.sign(x) * Math.expm1(Math.abs(x)) * knee : linear
  if (low === high) return { position: () => 0.5, ticks: [low], signed }
  const start = forward(low)
  const end = forward(high)
  const span = end - start
  // Nearly equal bounds can map to the same floating-point logarithm.
  if (!span) return colorScale([low, high], 'linear')
  const position = (x) => x <= low ? 0 : x >= high ? 1 : (forward(x) - start) / span
  return { position, ticks: [low, inverse(start + span / 2), high], signed, knee }
}

function label (value, digits = 3) {
  if (value !== 0 && (Math.abs(value) < 1e-4 || Math.abs(value) >= 1e6)) return value.toExponential(digits - 1)
  return String(Number(value.toPrecision(digits)))
}

function select (parent, title, field, choices) {
  const text = document.createElement('label')
  text.textContent = title
  const input = document.createElement('select')
  input.setAttribute('aria-label', field ? field.name + ' ' + title.toLowerCase() : title)
  for (const [value, name] of choices) input.add(new Option(name, value))
  text.append(input)
  parent.append(text)
  return input
}

// One control per legend. Only explicit limits are reused across meshes.
export function scaleControls (legend, { focus, series, pairedField }, refresh) {
  const row = document.createElement('div')
  row.className = 'sim-color-controls'
  const scale = select(row, 'Scale', pairedField, [
    ['linear', 'Linear'], ['log', 'Log'], ['symlog', 'Sym log'],
  ])
  const log = scale.querySelector('[value=log]')
  const options = [['full', series ? 'Full run' : 'Full field']]
  if (focus) options.unshift(['region', 'Near step'])
  if (series) options.push(['frame', 'Each frame'])
  options.push(['custom', 'Custom'])
  const range = select(row, 'Range', pairedField, options)
  const form = document.createElement('form')
  form.className = 'sim-limits'
  form.hidden = true
  form.innerHTML = `
    <label>Min<input type="number" step="any" required></label>
    <label>Max<input type="number" step="any" required></label>
    <button type="submit">Apply</button>`
  const [min, max] = form.querySelectorAll('input')
  if (pairedField) form.setAttribute('aria-label', pairedField.name + ' limits')
  const note = document.createElement('div')
  note.className = 'sim-scale-note'
  const ticks = legend.querySelector('.sim-ticks')
  const ramp = legend.querySelector('.sim-ramp')
  legend.insertBefore(row, ramp)
  legend.insertBefore(form, ramp)
  legend.append(note)
  let settings
  let bounds

  function edit (limits) {
    min.value = limits[0]
    max.value = limits[1]
    max.setCustomValidity('')
  }
  form.oninput = () => max.setCustomValidity('')
  form.onsubmit = (event) => {
    event.preventDefault()
    const limits = [min.valueAsNumber, max.valueAsNumber]
    if (!(limits[0] < limits[1]) || !Number.isFinite(limits[1] - limits[0])) {
      max.setCustomValidity('Enter a maximum greater than the minimum.')
      max.reportValidity()
      return
    }
    settings.limits = limits
    refresh()
  }
  scale.onchange = () => {
    settings.scale = scale.value
    refresh()
  }
  function setRange (value) {
    range.value = settings.range = value
    if (value === 'custom') {
      if (!settings.limits) settings.limits = bounds
      edit(settings.limits)
    }
    form.hidden = value !== 'custom'
  }
  range.onchange = () => {
    setRange(range.value)
    refresh()
  }

  function bind (preferences, region, zoomed) {
    settings = preferences
    if (focus) range.querySelector('[value=region]').disabled = !region
    range.value = settings.range || (region && zoomed ? 'region' : 'full')
    if ((!region || !zoomed) && range.value === 'region') range.value = 'full'
    form.hidden = range.value !== 'custom'
    if (!form.hidden) edit(settings.limits)
  }

  function update (full, region, frame) {
    bounds = { full, region, frame, custom: settings.limits }[range.value]
    const mode = settings.scale || 'linear'
    const { ticks: marks, position, signed, knee } = colorScale(bounds, mode)
    scale.value = signed ? 'symlog' : mode
    log.disabled = bounds[0] <= 0
    log.textContent = log.disabled ? 'Log (min > 0)' : 'Log'
    const info = []
    if (range.value === 'region') info.push(focus.map((v) => label(v)).join(' ≤ x/S ≤ '))
    if (mode === 'log' && signed) info.push('Log needs a positive minimum')
    if (signed && knee) info.push('Nearly linear around zero (±' + label(knee) + ')')
    if (range.value !== 'frame' && (bounds[0] > full[0] || bounds[1] < full[1])) {
      info.push('Values outside the range use the end colors')
    }
    note.textContent = info.join(' · ')
    const constant = marks.length === 1
    ramp.classList.toggle('sim-constant', constant)
    ticks.replaceChildren()
    let digits = 3
    while (digits < 8 && new Set(marks.map((v) => label(v, digits))).size < marks.length) digits++
    for (const value of marks) {
      const tick = document.createElement('span')
      tick.textContent = label(value, digits)
      tick.title = String(value)
      ticks.append(tick)
    }
    return position
  }
  return { bind, update, range, setRange }
}
