// SPDX-License-Identifier: MPL-2.0

// The unit cube is extruded in z. Select actual element faces so the fields
// can use the original vertex ids at every saved time, without interpolation.
export function horizontalSections (xyz, tetrahedra) {
  const x = (v) => xyz[3 * v]
  const y = (v) => xyz[3 * v + 1]
  const z = (v) => xyz[3 * v + 2]
  const planes = new Map()
  const walls = []
  const invalid = () => { throw new Error('Expected horizontal layers of the unit cube') }
  if (!xyz.every((v) => v >= 0 && v <= 1)) invalid()

  function face (a, b, c, opposite) {
    const height = z(a)
    if (z(b) === height && z(c) === height) {
      // Assign an interior triangle to the tetrahedron above it.
      if (height !== 1 && z(opposite) < height) return
      const layer = planes.get(height) || { polys: [], area: 0 }
      layer.polys.push(3, a, b, c)
      layer.area += Math.abs((x(b) - x(a)) * (y(c) - y(a)) - (x(c) - x(a)) * (y(b) - y(a))) / 2
      planes.set(height, layer)
    } else if (boundary(x, a, b, c) || boundary(y, a, b, c)) {
      walls.push(3, a, b, c)
    }
  }

  function boundary (coord, a, b, c) {
    return (coord(a) === 0 || coord(a) === 1) && coord(a) === coord(b) && coord(a) === coord(c)
  }

  for (let i = 0; i < tetrahedra.length; i += 4) {
    const [a, b, c, d] = tetrahedra.subarray(i, i + 4)
    if (new Set([z(a), z(b), z(c), z(d)]).size !== 2) invalid()
    face(a, b, c, d)
    face(a, d, b, c)
    face(b, d, c, a)
    face(c, d, a, b)
  }
  const levels = [...planes.keys()].sort((a, b) => a - b)
  if (levels[0] !== 0 || levels[levels.length - 1] !== 1) invalid()
  for (const { area } of planes.values()) if (Math.abs(area - 1) > 1e-6) invalid()

  function cells (level, solid) {
    const top = levels[level]
    const ids = planes.get(top).polys
    if (!solid || top === 0) return new Uint32Array(ids)
    const result = ids.concat(planes.get(0).polys)
    for (let i = 0; i < walls.length; i += 4) {
      const a = walls[i + 1]
      const b = walls[i + 2]
      const c = walls[i + 3]
      if (Math.max(z(a), z(b), z(c)) <= top) result.push(3, a, b, c)
    }
    return new Uint32Array(result)
  }
  return { levels, cells }
}
