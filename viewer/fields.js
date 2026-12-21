// SPDX-License-Identifier: MPL-2.0
import { strFromU8, unzipSync } from 'fflate'
import { horizontalSections } from './sections.js'
import { readView } from './view-options.js'

// Field archives and VTK surface packages have independent limits. Inspect
// the declared lengths before inflation, including entries we do not use.
export const maxBytes = 32 * 1024 * 1024
const entries = new Set([
  'info.json', 'xyz.f32', 'triangles.u32', 'pressure.f32', 'velocity.f32',
  'meta.json', 'points', 'cells', 'velocity', 'probes', 'finite',
  'cells.u32', 'fields.f32',
])

function check (ok) {
  if (!ok) throw new Error('Invalid field archive')
}

function array (file, length, Type = Float32Array) {
  check(count(length) && file && file.length === length * Type.BYTES_PER_ELEMENT)
  const values = new Type(file.buffer, file.byteOffset, length)
  if (Type === Float32Array) check(values.every(Number.isFinite))
  return values
}

function count (value) {
  return Number.isSafeInteger(value) && value > 0
}

function mesh (points, cells, nodes) {
  check(count(nodes) && cells.length % 4 === 0)
  check(cells.every((n, i) => i % 4 ? n < nodes : n === 3))
  return { points: array(points, nodes * 3), cells }
}

function triangles (ids) {
  const cells = new Uint32Array(ids.length / 3 * 4)
  for (let i = 0; i < ids.length / 3; i++) {
    cells[i * 4] = 3
    cells.set(ids.subarray(i * 3, i * 3 + 3), i * 4 + 1)
  }
  return cells
}

function step (files, run) {
  const info = JSON.parse(strFromU8(files['info.json']))
  const { vertices, triangle_count: countCells, units } = info
  check(info.format === 'step-1' && count(vertices) && count(countCells))
  check(units.xyz === 'S' && units.velocity === 'm/s' && units.pressure === 'Pa')
  check(run.cells == null || run.cells === countCells)
  check(run.rd == null || run.rd === info.Re_D)
  const cells = triangles(array(files['triangles.u32'], countCells * 3, Uint32Array))
  const pressure = array(files['pressure.f32'], vertices)
  const velocity = array(files['velocity.f32'], 3 * vertices)
  const speed = pressure.map((_, i) => Math.hypot(velocity[3 * i], velocity[3 * i + 1], velocity[3 * i + 2]))
  const fields = [
    { id: 'speed', name: 'Speed', unit: units.velocity, values: speed },
    { id: 'pressure', name: 'Pressure', unit: units.pressure, values: pressure },
  ]
  if (run.mean != null) {
    check(Number.isFinite(run.mean) && run.mean > 0)
    const axial = pressure.map((_, i) => velocity[3 * i] / run.mean)
    fields.unshift({ id: 'axial', name: 'Streamwise velocity / inlet mean', values: axial })
  }
  check(fields.every((field) => field.values.every(Number.isFinite)))
  // The full channel is about 70 times longer than it is high.
  const focus = Number.isFinite(run.xr) && run.xr > 0 ? [-1, run.xr + 1] : null
  const vectors = [{ id: 'velocity', name: 'Velocity', values: velocity }]
  return { ...mesh(files['xyz.f32'], cells, vertices), fields, focus, vectors }
}

function plate (files) {
  const meta = JSON.parse(strFromU8(files['meta.json']))
  const { nodes, frames, dt, cut, probes } = meta
  check(count(frames) && frames >= 2 && count(nodes) && Number.isFinite(dt) && dt > 0)
  check(Number.isFinite((frames - 1) * dt) && meta.time_unit === 's' && meta.velocity_unit === 'm/s')
  check(Array.isArray(cut) && cut.length >= 2 && cut.every((i) => Number.isInteger(i) && i >= 0 && i < nodes))
  check(Array.isArray(probes) && probes.length && probes.length <= cut.length && probes.every(Number.isFinite))
  const cells = array(files.cells, files.cells.length / Uint32Array.BYTES_PER_ELEMENT, Uint32Array)
  const geometry = mesh(files.points, cells, nodes)
  const y = (j) => geometry.points[3 * j + 1]
  check(y(cut[0]) === 0 && cut.every((j, i) => !i || y(j) > y(cut[i - 1])))
  check(probes.every((v) => v >= 0 && v <= y(cut[cut.length - 1])))
  const velocity = array(files.velocity, frames * nodes)
  const measured = array(files.probes, frames * probes.length)
  const reference = array(files.finite, frames * probes.length)
  // Match probes to the exported vertical cut, not to the nearest frame
  // or to a vertex from another column of the mesh.
  const column = geometry.points[3 * cut[0]]
  check(cut.every((i) => geometry.points[3 * i] === column))
  const rows = new Map(cut.map((i) => [y(i), i]))
  const indices = probes.map((height) => rows.get(Math.fround(height)))
  check(indices.every(Number.isInteger))
  for (let i = 0; i < measured.length; ++i) {
    const vertex = Math.floor(i / probes.length) * nodes + indices[i % probes.length]
    check(Math.abs(velocity[vertex] - measured[i]) <= 1e-6)
  }
  // Fit once across the whole run. A frame at rest must not change the scale.
  let limit = 0
  for (const data of [velocity, measured, reference]) {
    for (const value of data) limit = Math.max(limit, Math.abs(value))
  }
  check(limit > 0)
  const field = { id: 'velocity-x', name: 'Streamwise velocity', unit: meta.velocity_unit, range: [-limit, limit] }
  const series = {
    title: 'Velocity over time',
    frames,
    interval: dt,
    time: (i) => Number((i * dt).toPrecision(12)),
    initial: Math.min(frames - 1, Math.max(1, Math.round(0.25 / dt))),
    probes,
    measured,
    reference,
    cut,
    points: geometry.points,
    range: field.range,
    unit: field.unit,
    frame: (i) => velocity.subarray(i * nodes, (i + 1) * nodes),
  }
  return { ...geometry, fields: [{ ...field, values: series.frame(0) }], series }
}

const columns = ['time', 'mass', 'bulk', 'gradient', 'energy', 'min_c', 'max_c', 'min_mu', 'max_mu']

function phase (files) {
  const meta = JSON.parse(strFromU8(files['meta.json']))
  const { nodes, cells, dimension, history } = meta
  check((dimension === 2 || dimension === 3) && count(nodes) && count(cells))
  check(Array.isArray(history) && history.length >= 2 && history[0][0] === 0)
  check(Array.isArray(meta.columns) && meta.columns.length === columns.length)
  check(columns.every((key, j) => meta.columns[j] === key))
  const points = array(files['xyz.f32'], 3 * nodes)
  const ids = array(files['cells.u32'], (dimension + 1) * cells, Uint32Array)
  check(ids.every((v) => v < nodes))
  const data = array(files['fields.f32'], 2 * nodes * history.length)
  const frame = (i, j) => data.subarray((2 * i + j) * nodes, (2 * i + j + 1) * nodes)
  const bounds = [[Infinity, -Infinity], [Infinity, -Infinity]]
  for (const [i, row] of history.entries()) {
    check(Array.isArray(row) && row.length === columns.length && row.every(Number.isFinite))
    check(!i || row[0] > history[i - 1][0])
    check(Math.abs(row[2] + row[3] - row[4]) <= 1e-12 * Math.max(1, Math.abs(row[4])))
    for (let j = 0; j < 2; j++) {
      let min = Infinity
      let max = -Infinity
      for (const value of frame(i, j)) {
        min = Math.min(min, value)
        max = Math.max(max, value)
      }
      check(Math.fround(row[5 + 2 * j]) === min && Math.fround(row[6 + 2 * j]) === max)
      bounds[j][0] = Math.min(bounds[j][0], min)
      bounds[j][1] = Math.max(bounds[j][1], max)
    }
  }
  const sections = dimension === 3 ? horizontalSections(points, ids) : null
  const fields = ['Concentration c', 'Chemical potential μ'].map((name, j) => {
    const [min, max] = bounds[j]
    const limit = Math.max(Math.abs(min), Math.abs(max)) || 1
    const id = j ? 'chemical-potential' : 'concentration'
    return { id, name, values: frame(0, j), range: j || min === max ? [-limit, limit] : bounds[j] }
  })
  return {
    points,
    cells: sections ? sections.cells(sections.levels.length - 1, true) : triangles(ids),
    sections,
    tetrahedra: dimension === 3 ? ids : null,
    fields,
    // Model time is dimensionless. Play ten recorded samples per second.
    series: {
      title: 'Cahn–Hilliard',
      history,
      columns,
      frame,
      time: (i) => history[i][0],
      frames: history.length,
      initial: history.length - 1,
      interval: 0.1,
    },
  }
}

export function readFields (bytes, run) {
  check(bytes.length <= maxBytes)
  let remaining = 64 * 1024 * 1024
  const names = new Set()
  const files = unzipSync(bytes, {
    filter ({ name, originalSize }) {
      check(!names.has(name) && names.size < 32)
      names.add(name)
      remaining -= originalSize
      check(remaining >= 0)
      if (name.endsWith('.json')) check(originalSize <= 4 * 1024 * 1024)
      return entries.has(name)
    },
  })
  check(Boolean(files['info.json']) !== Boolean(files['meta.json']))
  const format = files['info.json'] ? 'step-1' : files['fields.f32'] ? 'phase-1' : 'plate-1'
  check(run.scene.format == null || run.scene.format === format)
  const data = format === 'phase-1' ? phase(files) : format === 'step-1' ? step(files, run) : plate(files)
  return { ...data, view: readView(run.view, data) }
}
