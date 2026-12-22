/* global ResizeObserver, fetch, Event */
import '@kitware/vtk.js/Rendering/OpenGL/Profiles/Geometry'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import { readScene, surfaceModel } from './dataset.js'
import { regionRange, scaleControls } from './color-scale.js'
import { study } from './study.js'
import { measurements } from './measurements.js'
import { probe } from './probe.js'
import { linkSections } from './comparison.js'
import { fieldTools, recordedLayers } from './field-tools.js'
import { phaseTimeline, timeline } from './timeline.js'

// Standalone attachment pages can reuse the same lazy bundle while their
// bespoke geometry readers still need the VTK primitives.
export { vtkActor, vtkMapper, vtkColorTransferFunction, vtkGenericRenderWindow, vtkDataArray, vtkPolyData }
export { unzipSync, strFromU8 } from 'fflate'

// Keep the legend and the rendered colors on the same piecewise RGB scale.
const colors = ['#222462', '#245ebb', '#149eb2', '#4bc18a', '#b8d85d', '#ffdf58']

function element (parent, tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  parent.append(node)
  return node
}

function control (parent, title, action) {
  const button = element(parent, 'button', '', title)
  button.type = 'button'
  button.addEventListener('click', action)
  return button
}

function frame (parent, recipe) {
  const header = element(parent, 'div', 'sim-head')
  element(header, 'strong', '', recipe.title)
  if (recipe.time != null) element(header, 'span', 'sim-time', 't = ' + recipe.time + ' s')
  const actions = element(header, 'div', 'sim-actions')
  const canvas = element(parent, 'div', 'sim-canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'group')
  canvas.setAttribute('aria-label', 'Rotate with the arrow keys, zoom with + or −, press Home to reset.')
  const controls = element(parent, 'div', 'sim-controls')
  const dropdown = element(controls, 'label', 'sim-field', 'Field')
  const select = element(dropdown, 'select')
  select.setAttribute('aria-label', 'Field')
  for (const field of recipe.fields) {
    element(select, 'option', '', field.name + (field.unit ? ' (' + field.unit + ')' : ''))
  }
  if (recipe.fields.length === 1) select.disabled = true
  const paired = recipe.paired
  dropdown.hidden = !!paired
  if (paired) {
    canvas.classList.add('sim-pair')
    controls.classList.add('sim-pair-scales')
  }
  const legends = (paired ? recipe.fields.slice(0, 2) : [null]).map((field) => {
    const legend = element(controls, 'div', 'sim-legend')
    if (field) element(legend, 'strong', '', field.name + (field.unit ? ' (' + field.unit + ')' : ''))
    element(legend, 'div', 'sim-ramp').style.backgroundImage = 'linear-gradient(to right,' + colors.join(',') + ')'
    const marks = element(legend, 'div', 'sim-ticks')
    if (!paired) marks.setAttribute('aria-live', 'polite')
    return legend
  })
  element(parent, 'div', 'sim-help', 'Drag to rotate · Scroll or pinch to zoom · Double-click to reset')
  return { canvas, select, legends, controls, actions }
}

function palette () {
  const lookup = vtkColorTransferFunction.newInstance()
  colors.forEach((hex, i) => {
    const [r, g, b] = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
    lookup.addRGBPoint(i / (colors.length - 1), r, g, b)
  })
  return lookup
}

function displacement (controls, warp, deform, draw) {
  const group = element(controls, 'div', 'sim-warp')
  const label = element(group, 'label', '', 'Deformation')
  const value = element(label, 'span', '', warp.factor + '×')
  const slider = element(label, 'input')
  slider.type = 'range'
  slider.min = 0
  slider.max = warp.factor * 2
  slider.value = warp.factor
  slider.setAttribute('aria-label', 'Deformation multiplier')
  slider.oninput = () => {
    deform(slider.valueAsNumber)
    value.textContent = slider.value + '×'
    draw()
  }
  for (const [name, factor] of [['Original', 0], ['True scale', 1], ['Preset', warp.factor]]) {
    if (name === 'Preset' && factor === 1) continue
    control(group, name, () => {
      slider.value = factor
      slider.oninput()
    })
  }
}

export async function show (view, url) {
  const response = await fetch(url, { credentials: 'omit' })
  if (!response.ok || Number(response.headers.get('Content-Length')) > 16 * 1024 * 1024) {
    throw new Error('Scene download failed')
  }
  return render(view, readScene(new Uint8Array(await response.arrayBuffer())))
}

// Use a single playback clock and a single set of physical section heights
// even when the two meshes have different resolutions.
export function showStudy (view, url) {
  let selectedField
  const cursor = {}
  const preferences = new Map()
  return study(view, url, (target, first, others) => {
    const runs = [first, ...others]
    linkSections(runs)
    const cleanup = []
    const dispose = () => { while (cleanup.length) cleanup.pop()() }
    const updates = []
    const grid = others.length ? element(target, 'div', 'sim-comparison') : null
    if (grid && runs.every((r) => r.fields.length === 1)) {
      const limits = runs.map(({ fields: [f] }) => f.range || bounds(f.values))
      const common = [Math.min(...limits.map((r) => r[0])), Math.max(...limits.map((r) => r[1]))]
      for (const run of runs) run.fields[0].range = common
    }
    try {
      for (const data of runs) {
        const panel = grid ? element(grid, 'div', 'sim-member') : target
        const { fields, series, time, warp } = data
        const paired = data.paired || Boolean(series && series.history)
        const title = data.title || series?.title || 'Steady flow'
        const selected = fields.findIndex((f) => f.name === selectedField)
        const initialField = selected < 0 ? Math.max(0, fields.findIndex((f) => f.id === data.view.field)) : selected
        const onField = (field) => { selectedField = field.name }
        cleanup.push(render(panel, {
          ...data,
          ...surfaceModel(data),
          recipe: { fields, title, paired, time, warp },
          initialField,
          onField,
          preferences,
          updates,
          target,
        }))
      }
      if (first.track || first.profiles) measurements(target, runs, updates, cleanup, cursor)
      if (grid && first.sections) {
        const controls = grid.querySelectorAll('.sim-section')
        const main = controls[0]
        for (const other of Array.from(controls).slice(1)) {
          other.hidden = true
          for (const [type, event] of [['select', 'change'], ['input', 'input']]) {
            main.querySelector(type).addEventListener(event, (e) => {
              const next = other.querySelector(type)
              next.value = e.target.value
              next.dispatchEvent(new Event(event))
            })
          }
        }
      }
      return dispose
    } catch (error) {
      dispose()
      throw error
    }
  })
}

function bounds (values) {
  let min = Infinity
  let max = -Infinity
  for (const v of values) {
    min = Math.min(min, v)
    max = Math.max(max, v)
  }
  return [min, max]
}

function volumeBounds (xyz) {
  const box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
  xyz.forEach((value, i) => {
    const j = 2 * (i % 3)
    box[j] = Math.min(value, box[j])
    box[j + 1] = Math.max(value, box[j + 1])
  })
  return box
}

function render (view, data) {
  const cleanup = []
  function dispose () {
    while (cleanup.length) cleanup.pop()()
    view.onfullscreenchange = null
  }
  try {
    mount(view, data, cleanup)
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}

function pane (renderer, model, legend, options, cleanup, refresh) {
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(model)
  mapper.setUseLookupTableScalarRange(true)
  mapper.setColorModeToMapScalars()
  const actor = vtkActor.newInstance()
  const lookup = palette()
  mapper.setLookupTable(lookup)
  const controls = scaleControls(legend, options, refresh)
  const display = vtkDataArray.newInstance({ values: new Float32Array(0) })
  let source, values, limits, region, position, current
  cleanup.push(() => {
    renderer.removeActor(actor)
    actor.delete()
    mapper.delete()
    lookup.delete()
    if (source) source.removeArray(display.getName())
    display.delete()
  })
  actor.setMapper(mapper)
  const material = actor.getProperty()
  material.setEdgeColor(0.13, 0.19, 0.28)
  material.setAmbient(0.82)
  material.setDiffuse(0.18)
  renderer.addActor(actor)
  function bind (field, preferences, zoomed) {
    current = field
    const cell = field.association === 'cell'
    const attributes = cell ? model.getCellData() : model.getPointData()
    values = attributes.getArrayByName(field.name)
    limits = field.range || values.getRange()
    region = options.focus && regionRange(values.getData(), model.getPoints().getData(), options.focus)
    controls.bind(preferences, region, zoomed)
    if (cell) mapper.setScalarModeToUseCellFieldData()
    else mapper.setScalarModeToUsePointFieldData()

    // Keep the original point and cell arrays intact, including signed values.
    if (source !== attributes) {
      if (source) source.removeArray(display.getName())
      source = attributes
      display.setData(new Float32Array(values.getData().length))
      source.addArray(display)
      mapper.setColorByArrayName(display.getName())
    }
    paint()
  }
  function paint (nextFrame = false) {
    if (!nextFrame || controls.range.value === 'frame') {
      let frame = current.frameRange || values.getRange()
      if (options.centered && frame[0] !== frame[1]) {
        const extent = Math.max(Math.abs(frame[0]), Math.abs(frame[1]))
        frame = [-extent, extent]
      }
      position = controls.update(limits, region, frame)
    }
    const raw = values.getData()
    const colors = display.getData()
    for (let i = 0; i < raw.length; i++) colors[i] = position(raw[i])
    display.dataChange()
  }
  return {
    renderer,
    actor,
    lookup,
    material,
    bind,
    paint,
    color: (v) => position(v),
    range: controls.range,
    setRange: controls.setRange,
  }
}

function sliceControls (parent, sections, update, surface, layers, fields) {
  const box = element(parent, 'div', 'sim-section')
  box.innerHTML = `
    <label>View <select aria-label="View"><option>Cutaway</option><option>Section</option></select></label>
    <input type="range" min="0" step="1" aria-label="Section height">
    <output></output>`
  const mode = box.querySelector('select')
  let color
  if (surface) {
    element(mode, 'option', '', 'Isosurface')
    const label = element(box, 'label', '', 'Color by ')
    color = element(label, 'select')
    color.setAttribute('aria-label', 'Color by')
    element(color, 'option', '', 'Both fields').value = ''
    for (const field of fields) element(color, 'option', '', field.name).value = field.id
    color.value = surface.colorBy || ''
    if (surface.visible) mode.value = 'Isosurface'
  }
  const slider = box.querySelector('input')
  slider.max = sections.levels.length - 1
  slider.value = slider.max
  const label = box.querySelector('output')
  const change = () => {
    const iso = mode.value === 'Isosurface'
    slider.hidden = label.hidden = iso
    if (surface) {
      layers.showSurface(iso)
      color.parentElement.hidden = !iso
    }
    const k = iso ? Number(slider.max) : slider.valueAsNumber
    const solid = iso || mode.selectedIndex === 0
    const z = sections.levels[k]
    label.textContent = 'z = ' + Number(z.toFixed(5))
    slider.setAttribute('aria-valuetext', label.textContent)
    update(sections.cells(k, solid), solid ? sections.levels[0] : z, z, iso, iso && color.value)
  }
  if (color) color.onchange = change
  mode.onchange = slider.oninput = change
  change()
}

function mount (view, data, cleanup) {
  const { model, recipe, deform, series, focus, sections, initialField = 0, onField, preferences = new Map() } = data
  cleanup.push(() => model.delete())
  view.replaceChildren()
  const { canvas, select, legends, controls, actions } = frame(view, recipe)
  select.selectedIndex = initialField
  const window3d = vtkGenericRenderWindow.newInstance({
    background: [0.964, 0.977, 0.99],
    listenWindowResize: false,
  })
  cleanup.push(() => window3d.delete())
  window3d.setContainer(canvas)
  const context = canvas.querySelector('canvas').getContext('webgl2')
  if (!context) throw new Error('WebGL unavailable')
  const lose = context.getExtension('WEBGL_lose_context')
  if (lose) cleanup.unshift(() => lose.loseContext())
  const renderer = window3d.getRenderer()
  const interactor = window3d.getInteractor()
  const renderWindow = window3d.getRenderWindow()
  cleanup.unshift(() => {
    interactor.delete()
    renderer.delete()
    renderWindow.delete()
  })
  const secondary = recipe.paired ? vtkRenderer.newInstance() : null
  const linked = Boolean(secondary && data.coupling)
  if (linked) {
    for (const [i, field] of recipe.fields.entries()) {
      element(canvas, 'span', 'sim-pane-title sim-pane-' + i, field.name)
    }
  }
  if (secondary) {
    secondary.setBackground(...renderer.getBackground())
    secondary.setActiveCamera(renderer.getActiveCamera())
    renderer.setViewport(0, 0, 0.5, 1)
    secondary.setViewport(0.5, 0, 1, 1)
    renderWindow.addRenderer(secondary)
    cleanup.push(() => {
      renderWindow.removeRenderer(secondary)
      secondary.delete()
    })
  }
  const panes = [renderer, secondary].filter(Boolean).map((r, i) => {
    const options = {
      series: series || (data.track?.frame && data.track.rows.length > 1),
      focus,
      pairedField: recipe.paired && recipe.fields[i],
      centered: i === 1 && Boolean(series),
    }
    return pane(r, model, legends[i], options, cleanup, refresh)
  })
  let rescale
  function refresh () {
    panes.forEach((p) => p.paint())
    if (rescale) rescale.setAttribute('aria-pressed', String(panes.every((p) => p.range.value === 'frame')))
    draw()
  }
  const camera = renderer.getActiveCamera()
  camera.setParallelProjection(true)
  let zoomed = Boolean(focus)
  let depth
  let layers = null
  let surface = false
  let single = false
  let direction = 'detail'
  if (data.surfaces) {
    for (const [label, mode] of [['Top', 'top'], ['Side', 'side'], ['Full domain', 'full']]) {
      control(actions, label, () => {
        direction = mode
        reset()
      })
    }
  }
  const draw = () => {
    if (layers) layers.update()
    renderer.resetCameraClippingRange()
    window3d.getRenderWindow().render()
  }
  function reset () {
    const [left, right, y0, y1, bottom, top] = data.volume ? volumeBounds(data.volume.points) : model.getBounds()
    const [z0, z1] = depth || [bottom, top]
    const [x0, x1] = zoomed ? focus : [left, right]
    const x = (x0 + x1) / 2
    const y = (y0 + y1) / 2
    const z = (z0 + z1) / 2
    const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0)
    const stack = linked && canvas.clientWidth < 560
    if (linked && canvas.classList.contains('sim-stack') !== stack) {
      canvas.classList.toggle('sim-stack', stack)
      renderer.setViewport(...(stack ? [0, 0.5, 1, 1] : [0, 0, 0.5, 1]))
      secondary.setViewport(...(stack ? [0, 0, 1, 0.5] : [0.5, 0, 1, 1]))
      window3d.resize()
    }
    const aspect = canvas.clientWidth / (stack ? 0.5 : single ? 1 : panes.length) / canvas.clientHeight || 1
    if (data.surfaces) {
      // Frame the saved cuts rather than the whole outlet. The optional
      // full view keeps the complete 3D geometry in the frustum.
      const topView = direction === 'top'
      const full = direction === 'full'
      const cuts = data.surfaces.slice(0, -1)
      const heights = cuts.map((s) => s.points[2])
      const center = full ? z : (Math.max(...heights) + Math.min(...heights)) / 2
      const offset = topView ? [0, 0, 1] : direction === 'side' ? [0, -1, 0] : [0.8, -0.65, 0.5]
      camera.setFocalPoint(x, y, center)
      camera.setPosition(x + radius * offset[0], y + radius * offset[1], center + radius * offset[2])
      camera.setViewUp(0, topView ? 1 : 0, topView ? 0 : 1)
      const span = Math.max(x1 - x0, y1 - y0)
      camera.setParallelScale((full ? 0.52 * radius : 0.6 * span) / Math.min(1, aspect))
      draw()
      return
    }
    camera.setFocalPoint(x, y, z)
    camera.setPosition(x, y, z + 2 * radius)
    camera.setViewUp(0, 1, 0)
    if (z1 > z0) {
      camera.azimuth(25)
      camera.elevation(22)
    }
    const scale = 0.61 * Math.max((x1 - x0 + (z1 - z0) / 2) / aspect, y1 - y0 + z1 - z0)
    camera.setParallelScale(surface ? 0.51 * radius / Math.min(1, aspect) : scale)
    draw()
  }
  let rightField = 1
  if (data.alternate) {
    const compare = element(actions, 'select')
    compare.setAttribute('aria-label', 'Compare with')
    for (const f of recipe.fields.slice(1)) element(compare, 'option', '', f.name)
    compare.onchange = () => {
      rightField = compare.selectedIndex + 1
      legends[1].querySelector('strong').textContent = recipe.fields[rightField].name
      select.onchange()
    }
  }
  select.onchange = (event) => {
    const field = recipe.fields[select.selectedIndex]
    if (event && onField && !recipe.paired) onField(field)
    panes.forEach((pane, j) => {
      const current = recipe.paired ? recipe.fields[j ? rightField : 0] : field
      const key = JSON.stringify([recipe.title, current.name, current.unit, current.association])
      if (!preferences.has(key)) preferences.set(key, {})
      pane.bind(current, preferences.get(key), zoomed)
    })
    draw()
  }
  if (deform) {
    deform(recipe.warp.factor)
    displacement(controls, recipe.warp, deform, draw)
  }
  const mesh = control(actions, 'Mesh', () => {
    const visible = !panes[0].material.getEdgeVisibility()
    panes.forEach(({ material }) => material.setEdgeVisibility(visible))
    mesh.setAttribute('aria-pressed', String(visible))
    draw()
  })
  mesh.setAttribute('aria-pressed', 'false')
  if (focus) {
    const domain = control(actions, 'Full domain', () => {
      zoomed = !zoomed
      domain.textContent = zoomed ? 'Full domain' : 'Reattachment'
      select.onchange()
      reset()
    })
  }
  control(actions, 'Reset view', () => {
    direction = 'detail'
    reset()
  })
  if (document.fullscreenEnabled && (!data.target || data.target === view || !view.previousElementSibling)) {
    const root = data.target || view
    const full = control(actions, 'Full screen', () => {
      if (document.fullscreenElement === root) document.exitFullscreen()
      else root.requestFullscreen()
    })
    cleanup.push(() => { root.onfullscreenchange = null })
    root.onfullscreenchange = () => {
      full.textContent = document.fullscreenElement === root ? 'Exit full screen' : 'Full screen'
    }
  }
  canvas.ondblclick = reset
  canvas.onkeydown = (event) => {
    const actions = {
      ArrowLeft: () => camera.azimuth(-10),
      ArrowRight: () => camera.azimuth(10),
      ArrowDown: () => camera.elevation(-10),
      ArrowUp: () => camera.elevation(10),
      '+': () => camera.zoom(1.15),
      '-': () => camera.zoom(1 / 1.15),
      Home: reset,
    }
    if (!Object.hasOwn(actions, event.key)) return
    event.preventDefault()
    actions[event.key]()
    draw()
  }
  window3d.resize()
  select.onchange()
  layers = fieldTools(controls, canvas, data, panes, cleanup, draw)
  if (data.coupling?.probe) {
    probe(canvas, controls, data, panes, interactor.getView(), cleanup)
    view.querySelector('.sim-help').textContent = 'Tap a field to probe · Drag to rotate · Pinch to zoom · Double-click to reset'
  }
  if (sections) {
    sliceControls(actions.parentElement, sections, (cells, bottom, top, iso, color) => {
      const wasSolid = !depth || depth[0] !== depth[1]
      const layoutChanged = surface !== iso || single !== Boolean(color)
      single = Boolean(color)
      surface = iso
      canvas.classList.toggle('sim-single', single)
      controls.classList.toggle('sim-single', single)
      panes.forEach((pane, i) => {
        const show = !single || recipe.fields[i].id === color
        legends[i].hidden = !show
        pane.renderer.setDraw(show)
        pane.renderer.setInteractive(show)
        pane.renderer.setViewport(single ? 0 : i / panes.length, 0, single ? 1 : (i + 1) / panes.length, 1)
      })
      depth = [bottom, top]
      model.getPolys().setData(cells)
      model.modified()
      if (layoutChanged || wasSolid !== (bottom !== top)) reset()
      else draw()
    }, data.view.isosurface, layers, recipe.fields)
  }
  if (data.track?.frame) {
    const overlay = recordedLayers(controls, data, panes[0], cleanup, draw)
    const arrays = recipe.fields.map((field) => model.getPointData().getArrayByName(field.name))
    data.updates.push((i) => {
      for (const [j, array] of arrays.entries()) array.setData(data.track.frame(i, j))
      for (const p of panes) p.paint(true)
      model.modified()
      if (overlay) overlay(i)
      else draw()
    })
  }
  if (series) {
    const arrays = recipe.fields.map((field) => model.getPointData().getArrayByName(field.name))
    if (recipe.paired) {
      rescale = control(actions, 'Rescale each frame', () => {
        const fit = rescale.getAttribute('aria-pressed') !== 'true'
        for (const pane of panes) pane.setRange(fit ? 'frame' : 'full')
        refresh()
      })
      rescale.setAttribute('aria-pressed', String(panes.every((p) => p.range.value === 'frame')))
      const update = (i) => {
        arrays.forEach((array, j) => {
          array.setData(series.frame(i, j))
          panes[j].paint(true)
        })
        model.modified()
        draw()
      }
      cleanup.push(phaseTimeline(view, series, update))
    } else {
      cleanup.push(timeline(view, series, (values) => {
        arrays[0].setData(values)
        panes[0].paint(true)
        model.modified()
        draw()
      }))
    }
  }
  reset()
  const observer = new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight) return
    window3d.resize()
    reset()
  })
  observer.observe(canvas)
  cleanup.push(() => observer.disconnect())
}
