import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { fullVersion, isNewerBuild, readBuild } from '../src/version.js'

it('shows the commits since the release, and a release as it is', () => {
  expect(fullVersion({ version: '1.17.0' })).toBe('1.17.0')
  expect(fullVersion({ version: '1.17.0', built: 5 })).toBe('1.17.0')
  expect(fullVersion({ version: '1.17.0', commits: 7, built: 5 })).toBe('1.17.0+7')
})

it('takes the later of two builds of one version for the newer, and else goes by the version', () => {
  const built = (version: string, at?: number) => ({ version, ...(at === undefined ? {} : { built: at }) })
  expect(isNewerBuild(built('1.17.0', 2), built('1.17.0', 1))).toBe(true)
  expect(isNewerBuild(built('1.17.0', 1), built('1.17.0', 1))).toBe(false)
  expect(isNewerBuild(built('1.17.0', 1), built('1.17.0', 2))).toBe(false)
  // One from before builds had a time, and one that runs from its source.
  expect(isNewerBuild(built('1.17.0', 1), built('1.17.0'))).toBe(true)
  expect(isNewerBuild(built('1.17.0'), built('1.17.0', 1))).toBe(false)
  expect(isNewerBuild(built('1.18.0', 1), built('1.17.0', 2))).toBe(true)
  expect(isNewerBuild(built('1.16.0', 2), built('1.17.0', 1))).toBe(false)
})

it('reads only what a build has written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'polyglots-version-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'version.json')
  expect(readBuild(file)).toBeUndefined()
  for (const [text, build] of [
    ['{', undefined],
    ['null', undefined],
    ['{"version":"<b>"}', undefined],
    ['{"version":"1.17.0","commits":"<b>","built":"now"}', { version: '1.17.0' }],
    ['{"version":"1.17.0","commits":7,"built":5}', { version: '1.17.0', commits: 7, built: 5 }],
  ] as const) {
    writeFileSync(file, text)
    expect(readBuild(file)).toEqual(build)
  }
})
