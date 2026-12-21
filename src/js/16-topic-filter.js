// SPDX-License-Identifier: MPL-2.0
;(function () {
  'use strict'
  function normalize (s) {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  }
  for (const bar of document.querySelectorAll('.topic-filter')) {
    const query = bar.querySelector('input')
    const type = bar.querySelector('select')
    const status = bar.querySelector('output')
    const types = new Set()
    const sections = Array.from(bar.parentNode.querySelectorAll('.topic-cards'), (grid) => {
      const cards = Array.from(grid.querySelectorAll('.page-card'), (card) => {
        const labels = (card.dataset.types || '').split(',').map((s) => s.trim()).filter(Boolean)
        labels.forEach((v) => types.add(v))
        const text = normalize([bar.dataset.keywords, grid.previousElementSibling.textContent,
          card.textContent, card.dataset.keywords, ...labels].join(' '))
        return { card, labels, text }
      })
      return { grid, cards }
    })
    const total = sections.reduce((n, group) => n + group.cards.length, 0)
    if (!total) continue
    for (const name of types) {
      const option = document.createElement('option')
      option.textContent = name
      type.append(option)
    }
    type.hidden = !types.size
    const filter = () => {
      const terms = normalize(query.value).split(' ')
      let count = 0
      for (const { grid, cards } of sections) {
        const start = count
        for (const { card, labels, text } of cards) {
          card.hidden = (type.value && !labels.includes(type.value)) || !terms.every((word) => text.includes(word))
          if (!card.hidden) count++
        }
        grid.previousElementSibling.hidden = grid.hidden = start === count
      }
      status.textContent = count + ' of ' + total + ' studies' + (count ? '' : '. Clear the search or change the filter.')
    }
    query.addEventListener('input', filter)
    type.addEventListener('change', filter)
    window.addEventListener('pageshow', filter)
    bar.hidden = false
    filter()
  }
})()
