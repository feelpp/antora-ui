// SPDX-License-Identifier: MPL-2.0

// Trace instantaneous directions on an XY triangle mesh. Walk through adjacent
// triangles so that samples cannot jump across a wall into a disconnected region.
export function vectorPlane (xyz, cells, vectors) {
  const x = (k) => xyz[3 * k]
  const y = (k) => xyz[3 * k + 1]
  const n = xyz.length / 3
  const neighbors = new Int32Array(cells.length).fill(-1)
  const edges = new Map()
  let maxSpeed = 0
  let left = Infinity
  let right = -Infinity
  let bottom = Infinity
  let top = -Infinity
  for (let k = 0; k < n; k++) {
    left = Math.min(left, x(k))
    right = Math.max(right, x(k))
    bottom = Math.min(bottom, y(k))
    top = Math.max(top, y(k))
    maxSpeed = Math.max(maxSpeed, Math.hypot(vectors[3 * k], vectors[3 * k + 1]))
  }
  for (let i = 0; i < cells.length; i += 4) {
    for (let j = 0; j < 3; j++) {
      const a = cells[i + 1 + (j + 1) % 3]
      const b = cells[i + 1 + (j + 2) % 3]
      const edge = Math.min(a, b) * n + Math.max(a, b)
      const other = edges.get(edge)
      if (other == null) edges.set(edge, i + j)
      else {
        neighbors[other] = i
        neighbors[i + j] = other - other % 4
        edges.delete(edge)
      }
    }
  }

  function direction (px, py, previous) {
    const seed = previous == null
    let i = seed ? 0 : previous
    const limit = seed ? cells.length / 4 : 32
    for (let iter = 0; iter < limit && i >= 0; iter++) {
      const a = cells[i + 1]
      const b = cells[i + 2]
      const c = cells[i + 3]
      const det = (x(b) - x(a)) * (y(c) - y(a)) - (x(c) - x(a)) * (y(b) - y(a))
      if (det === 0) {
        if (!seed) break
        i += 4
        continue
      }
      const v = ((px - x(a)) * (y(c) - y(a)) - (py - y(a)) * (x(c) - x(a))) / det
      const w = ((py - y(a)) * (x(b) - x(a)) - (px - x(a)) * (y(b) - y(a))) / det
      const u = 1 - v - w
      const min = Math.min(u, v, w)
      if (min >= -1e-9) {
        const vx = u * vectors[3 * a] + v * vectors[3 * b] + w * vectors[3 * c]
        const vy = u * vectors[3 * a + 1] + v * vectors[3 * b + 1] + w * vectors[3 * c + 1]
        const speed = Math.hypot(vx, vy)
        if (speed <= maxSpeed * 1e-8) return
        return { i, dx: vx / speed, dy: vy / speed }
      }
      i = seed ? i + 4 : neighbors[i + (min === u ? 0 : min === v ? 1 : 2)]
    }
  }

  // Midpoint integration in arc length, with a bounded path per seed.
  const length = Math.hypot(right - left, top - bottom)
  const step = Math.max(Math.min(right - left, top - bottom) / 100, length / 7000)
  function trace (sx, sy, start, sign) {
    const path = []
    const h = sign * step
    let px = sx
    let py = sy
    let dir = start
    for (let k = 0; k < 8000 && k * step < length * 2; k++) {
      const mid = direction(px + h * dir.dx / 2, py + h * dir.dy / 2, dir.i)
      if (!mid) break
      px += h * mid.dx
      py += h * mid.dy
      dir = direction(px, py, mid.i)
      if (!dir) break
      if (k > 8 && Math.hypot(px - sx, py - sy) <= step) {
        path.push([sx, sy])
        return { path, closed: true }
      }
      path.push([px, py])
    }
    return { path, closed: false }
  }

  function lines (sx, seeds) {
    const paths = []
    for (let i = 0; i < seeds; i++) {
      const sy = bottom + (i + 0.5) * (top - bottom) / seeds
      const start = direction(sx, sy)
      if (!start) continue
      const forward = trace(sx, sy, start, 1)
      const before = forward.closed ? [] : trace(sx, sy, start, -1).path.reverse()
      const path = before.concat([[sx, sy]], forward.path)
      if (path.length > 1) paths.push(path)
    }
    return paths
  }
  return { left, right, step, lines }
}

// Arrowheads follow the vector direction even on the backward part of a trace.
export function flowGeometry (plane, sx, seeds, z) {
  const points = []
  const cells = []
  const arrows = []
  const paths = plane.lines(sx, seeds)
  for (const path of paths) {
    cells.push(path.length)
    for (const [px, py] of path) {
      cells.push(points.length / 3)
      points.push(px, py, z)
    }
    for (let i = Math.min(42, Math.floor(path.length / 2)); i < path.length; i += 98) {
      const [x, y] = path[i]
      const u = x - path[i - 1][0]
      const v = y - path[i - 1][1]
      const j = points.length / 3
      points.push(x + 4 * u, y + 4 * v, z, x - 3 * u - 2 * v, y - 3 * v + 2 * u, z,
        x - 3 * u + 2 * v, y - 3 * v - 2 * u, z)
      arrows.push(3, j, j + 1, j + 2)
    }
  }
  return { points: new Float32Array(points), cells: new Uint32Array(cells), arrows: new Uint32Array(arrows) }
}
