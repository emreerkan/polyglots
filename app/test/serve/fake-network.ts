import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { vi } from 'vitest'

/**
 * Has every process that this test starts from now on ask a stand-in and not
 * the network. Unheard of addresses are a 404. useRuns undoes it. Gives what
 * was asked, in order.
 */
export function useFakeNetwork(answers: Record<string, { status?: number; body: string }> = {}): () => string[] {
  const file = join(process.env.POLYGLOTS_HOME!, 'network.json')
  writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(answers).map(([address, answer]) => [address, { status: 200, ...answer }]))))
  vi.stubEnv('FAKE_NETWORK', file)
  // Beside what is there: test/setup/no-network.ts refuses the requests that do
  // not go through fetch.
  vi.stubEnv('NODE_OPTIONS', `${process.env.NODE_OPTIONS ?? ''} --import=${pathToFileURL(join(import.meta.dirname, '../fixtures/serve/fake-network.mjs')).href}`)
  return () => (existsSync(`${file}.asked`) ? readFileSync(`${file}.asked`, 'utf8').trim().split('\n') : [])
}
