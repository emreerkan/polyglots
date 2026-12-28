import { spawnSync } from 'node:child_process'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { checkForUpdate, DEFAULT_UPDATE_URL } from '../../src/update/index.js'
import { askedHosts } from './no-network.js'

// Reserved for documentation (RFC 5737): should the guard fail, nobody is asked.
const ADDRESS = '192.0.2.1'

const failure = (ask: (fail: (err: Error) => void) => unknown) => new Promise<string>((resolve) => ask((err) => resolve(err.message)))

it.each<[string, () => Promise<string>]>([
  ['fetch', () => fetch(`https://${ADDRESS}/`).then(() => '', (err: Error) => (err.cause as Error).message)],
  ['node:http', () => failure((fail) => httpGet(`http://${ADDRESS}/`).on('error', fail))],
  ['node:https', () => failure((fail) => httpsGet(`https://${ADDRESS}/`).on('error', fail))],
  ['node:net', () => failure((fail) => connect(443, ADDRESS).on('error', fail))],
])('refuses and notes what %s asks for', async (_by, ask) => {
  expect(await ask()).toBe(`No test asks the network: ${ADDRESS}`)
  // Taken away here, or this test would fail by it, as every other does.
  expect(askedHosts()).toEqual([ADDRESS])
})

// The check that was found out by it: it answers "nothing new" to any failure.
it('notes a check for a new version that has no stand-in, though it fails for nobody', async () => {
  expect(await checkForUpdate({ url: DEFAULT_UPDATE_URL })).toBeUndefined()
  expect(askedHosts()).toEqual(['registry.npmjs.org'])
})

it('does the same in a process that a test starts', () => {
  const { stdout } = spawnSync(process.execPath, ['-e', `fetch('https://${ADDRESS}/').catch((err) => console.log(err.cause.message))`], { encoding: 'utf8' })
  expect(stdout.trim()).toBe(`No test asks the network: ${ADDRESS}`)
  expect(askedHosts()).toEqual([ADDRESS])
})

it('lets everything on this computer through', async () => {
  const server = createServer((_req, res) => void res.end('here'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('here')
  expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('here')
  server.close()
  expect(askedHosts()).toEqual([])
})
