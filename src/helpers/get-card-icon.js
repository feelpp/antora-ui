'use strict'

const names = new Set(['core', 'cfpdes', 'cfd', 'csm', 'electric', 'fsi', 'heatfluid', 'heat', 'hdg', 'maxwell',
  'multifluid', 'thermoelectric'])

module.exports = (card, { data: { root } }) => {
  // The icon collection is opt-in. The other catalogs retain their illustrations.
  if (root.page.layout !== 'toolboxes' || root.page.attributes['cards-icon-set'] !== 'toolboxes') return
  const name = card.src.module === 'ROOT' ? card.src.relative.replace(/\.adoc$/, '') : card.src.module
  if (names.has(name)) return root.uiRootPath + '/img/toolboxes/' + name + '.svg'
}
