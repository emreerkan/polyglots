// The licences of what the web interface's page is made of, for
// dist/web/THIRD-PARTY-NOTICES.txt. The packages in the bundle are development
// dependencies, so an install does not bring them, and with them their licence
// files. The short headers that esbuild keeps in the script point at a LICENSE
// that is not there. Each of these licences asks for its whole text.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The folder of a package, one inside another package's included.
const PACKAGE = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//

const INTRODUCTION = `The page of the polyglots web interface has these packages in it. Each is
followed by its licence as its authors ship it. The licence of polyglots itself
is in the file LICENSE of the package.
`

/**
 * The text of the file, from esbuild's metafile: every package that has a file
 * in the output. Throws for one that ships no licence, since a build that
 * leaves it out in silence is the mistake this is here for. Whoever adds such a
 * package has to find its licence, or do without it.
 */
export function noticesOf(metafile, root) {
  const folders = new Set()
  for (const { inputs } of Object.values(metafile.outputs)) {
    for (const file of Object.keys(inputs)) {
      const folder = PACKAGE.exec(file)?.[1]
      if (folder !== undefined) folders.add(folder)
    }
  }
  const packages = [...folders].map((folder) => {
    const at = join(root, folder)
    const { name, version, license } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'))
    const files = readdirSync(at)
    const texts = files.filter((file) => /^(licen[cs]e|copying)/i.test(file)).sort()
    if (texts.length === 0) throw new Error(`${name} ${version} is in the page and ships no licence file, so its notice cannot be written.`)
    // The Apache licence asks for this one too, where there is one.
    texts.push(...files.filter((file) => /^notice/i.test(file)).sort())
    return { title: `${name} ${version} (${license})`, text: texts.map((file) => readFileSync(join(at, file), 'utf8').trim()).join('\n\n') }
  })
  // By their names, so that two builds of the same page are the same.
  packages.sort((a, b) => (a.title < b.title ? -1 : 1))
  return [INTRODUCTION, ...packages.map(({ title, text }) => `${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${text}\n`)].join('\n')
}
