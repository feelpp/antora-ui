/* global ResizeObserver, fetch */
import '@kitware/vtk.js/Rendering/OpenGL/Profiles/Geometry'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'
import { readScene } from './dataset.js'

// Keep the legend and the rendered colors on the same piecewise RGB scale.
const colors = ['#222462', '#245ebb', '#149eb2', '#4bc18a', '#b8d85d', '#ffdf58']
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 3, useGrouping: false })
const format = (value) => Math.abs(value) < 1e-12 ? '0' : number.format(value)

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
  for (const field of recipe.fields) {
    element(select, 'option', '', field.name + (field.unit ? ' (' + field.unit + ')' : ''))
  }
  if (recipe.fields.length === 1) select.disabled = true
  const legend = element(controls, 'div', 'sim-legend')
  legend.setAttribute('aria-live', 'polite')
  element(legend, 'div', 'sim-ramp').style.background = 'linear-gradient(to right,' + colors.join(',') + ')'
  const ticks = element(legend, 'div', 'sim-ticks')
  element(parent, 'div', 'sim-help', 'Drag to rotate · Scroll or pinch to zoom · Double-click to reset')
  return { canvas, select, ticks, controls, actions }
}

function scale (values, ticks) {
  const [min, max] = values.getRange()
  const lookup = vtkColorTransferFunction.newInstance()
  colors.forEach((hex, i) => {
    const [r, g, b] = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
    lookup.addRGBPoint(min + (max - min || 1) * i / (colors.length - 1), r, g, b)
  })
  ticks.replaceChildren()
  for (const x of [min, (min + max) / 2, max]) element(ticks, 'span', '', format(x))
  return lookup
}

function displacement (controls, warp, deform, draw) {
  const label = element(controls, 'label', 'sim-warp', 'Deformation')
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
}

export async function show (view, url) {
  const response = await fetch(url, { credentials: 'omit' })
  if (!response.ok || Number(response.headers.get('Content-Length')) > 16 * 1024 * 1024) {
    throw new Error('Scene download failed')
  }
  const { model, recipe, deform } = readScene(new Uint8Array(await response.arrayBuffer()))
  view.replaceChildren()
  const { canvas, select, ticks, controls, actions } = frame(view, recipe)
  const window3d = vtkGenericRenderWindow.newInstance({
    background: [0.964, 0.977, 0.99],
    listenWindowResize: false,
  })
  window3d.setContainer(canvas)
  // Probe the same canvas that VTK will render into.
  if (!canvas.querySelector('canvas').getContext('webgl2')) {
    window3d.delete()
    throw new Error('WebGL unavailable')
  }
  const renderer = window3d.getRenderer()
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(model)
  mapper.setUseLookupTableScalarRange(true)
  mapper.setColorModeToMapScalars()
  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)
  const material = actor.getProperty()
  material.setEdgeColor(0.13, 0.19, 0.28)
  material.setAmbient(0.82)
  material.setDiffuse(0.18)
  renderer.addActor(actor)
  const camera = renderer.getActiveCamera()
  camera.setParallelProjection(true)
  const draw = () => {
    renderer.resetCameraClippingRange()
    window3d.getRenderWindow().render()
  }
  function reset () {
    const [x0, x1, y0, y1, z0, z1] = model.getBounds()
    const x = (x0 + x1) / 2
    const y = (y0 + y1) / 2
    const z = (z0 + z1) / 2
    const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0)
    const aspect = canvas.clientWidth / canvas.clientHeight
    camera.setFocalPoint(x, y, z)
    camera.setPosition(x, y, z + 2 * radius)
    camera.setViewUp(0, 1, 0)
    if (z1 > z0) {
      camera.azimuth(25)
      camera.elevation(22)
    }
    camera.setParallelScale(0.61 * Math.max((x1 - x0 + (z1 - z0) / 2) / aspect, y1 - y0 + z1 - z0))
    draw()
  }
  select.onchange = () => {
    const field = recipe.fields[select.selectedIndex]
    const cell = field.association === 'cell'
    const values = (cell ? model.getCellData() : model.getPointData()).getArrayByName(field.name)
    if (cell) mapper.setScalarModeToUseCellFieldData()
    else mapper.setScalarModeToUsePointFieldData()
    mapper.setColorByArrayName(field.name)
    mapper.setLookupTable(scale(values, ticks))
    draw()
  }
  if (deform) {
    deform(recipe.warp.factor)
    displacement(controls, recipe.warp, deform, draw)
  }
  const mesh = control(actions, 'Mesh', () => {
    material.setEdgeVisibility(!material.getEdgeVisibility())
    mesh.setAttribute('aria-pressed', String(material.getEdgeVisibility()))
    draw()
  })
  mesh.setAttribute('aria-pressed', 'false')
  control(actions, 'Reset view', reset)
  if (document.fullscreenEnabled) {
    const full = control(actions, 'Full screen', () => {
      if (document.fullscreenElement === view) document.exitFullscreen()
      else view.requestFullscreen()
    })
    view.onfullscreenchange = () => {
      full.textContent = document.fullscreenElement === view ? 'Exit full screen' : 'Full screen'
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
  reset()
  const observer = new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight) return
    window3d.resize()
    reset()
  })
  observer.observe(canvas)
}
