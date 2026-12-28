// Refuses every connection that would leave this computer, and notes it.
//
// Most of what asks the network here takes a failure for an answer and says
// nothing: the check for a new version, the usage statistics, the age of a
// glossary. A test that forgot to hand in a stand-in therefore passed, and
// asked the real registry on each run. So the refusal alone is not enough: the
// note is what no-network.ts fails the test by.
//
// At the socket, since fetch, node:http, node:https and the clients of the
// packages all end there. Plain JavaScript, because it is loaded by NODE_OPTIONS
// too, into every process that a test starts, before anything else and in ones
// that know no TypeScript.
import { appendFileSync } from 'node:fs'
import { Socket } from 'node:net'

const log = process.env.POLYGLOTS_TEST_NETWORK_LOG
const isHere = (host) => /^(localhost|127(\.\d+){3}|::1|\[::1\]|::ffff:127(\.\d+){3})$/i.test(host)

/** Where to, of everything that connect takes: options, a port and a host, a path, or the list that node:net makes of them. */
function hostOf(args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  if (typeof first === 'object' && first !== null) return typeof first.path === 'string' ? undefined : first.host
  return typeof second === 'string' ? second : undefined
}

// Once, however often it is loaded into a process.
const MARK = Symbol.for('polyglots.no-network')
if (log && !Socket.prototype[MARK]) {
  Object.defineProperty(Socket.prototype, MARK, { value: true })
  const { connect } = Socket.prototype
  Socket.prototype.connect = function (...args) {
    const host = hostOf(args)
    if (host === undefined || isHere(host)) return connect.apply(this, args)
    try {
      appendFileSync(log, `${host}\n`)
    } catch {
      // The test that started this process is over, and its folder with it. Refused all the same.
    }
    process.nextTick(() => this.destroy(Object.assign(new Error(`No test asks the network: ${host}`), { code: 'ECONNREFUSED' })))
    return this
  }
}
