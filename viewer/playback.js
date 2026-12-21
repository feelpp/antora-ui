// SPDX-License-Identifier: MPL-2.0
/* global requestAnimationFrame, cancelAnimationFrame, performance */

// Seek by index, label by recorded time. The display rate is independent of
// the units of the model and never changes the sample used for a measurement.
export function playback (parent, series, draw) {
  const { frames, time, interval, initial } = series
  const last = frames - 1
  const controls = document.createElement('div')
  controls.className = 'sim-playback'
  controls.innerHTML = `
    <button type="button">Play</button>
    <input type="range" min="0" step="1" aria-label="Saved time">
    <output></output>`
  parent.prepend(controls)
  const play = controls.querySelector('button')
  const slider = controls.querySelector('input')
  if (series.snapshot) slider.setAttribute('aria-label', 'Measurement time')
  slider.max = last
  const output = controls.querySelector('output')
  let frame = initial
  let animation
  let delay = interval * 1000
  const steps = []
  if (series.history) {
    const navigation = document.createElement('div')
    navigation.className = 'sim-steps'
    controls.after(navigation)
    for (const [label, offset] of [['First', -last], ['Previous', -1], ['Next', 1], ['Last', last]]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.onclick = () => seek(frame + offset)
      navigation.append(button)
      steps.push({ button, offset })
    }
    const rate = document.createElement('select')
    rate.setAttribute('aria-label', 'Playback rate in frames per second')
    for (const fps of [2, 5, 10, 20]) {
      const option = document.createElement('option')
      option.value = fps
      option.textContent = fps + ' fps'
      rate.append(option)
    }
    rate.value = 1 / interval
    rate.onchange = () => {
      const running = animation != null
      stop()
      delay = 1000 / Number(rate.value)
      if (running) start()
    }
    navigation.append(rate)
  }
  function show (i) {
    frame = Math.max(0, Math.min(last, i))
    const label = series.history ? 't = ' + time(frame) + (series.unit ? ' ' + series.unit : '') : time(frame) + ' s'
    slider.value = frame
    slider.setAttribute('aria-valuetext', label)
    output.textContent = label + ' · ' + (frame + 1) + ' / ' + frames
    steps.forEach(({ button, offset }) => { button.disabled = offset < 0 ? !frame : frame === last })
    draw(frame, label)
  }
  function stop () {
    cancelAnimationFrame(animation)
    animation = null
    play.textContent = 'Play'
  }
  function seek (index) {
    stop()
    show(index)
  }
  function start () {
    if (frame === last) show(0)
    const start = performance.now()
    const first = frame
    play.textContent = 'Pause'
    function tick (now) {
      const next = first + Math.floor(Math.max(0, now - start) / delay)
      if (next !== frame) show(next)
      if (frame === last) stop()
      else animation = requestAnimationFrame(tick)
    }
    animation = requestAnimationFrame(tick)
  }
  play.onclick = () => animation == null ? start() : stop()
  slider.oninput = () => seek(slider.valueAsNumber)
  document.addEventListener('visibilitychange', stop)
  show(initial)
  return {
    seek,
    dispose () {
      stop()
      document.removeEventListener('visibilitychange', stop)
    },
  }
}
