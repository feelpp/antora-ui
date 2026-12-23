'use strict'

module.exports = (version, { data: { root } }) => {
  const { contentCatalog } = root
  return contentCatalog.getById({
    component: 'user',
    version: version === 'default' ? contentCatalog.getComponent('user')?.latest.version : version,
    family: 'page',
    module: 'ROOT',
    relative: 'index.adoc',
  })
}
