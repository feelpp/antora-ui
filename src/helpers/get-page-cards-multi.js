'use strict'

function splitTags (val) {
  if (!val) return []
  return String(val)
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

// Across-component catalogs show a logical page once, using Antora's
// preferred version and linking any other published editions of that page.
function groupEditions (pages, catalog) {
  const groups = new Map()
  for (const page of pages) {
    const { component, module, relative } = page.src
    const key = JSON.stringify([component, module, relative || page.pub.url])
    const matches = groups.get(key) || []
    matches.push(page)
    groups.set(key, matches)
  }
  return [...groups.values()].map((matches) => {
    const { src } = matches[0]
    const component = catalog.getComponent(src.component)
    if (!component || !src.relative) return matches[0]
    const preferred = matches.find((page) => page.src.version === component.latest.version) ||
      component.versions.map(({ version }) => matches.find((page) => page.src.version === version)).find(Boolean) ||
      matches[0]
    const versions = [component.latest, ...component.versions.filter((version) => version !== component.latest)]
    const editions = versions.map(({ version, displayVersion }) => {
      const file = catalog.getById({ component: src.component, module: src.module, relative: src.relative, version, family: 'page' })
      if (file?.out && file.pub?.url) {
        return { url: file.pub.url, label: displayVersion, preferred: version === preferred.src.version }
      }
    }).filter(Boolean)
    return editions.length > 1 ? { ...preferred, title: preferred.title, editions } : preferred
  })
}

// Select component start pages independently of tags on nested manual pages.
function componentCards (names, catalog) {
  return [...new Set(names)].map((name) => {
    const component = catalog.getComponent(name)
    if (!component) return
    const versions = [component.latest, ...component.versions.filter((version) => version !== component.latest)]
    const starts = versions.map((version) => ({ version, page: version.startPage }))
      .filter(({ page }) => page?.out && page.pub?.url && page.asciidoc)
    if (!starts.length) return
    const { page: preferred } = starts[0]
    const attributes = { ...preferred.asciidoc.attributes }
    // Older editions can precede the introduction of gallery metadata.
    const illustration = starts.find(({ page }) => page.asciidoc.attributes['page-illustration'])?.page
    const description = starts.find(({ page }) => page.asciidoc.attributes.description)?.page
    if (illustration) attributes['page-illustration'] = illustration.asciidoc.attributes['page-illustration']
    if (description) attributes.description = description.asciidoc.attributes.description
    const editions = starts.map(({ version, page }) => ({
      url: page.pub.url, label: version.displayVersion, preferred: page === preferred,
    }))
    return {
      ...preferred,
      title: preferred.title,
      asciidoc: { ...preferred.asciidoc, attributes },
      illustrationSource: illustration?.src,
      editions: editions.length > 1 ? editions : undefined,
    }
  }).filter(Boolean)
}

module.exports = function () {
  // backward-compatible argument parsing:
  // (parentPage, tags, withinParentModule = true, acrossComponents = false, options)
  const args = Array.prototype.slice.call(arguments)
  const options = args[args.length - 1]
  const root = options && options.data && options.data.root
  const { contentCatalog } = root || {}

  const parentPage = args[0]
  const tags = args[1]
  let withinParentModule = args[2]
  let acrossComponents = false
  if (args.length >= 5) {
    acrossComponents = !!args[3]
  } else if (typeof args[3] === 'boolean') {
    // helper was called with 4 args and no options (unlikely), but handle it
    acrossComponents = !!args[3]
  }

  // If the parent page declares a page-level attribute to opt into across-components
  // behavior, honor it when acrossComponents wasn't explicitly set by the caller.
  if (!acrossComponents) {
    const attrAcross =
      parentPage.asciidoc?.attributes?.['page-cards-across-components'] ||
      parentPage.asciidoc?.attributes?.['cards-across-components'] ||
      parentPage.attributes?.['page-cards-across-components'] ||
      parentPage.attributes?.['cards-across-components']
    if (typeof attrAcross !== 'undefined') {
      // treat any value other than the string 'false' as true
      acrossComponents = !(String(attrAcross).toLowerCase() === 'false')
    }
  }

  if (withinParentModule === undefined) withinParentModule = true

  // Determine array of requested tags: prefer page-cards-tag, fallback to cards-tag, fallback to argument
  const cardsTagRaw =
    parentPage.asciidoc?.attributes?.['page-cards-tag'] ||
    parentPage.asciidoc?.attributes?.['cards-tag'] ||
    parentPage.attributes?.['page-cards-tag'] ||
    parentPage.attributes?.['cards-tag'] ||
    tags

  const cardsTags = splitTags(cardsTagRaw || '')
  if (!cardsTags.length) return []

  const components = splitTags(parentPage.asciidoc?.attributes?.['page-cards-components'] ||
    parentPage.attributes?.['page-cards-components'] || parentPage.attributes?.['cards-components'])
  if (acrossComponents && components.length) {
    return [{ tag: cardsTags[0], pages: componentCards(components, contentCatalog) }]
  }

  // Parent tags: prefer page-tags, fallback to tags
  const parentTags =
    splitTags(
      parentPage.asciidoc?.attributes?.['page-tags'] ||
      parentPage.attributes?.['page-tags'] ||
      parentPage.attributes.tags
    )

  const within = (withinParentModule === true) || String(withinParentModule) !== 'false'

  const makePagesForTag = function (cardsTag) {
    let pages = contentCatalog.getPages(function ({ asciidoc, out, src }) {
      if (!out || !asciidoc) return
      // if acrossComponents is false, restrict to same component/version as the parent page
      if (!acrossComponents) {
        // Determine parent component/version with fallbacks so modules in the
        // same component are detected even when componentVersion is empty.
        const parentCompName =
          parentPage.componentVersion?.name || parentPage.attributes?.['component-name'] || parentPage.component || ''
        const parentCompVersion =
          parentPage.componentVersion?.version || parentPage.attributes?.['component-version'] || parentPage.attributes?.version || ''

        if (parentCompName && src.component !== parentCompName) return
        if (parentCompVersion && src.version !== parentCompVersion) return
      }
      if (within && src.module !== parentPage.module) return

      // Prefer page-tags, fallback to tags
      const pageTags = splitTags(
        asciidoc.attributes['page-tags'] ||
        asciidoc.attributes.tags
      )

      // Only include if the page has the desired tag
      if (!pageTags.includes(cardsTag)) return

      // Allow pages to opt out of appearing as cards using a page attribute
      const excludeCardsAttr = asciidoc.attributes['page-cards-exclude'] || asciidoc.attributes['exclude-from-cards']
      if (typeof excludeCardsAttr !== 'undefined' && String(excludeCardsAttr).toLowerCase() === 'true') return

      // If the page declares parent-catalogs, enforce that at least one of those
      // parent-catalog names matches a tag on the parent page. This prevents
      // manuals that belong to other catalogs from showing up in this catalog.
      const parentCatalogs =
        splitTags(
          asciidoc.attributes['parent-catalogs'] ||
          asciidoc.attributes['page-parent-catalogs']
        )
      if (
        parentCatalogs.length &&
        !parentCatalogs.some(function (cat) { return parentTags.includes(cat) })
      ) {
        return
      }

      return true
    }).sort(function (a, b) {
      // Sort by page-cards-order if present, otherwise by title
      const aOrder = a.asciidoc?.attributes?.['page-cards-order']
      const bOrder = b.asciidoc?.attributes?.['page-cards-order']
      if (aOrder !== undefined && bOrder !== undefined) {
        const aNum = Number(aOrder)
        const bNum = Number(bOrder)
        if (!isNaN(aNum) && !isNaN(bNum) && aNum !== bNum) return aNum - bNum
      } else if (aOrder !== undefined) {
        return -1
      } else if (bOrder !== undefined) {
        return 1
      }
      return (a.title || '').localeCompare(b.title || '')
    })

    // Exclude the parent page itself from the results (avoid showing the
    // catalog root as one of its own cards).
    const filtered = pages.filter(function (p) {
      try {
        const parentUrl = parentPage.pub && parentPage.pub.url
        const pageUrl = p.pub && p.pub.url
        if (parentUrl && pageUrl && parentUrl === pageUrl) return false
      } catch (e) {}
      return true
    })
    pages = acrossComponents ? groupEditions(filtered, contentCatalog) : filtered

    // Pad to 3-column grid
    if (pages && pages.length > 0) {
      while (pages.length % 3 !== 0) {
        pages.push({
          empty: true,
          title: 'MANUAL',
          color: '#1dffbf',
          id: 'manual',
        })
      }
    }
    // Debug logging when enabled
    try {
      if (process && process.env && process.env.ANTORA_DEBUG_PAGE_CARDS === '1') {
        /* eslint-disable no-console */
        console.log('[get-page-cards-multi] tag=%s -> pages=%d (including padding)', cardsTag, pages.length)
        pages.forEach(function (p, i) {
          console.log('[get-page-cards-multi]   page[%d] title=%s id=%s empty=%s url=%s', i, p.title || '(no-title)', p.id || '(no-id)', !!p.empty, (p.pub && p.pub.url) || '(no-url)')
        })
        /* eslint-enable no-console */
      }
    } catch (e) {
      // ignore
    }
    return pages
  }
  // Build groups for each tag including optional title from parent page attributes
  const groups = cardsTags.map(function (tag) {
    // Note: Antora strips the 'page-' prefix when storing page attributes
    // So :page-cards-catalog-title: becomes page.attributes['cards-catalog-title']
    const titleKey = `page-cards-${tag}-title`
    const titleKeyWithoutPagePrefix = `cards-${tag}-title`
    const title = parentPage.asciidoc?.attributes?.[titleKey] ||
                  parentPage.asciidoc?.attributes?.[titleKeyWithoutPagePrefix] ||
                  parentPage.attributes?.[titleKey] ||
                  parentPage.attributes?.[titleKeyWithoutPagePrefix]

    return { tag, title, pages: makePagesForTag(tag) }
  }).filter((g) => g.pages && g.pages.length)

  // More debug: log summary of what we built
  try {
    if (process && process.env && process.env.ANTORA_DEBUG_PAGE_CARDS === '1') {
      /* eslint-disable no-console */
      console.log('[get-page-cards-multi] parent=%s module=%s tags=%s within=%s across=%s groups=%d',
        parentPage.attributes?.['component-name'] || parentPage.componentVersion?.name || parentPage.component || '(unknown)',
        parentPage.module || '(unknown)',
        cardsTags.join(','),
        within,
        acrossComponents,
        groups.length)
      groups.forEach(function (g) {
        console.log('[get-page-cards-multi] group %s -> title=%s pages=%d', g.tag, g.title || '(no-title)', g.pages.length)
      })
      /* eslint-enable no-console */
    }
  } catch (e) {}

  return groups
}
