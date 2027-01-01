import { join } from 'node:path'
import { PACKAGE_ROOT } from '../update/index.js'
import { BUILD, isNewerBuild, readBuild, type Build } from '../version.js'
import type { Services } from './services.js'

// An update by npm, or a build in a checkout, puts other files under a server
// that goes on with what it has loaded. Nothing tells it: the installers of
// the website stop it first, and `polyglots serve` tells it when it is started
// again, but npm does neither, and the icon of the installed web app starts
// nothing. So it looks.

// Nobody waits for it with a watch in hand, and a look is one small file. Not
// fs.watch, which loses a folder that npm renames.
export const LOOK_EVERY_MS = 30_000

/**
 * The build that the files of this polyglots are by now, when it is a newer one
 * than the one that runs. Never throws: while npm replaces them there can be
 * none, or half of one.
 *
 * Not from package.json, which in a checkout is ahead of the code: after a
 * pull, and in a release for as long as its tests run. A restart then ran the
 * old code under the new number, and nothing told of the real one. This file
 * is the last thing that the build writes (scripts/write-version.mjs), and the
 * first that it removes.
 */
export function installedVersion(running: Build = BUILD, root: string = PACKAGE_ROOT): Build | undefined {
  const build = readBuild(join(root, 'dist', 'version.json'))
  return build !== undefined && isNewerBuild(build, running) ? build : undefined
}

/** The same for the same build, and another for any other. */
export const buildKey = (build: Build | undefined): string | undefined => build && `${build.version} ${build.built ?? ''}`

/** Tells the pages when a newer version has come. Returns the way to stop. */
export function watchInstalled(services: Pick<Services, 'changes' | 'installedVersion'>, everyMs = LOOK_EVERY_MS): () => void {
  let known = buildKey(services.installedVersion())
  const timer = setInterval(() => {
    const now = buildKey(services.installedVersion())
    if (now === known) return
    known = now
    services.changes.tell('setup')
  }, everyMs)
  // The listening server keeps the process alive, and this must not.
  timer.unref()
  return () => clearInterval(timer)
}
