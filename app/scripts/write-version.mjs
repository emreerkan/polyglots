// Writes what was built into dist/version.json, the last step of the build:
// where it is, the rest of dist/ is complete. src/version.ts reads it for the
// version that runs, and a running web interface looks at it to see whether
// there is a newer build to restart into (src/serve/new-version.ts).
// package.json does not say either: in a checkout it is ahead of the code
// until somebody builds, and the same for every build between two releases.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * How many commits this is after the release of that version, or 0 when it is
 * that one or nobody can say: while a release is made, before its tag, in a
 * clone without tags, as CI has, and with no git at all. A build must not fail
 * for that.
 */
function commitsSince(version, dir) {
  // The repository of polyglots and no other that the folder happens to be in.
  if (!existsSync(join(dir, '..', '.git'))) return 0
  try {
    return Number(execFileSync('git', ['rev-list', '--count', `refs/tags/v${version}..HEAD`], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return 0
  }
}

/** Writes dist/version.json for the package in dir. */
export async function writeVersion(dir, now = Date.now()) {
  const { version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const commits = commitsSince(version, dir)
  await writeFile(join(dir, 'dist', 'version.json'), `${JSON.stringify({ version, ...(commits > 0 ? { commits } : {}), built: now })}\n`)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await writeVersion(join(dirname(fileURLToPath(import.meta.url)), '..'))
}
