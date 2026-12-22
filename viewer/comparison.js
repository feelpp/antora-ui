// SPDX-License-Identifier: MPL-2.0
import { check } from './arrays.js'

// Intersect the actual recording grids. An index or a fraction of the full
// duration has no common physical meaning for differently sampled runs.
export function matchSamples (samples) {
  check(samples.length && samples.every((s) => s.length && s.every((v, i) =>
    Number.isFinite(v) && (!i || v > s[i - 1]))))
  const positions = samples.map(() => 0)
  const indices = []
  for (const x of samples[0]) {
    const tol = Math.max(1, Math.abs(x)) * 1e-10
    for (const [j, s] of samples.entries()) {
      while (positions[j] < s.length && s[positions[j]] < x - tol) positions[j]++
    }
    if (samples.every((s, j) => Math.abs(s[positions[j]] - x) <= tol)) {
      indices.push(positions.slice())
      for (let j = 0; j < positions.length; ++j) positions[j]++
    }
  }
  check(indices.length)
  return indices
}

export function linkSections (runs) {
  const sections = runs.map((r) => r.sections)
  if (runs.length === 1 || !sections.some(Boolean)) return
  const indices = matchSamples(sections.map((s) => s.levels))
  for (const [j, run] of runs.entries()) {
    run.sections = {
      levels: indices.map((ii) => sections[j].levels[ii[j]]),
      cells: (k, solid) => sections[j].cells(indices[k][j], solid),
    }
  }
}

function numbers (row) {
  check(row.every((v) => v.trim() && Number.isFinite(Number(v))))
  return row.map(Number)
}

// These are small, unquoted numeric exports, with optional run and component
// identifiers. Never plot another run's reference markers.
export function profiles (tables, run) {
  const [values, ...refs] = tables.map((csv) => csv.trim().split(/\r?\n/).slice(1)
    .map((line) => line.split(',')).filter((row) => !run.selector || row[0] === run.selector))
  const rows = values.map((row) => numbers(row.slice(run.selector ? 1 : 0)))
  check(rows.length > 1 && rows[0][0] === 0 && rows.at(-1)[0] === 1 &&
    rows.every((r, i) => r.length === (run.selector ? 3 : 2) && (!i || r[0] > rows[i - 1][0])))
  const labels = run.selector ? ['u at x = 0.5 · height y', 'v at y = 0.5 · position x'] : ['u at x = 0.5 · height y']
  return labels.map((name, j) => ({
    name,
    curve: rows.map((r) => [r[0], r[1 + j]]),
    markers: refs.map((table, i) => ({
      name: run.profiles[i + 1].title,
      points: table.filter((r) => r[1] === ['u', 'v'][j]).map((r) => {
        const point = numbers(r.slice(2))
        check(point.length === 4 && point[0] >= 0 && point[0] <= 1)
        return point
      }),
    })).filter((g) => g.points.length),
  }))
}

// One fixed field may accompany many probe readings or spatial cuts.
// Use the CSV header to bind each curve to the quantity the author named.
export function samples (table, { axis, curves }, time) {
  const [header, ...lines] = table.trim().split(/\r?\n/)
  const names = header.split(',')
  check(['position', 'time'].includes(axis) && names[0] === axis &&
    new Set(names).size === names.length && names.every((name) => name.trim()))
  check(Array.isArray(curves) && curves.length > 0 && curves.length <= 16)
  const rows = lines.map((line) => numbers(line.split(',')))
  check(rows.length > 1 && rows[0][0] === 0 && rows.every((r, i) =>
    r.length === names.length && (!i || r[0] > rows[i - 1][0])))
  const metrics = curves.map(({ column, label, reference }) => {
    const j = names.indexOf(column)
    const ref = reference == null ? 0 : names.indexOf(reference)
    check(j > 0 && ref >= 0 && ref !== j && typeof label === 'string' && label.trim())
    return [j, label, ref]
  })
  if (axis === 'time') {
    check(Number.isFinite(time) && Math.abs(rows.at(-1)[0] - time) <= 1e-8 * Math.max(1, Math.abs(time)))
    return { track: { rows, metrics, initial: rows.length - 1, unit: 's', snapshot: true } }
  }
  check(rows.at(-1)[0] === 1)
  return {
    profiles: metrics.map(([j, name, ref], k) => {
      const axis = curves[k].coordinate
      check(typeof axis === 'string' && axis.trim())
      const curve = (i) => rows.map((r) => [r[0], r[i]])
      const at = curves[k].at
      check(at === undefined || (Number.isFinite(at) && ['x', 'y'].includes(axis)))
      return { name, axis, at, curve: curve(j), exact: ref ? curve(ref) : null, markers: [] }
    }),
  }
}

export function sample (rows, x) {
  const i = rows.findIndex(([s]) => x <= s)
  if (!i) return rows[0][1]
  if (i < 0) return rows.at(-1)[1]
  const [a, u] = rows[i - 1]
  const [b, v] = rows[i]
  return u + (v - u) * (x - a) / (b - a)
}
