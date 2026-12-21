// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict')
const { test } = require('node:test')

const square = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]
const triangles = [3, 0, 1, 2, 3, 0, 2, 3]
const near = (x, y, tol = 1e-6) => assert.ok(Math.abs(x - y) < tol, x + ' differs from ' + y)

test('tool selection uses the declared fields and topology, independent of case names', async () => {
  const { readView } = await import('../viewer/view-options.js')
  const field = { id: 'temperature', values: [0, 1, 2, 1] }
  const fields = [field]
  const vectors = [{ id: 'drift', values: square }]
  const data = { fields, points: square, cells: triangles, vectors }
  const flow = { field: 'drift', x: 0.25, seeds: 3 }
  const line = { field: 'temperature', value: 1 }
  assert.deepEqual(readView(undefined, data), {})
  const view = readView({ streamlines: flow, isolines: line }, data)
  assert.equal(view.isolines.field, field)
  assert.equal(view.streamlines.field, vectors[0])
  for (const invalid of [
    { field: 'unknown' },
    { isolines: { ...line, value: 10 } },
    { isolines: { ...line, value: NaN } },
    { isolines: { ...line, visible: 'false' } },
    { streamlines: { ...flow, seeds: 33 } },
    { streamlines: { ...flow, x: -1 } },
    { streamlines: { ...flow, field: 'temperature' } },
    { isosurface: line },
    { extra: {} },
  ]) assert.throws(() => readView(invalid, data), /Unsupported field view/)
  const volume = { ...data, tetrahedra: [0, 1, 2, 3] }
  assert.throws(() => readView({ isolines: line }, volume))
  assert.throws(() => readView({ isosurface: { ...line, opacity: 2 } }, volume))
  assert.throws(() => readView({ isosurface: { ...line, colorBy: 'unknown' } }, volume))
})

test('an isoline crosses the shared edge once and ignores constant cells', async () => {
  const { contour } = await import('../viewer/contours.js')
  const cut = (values, c) => contour(square, triangles, null, values, c)
  const { points, cells } = cut([0, 1, 1, 0], 0.5)
  assert.equal(points.length, 9)
  assert.equal(cells.length, 6)
  assert.deepEqual([points[1], points[4], points[7]].sort(), [0, 0.5, 1])
  for (let i = 0; i < points.length; i += 3) near(points[i], 0.5)
  assert.equal(cut([1, 1, 1, 1], 1).cells.length, 0)
  assert.equal(cut([0, -1, 0, -1], 0).cells.length, 3)
  assert.equal(cut([1, 2, 3, 4], -1).cells.length, 0)
})

test('tetrahedral cuts preserve orientation, shared vertices, area and companion fields', async () => {
  const { contour } = await import('../viewer/contours.js')
  const xyz = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]
  const z = [0, 0, 0, 1]
  for (const tetra of [[0, 1, 2, 3], [3, 1, 2, 0]]) {
    const cut = (values) => contour(xyz, null, tetra, values, 0.5, [z])
    const triangle = cut([0, 1, 0, 0])
    assert.equal(triangle.cells.length, 4)
    for (let i = 0; i < 9; i += 3) {
      near(triangle.points[i], 0.5)
      near(triangle.normals[i], 1)
    }
    const { points, normals, cells, samples } = cut([0, 1, 1, 0])
    assert.equal(points.length, 12)
    assert.equal(cells.length, 8)
    for (let i = 0; i < points.length; i += 3) {
      near(points[i] + points[i + 1], 0.5)
      near(samples[0][i / 3], points[i + 2])
      near(normals[i], Math.SQRT1_2)
      near(normals[i + 1], Math.SQRT1_2)
    }
    let area = 0
    for (let i = 0; i < cells.length; i += 4) {
      const [a, b, c] = cells.slice(i + 1, i + 4).map((id) => id * 3)
      const dy = (j) => points[j + 1] - points[a + 1]
      const dz = (j) => points[j + 2] - points[a + 2]
      area += (dy(b) * dz(c) - dy(c) * dz(b)) * Math.SQRT1_2
    }
    near(area, Math.SQRT2 / 4)
  }
  const both = [...xyz, 0, 0, -1]
  const coplanar = contour(both, null, [0, 1, 2, 3, 1, 0, 2, 4], [0, 0, 0, -1, -1], 0)
  assert.equal(coplanar.cells.length, 4)
})

test('streamlines follow a constant field and stop at boundaries and stagnation', async () => {
  const { vectorPlane } = await import('../viewer/streamlines.js')
  const mesh = (velocity) => vectorPlane(square, triangles, velocity)
  assert.deepEqual(mesh(new Array(12).fill(0)).lines(0.5, 4), [])
  const plane = mesh([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0])
  const paths = plane.lines(0.5, 4)
  assert.equal(paths.length, 4)
  for (const [j, path] of paths.entries()) {
    near(path[0][0], 0, plane.step)
    near(path.at(-1)[0], 1, plane.step)
    for (let i = 1; i < path.length; i++) {
      near(path[i][1], (j + 0.5) / 4)
      assert.ok(path[i][0] > path[i - 1][0])
    }
  }
  const rotation = mesh([1, -1, 0, 1, 1, 0, -1, 1, 0, -1, -1, 0])
  const [loop] = rotation.lines(0.5, 2)
  assert.deepEqual(loop[0], loop.at(-1))
  assert.ok(loop.length > 100 && loop.length < 200)
  for (const [x, y] of loop) near(Math.hypot(x - 0.5, y - 0.5), 0.25, 1e-4)
})
