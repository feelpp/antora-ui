'use strict'

module.exports = (spec, { data, hash: context }) => {
  if (!spec) return
  if (/^https?:\/\//.test(spec)) return spec
  const { contentCatalog, page } = data.root
  if (page.component) {
    context = Object.assign({ component: page.component.name, version: page.version, module: page.module }, context)
  }
  // An explicit component without a version normally resolves to its latest
  // edition. For a card referencing its own component retain the card edition.
  if (context.component && context.version != null && spec.startsWith(context.component + ':') &&
      spec.indexOf(':', context.component.length + 1) !== -1) {
    spec = (context.version || '_') + '@' + spec
  }
  const file = contentCatalog.resolveResource(spec, context, 'page', ['page', 'attachment', 'image'])
  if (file) {
    return file.pub.url
  }
}
