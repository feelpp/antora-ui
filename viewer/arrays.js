// SPDX-License-Identifier: MPL-2.0
export function check (ok) {
  if (!ok) throw new Error('Invalid field archive')
}

export function array (file, length, Type = Float32Array) {
  check(count(length) && file && file.length === length * Type.BYTES_PER_ELEMENT)
  const values = new Type(file.buffer, file.byteOffset, length)
  if (Type === Float32Array) check(values.every(Number.isFinite))
  return values
}

export function count (value) {
  return Number.isSafeInteger(value) && value > 0
}

export function mesh (points, cells, nodes) {
  check(count(nodes) && cells.length % 4 === 0)
  check(cells.every((n, i) => i % 4 ? n < nodes : n === 3))
  return { points: array(points, nodes * 3), cells }
}

export function triangles (ids) {
  const cells = new Uint32Array(ids.length / 3 * 4)
  for (let i = 0; i < ids.length / 3; i++) {
    cells[i * 4] = 3
    cells.set(ids.subarray(i * 3, i * 3 + 3), i * 4 + 1)
  }
  return cells
}
