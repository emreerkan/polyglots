import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { addShellPath } from '../../src/serve/shell-path.js'

// A stand-in for the person's shell. The real one would run whatever the
// developer has in its settings.
function shell(body: string): string {
  const file = join(homedir(), 'a shell')
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}
const SAYS = 'PATH=/opt/tools/bin:relative:/usr/bin; echo "Welcome back"; eval "$2"'

describe.skipIf(process.platform === 'win32')('the PATH of a program that no terminal has started', () => {
  const pathWith = async (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = 'darwin', timeoutMs?: number) => {
    const given: NodeJS.ProcessEnv = { PATH: '/usr/bin:/own', ...env }
    await addShellPath(given, platform, timeoutMs)
    return given.PATH
  }

  it("is that of the person's shell, with what was there after it", async () => {
    expect(await pathWith({ SHELL: shell(SAYS) })).toBe('/opt/tools/bin:/usr/bin:/own')
    expect(await pathWith({ SHELL: shell(SAYS) }, 'linux')).toBe('/opt/tools/bin:/usr/bin:/own')
  })

  // Under load the end of the shell is known before what it said has arrived:
  // once in 300 times. Here it comes later each time.
  it('is taken from an answer that arrives after the end of the shell', async () => {
    const late = shell(`PATH=/opt/tools/bin:/usr/bin; (/bin/sleep 0.1; eval "$2") &`)
    expect(await pathWith({ SHELL: late })).toBe('/opt/tools/bin:/usr/bin:/own')
  })

  it('does not wait long for something the shell has left behind', async () => {
    const began = performance.now()
    expect(await pathWith({ SHELL: shell('/bin/sleep 5 &') }, 'darwin', 4000)).toBe('/usr/bin:/own')
    expect(performance.now() - began).toBeLessThan(3000)
  })

  it('is left as it is in a terminal, on Windows, and with no shell to ask', async () => {
    const SHELL = shell(SAYS)
    expect(await pathWith({ SHELL, TERM: 'xterm' })).toBe('/usr/bin:/own')
    expect(await pathWith({ SHELL }, 'win32')).toBe('/usr/bin:/own')
    expect(await pathWith({})).toBe('/usr/bin:/own')
    expect(await pathWith({ SHELL: '/no/such/shell' })).toBe('/usr/bin:/own')
    expect(await pathWith({ SHELL: 'zsh' })).toBe('/usr/bin:/own')
  })

  it('is left as it is by a shell that fails, says nothing, or never ends', async () => {
    expect(await pathWith({ SHELL: shell('exit 1') })).toBe('/usr/bin:/own')
    expect(await pathWith({ SHELL: shell('echo hello') })).toBe('/usr/bin:/own')
    // By its path: that of these tests has no /bin, and one that is not found ends at once.
    const began = performance.now()
    expect(await pathWith({ SHELL: shell('/bin/sleep 20') }, 'darwin', 200)).toBe('/usr/bin:/own')
    expect(performance.now() - began).toBeGreaterThan(190)
    expect(performance.now() - began).toBeLessThan(5000)
  })

  it('leaves nothing of a shell that never ends, what that has started included', async () => {
    const pid = join(homedir(), 'pid')
    await pathWith({ SHELL: shell(`/bin/sleep 20 & echo $! > '${pid}'; wait`) }, 'darwin', 500)
    const started = Number(readFileSync(pid, 'utf8'))
    expect(started).toBeGreaterThan(0)
    await vi.waitFor(() => expect(() => process.kill(started, 0)).toThrow())
  })
})
