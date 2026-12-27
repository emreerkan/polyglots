import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { openJsonEvents } from '../../../src/cli/json-events.js'
import { watchControlFile } from '../../../src/run-control-file.js'
import { controlEvent, createRunControl } from '../../../src/run-control.js'

// What the job manager's tests start in place of polyglots. It takes the same
// command line, and writes and obeys through the same code as the real
// commands, so a pause or a stop under test is the real one. The first
// argument after the kind says how it behaves, the rest are its numbers.
//
// The files it needs are found the same way polyglots would: only in the
// `=file` form. Anything else leaves it with none, and it fails.

const [, , kind = '', behaviour = '', ...rest] = process.argv
const option = (name: string): string => {
  const given = process.argv.find((arg) => arg.startsWith(`--${name}=`))
  if (given === undefined) process.exit(2)
  return given.slice(name.length + 3)
}

// Before the events file is there, as a command line refused by commander is.
if (behaviour === 'refused') process.exit(2)

const events = openJsonEvents(option('json-events'), process.stdout)
events.write({ type: 'job', pid: process.pid, version: '0.0.0', command: kind, argv: process.argv.slice(2) })

async function batches(count: number, ms: number): Promise<void> {
  const control = createRunControl()
  control.subscribe((state) => events.write(controlEvent(state)))
  const unwatch = watchControlFile(option('control-file'), control, { pollMs: 20 })
  let pending = count
  for (let index = 1; index <= count; index++) {
    if ((await control.gate()) === 'stop') break
    events.write({ type: 'batch-start', index, of: count })
    await sleep(ms)
    events.write({ type: 'batch-done', index })
    pending -= 1
  }
  unwatch()
  events.write({ type: 'done', summary: { reviewed: count - pending, pending } })
  // A stopped single review ends with 0, like one that finished.
  events.write({ type: 'exit', code: 0 })
}

if (behaviour === 'batches') {
  events.write({ type: 'run', id: 7, file: 'a.po' })
  await batches(Number(rest[0]), Number(rest[1]))
} else if (behaviour === 'where') {
  events.write({ type: 'where', cwd: process.cwd() })
} else if (behaviour === 'says') {
  // The events given as JSON, then the end the process would really have.
  for (const event of JSON.parse(rest[0]!) as Array<{ type: string }>) events.write(event)
} else if (behaviour === 'idle' || behaviour === 'stubborn' || behaviour === 'family') {
  // Never looks at the control file. The other two ignore SIGTERM as well, and
  // the last has a process of its own, as a run has its agents.
  if (behaviour !== 'idle') process.on('SIGTERM', () => events.write({ type: 'warning', message: 'SIGTERM' }))
  if (behaviour === 'family') {
    const agent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' })
    events.write({ type: 'agent', pid: agent.pid })
  }
  events.write({ type: 'ready' })
  // Not for ever, whatever the test did with it: its folder goes with the test.
  setInterval(() => {
    if (!existsSync(dirname(option('json-events')))) process.exit()
  }, 500)
}
