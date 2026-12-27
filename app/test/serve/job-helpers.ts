import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { createJobManager, type JobInfo, type JobManager } from '../../src/serve/jobs.js'

// What the tests of the job manager share. They are in several files because
// each waits for real processes, and only files run beside each other. An
// import of this one gives every test a folder, and ends what it left running.

// The child runs through tsx's loader in one process. Only the tests of the
// real command start the CLI, the way the server does from source.
export const launch = { command: process.execPath, args: ['--import', import.meta.resolve('tsx'), resolve('test/fixtures/serve/job-child.ts')] }

export let dir: string
export let managers: JobManager[]
export let errors: Error[]

type Options = Partial<Parameters<typeof createJobManager>[0]>
export function manager(opts: Options = {}): JobManager {
  const made = createJobManager({ dir, launch, onError: (err) => errors.push(err), ...opts })
  managers.push(made)
  return made
}

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'polyglots-jobs-')), 'jobs')
  managers = []
  errors = []
})

afterEach(() => {
  // A job outlives its manager by design, so the test ends what is left. Every
  // manager is asked, since a later one may have given a live job up as lost.
  for (const made of managers) {
    made.close()
    for (const { pid, endedAt } of made.list()) {
      if (endedAt !== undefined || pid === process.pid) continue
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    }
  }
  rmSync(resolve(dir, '..'), { recursive: true, force: true, maxRetries: 5 })
})

export const eventsFile = (id: string) => join(dir, id, 'events.ndjson')
export const controlFile = (id: string) => join(dir, id, 'control')
export const jobFile = (id: string) => join(dir, id, 'job.json')
export const savedJob = (id: string) => JSON.parse(readFileSync(jobFile(id), 'utf8')) as Record<string, unknown>

export const infoOf = (jobs: JobManager, id: string): JobInfo => jobs.list().find((job) => job.id === id)!
export const types = (jobs: JobManager, id: string): string[] => jobs.events(id).map((e) => e.event.type)
export const until = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 10 })
export const state = (jobs: JobManager, id: string, wanted: JobInfo['state']) => until(() => expect(infoOf(jobs, id).state).toBe(wanted))
export const seen = (jobs: JobManager, id: string, type: string) => until(() => expect(types(jobs, id)).toContain(type))

/** A job that goes on, and no manager that follows it. */
export async function leftAlone(): Promise<{ id: string }> {
  const jobs = manager()
  const { id } = jobs.start('review', ['idle'], 'a.po')
  await seen(jobs, id, 'ready')
  jobs.close()
  return { id }
}

export function withPath<T>(path: string, act: () => T): T {
  const before = process.env.PATH
  process.env.PATH = path
  try {
    return act()
  } finally {
    process.env.PATH = before
  }
}

/**
 * A folder with a ps that writes the job's last lines and then finds some
 * other process: what the real one gives when the run ends just then.
 */
export function lastWords(id: string, lines: string): string {
  const bin = join(dir, '..', 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho '${lines}' >> '${eventsFile(id)}'\necho other\n`, { mode: 0o755 })
  return bin
}

export const says = (jobs: JobManager, ...events: Array<Record<string, unknown>>) => jobs.start('review', ['says', JSON.stringify(events)], 'a.po')
