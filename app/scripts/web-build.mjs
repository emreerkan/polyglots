#!/usr/bin/env node
// Builds the web interface's page (web/) into dist/web/, where
// src/serve/assets.ts reads it: app.js, app.css and index.html.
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

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, context } from 'esbuild'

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

function options(outDir) {
  return {
    absWorkingDir: ROOT,
    entryPoints: [
      // Its styles go to app.css beside it, since they are imported by it.
      { in: 'web/main.tsx', out: 'app' },
      // An entry and not a copy made afterwards, so --watch follows it too
      // and a build that fails writes none of the three.
      { in: 'web/index.html', out: 'index' },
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
    plugins: [englishOnly],
    tsconfig: join(ROOT, 'tsconfig.web.json'),
    // Which of its two builds React loads.
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
    charset: 'utf8',
    // Kept, where the other two bundles drop them: this one has other
    // people's packages in it, and their licences ask for the notice.
    legalComments: 'eof',
  }
}

/** Builds the page into outDir, which is made if it is not there. Rejects with esbuild's own words. */
export async function buildWeb(outDir) {
  await build({ ...options(outDir), logLevel: 'silent' })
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
