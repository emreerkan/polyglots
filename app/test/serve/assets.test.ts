import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWeb, embedEntries, offlineVersion } from '../../scripts/web-build.mjs'
import { noticesOf } from '../../scripts/web-notices.mjs'
import { checkAssets, loadAssets } from '../../src/serve/assets.js'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'polyglots-assets-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

// The least there is in a folder that was built.
function writePage(into: string, index = 'page'): void {
  writeFileSync(join(into, 'index.html'), index)
  writeFileSync(join(into, 'app.js'), 'script')
  writeFileSync(join(into, 'app.css'), 'styles')
}

const text = (name: string): string => readFileSync(join(dir, name), 'utf8')

describe('buildWeb', () => {
  it('writes the document, the script and the styles, into a folder it makes', async () => {
    const out = join(dir, 'dist', 'web')
    await buildWeb(out)
    expect(readdirSync(out).sort()).toEqual([
      'THIRD-PARTY-NOTICES.txt', 'app.css', 'app.js', 'embed', 'icons', 'index.html', 'manifest.webmanifest', 'offline.css', 'offline.html', 'offline.js', 'sw.js',
    ])
    // React's development build is several times the size, and slower.
    expect(text('dist/web/app.js')).not.toContain('react-dom-client.development')
    expect(text('dist/web/app.js')).not.toContain('process.env')
  })

  // docs/install.md promises macOS 13.5, which came with Safari 16.6. A colour
  // that a browser cannot read leaves the page without any.
  it('has only styles that the oldest browser of a system we support can read', async () => {
    await buildWeb(dir)
    expect(text('app.css')).not.toMatch(/light-dark\(|oklch\(|@starting-style|:popover-open|(^|[;{])\s*&/)
  })

  // The page is English. React Aria brings its words in thirty more languages.
  it('has the words of React Aria in English only', async () => {
    await buildWeb(dir)
    // Not Arabic: the page of components has a line of it.
    expect(text('app.js')).not.toMatch(/\p{Script=Hangul}{2}|\p{Script=Cyrillic}{4}/u)
    expect(text('app.js')).toMatch(/Dismiss/)
  })

  // The server's policy lets the page load only its own files. An inline
  // script, or one from elsewhere, would be blocked and leave an empty window.
  it('gives a document that loads its files by address and has no script of its own', async () => {
    await buildWeb(dir)
    const html = text('index.html')
    // By a full path: the page is also loaded at /review/12.
    expect([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => [/src="([^"]*)"/.exec(m[1]!)?.[1], m[2]])).toEqual([['/app.js', '']])
    expect(html).toContain('<link rel="stylesheet" href="/app.css">')
    expect(html).not.toMatch(/\son\w+=|javascript:|https?:/i)
    expect(html).toMatch(/<html lang="en">/)
    expect(html).toMatch(/<meta name="viewport" /)
    expect(html).toContain('<title>polyglots</title>')
    expect(html).toContain('<div id="root"></div>')
  })
})

describe('what makes the page an app', () => {
  /** The pixels of a PNG, from its head. */
  const sizeOf = (png: Buffer): string => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`

  it('has a manifest whose files are there, each as large as it says', async () => {
    await buildWeb(dir)
    expect(text('index.html')).toContain('<link rel="manifest" href="/manifest.webmanifest">')
    const manifest = JSON.parse(text('manifest.webmanifest'))
    expect(manifest).toMatchObject({ name: 'polyglots', id: '/', start_url: '/', scope: '/', display: 'standalone' })
    expect(manifest.icons.map(({ sizes, purpose }: Record<string, string>) => `${sizes} ${purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable'])
    const assets = await loadAssets(dir)
    for (const { src, sizes, type } of manifest.icons) {
      const icon = assets.get(src)!
      expect([src, sizeOf(icon.body), icon.type]).toEqual([src, sizes, type])
    }
    expect(assets.get('/manifest.webmanifest')?.type).toBe('application/manifest+json')
    expect(assets.get(/rel="icon" href="([^"]*)"/.exec(text('index.html'))![1]!)?.type).toBe('image/svg+xml')
  })

  // The bar of the window has the colour of the page, before there are styles.
  it('has the colours of the page', async () => {
    await buildWeb(dir)
    const tokens = readFileSync(join(import.meta.dirname, '../../web/ui/tokens.css'), 'utf8')
    const [light, dark] = [...tokens.matchAll(/--bg: (#\w+);/g)].map((m) => m[1])
    expect(JSON.parse(text('manifest.webmanifest'))).toMatchObject({ background_color: light, theme_color: light })
    expect(text('index.html')).toContain(`<meta name="theme-color" content="${light}">`)
    expect(text('index.html')).toContain(`<meta name="theme-color" content="${dark}" media="(prefers-color-scheme: dark)">`)
  })

  it('has the mark of the website', () => {
    const mark = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8')
    expect(mark('../../web/installed/icons/mark.svg')).toBe(mark('../../../website/public/favicon.svg'))
  })

  // The browser looks for a new worker by its bytes, and the page for a server
  // that is gone is in no other file that it compares.
  it('has another worker as soon as the page for a server that is gone is another', async () => {
    const one = join(dir, 'one')
    const two = join(dir, 'two')
    await buildWeb(one)
    await buildWeb(two)
    const worker = (at: string) => readFileSync(join(at, 'sw.js'), 'utf8')
    expect(worker(one)).toBe(worker(two))
    const files = Object.fromEntries(['offline.html', 'offline.js', 'offline.css'].map((name) => [name, readFileSync(join(one, name), 'utf8')]))
    const version = offlineVersion(files)
    expect(worker(one)).toContain(version)
    for (const name of Object.keys(files)) expect(offlineVersion({ ...files, [name]: `${files[name]} ` })).not.toBe(version)
  })

  it('has a worker that is one script, and a page for it that needs nothing else', async () => {
    await buildWeb(dir)
    expect(text('sw.js')).not.toMatch(/\b(import|export)\b/)
    expect(text('sw.js').length).toBeLessThan(4000)
    const html = text('offline.html')
    expect([...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]).sort()).toEqual(['/offline.css', '/offline.js'])
    expect(html).not.toMatch(/\son\w+=|<style|<script[^>]*>[^<]|https?:/i)
    expect(text('offline.css')).not.toMatch(/url\(/)
    // Without React, which it has no use for.
    expect(text('offline.js').length).toBeLessThan(8000)
  })
})

describe('the documents to embed', () => {
  // A folder of web/embed/ in a page of its own, so that nothing is written
  // into the one that other tests read.
  const embed = (files: Record<string, string>): string => {
    const web = join(dir, 'web')
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(web, 'embed', name, '..'), { recursive: true })
      writeFileSync(join(web, 'embed', name), content)
    }
    return web
  }

  it('are built from each folder that has a document and a script, to the place they are served from', () => {
    const web = embed({
      'stats/index.html': '', 'stats/main.ts': '', 'stats/stats.css': '', 'glossary/index.html': '', 'glossary/main.tsx': '', 'shared/words.ts': '',
    })
    expect(embedEntries(web)).toEqual([
      { in: join(web, 'embed/glossary/main.tsx'), out: 'embed/glossary/main' }, { in: join(web, 'embed/glossary/index.html'), out: 'embed/glossary/index' },
      { in: join(web, 'embed/stats/main.ts'), out: 'embed/stats/main' }, { in: join(web, 'embed/stats/index.html'), out: 'embed/stats/index' },
    ])
  })

  it('are none where there is no folder for them', () => {
    expect(embedEntries(dir)).toEqual([])
  })

  it.each([['index.html', 'main.ts'], ['main.ts', 'index.html']])('are not built with %s and no %s, which nobody would notice', (there, missing) => {
    expect(() => embedEntries(embed({ [`stats/${there}`]: '' }))).toThrow(`web/embed/stats/ has no ${missing}`)
  })

  it('come with a script and styles that are asked for by full path, and none inside', async () => {
    await buildWeb(dir)
    const html = text('embed/sample/index.html')
    expect([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => [/src="([^"]*)"/.exec(m[1]!)?.[1], m[2]])).toEqual([['/embed/sample/main.js', '']])
    expect(html).toContain('<link rel="stylesheet" href="/embed/sample/main.css">')
    expect(text('embed/sample/main.js')).toContain('/api/system/info')
    // Without the page in it, whose tokens it uses.
    expect(text('embed/sample/main.js').length).toBeLessThan(20_000)
    expect(text('embed/sample/main.css')).toContain('--accent')
    const assets = await loadAssets(dir)
    expect(assets.get('/embed/sample/index.html')?.type).toBe('text/html; charset=utf-8')
    expect(assets.get('/embed/sample/main.js')?.type).toBe('text/javascript; charset=utf-8')
  })
})

// The script has other people's work in it, and each licence asks that its
// text goes along.
describe('the notices of what is in the page', () => {
  it('have every package that is in a file of the build, with its version and its licence', async () => {
    const { outputs } = await buildWeb(dir)
    const notices = text('THIRD-PARTY-NOTICES.txt')
    const names = new Set(Object.values(outputs).flatMap(({ inputs }) => Object.keys(inputs)).flatMap((file) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1] ?? []))
    expect([...names]).toEqual(expect.arrayContaining(['react', 'react-dom', 'scheduler', 'clsx', 'lucide-react', 'react-aria-components']))
    for (const name of names) expect(notices).toMatch(new RegExp(`^${name} \\d+\\.\\d+\\.\\d+`, 'm'))
    // The whole of each, the part for the Feather icons included.
    for (const words of ['Copyright (c) Meta Platforms', 'Apache License', 'Copyright (c) 2013-present Cole Bemis']) expect(notices).toContain(words)
  })

  const pack = (files: Record<string, string>) => {
    const at = join(dir, 'node_modules/@x/thing')
    mkdirSync(at, { recursive: true })
    writeFileSync(join(at, 'package.json'), JSON.stringify({ name: '@x/thing', version: '1.2.3', license: 'MIT' }))
    for (const [name, content] of Object.entries(files)) writeFileSync(join(at, name), content)
    return { outputs: { 'app.js': { inputs: { 'web/main.tsx': {}, 'node_modules/@x/thing/lib/a.js': {}, 'node_modules/@x/thing/lib/b.js': {} } } } }
  }

  it('have each package once, with what its authors ask to be passed on beside the licence', () => {
    const notices = noticesOf(pack({ 'LICENCE.md': 'Do as you like.', NOTICE: 'Made by X.' }), dir)
    expect(notices.match(/@x\/thing 1\.2\.3 \(MIT\)/g)).toHaveLength(1)
    expect(notices).toContain('Do as you like.')
    expect(notices).toContain('Made by X.')
  })

  it('stop the build at a package that has no licence file', () => {
    expect(() => noticesOf(pack({}), dir)).toThrow('@x/thing')
  })
})

describe('loadAssets', () => {
  it('has each kind of file the page is made of, with its type', async () => {
    const types = {
      'app.js': 'text/javascript; charset=utf-8',
      'app.css': 'text/css; charset=utf-8',
      'index.html': 'text/html; charset=utf-8',
      'icons/mark.svg': 'image/svg+xml',
      'icons/192.png': 'image/png',
      'app.webmanifest': 'application/manifest+json',
      'data.json': 'application/json; charset=utf-8',
      'fonts/text.woff2': 'font/woff2',
      // By its name: the only text file that is part of the page.
      'THIRD-PARTY-NOTICES.txt': 'text/plain; charset=utf-8',
    }
    mkdirSync(join(dir, 'icons'))
    mkdirSync(join(dir, 'fonts'))
    for (const name of Object.keys(types)) writeFileSync(join(dir, name), `bytes of ${name}`)
    const assets = await loadAssets(dir)
    for (const [name, type] of Object.entries(types)) {
      expect(assets.get(`/${name}`)).toEqual({ body: Buffer.from(`bytes of ${name}`), type })
    }
    expect(assets.index.toString()).toBe('bytes of index.html')
  })

  it('serves no other file, and no path that is not exactly a file', async () => {
    for (const name of ['index.html', 'app.js', 'app.css', 'app.js.map', '.DS_Store', 'notes.txt']) writeFileSync(join(dir, name), name)
    mkdirSync(join(dir, 'other'))
    writeFileSync(join(dir, 'other', 'THIRD-PARTY-NOTICES.txt'), 'not these')
    const assets = await loadAssets(dir)
    for (const path of ['/other/THIRD-PARTY-NOTICES.txt', '/app.js.map', '/.DS_Store', '/notes.txt', '/', '', 'app.js', '//app.js', '/../app.js', '/constructor']) {
      expect([path, assets.get(path)]).toEqual([path, undefined])
    }
  })

  // A build under a running server empties the folder first.
  it('reads the folder once, and never again', async () => {
    writePage(dir, 'old page')
    writeFileSync(join(dir, 'app.js'), 'old script')
    const assets = await loadAssets(dir)
    writeFileSync(join(dir, 'index.html'), 'new page')
    rmSync(join(dir, 'app.js'))
    expect(assets.index.toString()).toBe('old page')
    expect(assets.get('/app.js')?.body.toString()).toBe('old script')
  })

  it('builds the page when it was not built, somewhere else than the folder it looked in', async () => {
    const missing = join(dir, 'web')
    const assets = await loadAssets(missing)
    expect(assets.index.toString()).toContain('<div id="root">')
    expect(assets.get('/app.js')!.body.length).toBeGreaterThan(1000)
    expect(assets.get('/app.css')).toBeDefined()
    expect(existsSync(missing)).toBe(false)
  })

  it('leaves nothing of that build behind, one that fails included', async () => {
    const used: string[] = []
    const build = vi.fn(async (out: string) => {
      used.push(out)
      writePage(out, 'built')
      if (used.length > 1) throw new Error('main.tsx:1: Unexpected "<"')
    })
    expect((await loadAssets(join(dir, 'web'), build)).index.toString()).toBe('built')
    // The builder's own words: they are what a person who works on the page needs.
    await expect(loadAssets(join(dir, 'web'), build)).rejects.toThrow('main.tsx:1: Unexpected "<"')
    expect(used.map((out) => existsSync(out))).toEqual([false, false])
  })

  it('does not build when the page is there', async () => {
    writePage(dir)
    const build = vi.fn()
    await loadAssets(dir, build)
    expect(build).not.toHaveBeenCalled()
  })

  // A document without its script is an empty window, and nothing would say why.
  it.each(['index.html', 'app.js', 'app.css'])('builds the page when %s is not there', async (name) => {
    writePage(dir)
    rmSync(join(dir, name))
    const assets = await loadAssets(dir, async (out) => writePage(out, 'built'))
    expect(assets.index.toString()).toBe('built')
  })

  // Whatever a link in the folder leads to would be served to the page, and
  // read into memory first.
  it('follows no link out of the folder, to a file or to a folder', async () => {
    const page = join(dir, 'page')
    const outside = join(dir, 'outside')
    mkdirSync(page)
    mkdirSync(outside)
    writePage(page)
    writeFileSync(join(outside, 'secret.json'), 'secret')
    symlinkSync(join(outside, 'secret.json'), join(page, 'linked.json'))
    symlinkSync(outside, join(page, 'linked'), 'dir')
    const assets = await loadAssets(page)
    expect(assets.get('/linked.json')).toBeUndefined()
    expect(assets.get('/linked/secret.json')).toBeUndefined()
    expect(assets.get('/app.js')).toBeDefined()
  })

  it('has the documents to embed under the same rules', async () => {
    const page = join(dir, 'page')
    mkdirSync(join(page, 'embed', 'stats'), { recursive: true })
    mkdirSync(join(dir, 'outside'))
    writePage(page)
    writeFileSync(join(page, 'embed', 'stats', 'index.html'), 'statistics')
    writeFileSync(join(page, 'embed', 'stats', 'notes.txt'), 'notes')
    writeFileSync(join(dir, 'outside', 'index.html'), 'elsewhere')
    symlinkSync(join(dir, 'outside'), join(page, 'embed', 'linked'), 'dir')
    const assets = await loadAssets(page)
    expect(assets.get('/embed/stats/index.html')).toEqual({ body: Buffer.from('statistics'), type: 'text/html; charset=utf-8' })
    for (const path of ['/embed/stats/', '/embed/stats/notes.txt', '/embed/linked/index.html']) expect([path, assets.get(path)]).toEqual([path, undefined])
  })

  it('serves a page whose own folder is reached through a link', async () => {
    const page = join(dir, 'page')
    mkdirSync(join(page, 'icons'), { recursive: true })
    writePage(page)
    writeFileSync(join(page, 'icons', 'mark.svg'), 'mark')
    symlinkSync(page, join(dir, 'link'), 'dir')
    expect((await loadAssets(join(dir, 'link'))).get('/icons/mark.svg')?.body.toString()).toBe('mark')
  })

  it('can be asked whether it would fail, before a server is stopped for it', () => {
    const script = join(dir, 'web-build.mjs')
    const page = join(dir, 'page')
    expect(() => checkAssets(page, script)).toThrow(/install polyglots again/)
    writeFileSync(script, '')
    expect(() => checkAssets(page, script)).not.toThrow()
    rmSync(script)
    mkdirSync(page)
    writePage(page)
    expect(() => checkAssets(page, script)).not.toThrow()
  })

  // Neither the page nor esbuild: a package that was taken apart.
  it('says in one sentence what to do when there is nothing to build with', async () => {
    const gone = Object.assign(new Error("Cannot find package 'esbuild' imported from x"), { code: 'ERR_MODULE_NOT_FOUND' })
    await expect(loadAssets(join(dir, 'web'), () => Promise.reject(gone))).rejects.toThrow(
      /^The web interface's files are missing from this copy of polyglots; install polyglots again\.$/,
    )
  })
})
