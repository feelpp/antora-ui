// SPDX-License-Identifier: MPL-2.0

// Intersect a scalar level with linear triangles (VTK cells) or tetrahedra
// (four ids each). Sample every companion field on the same intersections.
export function contour (xyz, cells, tetrahedra, values, level, fields = []) {
  const edges = new Map()
  const points = []
  const indices = []
  const normals = []
  const samples = fields.map(() => [])
  const n = values.length
  const flat = new Set()

  function intersect (a, b) {
    // An endpoint exactly on the level belongs to all its incident edges.
    if (values[a] === level) b = a
    else if (values[b] === level) a = b
    const key = Math.min(a, b) * n + Math.max(a, b)
    if (edges.has(key)) return edges.get(key)
    const t = a === b ? 0 : (level - values[a]) / (values[b] - values[a])
    const id = points.length / 3
    for (let j = 0; j < 3; j++) points.push((1 - t) * xyz[3 * a + j] + t * xyz[3 * b + j])
    for (let j = 0; j < fields.length; j++) samples[j].push((1 - t) * fields[j][a] + t * fields[j][b])
    if (tetrahedra) normals.push(0, 0, 0)
    edges.set(key, id)
    return id
  }

  // Orient faces toward increasing scalar values, regardless of cell ordering.
  function face (a, b, c, low, high, onLevel) {
    if (a === b || b === c || a === c) return
    if (onLevel) {
      const key = [a, b, c].sort((x, y) => x - y).join(',')
      if (flat.has(key)) return
      flat.add(key)
    }
    const u = 3 * a
    const v = 3 * b
    const w = 3 * c
    const x = points[v] - points[u]
    const y = points[v + 1] - points[u + 1]
    const z = points[v + 2] - points[u + 2]
    const dx = points[w] - points[u]
    const dy = points[w + 1] - points[u + 1]
    const dz = points[w + 2] - points[u + 2]
    const nx = y * dz - z * dy
    const ny = z * dx - x * dz
    const nz = x * dy - y * dx
    const dot = nx * (xyz[high] - xyz[low]) + ny * (xyz[high + 1] - xyz[low + 1]) + nz * (xyz[high + 2] - xyz[low + 2])
    if (!dot) return
    const sign = Math.sign(dot)
    indices.push(3, a, sign > 0 ? b : c, sign > 0 ? c : b)
    for (const i of [u, v, w]) {
      normals[i] += nx * sign
      normals[i + 1] += ny * sign
      normals[i + 2] += nz * sign
    }
  }

  const elements = tetrahedra || cells
  const neg = []
  const pos = []
  for (let i = 0; i < elements.length; i += 4) {
    neg.length = pos.length = 0
    for (let j = tetrahedra ? 0 : 1; j < 4; j++) {
      const k = elements[i + j]
      if (values[k] < level) neg.push(k)
      else pos.push(k)
    }
    if (!neg.length || !pos.length) continue
    const [small, large] = neg.length <= pos.length ? [neg, pos] : [pos, neg]
    const a = intersect(small[0], large[0])
    const b = intersect(small[0], large[1])
    if (!tetrahedra) {
      if (a === b) continue
      if (values[large[0]] === level && values[large[1]] === level) {
        const key = Math.min(a, b) + ',' + Math.max(a, b)
        if (flat.has(key)) continue
        flat.add(key)
      }
      indices.push(2, a, b)
    } else {
      const low = 3 * neg[0]
      const high = 3 * pos[0]
      if (large.length === 3) {
        face(a, b, intersect(small[0], large[2]), low, high, large.every((k) => values[k] === level))
      } else {
        const c = intersect(small[1], large[1])
        const d = intersect(small[1], large[0])
        face(a, b, c, low, high, false)
        face(a, c, d, low, high, false)
      }
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    for (let j = i; j < i + 3; j++) normals[j] /= length
  }
  return {
    points: new Float32Array(points),
    cells: new Uint32Array(indices),
    normals: new Float32Array(normals),
    samples: samples.map((v) => new Float32Array(v)),
  }
}
