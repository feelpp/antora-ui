'use strict'

module.exports = (component, { data: { root } }) => {
  const local = root.site.components?.[component]
  return local?.url || 'https://docs.feelpp.org/' + component + '/'
}
