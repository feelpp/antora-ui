# Site search

Use the shared UI bundle on every site. By default, the first query of at least two characters loads `search-index.json` from the root of **that Antora build**. The UI shows up to ten results. If the file is missing, empty or unreadable, the UI searches the current navigation titles and labels those results. Sites with Algolia DocSearch credentials use DocSearch unless Pagefind is explicitly enabled.

## Full-text search with Pagefind

For a large manual, install `@feelpp/antora-extensions@1.1.0` or later and use
the Feel++ UI bundle from v0.57.0 or later. A single registration selects
Pagefind for both the generator and the search box.

```yaml
antora:
  extensions:
    - require: '@feelpp/antora-extensions'
      pagefind: true
```

Publish the complete `pagefind/` directory alongside the HTML. The browser
loads its search module on the first query of at least two characters.
The **Latest first** setting searches the current edition of each manual
before showing matches from the archives. Results link to the matching section
and offer other editions of the same Antora page. An edition link opens that
page even if the search term occurs only in another version.

Use the manual selector to restrict results to one component. The version
selector offers current editions, archives and individual numbered versions.
For a retired component whose own newest version is still named `latest`,
replace `pagefind: true` with the following mapping.

```yaml
      pagefind:
        archive_components: [toolboxes-old, cases-old]
```

A custom `footer-scripts.hbs` should pass `data-search="pagefind"` on
`#site-script` when `env.SITE_PAGEFIND` is set and skip the Lunr and
DocSearch scripts. Without this setting, the default search behavior below
continues to apply. If the Pagefind files cannot load, users can still
search the current navigation titles.

## Enable Lunr page content search

Install `@feelpp/antora-extensions` in the documentation repository and register it **once** in the Antora playbook. An existing registration for Jupyter or listings with version 1.0.0 already enables the indexer. Keep its other options.

```yaml
site:
  url: https://example.org/project/
antora:
  extensions:
    - require: '@feelpp/antora-extensions'
      lunr:
        maxContentLength: 1000
        minContentLength: 50
```

Run the normal Antora build. The extension writes `search-index.json` on `sitePublished`. Publish the entire output directory, including this file. No extra indexing job is needed. The `lunr` options above are optional and show the defaults. Keep the default index filename for the bundled client.

### Sites that only need Lunr

For a site without a Feel++ Antora extension, install `@feelpp/antora-extensions@1.0.0` and add just this entry to its existing `antora.extensions` list.

```yaml
antora:
  extensions:
    - '@feelpp/antora-extensions/src/lunr'
```

Omit the `.js` suffix. Antora resolves a name ending in `.js` as a file relative to the playbook. Keep either the package registration or this search-only entry, never both. The separate `@feelpp/asciidoctor-extensions` package handles content conversion and does not build the index.

## Deployment and preview

Antora's `siteRootPath` gives the browser a relative route from each page to the output root. A site mounted at `/project/` loads `/project/search-index.json`. The same files served at `/` load `/search-index.json`. This prevents a different site's index at the host root from leaking into the results.

Keep `site.url` set to the public site URL. Current versions of the extension include its pathname in result URLs. The UI replaces this prefix with the actual preview or production path. It also handles older output-relative indexes. A project and a component may share a name, so `/course-data/course-data/index.html` can be the correct public result.

Sites with a custom `footer-scripts.hbs` should preserve `data-site-root-path="{{siteRootPath}}"` and `data-site-url="{{site.url}}"` on `#site-script`. Older footers using `data-ui-root-path` with the default `_` directory are supported.

## Verification

Run `npm run build:full` and `npm test` in this UI repository. The tests use Chromium to exercise the built JavaScript across deployment paths, local previews, missing indexes and DocSearch. The documentation build runs `npm run check:search` to verify that index entries resolve to published pages. The compatibility command `npm run build:search` runs the same Antora site build, so CI only needs the normal build command.

In a consuming site, open a nested page, search for a word that occurs in the body of another page, then follow a result. Repeat with the output directory served at `/`. A “navigation titles” label means the full index needs attention.
