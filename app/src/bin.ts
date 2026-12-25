#!/usr/bin/env node
import { nodeVersionProblem } from './node-version.js'

// The package's entry point, apart from cli.ts so that an old Node can be told
// so. Node links every static import before it runs a line, and on Node 20 that
// stopped at "does not provide an export named 'globSync'", which says nothing
// about the version. A check at the top of cli.ts would never have run. So the
// CLI is imported here only once the version is known to be right, and nothing
// else may be imported statically.
const { createRequire } = await import('node:module')
const { engines } = createRequire(import.meta.url)('../package.json') as { engines: { node: string } }

const problem = nodeVersionProblem(process.versions.node, engines.node)
if (problem === undefined) {
  const { ignoreClosedPipe } = await import('./closed-pipe.js')
  const { addInstallDirs } = await import('./agent/install-dirs.js')
  addInstallDirs(process.env, process.platform, (await import('node:os')).homedir())
  const { main } = await import('./cli.js')
  ignoreClosedPipe([process.stdout, process.stderr])
  process.exitCode = await main(process.argv.slice(2))
} else {
  console.error(problem)
  process.exitCode = 1
}
