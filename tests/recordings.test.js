// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { strToU8, zipSync } = require('fflate')

const floats = (...v) => new Uint8Array(new Float32Array(v).buffer)
const ids = (...v) => new Uint8Array(new Uint32Array(v).buffer)
const json = (v) => strToU8(JSON.stringify(v))

test('comparison uses the intersection of physical times and planes, even on different grids', async () => {
  const { matchSamples, linkSections } = await import('../viewer/comparison.js')
  const times = (n, dt) => Array.from({ length: n }, (_, i) => i * dt)
  const shared = matchSamples([times(251, 1), times(101, 0.5), times(51, 1), times(101, 0.5)])
  assert.equal(shared.length, 51)
  assert.deepEqual(shared.at(-1), [50, 100, 50, 100])
  assert.equal(matchSamples([times(51, 0.05), times(5, 0.05)]).length, 5)
  assert.throws(() => matchSamples([[0, 1], [0.2, 0.4]]))
  assert.throws(() => matchSamples([[0, 0]]))
  const runs = [24, 36].map((n) => ({
    sections: { levels: times(n + 1, 2 / n).map((v) => v - 1), cells: (k) => k },
  }))
  linkSections(runs)
  assert.equal(runs[0].sections.levels.length, 13)
  assert.deepEqual(runs.map((r) => r.sections.cells(6)), [12, 18])
})

test('DG traces stay discontinuous and the displayed error preserves its sign', async () => {
  const { readFields } = await import('../viewer/fields.js')
  const columns = 'time,mass,mass_drift_pct,peak,peak_x,peak_y,peak_distance,l2_error,minimum,exact_x,exact_y,norm'
  const meta = {
    nodes: 4, cells: 2, dimension: 2, corner_error: 0.5, columns: columns.split(','),
    history: [[0, 1, 0, 1.5, 0, 0, 0, 0.125, 0, 0, 0, 1]],
  }
  const input = {
    'meta.json': json(meta),
    'xy.f32': floats(0, 0, 1, 0, 1, 1, 0, 1),
    'cells.u32': ids(0, 1, 2, 0, 2, 3),
    'fields.f32': floats(0.5, 0, 0, 1.5, 0, 0),
  }
  const run = { scene: { format: 'gaussian-dg-1' }, gaussian: 10, states: 1 }
  const { track, points, cells } = readFields(zipSync(input), run)
  assert.equal(points.length, 18)
  assert.deepEqual([...cells], [3, 0, 1, 2, 3, 3, 4, 5])
  assert.equal(track.frame(0, 2)[0], -0.5)
  assert.equal(track.frame(0, 2)[3], 0.5)
  assert.equal(track.rows[0][7], 0.125)
  for (const invalid of [floats(0.5), floats(1, NaN, 0, 0, 0, 1)]) {
    assert.throws(() => readFields(zipSync({ ...input, 'fields.f32': invalid }), run))
  }
})

test('plain and length-prefixed tetrahedra have the same topology', async () => {
  const { tetrahedra } = await import('../viewer/recordings.js')
  const simple = tetrahedra(ids(0, 1, 2, 3), 1, 4, false)
  assert.deepEqual(tetrahedra(ids(4, 0, 1, 2, 3), 1, 4, true), simple)
  assert.throws(() => tetrahedra(ids(3, 0, 1, 2, 3), 1, 4, true))
  assert.throws(() => tetrahedra(ids(0, 1, 2, 4), 1, 4, false))
})

test('profile probes interpolate on the selected run and keep distinct reference markers', async () => {
  const { profiles, sample } = await import('../viewer/comparison.js')
  const rows = ['id,s,u,v\nr,0,0,0\nr,0.2,1,-1\nr,1,1,0', 'id,c,s,r,f,d\ns,u,0,1,0,-1\nr,u,0.1,0.4,0.5,0.1']
  const run = { selector: 'r', profiles: [{}, { title: 'Source' }] }
  const [u, v] = profiles(rows, run)
  assert.equal(sample(u.curve, 0.1), 0.5)
  assert.equal(u.markers[0].points.length, 1)
  assert.deepEqual(v.markers, [])
  assert.throws(() => profiles(['y,u\n0,1\n0.2,-2\n0.1,0\n1,0'], {}))
  assert.throws(() => profiles(['y,u\n0,1\n1,'], {}))
})

test('paired arrays are frame-major and preserve nonuniform model times', async () => {
  const { readFields } = await import('../viewer/fields.js')
  const meta = { nodes: 3, triangles: 1, frames: 3, times: [0, 1, 3], means: [[0, 1], [2, 3], [4, 5]] }
  const data = {
    'meta.json': json(meta),
    'xyz.f32': floats(0, 0, 0, 1, 0, 0, 0, 1, 0),
    'triangles.u32': ids(0, 1, 2),
    'fields.f32': floats(...meta.means.flat().flatMap((v) => [v, v, v])),
  }
  const run = { scene: { format: 'paired-p1-1' }, components: ['A', 'B'].map((name) => ({ name, range: [0, 5] })) }
  const { track } = readFields(zipSync(data), run)
  assert.deepEqual(track.rows[2], [3, 4, 5])
  assert.equal(track.frame(1, 1)[0], 3)
  assert.throws(() => readFields(zipSync(data), { ...run, states: 4 }))
  meta.times.reverse()
  assert.throws(() => readFields(zipSync({ ...data, 'meta.json': json(meta) }), run))
})
