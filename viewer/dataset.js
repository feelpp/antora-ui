import { strFromU8, unzipSync } from 'fflate'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'

// These scenes contain a single triangulated surface. Keep element stresses
// on cells. Interpolating them onto nodes would change their extrema.
export function readScene (bytes) {
  let remaining = 48 * 1024 * 1024
  if (bytes.length > 16 * 1024 * 1024) throw new Error('Scene too large')
  const files = unzipSync(bytes, {
    filter (file) {
      remaining -= file.originalSize
      if (remaining < 0) throw new Error('Scene exceeds the surface budget')
      return true
    },
  })
  const index = JSON.parse(strFromU8(files['index.json']))
  const recipe = index.feelpp
  const root = index.scene[0].vtkHttpDataSetReader.url
  const geometry = JSON.parse(strFromU8(files[root + '/index.json']))
  if (!recipe.fields.length || geometry.vtkClass !== 'vtkPolyData') throw new Error('Expected a surface')

  function array (descriptor, Type) {
    const { ref, size, dataType } = descriptor
    const raw = files[root + '/' + ref.basepath + '/' + ref.id]
    if (ref.encode !== 'LittleEndian' || dataType !== Type.name || raw.length !== size * 4) {
      throw new Error('Invalid VTK array')
    }
    const values = new Type(raw.buffer, raw.byteOffset, size)
    if (Type === Float32Array && !values.every(Number.isFinite)) throw new Error('Nonfinite VTK array')
    return values
  }

  const model = vtkPolyData.newInstance()
  const points = array(geometry.points, Float32Array)
  const polys = array(geometry.polys, Int32Array)
  if (!points.length || points.length % 3 || !polys.length || polys.length % 4) throw new Error('Invalid triangle mesh')
  for (let i = 0; i < polys.length; i++) {
    if (i % 4 === 0 ? polys[i] !== 3 : polys[i] < 0 || polys[i] >= points.length / 3) {
      throw new Error('Invalid triangle connectivity')
    }
  }
  model.getPoints().setData(points, 3)
  model.getPolys().setData(new Uint32Array(polys))

  for (const { name, association } of recipe.fields) {
    if (!['point', 'cell'].includes(association)) throw new Error('Unknown field association')
    const cell = association === 'cell'
    const attributes = cell ? model.getCellData() : model.getPointData()
    const { arrays } = cell ? geometry.cellData : geometry.pointData
    const field = array(arrays.find(({ data }) => data.name === name).data, Float32Array)
    if (field.length !== (cell ? polys.length / 4 : points.length / 3)) throw new Error('Invalid field length')
    attributes.addArray(vtkDataArray.newInstance({ name, values: field }))
  }

  if (!recipe.warp) return { model, recipe }
  const vector = geometry.pointData.arrays.find(({ data }) => data.name === recipe.warp.source)
  const u = array(vector.data, Float32Array)
  if (u.length !== points.length) throw new Error('Invalid displacement')
  function deform (factor) {
    model.getPoints().setData(points.map((x, i) => x + factor * u[i]), 3)
    model.modified()
  }
  return { model, recipe, deform }
}
