// SPDX-License-Identifier: MPL-2.0
import { check, count } from './arrays.js'
import { readView } from './view-options.js'

const named = (value) => typeof value === 'string' && value.trim()

// Part offsets are valid only for this exact mesh in its original storage order.
// Do not merge coincident nodes or fill inactive parts with a physical value.
export function readCoupling (data, run, extra) {
  const { points, cells, fields } = data
  check(extra.format === 'coupled-1' && extra.sceneSha256 === run.scene.sha256 && extra.time === (data.time ?? null))
  check(!data.warp && !data.displacement && !run.group && !run.profiles && typeof extra.coordinateUnit === 'string')
  check(points.every((v, i) => i % 3 !== 2 || v === points[2]) && cells.length <= 4 * 250000)
  check(Array.isArray(extra.fields) && extra.fields.length === fields.length)
  fields.forEach(({ name, unit, association }, i) => {
    const f = extra.fields[i]
    check(name === f.name && unit === f.unit && association === f.association)
  })
  check(Array.isArray(extra.regions) && extra.regions.length)
  const names = new Set()
  let at = 0
  let first = 0
  const regions = extra.regions.map(({ name, nodes, cells: length, measurements = [] }) => {
    check(named(name) && !names.has(name) && count(nodes) && count(length))
    names.add(name)
    check(Array.isArray(measurements) && measurements.every(({ label, value, unit }) =>
      named(label) && Number.isFinite(value) && typeof unit === 'string'))
    const end = first + length
    check(end <= cells.length / 4 && at + nodes <= points.length / 3)
    const region = { name, first, end, at, nodes, measurements }
    for (let i = 4 * first; i < 4 * end; i++) {
      if (i % 4) check(cells[i] >= at && cells[i] < at + nodes)
    }
    at += nodes
    first = end
    return region
  })
  check(at * 3 === points.length && first * 4 === cells.length)

  const v = extra.vector
  const vectors = []
  if (v !== undefined) {
    check(named(v.id) && typeof v.unit === 'string' && v.association === 'point' && v.components === 2)
    check(Array.isArray(v.regions) && v.regions.length && v.regions.every((name) => names.has(name)))
    const active = new Set(v.regions)
    check(active.size === v.regions.length && Array.isArray(v.values) && v.values.every(Number.isFinite))
    const values = new Float32Array(points.length)
    const triangles = new Uint32Array(cells.length)
    let k = 0
    let size = 0
    for (const r of regions) {
      if (!active.has(r.name)) continue
      triangles.set(cells.subarray(4 * r.first, 4 * r.end), size)
      size += 4 * (r.end - r.first)
      for (let i = r.at; i < r.at + r.nodes; i++) {
        values[3 * i] = v.values[k++]
        values[3 * i + 1] = v.values[k++]
      }
    }
    check(k === v.values.length && values.every(Number.isFinite))
    vectors.push({ id: v.id, unit: v.unit, active, values, cells: triangles.subarray(0, size) })
  }
  const { pair, probe, ...tools } = run.view
  check(typeof probe === 'boolean')
  if (pair !== undefined) {
    check(Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && !Object.keys(tools).length)
    const chosen = pair.map((id) => fields.find((f) => f.id === id))
    check(chosen.every(Boolean))
    data.paired = true
    data.fields = chosen
  }
  data.view = readView(tools, { fields, points, cells, vectors })
  data.coupling = { regions, vector: vectors[0], unit: extra.coordinateUnit, probe }
}

// At a material interface two traces can occupy the same XY point. Offer
// every incident element. A discontinuous scalar belongs to just one cell.
export function traces ({ points, cells, fields, coupling }, [x, y]) {
  const hits = []
  for (const region of coupling.regions) {
    for (let i = region.first; i < region.end; i++) {
      const a = 3 * cells[4 * i + 1]
      const b = 3 * cells[4 * i + 2]
      const c = 3 * cells[4 * i + 3]
      const bx = points[b] - points[a]
      const by = points[b + 1] - points[a + 1]
      const cx = points[c] - points[a]
      const cy = points[c + 1] - points[a + 1]
      const det = bx * cy - by * cx
      if (!det) continue
      const dx = x - points[a]
      const dy = y - points[a + 1]
      const u = (dx * cy - dy * cx) / det
      const v = (dy * bx - dx * by) / det
      if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue
      const interpolate = (values, stride, k = 0) => (1 - u - v) * values[a / 3 * stride + k] +
        u * values[b / 3 * stride + k] + v * values[c / 3 * stride + k]
      const readings = fields.map(({ name, unit, association, values }) => ({
        label: name + (association === 'cell' ? ' (cell)' : ' (nodal)'),
        value: association === 'cell' ? values[i] : interpolate(values, 1),
        unit,
      }))
      const vector = coupling.vector
      if (vector?.active.has(region.name)) {
        for (const k of [0, 1]) {
          readings.push({ label: vector.id + (k ? ' y' : ' x'), value: interpolate(vector.values, 3, k), unit: vector.unit })
        }
      }
      hits.push({ region, cell: i + 1, readings })
    }
  }
  return hits
}

export function maximumLocation ({ points, cells }, { values, association }) {
  let index = 0
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[index]) index = i
  }
  if (association === 'point') return [points[index * 3], points[index * 3 + 1]]
  const ids = cells.subarray(4 * index + 1, 4 * index + 4)
  return [0, 1].map((k) => ids.reduce((s, j) => s + points[j * 3 + k], 0) / 3)
}
