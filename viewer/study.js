// SPDX-License-Identifier: MPL-2.0
/* global fetch, crypto, AbortController, Option */
import { profiles, samples } from './comparison.js'
import { readCoupling } from './coupled.js'
import { readSurface } from './dataset.js'
import { maxBytes, readFields } from './fields.js'

async function read (url, limit, signal) {
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (!response.ok || Number(response.headers.get('Content-Length')) > limit) {
    if (response.body) await response.body.cancel()
    throw new Error('Bad response')
  }
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > limit) {
      await reader.cancel()
      throw new Error('Download too large')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

// A local index can use adjacent attachments or public Girder file identifiers.
function resource (asset, manifest) {
  if (asset && /^[a-f0-9]{24}$/.test(asset.file_id)) {
    return 'https://girder.math.unistra.fr/api/v1/file/' + asset.file_id + '/download'
  }
  if (asset && typeof asset.href === 'string') {
    const url = new URL(asset.href, manifest)
    if (url.origin === window.location.origin && /^https?:$/.test(url.protocol)) return url.href
  }
}

async function verified (url, { size, sha256 }, signal, limit = maxBytes) {
  if (!Number.isInteger(size) || size <= 0 || size > limit || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid scene metadata')
  }
  const bytes = await read(url, size, signal)
  if (bytes.length !== size) throw new Error('Incomplete archive')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hex !== sha256) throw new Error('Incorrect checksum')
  signal.throwIfAborted()
  return bytes
}

async function download (url, run, signal) {
  const href = resource(run.scene, url)
  if (!href) throw new Error('Missing file')
  const bytes = await verified(href, run.scene, signal)
  let data
  if (run.scene.format === 'surface-1') {
    data = readSurface(bytes, run)
    if (run.coupling) {
      const { href, file_id: id } = run.coupling
      if (id || typeof href !== 'string' || !/^[\w-]+\.json$/.test(href)) throw new Error('Expected adjacent field data')
      const extra = await verified(resource(run.coupling, url), run.coupling, signal, 8 * 1024 * 1024)
      readCoupling(data, run, JSON.parse(new TextDecoder().decode(extra)))
    } else if (run.view?.pair || run.view?.probe) throw new Error('Missing coupled field data')
    if (run.samples) {
      const path = resource(run.samples, url)
      if (!path || run.profiles || run.group) throw new Error('Expected an independent table')
      const table = new TextDecoder().decode(await verified(path, run.samples, signal, 512 * 1024))
      Object.assign(data, samples(table, run.samples, data.time))
    }
  } else data = readFields(bytes, run)
  if (run.profiles) {
    if (!Array.isArray(run.profiles) || !run.profiles.length || run.profiles.length > 3) throw new Error('Invalid profiles')
    const csv = []
    for (const asset of run.profiles) {
      const path = resource(asset, url)
      if (!path) throw new Error('Missing profile')
      csv.push(new TextDecoder().decode(await verified(path, asset, signal, 512 * 1024)))
    }
    data.profiles = profiles(csv, run)
    data.probe = run.probe
  }
  if (run.overlays) {
    const { lines, surface } = run.overlays
    if ((lines != null && (typeof lines !== 'boolean' || (lines && !data.lines))) ||
      (surface != null && (!data.volume || !Number.isFinite(surface) || surface <= 0 || surface > 1))) {
      throw new Error('Invalid overlay or missing field')
    }
    data.overlays = { lines, surface }
  }
  return data
}

export function study (view, url, render) {
  view.innerHTML = `
    <div class="sim-variant"><label>Run <select disabled></select></label><a hidden></a></div>
    <div class="sim-compare" hidden><label>Compare with <select></select></label></div>
    <p role="status">Loading study…</p>
    <div class="sim-result"></div>`
  const select = view.querySelector('select')
  const group = view.querySelector('.sim-compare')
  const compare = group.querySelector('select')
  const link = view.querySelector('a')
  const status = view.querySelector('p')
  const result = view.querySelector('.sim-result')
  let pending = new AbortController()
  let dispose
  function clear () {
    pending.abort()
    if (dispose) dispose()
    dispose = null
    result.replaceChildren()
  }

  async function change (run, companions) {
    clear()
    pending = new AbortController()
    const { signal } = pending
    const href = resource(run.scene || run.archive, url)
    link.hidden = !href
    if (href) {
      link.href = href
      link.textContent = run.scene ? 'Download fields' : 'Download run'
    }
    status.hidden = false
    if (!run.scene) {
      status.textContent = 'No field archive for this run. Consult the measurements in the study.'
      return
    }
    status.textContent = 'Checking the field archive…'
    try {
      const data = []
      for (const entry of [run, ...companions]) {
        data.push(await download(url, entry, signal))
        if (signal.aborted) return
      }
      if (signal.aborted) return
      status.hidden = true
      dispose = render(result, data[0], data.slice(1))
    } catch (error) {
      if (signal.aborted) return
      result.replaceChildren()
      status.hidden = false
      status.textContent = 'Cannot display these fields. Check the archive and WebGL support, or use the downloads.'
    }
  }

  async function start (signal) {
    try {
      if (new URL(url).origin !== window.location.origin) throw new Error('Expected a local study index')
      const bytes = await read(url, 512 * 1024, signal)
      if (signal.aborted) return
      const runs = Object.entries(JSON.parse(new TextDecoder().decode(bytes)))
      if (!runs.length || runs.length > 200 || runs.some(([key, run]) =>
        !key || key === '*' || !run || typeof run !== 'object' || Array.isArray(run) || !(run.scene || run.archive) ||
        (run.group != null && (typeof run.group !== 'string' || !run.group.trim() || !run.scene?.format)))) {
        throw new Error('Invalid study index')
      }
      runs.forEach(([key, run]) => select.add(new Option(run.title || key, key)))
      select.disabled = runs.length === 1
      select.onchange = () => {
        const run = runs[select.selectedIndex][1]
        const choices = runs.filter(([, other]) => run.group && other !== run && other.group === run.group &&
          other.scene?.format === run.scene?.format)
        group.hidden = !choices.length
        compare.replaceChildren(new Option('Single run', ''))
        for (const [key, other] of choices) compare.add(new Option(other.title || key, key))
        if (run.compareAll && choices.length > 1 && choices.length <= 3) compare.add(new Option('All runs', '*'))
        if (choices.some(([key]) => key === run.compare)) compare.value = run.compare
        compare.onchange = () => {
          group.querySelectorAll('a').forEach((a) => a.remove())
          const selected = choices.filter(([key]) => compare.value === '*' || compare.value === key).slice(0, 3)
          for (const [key, other] of selected) {
            const a = document.createElement('a')
            const href = resource(other.scene, url)
            if (!href) continue
            a.href = href
            a.textContent = 'Download ' + (other.title || key)
            group.append(a)
          }
          change(run, selected.map(([, other]) => other))
        }
        compare.onchange()
      }
      select.onchange()
    } catch (error) {
      if (!signal.aborted) status.textContent = 'Cannot read this study. Use the data index below.'
    }
  }
  start(pending.signal)
  return clear
}
