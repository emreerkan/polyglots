import { describe, expect, it } from 'vitest'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { main } from '../../src/cli.js'
import { loadConfig, saveConfig } from '../../src/config.js'

function sink() {
  return {
    text: '',
    isTTY: false,
    write(chunk: string) {
      this.text += chunk
      return true
    },
  }
}

async function run(argv: string[]) {
  const stdout = sink()
  const stderr = sink()
  const stdin = new PassThrough()
  stdin.end()
  const code = await main(argv, { env: {}, sendUsage: () => undefined, checkUpdate: async () => undefined, streams: { stdin, stdout, stderr } })
  return { code, out: stdout.text, err: stderr.text }
}

describe('config set fetchDir', () => {
  it('is not set at first, and config get says what that means', async () => {
    expect(loadConfig().fetchDir).toBeUndefined()
    expect((await run(['config', 'get'])).out).toContain('fetchDir = (the current folder)')
    expect((await run(['config', 'get', 'fetchDir'])).out.trim()).toBe('')
  })

  // A relative path kept as typed would name a different folder on every run.
  it('stores a full path', async () => {
    await run(['config', 'set', 'fetchDir', 'exports'])
    expect(loadConfig().fetchDir).toBe(resolve('exports'))
    await run(['config', 'set', 'fetchDir', '~/exports'])
    expect(loadConfig().fetchDir).toBe(join(homedir(), 'exports'))
  })

  it('goes back to the current folder with an empty value, keeping the rest', async () => {
    saveConfig({ fetchDir: '/exports', batchSize: 40 })
    expect((await run(['config', 'set', 'fetchDir', ''])).out).toContain('fetchDir unset')
    expect(loadConfig().fetchDir).toBeUndefined()
    expect(loadConfig().batchSize).toBe(40)
  })
})
