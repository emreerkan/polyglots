// Writes the version that was built into dist/version.json, the last step of
// the build: where it is, the rest of dist/ is complete. A running web
// interface looks at it to see whether there is a newer version to restart
// into (src/serve/new-version.ts). package.json does not say that: in a
// checkout it is ahead of the code until somebody builds.
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Writes dist/version.json with the version of the package.json in dir. */
export async function writeVersion(dir) {
  const { version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  await writeFile(join(dir, 'dist', 'version.json'), `${JSON.stringify({ version })}\n`)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await writeVersion(join(dirname(fileURLToPath(import.meta.url)), '..'))
}
