// SPDX-License-Identifier: MPL-2.0
/* global fetch, crypto, AbortController, Option */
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

async function download (url, run, signal) {
  const { size, sha256 } = run.scene
  if (!Number.isInteger(size) || size <= 0 || size > maxBytes || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid scene metadata')
  }
  const bytes = await read(url, size, signal)
  if (bytes.length !== size) throw new Error('Incomplete archive')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hex !== sha256) throw new Error('Incorrect checksum')
  if (!signal.aborted) return readFields(bytes, run)
}

export function study (view, url, render) {
  view.innerHTML = `
    <div class="sim-variant"><label>Run <select disabled></select></label><a hidden></a></div>
    <p role="status">Loading study…</p>
    <div class="sim-result"></div>`
  const select = view.querySelector('select')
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

  async function change (run) {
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
      if (!href) throw new Error('Missing file')
      const data = await download(href, run, signal)
      if (signal.aborted) return
      status.hidden = true
      dispose = render(result, data)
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
        !key || !run || typeof run !== 'object' || Array.isArray(run) || !(run.scene || run.archive))) {
        throw new Error('Invalid study index')
      }
      runs.forEach(([key, run]) => select.add(new Option(run.title || key, key)))
      select.disabled = runs.length === 1
      select.onchange = () => change(runs[select.selectedIndex][1])
      select.onchange()
    } catch (error) {
      if (!signal.aborted) status.textContent = 'Cannot read this study. Use the data index below.'
    }
  }
  start(pending.signal)
  return clear
}
