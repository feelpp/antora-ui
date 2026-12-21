// SPDX-License-Identifier: MPL-2.0
import { strFromU8, unzipSync } from 'fflate'

// Field archives and VTK surface packages have independent limits. Inspect
// the declared lengths before inflation, including entries we do not use.
export const maxBytes = 32 * 1024 * 1024
const entries = new Set([
  'info.json', 'xyz.f32', 'triangles.u32', 'pressure.f32', 'velocity.f32',
  'meta.json', 'points', 'cells', 'velocity', 'probes', 'finite',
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

function step (files, run) {
  const info = JSON.parse(strFromU8(files['info.json']))
  const { vertices, triangle_count: triangles, units } = info
  check(info.format === 'step-1' && count(vertices) && count(triangles))
  check(units.xyz === 'S' && units.velocity === 'm/s' && units.pressure === 'Pa')
  check(run.cells == null || run.cells === triangles)
  check(run.rd == null || run.rd === info.Re_D)
  const ids = array(files['triangles.u32'], triangles * 3, Uint32Array)
  const cells = new Uint32Array(triangles * 4)
  for (let i = 0; i < triangles; i++) {
    cells[i * 4] = 3
    cells.set(ids.subarray(i * 3, i * 3 + 3), i * 4 + 1)
  }
  const pressure = array(files['pressure.f32'], vertices)
  const velocity = array(files['velocity.f32'], 3 * vertices)
  const speed = pressure.map((_, i) => Math.hypot(velocity[3 * i], velocity[3 * i + 1], velocity[3 * i + 2]))
  const fields = [
    { name: 'Speed', unit: units.velocity, values: speed },
    { name: 'Pressure', unit: units.pressure, values: pressure },
  ]
  if (run.mean != null) {
    check(Number.isFinite(run.mean) && run.mean > 0)
    const axial = pressure.map((_, i) => velocity[3 * i] / run.mean)
    fields.unshift({ name: 'Streamwise velocity / inlet mean', values: axial })
  }
  check(fields.every((field) => field.values.every(Number.isFinite)))
  // The full channel is about 70 times longer than it is high.
  const focus = Number.isFinite(run.xr) && run.xr > 0 ? [-1, run.xr + 1] : null
  return { ...mesh(files['xyz.f32'], cells, vertices), fields, focus }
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
  const field = { name: 'Streamwise velocity', unit: meta.velocity_unit, range: [-limit, limit] }
  const series = {
    frames,
    dt,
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
  const format = files['info.json'] ? 'step-1' : 'plate-1'
  check(run.scene.format == null || run.scene.format === format)
  return format === 'step-1' ? step(files, run) : plate(files)
}
