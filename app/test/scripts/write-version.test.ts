import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished } from 'vitest'
import { writeVersion } from '../../scripts/write-version.mjs'
import { installedVersion } from '../../src/serve/new-version.js'

let repo: string
let app: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'write-version-'))
  onTestFinished(() => rmSync(repo, { recursive: true, force: true }))
  app = join(repo, 'app')
  mkdirSync(join(app, 'dist'), { recursive: true })
  writeFileSync(join(app, 'package.json'), '{"version":"1.17.0"}')
})
const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: repo, stdio: 'ignore' })
const commit = (): void => git('commit', '--allow-empty', '-q', '-m', 'x')
const written = async (now?: number) => {
  await writeVersion(app, now)
  return JSON.parse(readFileSync(join(app, 'dist', 'version.json'), 'utf8')) as unknown
}

it('writes what a running web interface looks for, as the last step of the build', async () => {
  expect(installedVersion({ version: '1.16.0', built: 1 }, app)).toBeUndefined()
  expect(await written(5000)).toEqual({ version: '1.17.0', built: 5000 })
  expect(installedVersion({ version: '1.16.0', built: 1 }, app)).toEqual({ version: '1.17.0', built: 5000 })
  const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as { scripts: { build: string } }
  expect(scripts.build).toMatch(/&& node scripts\/write-version\.mjs$/)
})

it('counts the commits since the release of that version, and none at the release itself', async () => {
  git('init', '-q')
  commit()
  // As while a release is made, and in a clone without the tags.
  expect(await written(1)).toEqual({ version: '1.17.0', built: 1 })
  git('tag', 'v1.17.0')
  expect(await written(2)).toEqual({ version: '1.17.0', built: 2 })
  commit()
  commit()
  expect(await written(3)).toEqual({ version: '1.17.0', commits: 2, built: 3 })
})

// A copy that was unpacked inside a repository of somebody else.
it('takes no count from a repository that is not its own', async () => {
  const inner = join(repo, 'sub', 'app')
  mkdirSync(join(inner, 'dist'), { recursive: true })
  writeFileSync(join(inner, 'package.json'), '{"version":"1.17.0"}')
  git('init', '-q')
  commit()
  git('tag', 'v1.17.0')
  commit()
  await writeVersion(inner, 1)
  expect(JSON.parse(readFileSync(join(inner, 'dist', 'version.json'), 'utf8'))).toEqual({ version: '1.17.0', built: 1 })
})
