import { describe, expect, it } from 'vitest'
import { PassThrough } from 'node:stream'
import { main } from '../../src/cli.js'
import { loadConfig } from '../../src/config.js'

// autoSyncGlossary lives in config.json beside the other on/off keys, set from
// the CLI like them, though only the app acts on it.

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

describe('config set autoSyncGlossary', () => {
  it('is off until set, and config get lists it', async () => {
    expect(loadConfig().autoSyncGlossary).toBeUndefined()
    expect((await run(['config', 'get'])).out).toContain('autoSyncGlossary = off')
  })

  it('takes on and off, and refuses anything else', async () => {
    expect((await run(['config', 'set', 'autoSyncGlossary', 'on'])).out).toContain('autoSyncGlossary = on')
    expect(loadConfig().autoSyncGlossary).toBe(true)
    expect((await run(['config', 'set', 'autoSyncGlossary', 'off'])).out).toContain('autoSyncGlossary = off')
    expect(loadConfig().autoSyncGlossary).toBe(false)
    const refused = await run(['config', 'set', 'autoSyncGlossary', 'maybe'])
    expect(refused.code).toBe(2)
    expect(refused.err).toContain('autoSyncGlossary must be on or off')
  })
})
