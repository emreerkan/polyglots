import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWeb } from '../../scripts/web-build.mjs'
import { loadAssets } from '../../src/serve/assets.js'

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
    expect(readdirSync(out).sort()).toEqual(['app.css', 'app.js', 'index.html'])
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
    const assets = await loadAssets(dir)
    for (const path of ['/app.js.map', '/.DS_Store', '/notes.txt', '/', '', 'app.js', '//app.js', '/../app.js', '/constructor']) {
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

  // Neither the page nor esbuild: a package that was taken apart.
  it('says in one sentence what to do when there is nothing to build with', async () => {
    const gone = Object.assign(new Error("Cannot find package 'esbuild' imported from x"), { code: 'ERR_MODULE_NOT_FOUND' })
    await expect(loadAssets(join(dir, 'web'), () => Promise.reject(gone))).rejects.toThrow(
      /^The web interface's files are missing from this copy of polyglots; install polyglots again\.$/,
    )
  })
})
