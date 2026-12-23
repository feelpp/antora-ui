'use strict'

// A catalog may opt into shared, reviewed thumbnails while retaining the
// illustrations declared in its individual pages as fallbacks.
module.exports = (card, { data: { root } }) => {
  const directory = root.page.attributes?.['cards-image-directory']
  if (root.page.layout !== 'toolboxes' || !directory || !card.src) return
  const name = card.src.module === 'ROOT' ? card.src.relative.replace(/\.adoc$/, '') : card.src.module
  const file = root.contentCatalog.resolveResource(directory + '/' + name + '.png', {}, 'image', ['image'])
  return file?.pub?.url
}
