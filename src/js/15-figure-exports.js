/*
 * SPDX-FileContributor: Christophe Prud'homme <christophe.prudhomme@feelpp.org>
 * SPDX-FileCopyrightText: 2026 University of Strasbourg
 * SPDX-License-Identifier: MPL-2.0
 */

;(function () {
  'use strict'

  // Keep the author's download links in place even if JavaScript or the clipboard is unavailable.
  for (const group of document.querySelectorAll('.doc .paragraph.figure-exports')) {
    const sources = []
    for (const link of group.querySelectorAll('a[href]')) {
      const match = /\.(csv|tex|typ)$/i.exec(link.pathname)
      if (!match || link.origin !== window.location.origin) continue
      if (!link.hasAttribute('download')) link.setAttribute('download', '')
      const format = match[1].toLowerCase()
      if (format !== 'csv' && /^https?:$/.test(link.protocol)) sources.push({ format, link })
    }
    if (sources.length) enhance(group, sources)
  }

  function enhance (group, sources) {
    const controls = document.createElement('div')
    controls.className = 'figure-copy'
    controls.setAttribute('data-pagefind-ignore', '')
    const status = document.createElement('div')
    status.setAttribute('role', 'status')
    const source = document.createElement('textarea')
    source.hidden = source.readOnly = true
    source.rows = 6
    source.spellcheck = false
    for (const { format, link } of sources) {
      const name = format === 'tex' ? 'LaTeX' : 'Typst'
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Copy ' + name
      button.addEventListener('click', async () => {
        if (controls.hasAttribute('aria-busy')) return
        controls.setAttribute('aria-busy', 'true')
        source.hidden = true
        source.value = ''
        status.textContent = 'Loading ' + name + '…'
        const url = link.href
        const controller = new window.AbortController()
        const timeout = setTimeout(() => controller.abort(), 10000)
        try {
          const text = await fragment(url, format, controller.signal)
          if (url !== link.href || !group.isConnected) {
            status.textContent = 'Figure changed. Select the source again.'
            return
          }
          try {
            await navigator.clipboard.writeText(text)
            status.textContent = name + ' copied.' + (format === 'tex' ? ' Include pgfplots in the preamble.' : '')
          } catch {
            source.value = text
            source.setAttribute('aria-label', name + ' figure source')
            source.hidden = false
            source.focus()
            source.select()
            status.textContent = 'Automatic copy unavailable. Copy the selected ' + name + ' source.'
          }
        } catch {
          status.textContent = 'Could not load a ' + name + ' figure. Use the file link above.'
        } finally {
          clearTimeout(timeout)
          controls.removeAttribute('aria-busy')
        }
      })
      controls.append(button)
    }
    controls.append(status, source)
    group.append(controls)
  }

  async function fragment (url, format, signal) {
    const response = await window.fetch(url, { mode: 'same-origin', redirect: 'error', signal })
    if (!response.ok || /text\/html/i.test(response.headers.get('Content-Type'))) throw new Error('Invalid source')
    const text = (await response.text()).replace(/\r\n/g, '\n')
    // Copy the self-contained drawing, never a document preamble or page settings.
    if (format === 'tex') {
      const picture = text.match(/^(?:% Requires [^\n]*\n)?\\begin\{tikzpicture\}[\s\S]*?^\\end\{tikzpicture\}$/gm)
      if (picture && picture.length === 1) return picture[0] + '\n'
    } else {
      const block = text.replace(/^#set page\([^\n]*\)\n/, '').trim()
      if (block.startsWith('#block(') && block.endsWith(']')) return block + '\n'
    }
    throw new Error('Expected one figure')
  }
})()
