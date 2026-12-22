// SPDX-License-Identifier: MPL-2.0
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import { contour } from './contours.js'
import { flowGeometry, vectorPlane } from './streamlines.js'

function layer (pane, cleanup) {
  const mesh = vtkPolyData.newInstance()
  const actor = vtkActor.newInstance()
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(mesh)
  actor.setMapper(mapper)
  actor.setVisibility(false)
  pane.renderer.addActor(actor)
  cleanup.push(() => {
    pane.renderer.removeActor(actor)
    actor.delete()
    mapper.delete()
    mesh.delete()
  })
  return { mesh, actor, mapper, material: actor.getProperty() }
}

function lineLayer (pane, cleanup, flow, lift) {
  const { actor, mapper, material, mesh } = layer(pane, cleanup)
  mapper.setScalarVisibility(false)
  material.setLighting(false)
  material.setColor(...(flow ? [1, 1, 1] : [0.09, 0.06, 0.18]))
  material.setLineWidth(flow ? 1.5 : 2)
  actor.setPosition(0, 0, lift)
  return (geometry) => {
    actor.setVisibility(Boolean(geometry?.cells.length))
    if (!geometry?.cells.length) return
    mesh.getPoints().setData(geometry.points, 3)
    mesh.getLines().setData(geometry.cells)
    if (geometry.arrows) mesh.getPolys().setData(geometry.arrows)
    mesh.modified()
  }
}

function surfaceLayer (pane, cleanup, fieldIndex) {
  const { actor, mapper, material, mesh } = layer(pane, cleanup)
  const colors = vtkDataArray.newInstance({ name: 'Color', values: new Float32Array(0) })
  const normals = vtkDataArray.newInstance({ name: 'Normals', numberOfComponents: 3, values: new Float32Array(0) })
  cleanup.push(() => {
    normals.delete()
    colors.delete()
  })
  mesh.getPointData().setScalars(colors)
  mesh.getPointData().setNormals(normals)
  mapper.setLookupTable(pane.lookup)
  mapper.setUseLookupTableScalarRange(true)
  mapper.setColorModeToMapScalars()
  material.setAmbient(0.27)
  material.setDiffuse(0.73)
  material.setSpecular(0.25)
  material.setSpecularPower(24)
  material.setEdgeColor(0.13, 0.19, 0.28)
  return (geometry, opacity) => {
    pane.actor.setVisibility(!geometry)
    actor.setVisibility(Boolean(geometry?.cells.length))
    if (!geometry?.cells.length) return
    material.setOpacity(opacity)
    material.setEdgeVisibility(pane.material.getEdgeVisibility())
    mesh.getPoints().setData(geometry.points, 3)
    mesh.getPolys().setData(geometry.cells)
    normals.setData(geometry.normals, 3)
    colors.setData(geometry.samples[fieldIndex].map(pane.color))
    mesh.modified()
  }
}

function box (parent, title, enabled, change) {
  const label = document.createElement('label')
  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  toggle.checked = enabled
  label.append(toggle, title)
  const controls = document.createElement('div')
  controls.className = 'sim-tool-inputs'
  controls.hidden = !enabled
  toggle.onchange = () => {
    controls.hidden = !toggle.checked
    change()
  }
  parent.append(label, controls)
  return { toggle, controls }
}

function slider (parent, title, min, max, value, step, change) {
  const label = document.createElement('label')
  const input = document.createElement('input')
  input.type = 'range'
  input.min = min
  input.max = max
  input.step = step
  input.value = value
  input.setAttribute('aria-label', title)
  const number = document.createElement('input')
  number.type = 'number'
  number.min = min
  number.max = max
  number.step = step
  number.value = input.value
  number.setAttribute('aria-label', title + ' value')
  label.append(title, input)
  parent.append(label, number)
  input.oninput = () => {
    number.value = step === 'any' ? Number(input.valueAsNumber.toPrecision(4)) : input.value
    if (!number.validity.valid) number.value = input.value
    change()
  }
  number.onchange = () => {
    if (!number.value || !number.validity.valid) {
      number.value = input.value
      return
    }
    input.value = number.value
    change()
  }
  return () => number.validity.valid && number.value ? number.valueAsNumber : input.valueAsNumber
}

function message (parent) {
  const text = document.createElement('span')
  text.className = 'sim-layer-note'
  parent.append(text)
  return (notice) => { text.textContent = notice }
}

function flowTool (parent, config, data, pane, lift, cleanup, draw) {
  const { points, cells } = data
  const paint = lineLayer(pane, cleanup, true, lift)
  const { controls, toggle } = box(parent, 'Streamlines', config.visible, trace)
  const { focus } = data
  const nearby = focus && config.x >= focus[0] && config.x <= focus[1]
  const [left, right] = nearby ? focus : data.model.getBounds()
  const x = slider(controls, 'Seed x', left, right, config.x, 'any', trace)
  const count = slider(controls, 'Seeds', 1, 32, config.seeds, 1, trace)
  const status = message(controls)
  let plane
  function trace () {
    if (toggle.checked) {
      if (!plane) plane = vectorPlane(points, config.field.cells || cells, config.field.values)
      const geometry = flowGeometry(plane, x(), count(), points[2])
      paint(geometry)
      status(geometry.cells.length ? '' : 'No flow at these seeds. Move the seed line.')
    } else paint(null)
    draw()
  }
  if (toggle.checked) trace()
}

export function fieldTools (parent, canvas, data, panes, cleanup, draw) {
  const { view, model, points, cells, tetrahedra, recipe } = data
  if (!view || !(view.streamlines || view.isolines || view.isosurface)) return
  const row = document.createElement('div')
  row.className = 'sim-field-tools'
  parent.append(row)
  const bounds = model.getBounds()
  const lift = Math.max(bounds[1] - bounds[0], bounds[3] - bounds[2]) * 1e-5
  if (view.streamlines) flowTool(row, view.streamlines, data, panes[0], lift, cleanup, draw)
  const config = view.isosurface || view.isolines
  if (!config) return

  const values = (field) => model.getPointData().getArrayByName(field.name)
  const scalar = values(config.field)
  const [lo, hi] = config.field.range || scalar.getRange()
  const surface = Boolean(view.isosurface)
  const layers = panes.map((p, i) => surface ? surfaceLayer(p, cleanup, i) : lineLayer(p, cleanup, false, 2 * lift))
  let controls, toggle
  if (surface) {
    controls = document.createElement('div')
    controls.className = 'sim-tool-inputs'
    row.append(controls)
  } else {
    const boxUI = box(row, 'Isolines', config.visible, draw)
    controls = boxUI.controls
    toggle = boxUI.toggle
  }
  const name = config.field.name + (config.field.unit ? ' (' + config.field.unit + ')' : '')
  const level = slider(controls, name, lo, hi, config.value, 'any', draw)
  const opacity = surface && slider(controls, 'Opacity', 0.1, 1, config.opacity ?? 1, 'any', draw)
  const empty = document.createElement('span')
  empty.className = 'sim-level-empty'
  empty.hidden = true
  canvas.append(empty)
  const status = message(controls)
  let previous, lastLevel, geometry
  function update () {
    const active = surface ? !controls.hidden : toggle.checked
    if (active && (previous !== scalar.getData() || lastLevel !== level())) {
      previous = scalar.getData()
      lastLevel = level()
      const fields = surface ? recipe.fields.map((f) => values(f).getData()) : []
      geometry = contour(points, cells, tetrahedra, previous, lastLevel, fields)
      if (!geometry.cells.length) {
        const limits = scalar.getRange().map((x) => Number(x.toPrecision(4)))
        const note = 'No crossing at this level. ' + name + ' ranges from ' + limits[0] + ' to ' + limits[1] + '.'
        if (surface) empty.textContent = note
        else status(note)
      } else status('')
    }
    empty.hidden = !surface || !active || Boolean(geometry?.cells.length)
    for (const paint of layers) paint(active ? geometry : null, opacity && opacity())
  }
  return {
    update,
    showSurface (visible) {
      controls.hidden = !visible
      row.hidden = !visible
    },
  }
}

// Saved streamlines already include the simulation's integration and seeding.
// The velocity mesh for a speed surface may differ from every pressure cut.
export function recordedLayers (parent, data, pane, cleanup, draw) {
  const { model, lines, volume, surfaces, cells, overlays } = data
  if (!overlays) return
  const row = document.createElement('div')
  row.className = 'sim-field-tools'
  parent.append(row)
  let current = data.track.initial
  const updates = []
  function refresh (i = current) {
    current = i
    for (const update of updates) update(i)
    draw()
  }
  if (overlays.lines && lines) {
    const { toggle } = box(row, 'Streamlines', true, refresh)
    const paint = lineLayer(pane, cleanup, false, surfaces ? 0 : 0.001)
    updates.push((i) => paint(toggle.checked ? lines[i] : null))
  }
  if (surfaces) {
    const select = document.createElement('select')
    select.setAttribute('aria-label', 'Pressure plane')
    for (const title of ['All planes', ...surfaces.map((s) => s.name), 'Off']) {
      const option = document.createElement('option')
      option.textContent = title
      select.append(option)
    }
    const outer = surfaces.at(-1)
    const shell = layer(pane, cleanup)
    shell.mesh.getPoints().setData(outer.points, 3)
    shell.mesh.getPolys().setData(outer.cells)
    shell.mapper.setScalarVisibility(false)
    shell.material.setOpacity(0.08)
    shell.material.setColor(0.14, 0.38, 0.5)
    row.append(select)
    const { toggle, controls } = box(row, 'Outline', true, refresh)
    controls.remove()
    const opacity = slider(row, 'Pressure opacity', 0, 1, 0.7, 'any', refresh)
    select.onchange = () => refresh()
    updates.push(() => {
      const index = select.selectedIndex
      const chosen = surfaces[index - 1]
      const visible = index <= surfaces.length
      shell.actor.setVisibility(toggle.checked && chosen !== outer)
      pane.actor.setVisibility(visible)
      pane.material.setOpacity(opacity())
      const next = chosen ? chosen.ids : cells
      if (model.getPolys().getData() !== next) {
        model.getPolys().setData(next)
        model.modified()
      }
    })
  }
  if (volume && overlays.surface != null) {
    const { toggle, controls } = box(row, 'Speed isosurface', true, refresh)
    const { actor, mesh, material, mapper } = layer(pane, cleanup)
    mapper.setScalarVisibility(false)
    material.setColor(0.98, 0.36, 0.08)
    const level = slider(controls, surfaces ? 'Speed / inlet mean' : 'Speed', 0, volume.max,
      overlays.surface * volume.max, 'any', refresh)
    const opacity = slider(controls, 'Surface opacity', 0.1, 1, 0.4, 'any', refresh)
    const status = message(controls)
    let previous, threshold
    updates.push((i) => {
      if (toggle.checked && (previous !== i || threshold !== level())) {
        previous = i
        threshold = level()
        const geometry = contour(volume.points, null, volume.cells, volume.values(i), threshold)
        mesh.getPoints().setData(geometry.points, 3)
        mesh.getPolys().setData(geometry.cells)
        mesh.modified()
        status(geometry.cells.length ? '' : 'No crossing at this speed and time.')
      }
      material.setOpacity(opacity())
      actor.setVisibility(toggle.checked && mesh.getNumberOfPoints() > 0)
    })
  }
  refresh()
  return refresh
}
