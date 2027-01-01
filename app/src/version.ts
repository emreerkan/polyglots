import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** What a build is: dist/version.json, which scripts/write-version.mjs writes. */
export interface Build {
  version: string
  /** After the release of that version. Absent at the release, and where nobody can count. */
  commits?: number
  /** When, in ms. It tells two builds apart that have all else in common, as with changes that are not committed. */
  built?: number
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0

/** A build out of JSON from a file or another process, or undefined. What it holds goes to a terminal and to the page. */
export function asBuild(value: unknown): Build | undefined {
  const { version, commits, built } = (value ?? {}) as Record<string, unknown>
  if (typeof version !== 'string' || !ANY.test(version)) return undefined
  return { version, ...(isCount(commits) ? { commits } : {}), ...(isCount(built) ? { built } : {}) }
}

/** The build that this file tells of, or undefined. Never throws: the file can be gone, or half written. */
export function readBuild(file: string): Build | undefined {
  try {
    return asBuild(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return undefined
  }
}

const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/
const ANY = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/

/**
 * Whether `latest` is a release newer than `current`. A pre-release on the
 * latest tag is never offered; a running pre-release counts as its release,
 * so a build of 0.27.0-rc.1 is not told about 0.27.0's own publication but is
 * told about 0.27.1.
 */
export function isNewer(latest: string, current: string): boolean {
  const l = RELEASE.exec(latest)
  const c = ANY.exec(current)
  if (!l || !c) return false
  for (let i = 1; i <= 3; i++) {
    const diff = Number(l[i]) - Number(c[i])
    if (diff !== 0) return diff > 0
  }
  return false
}

/** Whether a is to take the place of b: a newer version, or a later build of the same. One with no time is from before builds had one, or runs from its source. */
export const isNewerBuild = (a: Build, b: Build): boolean => isNewer(a.version, b.version) || (a.version === b.version && (a.built ?? 0) > (b.built ?? 0))

/**
 * As a person reads it: 1.17.0+7 is seven commits after 1.17.0. The plus is
 * how semver writes what does not count in a comparison, and npm refuses a
 * fourth number.
 */
export const fullVersion = ({ version, commits }: Build): string => (commits === undefined ? version : `${version}+${commits}`)

/** As in development. What is in dist/ is then another copy, which a restart would not start. */
export const RUNS_FROM_SOURCE = import.meta.url.endsWith('.ts')

// Beside this file in dist/, and nowhere when it runs from its source. Not
// package.json where there is a build: that one is ahead of the code after a
// pull, and the version named here has to be that of the code.
const built = readBuild(join(dirname(fileURLToPath(import.meta.url)), 'version.json'))

/** The build that runs. */
export const BUILD: Build = built ?? {
  // The build puts this one directory below the package root, exactly as it
  // does cli.js, so the relative path holds in both src and dist.
  version: (createRequire(import.meta.url)('../package.json') as { version: string }).version,
}

/** The version, for whatever compares, saves or sends one. */
export const VERSION: string = BUILD.version

/** For a person to read. */
export const FULL_VERSION: string = fullVersion(BUILD)
