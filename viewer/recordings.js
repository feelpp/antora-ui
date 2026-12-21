// SPDX-License-Identifier: MPL-2.0
// Normalise archived samples before creating WebGL resources. Each adapter
// owns the layout of its arrays, not the playback or presentation controls.
import { horizontalSections } from './sections.js'
import { array, check, count, mesh, triangles } from './arrays.js'

function history (rows, length, columns) {
  check(count(length) && length <= 10000 && Array.isArray(rows) && rows.length === length)
  rows.forEach((row, i) => {
    check(Array.isArray(row) && row.length === columns && row.every(Number.isFinite))
    check(!i || row[0] > rows[i - 1][0])
  })
}

function extent (values) {
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  return lo === hi ? [lo - 1, hi + 1] : [lo, hi]
}

function recording (run, geometry, fields, rows, frame, metrics, extra) {
  const frames = rows.length
  check(!('states' in run) || frames === run.states)
  const initial = run.initial ?? frames - 1
  check(Number.isInteger(initial) && initial >= 0 && initial < frames)
  return {
    ...geometry,
    ...extra,
    title: run.title,
    fields: fields.map((f, j) => ({ ...f, values: frame(initial, j) })),
    track: { rows, frame, metrics, initial, unit: run.timeUnit || '' },
  }
}

export function pairedFields (files, meta, run) {
  const { nodes, triangles: size, times, means, frames } = meta
  check(count(nodes) && count(size) && count(frames) && Array.isArray(times) && times.length === frames)
  check(Array.isArray(means) && means.length === frames)
  const rows = means.map((row, i) => [times[i], ...row])
  history(rows, frames, 3)
  const ids = array(files['triangles.u32'], size * 3, Uint32Array)
  const geometry = mesh(files['xyz.f32'], triangles(ids), nodes)
  const data = array(files['fields.f32'], nodes * frames * 2)
  const fields = run.components.map(({ name, range }, i) => {
    check(typeof name === 'string' && Array.isArray(range) && range.length === 2 &&
      range.every(Number.isFinite) && range[0] < range[1])
    return { id: 'component-' + i, name, range }
  })
  check(fields.length === 2)
  const frame = (i, j) => data.subarray(nodes * (2 * i + j), nodes * (2 * i + j + 1))
  return recording(run, geometry, fields, rows, frame, fields.map((f, j) => [j + 1, 'Mean ' + f.name]), { paired: true })
}

export function tracer (files, meta, run) {
  const { dimension, nodes, cells, history: rows, columns } = meta
  check(count(nodes) && count(cells) && (dimension === 2 || dimension === 3) && dimension === run.dim)
  check(columns.join() === 'time,mass,retained_pct,l2,outflux,minimum,maximum')
  history(rows, rows.length, columns.length)
  const points = array(files['xyz.f32'], 3 * nodes)
  const ids = array(files['cells.u32'], cells * (dimension + 1), Uint32Array)
  const values = array(files['fields.f32'], nodes * rows.length)
  check(ids.every((v) => v < nodes) && points.every((v) => Math.abs(v) <= 1))
  const frame = (i) => values.subarray(i * nodes, (i + 1) * nodes)
  let sections
  if (dimension === 3) {
    // Layer extraction uses unit coordinates. Retain the physical z values.
    const grid = horizontalSections(points.map((v) => (v + 1) / 2), ids)
    sections = { ...grid, levels: grid.levels.map((v) => 2 * v - 1) }
  }
  const geometry = { points, sections, cells: sections ? sections.cells(sections.levels.length - 1, true) : triangles(ids) }
  const fields = [{ id: 'scalar', name: 'Concentration', range: extent(values) }]
  return recording(run, geometry, fields, rows, frame, [
    [2, 'Mass retained (%)'], [5, 'Minimum'], [6, 'Maximum'], [3, 'L² norm'], [4, 'Outward flux'], [1, 'Mass'],
  ])
}

export function localLinear (files, meta, run) {
  const { nodes, cells, dimension, history: rows, columns, corner_error: radius } = meta
  check(dimension === 2 && count(cells) && count(nodes) && Number.isFinite(radius) && radius > 0)
  check(columns.join() === 'time,mass,mass_drift_pct,peak,peak_x,peak_y,peak_distance,l2_error,minimum,exact_x,exact_y,norm')
  history(rows, rows.length, columns.length)
  const xy = array(files['xy.f32'], nodes * 2)
  const ids = array(files['cells.u32'], cells * 3, Uint32Array)
  const size = ids.length
  const samples = array(files['fields.f32'], size * rows.length)
  check(ids.every((id) => id < nodes) && size <= 750000 && Number.isFinite(run.gaussian) && run.gaussian > 0)
  // DG P1 has independent traces on either side of an edge. Share no vertices.
  const points = new Float32Array(3 * size)
  ids.forEach((v, k) => {
    points[3 * k] = xy[2 * v]
    points[3 * k + 1] = xy[2 * v + 1]
  })
  const geometry = { points, cells: triangles(ids.map((_, i) => i)) }
  const [lo, hi] = extent(samples)
  const range = [Math.min(0, lo), Math.max(1, hi)]
  const fields = [
    { id: 'dg', name: 'DG', range },
    { id: 'exact', name: 'Exact', range },
    { id: 'error', name: 'DG − exact', range: [-radius, radius] },
  ]
  function frame (i, j) {
    const dg = samples.subarray(i * size, (i + 1) * size)
    if (!j) return dg
    const row = rows[i]
    return dg.map((v, k) => {
      const r2 = (points[k * 3] - row[9]) ** 2 + (points[k * 3 + 1] - row[10]) ** 2
      const exact = Math.exp(-run.gaussian * r2)
      return j === 1 ? exact : v - exact
    })
  }
  // The L² column uses element quadrature. A norm over displayed corners differs.
  return recording(run, geometry, fields, rows, frame, [
    [7, 'L² error'], [2, 'Mass drift (%)'], [1, 'Mass'], [6, 'Peak distance'], [3, 'Peak'], [8, 'Minimum'],
    [4, 'Peak x', 9], [5, 'Peak y', 10], [11, 'L² norm'],
  ], { paired: true, alternate: true })
}

function velocityMagnitude (v) {
  const result = new Float32Array(v.length / 3)
  for (let i = 0; i < result.length; ++i) result[i] = Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2])
  check(result.every(Number.isFinite))
  return result
}

function paths (files, states) {
  return Array.from({ length: states }, (_, i) => {
    const raw = files['lines' + i]
    const counts = files['counts' + i]
    if (!raw.length && !counts.length) return null
    const points = array(raw, raw.length / 4)
    const lengths = array(counts, counts.length / 4, Uint32Array)
    check(lengths.every((n) => n >= 2) && lengths.reduce((a, n) => a + n, 0) * 3 === points.length)
    const cells = new Uint32Array(points.length / 3 + lengths.length)
    let id = 0
    let pos = 0
    for (const n of lengths) {
      cells[pos++] = n
      for (let k = 0; k < n; ++k) cells[pos++] = id++
    }
    return { points, cells }
  })
}

export function tetrahedra (input, size, nodes, prefixed) {
  const ids = array(input, (prefixed ? 5 : 4) * size, Uint32Array)
  check(ids.every((v, i) => prefixed && i % 5 === 0 ? v === 4 : v < nodes))
  return prefixed ? ids.filter((_, i) => i % 5 !== 0) : ids
}

export function sectionFlow (files, meta, run) {
  const { states, trace, section_points: vertices, section_triangles: size, dim, times } = meta
  history(trace, states, 5)
  check(meta.selector === run.selector && meta.Re === run.Re && dim === run.dim && meta.cells === run.cells)
  check(trace.every((row, i) => row[0] === times[i]) && count(vertices) && count(size))
  const geometry = mesh(files.xyz, array(files.polys, size * 4, Uint32Array), vertices)
  const lines = paths(files, states)
  const limits = Array.from({ length: 4 }, () => [Infinity, -Infinity])
  const samples = trace.map((_, i) => {
    const v = array(files['velocity' + i], vertices * 3)
    const p = array(files['pressure' + i], vertices)
    const fields = [velocityMagnitude(v), p,
      v.filter((_, j) => j % 3 === 0), v.filter((_, j) => j % 3 === 1)]
    fields.forEach((values, j) => {
      for (const value of values) {
        limits[j][0] = Math.min(limits[j][0], value)
        limits[j][1] = Math.max(limits[j][1], value)
      }
    })
    return fields
  })
  let volume
  if (dim === 3) {
    check(count(meta.points) && Number.isFinite(meta.max_speed) && meta.max_speed > 0)
    const points = array(files.xyz3d, 3 * meta.points)
    const cells = tetrahedra(files.tets, meta.cells, meta.points, true)
    const speed = trace.map((_, i) => velocityMagnitude(array(files['velocity3d' + i], points.length)))
    volume = { points, cells, max: meta.max_speed, values: (i) => speed[i] }
  }
  const fields = ['Speed', 'Pressure', 'Horizontal velocity', 'Vertical velocity'].map((name, j) =>
    ({ name, id: ['speed', 'pressure', 'u', 'v'][j], range: limits[j] }))
  return recording(run, geometry, fields, trace, (i, j) => samples[i][j],
    [[4, 'Near-lid u'], [1, 'Centre u']], { lines, volume })
}

export function multiPlane (files, meta, run) {
  const { states, trace, planes, speed: max, nodes } = meta
  history(trace, states, 3)
  check(count(nodes) && count(meta.tetrahedra) && meta.Re === run.Re && max > 0 && Number.isFinite(max))
  check(Array.isArray(planes) && planes.length <= 16 && planes.length && planes.every(Number.isFinite))
  const coordinates = array(files.nodes, nodes * 3)
  const tets = tetrahedra(files.tets, meta.tetrahedra, nodes, false)
  const speed = array(files.speed, states * nodes)
  const volume = {
    points: coordinates,
    cells: tets,
    max: extent(speed)[1],
    values: (i) => speed.subarray(i * nodes, (i + 1) * nodes),
  }
  const surfaces = [...planes, ''].map((z) => {
    const points = files['xyz' + z]
    const faces = files['polys' + z]
    const n = points.length / 12
    const geometry = mesh(points, array(faces, faces.length / 4, Uint32Array), n)
    if (z !== '') check(geometry.points.every((v, i) => i % 3 !== 2 || v === z))
    const pressure = array(files['pressure' + z], states * n)
    return { ...geometry, name: z === '' ? 'Outer surface' : 'z = ' + z + ' mm', pressure }
  })
  const length = surfaces.reduce((n, s) => n + s.points.length, 0)
  const points = new Float32Array(length)
  const pressure = new Float32Array(states * length / 3)
  let offset = 0
  for (const s of surfaces) {
    points.set(s.points, offset)
    const n = s.points.length / 3
    for (let i = 0; i < states; i++) {
      pressure.set(s.pressure.subarray(n * i, n * (i + 1)), (length * i + offset) / 3)
    }
    s.ids = s.cells.map((id, i) => i % 4 ? id + offset / 3 : id)
    offset += s.points.length
  }
  const cells = new Uint32Array(surfaces.slice(0, -1).flatMap((s) => Array.from(s.ids)))
  const frame = (i) => pressure.subarray(i * length / 3, (i + 1) * length / 3)
  const fields = [{ name: 'Pressure', id: 'pressure', unit: 'Pa', range: extent(pressure) }]
  return recording(run, { points, cells }, fields, trace, frame, [[1, 'Pressure loss (Pa)'], [2, 'Swirl (m/s)']],
    { surfaces, lines: paths(files, states), volume })
}
