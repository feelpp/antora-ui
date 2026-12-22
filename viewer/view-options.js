// SPDX-License-Identifier: MPL-2.0

// Only explicit declarations enable analysis tools. Archive adapters supply the
// named arrays and their topology. No view is inferred from a title or a URL.
export function readView (view, { fields, vectors = [], points, cells, tetrahedra, series }) {
  if (view === undefined) return {}
  function expect (ok) {
    if (!ok) throw new Error('Unsupported field view')
  }
  function keys (obj, allowed) {
    expect(obj && typeof obj === 'object' && !Array.isArray(obj))
    expect(Object.keys(obj).every((key) => allowed.includes(key)))
  }
  keys(view, ['field', 'streamlines', 'isolines', 'isosurface'])
  const result = {}
  if (view.field !== undefined) {
    expect(!series?.history && fields.some((f) => f.id === view.field))
    result.field = view.field
  }
  for (const key of ['streamlines', 'isolines', 'isosurface']) {
    const tool = view[key]
    if (tool === undefined) continue
    const flow = key === 'streamlines'
    const surface = key === 'isosurface'
    const choices = flow ? ['x', 'seeds'] : surface ? ['value', 'opacity', 'colorBy'] : ['value']
    keys(tool, ['field', 'visible', ...choices])
    expect(tool.visible === undefined || typeof tool.visible === 'boolean')
    expect(surface === Boolean(tetrahedra))
    // Limit interactive extraction separately from the compressed archive budget.
    expect((tetrahedra || cells).length / 4 <= 250000)
    const field = (flow ? vectors : fields).find((f) => f.id === tool.field)
    expect(typeof tool.field === 'string' && field)
    if (flow) {
      expect(Number.isFinite(tool.x) && Number.isInteger(tool.seeds) && tool.seeds >= 1 && tool.seeds <= 32)
      expect(points.some((v, i) => i % 3 === 0 && v <= tool.x))
      expect(points.some((v, i) => i % 3 === 0 && v >= tool.x))
      expect(points.every((v, i) => i % 3 !== 2 || v === points[2]))
      expect(field.values.every((v, i) => i % 3 !== 2 || !v))
    } else {
      expect(field.association !== 'cell')
      expect(Number.isFinite(tool.value))
      if (field.range) expect(tool.value >= field.range[0] && tool.value <= field.range[1])
      else expect(field.values.some((v) => v <= tool.value) && field.values.some((v) => v >= tool.value))
      if (surface && tool.colorBy !== undefined) expect(fields.some((f) => f.id === tool.colorBy))
      if (surface && tool.opacity !== undefined) {
        expect(Number.isFinite(tool.opacity) && tool.opacity >= 0.1 && tool.opacity <= 1)
      }
    }
    result[key] = { ...tool, field }
  }
  return result
}
