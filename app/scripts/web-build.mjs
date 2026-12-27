#!/usr/bin/env node
// Builds the web interface's page (web/) into dist/web/, where
// src/serve/assets.ts reads it: app.js, app.css and index.html, the same for
// each document of web/embed/, and the licences of the packages in them.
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

import { existsSync, readdirSync, writeFileSync } from 'node:fs'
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
    ],
    loader: { '.html': 'copy' },
    outdir: outDir,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    // The oldest browser of a system docs/install.md promises: macOS 13.5 came
    // with Safari 16.6. esbuild writes newer syntax so that these read it. A
    // function or a CSS value they lack it cannot replace.
    target: ['es2022', 'safari16.4', 'chrome111', 'firefox114'],
    plugins: [englishOnly, thirdPartyNotices(outDir)],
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
