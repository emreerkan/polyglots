import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { saveConfig } from '../../src/config.js'
import { dbFile, visibleDir } from '../../src/paths.js'
import { createTemplate } from '../../src/reply/templates.js'
import { openDb, replaceGlossary } from '../../src/storage/index.js'
import { fakeClaude } from '../integration/helpers.js'

// What a test needs around a real run of the command line, wherever its server
// is: the settings, the glossary and the agent, and the end of the processes.
// full-server.ts has it together with a server in the same process, and says
// how to use both. It is apart for test/page-and-server/page.test.tsx, whose
// browser is no place for the server: vite writes the addresses of files in
// src/serve/assets.ts as web addresses there.

export const TIMEOUT_MS = 50_000
export const posix = process.platform !== 'win32'
// As GlotPress calls the export, which is where the reply has the project from.
export const EXPORT = 'wp-plugins-sample-forms-stable-tr.po'

// The first process of each run. It leads a group, which has the command line,
// the agents and all that they start.
const groups = new Set<number>()

export const signal = (group: number, name: NodeJS.Signals | 0): boolean => {
  try {
    return process.kill(-group, name)
  } catch {
    return false
  }
}

/** Notes the process of a run that page.start did not start, so that a test that fails does not leave it. */
export const trackRun = (pid: number): void => void groups.add(pid)

/** No process of the run is left. */
export const isGone = (group: number) => vi.waitFor(() => expect(signal(group, 0)).toBe(false), { timeout: 10_000, interval: 50 })

/** Registers what every run needs before and after a test. Call it at the top of the file. */
export function useRuns(): void {
  beforeEach(() => {
    vi.stubEnv('POLYGLOTS_CLAUDE_BIN', fakeClaude)
    // The stand-in then finds what the rules suspected to be a problem, and has
    // a repair for it.
    vi.stubEnv('FAKE_CLAUDE_CONFIRM_HINTS', '1')
    saveConfig({ defaultLocale: 'tr', wporgUsername: 'reviewer' })
    const db = openDb(dbFile())
    // The file has "Ayarlar", so one of its strings breaks the glossary.
    replaceGlossary(db, 'tr', [{ locale: 'tr', sourceTerm: 'settings', translation: 'seçenekler', partOfSpeech: 'noun' }])
    db.close()
    createTemplate('tr', 'approved')
  })

  afterEach(() => {
    // Only after a failure: each test sees for itself that they are gone.
    for (const group of groups) signal(group, 'SIGKILL')
    groups.clear()
    vi.unstubAllEnvs()
  })
}

/** An agent that answers its nth question once it may: for a test that looks at a run in the middle. Before the run is started. */
export function heldAgent() {
  const dir = join(visibleDir(), '..', 'held')
  mkdirSync(dir)
  const agent = join(dir, 'claude')
  // It ends by itself when the test and its folder are gone.
  writeFileSync(
    agent,
    // The server starts it too, to find out whether it is there, and would
    // take the first question's turn. Only a question has -p.
    `#!/bin/sh
case " $* " in
*' -p '*) ;;
*) exec '${process.execPath}' '${fakeClaude}' "$@" ;;
esac
echo asked >> '${dir}/asked'
n=$(($(wc -l < '${dir}/asked')))
while [ ! -e '${dir}/may-'$n ] && [ ! -e '${dir}/may-all' ]; do
[ -d '${dir}' ] || exit 1
sleep 0.05
done
exec '${process.execPath}' '${fakeClaude}' "$@"
`,
    { mode: 0o755 },
  )
  vi.stubEnv('POLYGLOTS_CLAUDE_BIN', agent)
  return { may: (what: number | 'all') => writeFileSync(join(dir, `may-${what}`), '') }
}
