#!/usr/bin/env node
// Builds the web interface's page (web/) into dist/web/, where
// src/serve/assets.ts reads it: app.js, app.css and index.html, the same for
// each document of web/embed/, what makes the page an app that can be installed
// (web/installed/), and the licences of the packages in them.
//
// Unlike the bundles of the stats page and the glossary editor, the output is
// not committed. Those two are inlined into source files, so they have to be
// there before tsc runs. This one is served as files, and several people work
// on the page at once, whose branches would meet in one minified line every
// time. So nothing can be stale either, and no test looks for it.
//
//   node scripts/web-build.mjs            once, as npm run build does
//   node scripts/web-build.mjs --watch    again on every change (npm run web)
//
// A server holds the files it started with, so one that runs has to be
// started again to serve a new build.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, context } from 'esbuild'
import { noticesOf } from './web-notices.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// React Aria has its words for screen readers in over thirty languages, one
// file each, and imports them all: a quarter of the script. The page is
// English and says so to it (web/ui/language.tsx), so the others are left
// empty. When the page is translated, its languages belong into this pattern.
const englishOnly = {
  name: 'english-only',
  setup(build) {
    build.onLoad({ filter: /[\\/]react-(aria|stately)(-components)?[\\/].*[\\/]intl[\\/](.*[\\/])?[a-z]{2}-[A-Z]{2}\.mjs$/ }, ({ path }) =>
      path.endsWith('en-US.mjs') ? undefined : { contents: 'export default {}' },
    )
  },
}

/**
 * The documents that a screen shows in a frame, one for each folder of
 * web/embed/: its index.html and its main.ts or main.tsx, whose styles go to
 * main.css beside it. The server answers them at /embed/<name>/. A folder with
 * neither has parts that documents share. One with only half of it is a
 * mistake that would show as an empty frame.
 */
export function embedEntries(web) {
  const embed = join(web, 'embed')
  if (!existsSync(embed)) return []
  const folders = readdirSync(embed, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  return folders.sort().flatMap((name) => {
    const [main] = ['main.ts', 'main.tsx'].filter((file) => existsSync(join(embed, name, file)))
    const hasPage = existsSync(join(embed, name, 'index.html'))
    if (main === undefined && !hasPage) return []
    if (main === undefined || !hasPage) throw new Error(`web/embed/${name}/ has no ${hasPage ? 'main.ts' : 'index.html'}, so there is no document to build.`)
    return [
      { in: join(embed, name, main), out: `embed/${name}/main` },
      { in: join(embed, name, 'index.html'), out: `embed/${name}/index` },
    ]
  })
}

// A part of the build and not a step after it, so that --watch has it too and
// a package without a licence fails the build like a mistake in the code.
const thirdPartyNotices = (outDir) => ({
  name: 'third-party-notices',
  setup(build) {
    build.onEnd(({ metafile, errors }) => {
      if (errors.length > 0) return undefined
      try {
        writeFileSync(join(outDir, 'THIRD-PARTY-NOTICES.txt'), noticesOf(metafile, ROOT))
      } catch (error) {
        return { errors: [{ text: error.message }] }
      }
    })
  },
})

// What makes the page an app: its manifest and icons, the service worker, and
// the page that this one keeps for a server that does not run. The icons are
// the website's mark (website/public/favicon.svg) in its light colours; the
// maskable one has it smaller, on a ground to the edge, for a system that cuts
// a shape of its own out of it.
const INSTALLED = [
  { in: 'web/installed/manifest.webmanifest', out: 'manifest' },
  { in: 'web/installed/sw.ts', out: 'sw' },
  { in: 'web/installed/offline.ts', out: 'offline' },
  { in: 'web/installed/offline.html', out: 'offline' },
  { in: 'web/installed/icons/mark.svg', out: 'icons/mark' },
  ...['192', '512', 'maskable-512'].map((name) => ({ in: `web/installed/icons/${name}.png`, out: `icons/${name}` })),
]

/** What tells one content of the page that the worker keeps from another. The files by their names. */
export function offlineVersion(files) {
  const hash = createHash('sha256')
  for (const name of Object.keys(files).sort()) hash.update(JSON.stringify([name, files[name]]))
  return hash.digest('hex').slice(0, 16)
}

// After the build, since the hash is of what was built: see web/installed/sw.ts.
const offlineVersionInWorker = (outDir) => ({
  name: 'offline-version',
  setup(build) {
    build.onEnd(({ errors }) => {
      if (errors.length > 0) return undefined
      const files = ['offline.html', 'offline.js', 'offline.css'].map((name) => [name, readFileSync(join(outDir, name), 'utf8')])
      const worker = join(outDir, 'sw.js')
      const text = readFileSync(worker, 'utf8')
      if (!text.includes('__OFFLINE_VERSION__')) return { errors: [{ text: 'web/installed/sw.ts has no place for the version of the page that it keeps.' }] }
      writeFileSync(worker, text.replace('__OFFLINE_VERSION__', offlineVersion(Object.fromEntries(files))))
      return undefined
    })
  },
})

function options(outDir) {
  return {
    absWorkingDir: ROOT,
    entryPoints: [
      // Its styles go to app.css beside it, since they are imported by it.
      { in: 'web/main.tsx', out: 'app' },
      // An entry and not a copy made afterwards, so --watch follows it too
      // and a build that fails writes none of the three.
      { in: 'web/index.html', out: 'index' },
      // A document that is added while --watch runs is there with its next start.
      ...embedEntries(join(ROOT, 'web')),
      ...INSTALLED,
    ],
    loader: { '.html': 'copy', '.webmanifest': 'copy', '.png': 'copy', '.svg': 'copy' },
    outdir: outDir,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    // The oldest browser of a system docs/install.md promises: macOS 13.5 came
    // with Safari 16.6. esbuild writes newer syntax so that these read it. A
    // function or a CSS value they lack it cannot replace.
    target: ['es2022', 'safari16.4', 'chrome111', 'firefox114'],
    plugins: [englishOnly, thirdPartyNotices(outDir), offlineVersionInWorker(outDir)],
    metafile: true,
    tsconfig: join(ROOT, 'tsconfig.web.json'),
    // Which of its two builds React loads.
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
    charset: 'utf8',
    // Kept, where the other two bundles drop them: this one has other
    // people's packages in it, and their licences ask for the notice. They
    // are short, and the whole texts are in THIRD-PARTY-NOTICES.txt.
    legalComments: 'eof',
  }
}

/** Builds the page into outDir, which is made if it is not there. Rejects with esbuild's own words. */
export async function buildWeb(outDir) {
  return (await build({ ...options(outDir), logLevel: 'silent' })).metafile
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const out = join(ROOT, 'dist', 'web')
  if (process.argv.includes('--watch')) {
    // Runs until it is interrupted. esbuild reports each build, and a mistake
    // in the page does not end it.
    const watching = await context({ ...options(out), logLevel: 'info' })
    await watching.watch()
  } else {
    try {
      await buildWeb(out)
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    }
    console.log('web-build: wrote dist/web')
  }
}
