import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  exportUrl,
  localePageUrl,
  parseProjectLines,
  projectFileName,
  readSubProjects,
  readTranslationSet,
  workIn,
} from '../../src/wporg/projects.js'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', 'fixtures', 'wporg', name), 'utf8')

describe('parseProjectLines', () => {
  it('reads a bare slug as a project of unknown type', () => {
    expect(parseProjectLines('koji')).toEqual([{ slug: 'koji' }])
  })

  // The two shapes a browser shows when you are looking at a project.
  it('reads a locale page URL', () => {
    expect(parseProjectLines('https://translate.wordpress.org/locale/tr/default/wp-themes/koji/')).toEqual([
      { type: 'wp-themes', slug: 'koji' },
    ])
  })

  it('reads a project URL, branch included', () => {
    expect(
      parseProjectLines('https://translate.wordpress.org/projects/wp-plugins/contact-form-7/dev/tr/default/'),
    ).toEqual([{ type: 'wp-plugins', slug: 'contact-form-7', branch: 'dev' }])
  })

  it('keeps a readme branch when a URL names one', () => {
    expect(
      parseProjectLines('https://translate.wordpress.org/projects/wp-plugins/contact-form-7/dev-readme/tr/default/'),
    ).toEqual([{ type: 'wp-plugins', slug: 'contact-form-7', branch: 'dev-readme' }])
  })

  // The short form the tables print, and the one #33's own example used: it
  // was read as a slug with a slash in it and reported as not found.
  it('reads the short type/slug[/branch] form', () => {
    expect(
      parseProjectLines(['wp-plugins/Stocktake-For-WooCommerce', 'wp-plugins/acme/stable-readme', 'wp-themes/koji'].join('\n')),
    ).toEqual([
      { type: 'wp-plugins', slug: 'stocktake-for-woocommerce' },
      { type: 'wp-plugins', slug: 'acme', branch: 'stable-readme' },
      { type: 'wp-themes', slug: 'koji' },
    ])
  })

  // A theme has no branch, and an unknown type is no project shape at all:
  // both are kept whole, so they are reported as not found, not dropped.
  it('keeps a short form it cannot read as a slug of itself', () => {
    expect(parseProjectLines('wp-themes/koji/dev\nother/forums')).toEqual([{ slug: 'wp-themes/koji/dev' }, { slug: 'other/forums' }])
  })

  // Core, meta and app projects have a path of any depth and no sub-project to
  // choose, so the path is the whole name.
  it('reads the path of a core, meta or app project', () => {
    expect(parseProjectLines('wp/dev\nWP/dev/admin/network/\nmeta/forums\napps/ios/release-notes')).toEqual([
      { type: 'wp', slug: 'dev' },
      { type: 'wp', slug: 'dev/admin/network' },
      { type: 'meta', slug: 'forums' },
      { type: 'apps', slug: 'ios/release-notes' },
    ])
  })

  // The locale and set at the end are not part of the path. Without them,
  // admin/network must not be taken for a locale and a set.
  it('reads the URL of a core, meta or app project, with or without a locale', () => {
    const at = 'https://translate.wordpress.org'
    expect(
      parseProjectLines(
        [
          `${at}/projects/wp/dev/hi/default/?filters%5Bstatus%5D=waiting`,
          `${at}/projects/wp/dev/admin/network/`,
          `${at}/projects/meta/forums/nl/formal`,
          `${at}/locale/tr/default/apps/android/dev/`,
        ].join('\n'),
      ),
    ).toEqual([
      { type: 'wp', slug: 'dev' },
      { type: 'wp', slug: 'dev/admin/network' },
      { type: 'meta', slug: 'forums' },
      { type: 'apps', slug: 'android/dev' },
    ])
  })

  it('keeps a URL that names only a group of projects as a slug of itself', () => {
    const url = 'https://translate.wordpress.org/projects/meta/'
    expect(parseProjectLines(url)).toEqual([{ slug: url }])
  })

  // Pasted lists arrive with whatever line endings and padding the source had.
  it('reads a list pasted with CRLF, tabs and trailing spaces like a clean one', () => {
    expect(parseProjectLines('koji\r\n\tsydney  \r\n  \r\nloose\t')).toEqual([
      { slug: 'koji' },
      { slug: 'sydney' },
      { slug: 'loose' },
    ])
  })

  it('reads a URL with a query string, a fragment, or no trailing slash', () => {
    expect(
      parseProjectLines(
        [
          'https://translate.wordpress.org/projects/wp-themes/koji/tr/default/?filters%5Bstatus%5D=waiting',
          'https://translate.wordpress.org/locale/tr/default/wp-themes/sydney#top',
          'https://translate.wordpress.org/locale/tr/default/wp-themes/loose',
        ].join('\n'),
      ),
    ).toEqual([
      { type: 'wp-themes', slug: 'koji' },
      { type: 'wp-themes', slug: 'sydney' },
      { type: 'wp-themes', slug: 'loose' },
    ])
  })

  // wp.org slugs are lowercase, so a capital is a typing accident.
  it('lowercases a slug typed with capitals', () => {
    expect(parseProjectLines('GeneratePress')).toEqual([{ slug: 'generatepress' }])
  })

  it('drops blank lines and duplicates', () => {
    expect(parseProjectLines('koji\n\nkoji\nKOJI\n')).toEqual([{ slug: 'koji' }])
  })

  // A list copied from another locale's pages must not quietly change the
  // run's locale, so the locale in a URL carries nothing.
  it('takes nothing from the locale in a URL', () => {
    expect(parseProjectLines('https://translate.wordpress.org/locale/de/default/wp-themes/koji/')).toEqual([
      { type: 'wp-themes', slug: 'koji' },
    ])
  })
})

describe('readSubProjects', () => {
  it('reads every sub-project of a plugin, with its branch and counts', () => {
    const rows = readSubProjects(fixture('plugin-page.html'), 'wp-plugins')
    expect(rows.map((r) => r.branch).sort()).toEqual(['dev', 'dev-readme', 'stable', 'stable-readme'])
    expect(rows.find((r) => r.branch === 'stable')).toEqual({ branch: 'stable', untranslated: 0, waiting: 0, fuzzy: 0, approved: 445 })
  })

  it('reads a theme as one row with no branch', () => {
    expect(readSubProjects(fixture('theme-page.html'), 'wp-themes')).toEqual([
      { branch: undefined, untranslated: 3, waiting: 111, fuzzy: 0, approved: 0 },
    ])
  })

  // Large projects print their counts with a thousands separator.
  it('reads a count printed with a thousands separator', () => {
    const html = `<table><tr><td class="set-name"><a href="/projects/wp-plugins/big/dev/tr/default/">Dev</a></td>
      <td class="stats untranslated"><a>1,204</a></td><td class="stats waiting"><a>14,530</a></td></tr></table>`
    expect(readSubProjects(html, 'wp-plugins')).toEqual([{ branch: 'dev', untranslated: 1204, waiting: 14530, fuzzy: 0, approved: 0 }])
  })

  it('reads the fuzzy count beside the waiting one', () => {
    const html = `<table><tr><td class="set-name"><a href="/projects/wp-plugins/acme/dev/tr/default/">Dev</a></td>
      <td class="stats fuzzy"><a>5</a></td><td class="stats untranslated"><a>2</a></td><td class="stats waiting"><a>0</a></td></tr></table>`
    expect(readSubProjects(html, 'wp-plugins')).toEqual([{ branch: 'dev', untranslated: 2, waiting: 0, fuzzy: 5, approved: 0 }])
  })

  it('reads how many strings are approved, which the page calls translated', () => {
    const html = `<table><tr><td class="set-name"><a href="/projects/wp-plugins/acme/dev/tr/default/">Dev</a></td>
      <td class="stats translated"><a>1,310</a></td><td class="stats waiting"><a>4</a></td></tr></table>`
    const [row] = readSubProjects(html, 'wp-plugins')
    expect(workIn(row!, 'approved')).toBe(1310)
    expect(workIn(row!, 'waiting')).toBe(4)
  })

  it('finds nothing in a page without the table', () => {
    expect(readSubProjects('<html><body>Not found</body></html>', 'wp-themes')).toEqual([])
  })
})

describe('URLs and names', () => {
  it('builds the locale page a project is checked against', () => {
    expect(localePageUrl('wp-themes', 'koji', 'tr')).toBe(
      'https://translate.wordpress.org/locale/tr/default/wp-themes/koji/',
    )
  })

  it('builds an export URL for a theme and for a plugin branch', () => {
    expect(exportUrl('wp-themes', 'koji', undefined, 'tr', 'waiting')).toBe(
      'https://translate.wordpress.org/projects/wp-themes/koji/tr/default/export-translations/?filters%5Bstatus%5D=waiting_or_fuzzy&format=po',
    )
    expect(exportUrl('wp-plugins', 'contact-form-7', 'dev', 'tr', 'untranslated')).toBe(
      'https://translate.wordpress.org/projects/wp-plugins/contact-form-7/dev/tr/default/export-translations/?filters%5Bstatus%5D=untranslated&format=po',
    )
  })

  it('asks for the current strings alone when the approved ones are wanted', () => {
    expect(exportUrl('wp', 'dev', undefined, 'hi', 'approved')).toBe(
      'https://translate.wordpress.org/projects/wp/dev/hi/default/export-translations/?filters%5Bstatus%5D=current&format=po',
    )
  })

  // The name the requester-message link is read back from.
  it('names the file the way the requester link reads it back', () => {
    expect(projectFileName('wp-themes', 'koji', undefined, 'tr')).toBe('wp-themes-koji-tr.po')
    expect(projectFileName('wp-plugins', 'contact-form-7', 'dev', 'tr')).toBe('wp-plugins-contact-form-7-dev-tr.po')
  })
})

describe('core, meta and app projects', () => {
  // The name GlotPress gives its own export, checked against
  // projects/wp/dev/cc/hi/default/export-translations.
  it('names the file as GlotPress does', () => {
    expect(projectFileName('wp', 'dev/admin/network', undefined, 'hi')).toBe('wp-dev-admin-network-hi.po')
  })

  it('exports from the whole path', () => {
    expect(exportUrl('wp', 'dev/admin', undefined, 'nl/formal', 'waiting')).toBe(
      'https://translate.wordpress.org/projects/wp/dev/admin/nl/formal/export-translations/?filters%5Bstatus%5D=waiting_or_fuzzy&format=po',
    )
  })

  const set = (locale: string, slug: string, waiting: number) => ({ locale, slug, untranslated_count: 7, waiting_count: waiting, fuzzy_count: 1, current_count: 9 })

  it('reads the counts of the locale and set asked for', () => {
    const body = JSON.stringify({ translation_sets: [set('nl', 'default', 2), set('nl', 'formal', 5)] })
    expect(readTranslationSet(body, 'nl/formal')).toEqual({ branch: undefined, untranslated: 7, waiting: 5, fuzzy: 1, approved: 9 })
    expect(readTranslationSet(body, 'nl')).toMatchObject({ waiting: 2 })
    expect(readTranslationSet(body, 'tr')).toBe('no-set')
  })

  // apps/android holds projects and has no strings of its own.
  it('says when a path only holds other projects', () => {
    expect(readTranslationSet('{"translation_sets":[]}', 'tr')).toBe('no-project')
  })

  it.each(['<html>busy</html>', '{}', 'null', JSON.stringify({ translation_sets: [{ locale: 'tr', slug: 'default' }] })])(
    'refuses an answer it does not know: %s',
    (body) => {
      expect(() => readTranslationSet(body, 'tr')).toThrow()
    },
  )
})
