import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach } from 'vitest'

// No test reaches the network, and one that tries fails, in this process and
// in every node process that it starts. no-network.mjs says how and why.

const dir = mkdtempSync(join(tmpdir(), 'polyglots-network-'))
const log = join(dir, 'asked')
process.env.POLYGLOTS_TEST_NETWORK_LOG = log
// By its folder: in a test of a page, import.meta.url is a web address.
const guard = pathToFileURL(join(import.meta.dirname, 'no-network.mjs')).href
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${guard}`].filter(Boolean).join(' ')
await import(guard)

/** The hosts that were asked for since the last look. */
export function askedHosts(): string[] {
  try {
    const hosts = readFileSync(log, 'utf8').trim().split('\n')
    rmSync(log)
    return hosts
  } catch {
    return []
  }
}

afterEach(() => {
  const hosts = askedHosts()
  if (hosts.length > 0) throw new Error(`The network was asked, for ${[...new Set(hosts)].join(', ')}, by this test or by what one before it left running. Hand in a stand-in.`)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
