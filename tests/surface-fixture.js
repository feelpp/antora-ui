// SPDX-License-Identifier: MPL-2.0
const { zipSync, strToU8 } = require('fflate')

// Two triangles with independent vertex and element data, in the same format as
// the published EnSight surfaces. No network access or solver required.
function scene () {
  const files = {}
  function array (name, numbers, Type = Float32Array) {
    files['surface/data/' + name] = new Uint8Array(new Type(numbers).buffer)
    return {
      name, size: numbers.length, dataType: Type.name,
      ref: { encode: 'LittleEndian', basepath: 'data', id: name },
    }
  }
  const fields = [
    { name: 'Displacement', unit: 'mm', association: 'point' },
    { name: 'Stress', unit: 'MPa', association: 'cell' },
  ]
  files['index.json'] = strToU8(JSON.stringify({
    feelpp: { title: 'Test plate', time: 9.975, fields, warp: { source: 'u', factor: 10 } },
    scene: [{ vtkHttpDataSetReader: { url: 'surface' } }],
  }))
  files['surface/index.json'] = strToU8(JSON.stringify({
    vtkClass: 'vtkPolyData',
    points: array('points', [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0]),
    polys: array('polys', [3, 0, 1, 2, 3, 0, 2, 3], Int32Array),
    pointData: { arrays: [
      { data: array('Displacement', [0, 1, 2, 0]) },
      { data: array('u', [0, 0, 0, 0, 0.01, 0, 0, 0.02, 0, 0, 0, 0]) },
    ] },
    cellData: { arrays: [{ data: array('Stress', [-10, 30]) }] },
  }))
  return Buffer.from(zipSync(files))
}

module.exports = scene
