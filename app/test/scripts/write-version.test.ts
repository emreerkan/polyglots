import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { writeVersion } from '../../scripts/write-version.mjs'
import { installedVersion } from '../../src/serve/new-version.js'

it('writes what a running web interface looks for, as the last step of the build', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'write-version-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'dist'))
  writeFileSync(join(dir, 'package.json'), '{"version":"1.17.0"}')
  expect(installedVersion('1.16.0', dir)).toBeUndefined()
  await writeVersion(dir)
  expect(installedVersion('1.16.0', dir)).toBe('1.17.0')
  const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as { scripts: { build: string } }
  expect(scripts.build).toMatch(/&& node scripts\/write-version\.mjs$/)
})
