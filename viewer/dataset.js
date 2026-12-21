import { strFromU8, unzipSync } from 'fflate'
import { check } from './arrays.js'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'

// These scenes contain a single triangulated surface. Keep element stresses
// on cells. Interpolating them onto nodes would change their extrema.
export function readSurface (bytes, run = {}) {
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
  check(index.scene?.length === 1 && Array.isArray(recipe?.fields) && recipe.fields.length <= 64)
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

  const points = array(geometry.points, Float32Array)
  const polys = array(geometry.polys, Int32Array)
  if (!points.length || points.length % 3 || !polys.length || polys.length % 4) throw new Error('Invalid triangle mesh')
  for (let i = 0; i < polys.length; i++) {
    if (i % 4 === 0 ? polys[i] !== 3 : polys[i] < 0 || polys[i] >= points.length / 3) {
      throw new Error('Invalid triangle connectivity')
    }
  }
  const fields = []

  for (const { name, unit, association } of recipe.fields) {
    if (!['point', 'cell'].includes(association)) throw new Error('Unknown field association')
    const cell = association === 'cell'
    const { arrays } = cell ? geometry.cellData : geometry.pointData
    const field = array(arrays.find(({ data }) => data.name === name).data, Float32Array)
    if (field.length !== (cell ? polys.length / 4 : points.length / 3)) throw new Error('Invalid field length')
    fields.push({ name, unit, association, values: field })
  }

  const warp = recipe.warp
  let displacement
  if (warp) {
    check(Number.isFinite(warp.factor) && warp.factor > 0 && warp.factor <= 1e9)
    const vector = geometry.pointData.arrays.find(({ data }) => data.name === warp.source)
    displacement = array(vector.data, Float32Array)
    check(displacement.length === points.length)
  }
  // The warp is expressed in geometry units. Its scientific values never
  // depend on the display multiplier or the units of a stored scalar.
  const components = run.components ?? []
  check(Array.isArray(components) && components.length <= 4)
  for (const { name, unit, component, scale } of components) {
    check(displacement && [0, 1, 2, 'norm'].includes(component) &&
      typeof unit === 'string' && Number.isFinite(scale) && scale > 0)
    const values = new Float32Array(points.length / 3)
    for (let i = 0; i < values.length; i++) {
      const j = 3 * i
      const value = component === 'norm'
        ? Math.hypot(displacement[j], displacement[j + 1], displacement[j + 2])
        : displacement[j + component]
      values[i] = scale * value
    }
    check(values.every(Number.isFinite))
    fields.push({ name, unit, association: 'point', values })
  }
  check(fields.every(({ name }) => typeof name === 'string' && name.trim()) &&
    new Set(fields.map((f) => f.name)).size === fields.length)
  for (const field of fields) field.id = field.name
  check(run.steady == null || typeof run.steady === 'boolean')
  const time = run.steady ? undefined : recipe.time
  check(time == null || Number.isFinite(time))
  return {
    points,
    cells: new Uint32Array(polys),
    fields,
    warp,
    displacement,
    time,
    title: run.title || recipe.title,
    view: {},
  }
}

// Construct the VTK objects only after all assets have been verified.
export function surfaceModel ({ points, cells, fields, displacement }) {
  const model = vtkPolyData.newInstance()
  model.getPoints().setData(points, 3)
  model.getPolys().setData(cells)
  for (const { name, values, association } of fields) {
    const attributes = association === 'cell' ? model.getCellData() : model.getPointData()
    attributes.addArray(vtkDataArray.newInstance({ name, values }))
  }
  if (!displacement) return { model }
  function deform (factor) {
    model.getPoints().setData(points.map((x, i) => x + factor * displacement[i]), 3)
    model.modified()
  }
  return { model, deform }
}

export function readScene (bytes) {
  const recipe = readSurface(bytes)
  return { recipe, ...surfaceModel(recipe) }
}
