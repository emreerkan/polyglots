import { chmodSync, closeSync, lstatSync, openSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { configDir, configFile } from '../../paths.js'
import type { ResetAnswer } from '../api-types.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import type { Services } from '../services.js'
import { isRunGoing } from './setup-parts.js'
import { changeTuiState } from './tui-state.js'

// Owner: Settings and About.
// The way out of a settings file that cannot be read. Every route that wants a
// setting refuses then, the ones that change a setting included, so without
// this a person who has never seen the file would have to repair it by hand.
//
// It takes nothing from the page. Which file it is and what the copy is called
// are decided here, and whether there is anything to do is looked at again.

const NOTHING_CHANGED = 'Nothing was changed.'

/** What the file cannot be read for, that lasts. A disk that fails once is no reason to take somebody's settings away. */
const LASTING: ReadonlyArray<string | undefined> = [undefined, 'EACCES', 'EPERM', 'EISDIR']

function isBroken(services: Services): boolean {
  try {
    services.loadConfig()
    return false
  } catch (err) {
    // Never its words, which quote the file: src/serve/safe-config.ts.
    if (LASTING.includes((err as NodeJS.ErrnoException).code)) return true
    throw new ApiError(409, `The file with your settings could not be read just now. ${NOTHING_CHANGED} Try again in a moment.`)
  }
}

const twoDigits = (n: number): string => String(n).padStart(2, '0')

/**
 * Takes a name beside the file that nothing has, by making an empty file of
 * it. A rename goes over whatever is there without a word, and looking first
 * would leave a moment between the two.
 */
function freeName(file: string, now = new Date()): string {
  const day = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`
  for (let n = 1; ; n++) {
    const name = join(dirname(file), `config-broken-${day}${n === 1 ? '' : `-${n}`}.json`)
    try {
      closeSync(openSync(name, 'wx', 0o600))
      return name
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

/**
 * Renames the file and says what it is called now. A rename and not a copy,
 * since it works for a file that may not be read. Of a symbolic link it is the
 * link that is renamed: the file it leads to, which can be in a repository of
 * the person's, stays as it is, its mode included.
 */
function setAside(file: string): Omit<Extract<ResetAnswer, { state: 'reset' }>, 'state'> {
  let copy: string | undefined
  try {
    const wasLink = lstatSync(file).isSymbolicLink()
    copy = freeName(file)
    renameSync(file, copy)
    if (wasLink) return { copy, wasLink }
  } catch {
    if (copy !== undefined) rmSync(copy, { force: true })
    throw new ApiError(409, `polyglots could not rename the file with your settings. ${NOTHING_CHANGED} See whether it may write to this folder: ${configDir()}`)
  }
  try {
    // Somebody who edited it by hand can have put a key in it.
    chmodSync(copy, 0o600)
  } catch {
    // It has the mode it had.
  }
  return { copy }
}

async function reset({ services }: RequestContext): Promise<ResetAnswer> {
  if (!isBroken(services)) {
    // Repaired by hand, or by another window. The page that asked does not
    // know, or it would have no button.
    services.changes.tell('settings')
    return { state: 'readable' }
  }
  // Each batch starts a server for the agent, which reads the settings, and a
  // translate of several files reads them for each.
  if (isRunGoing(services)) throw new ApiError(409, 'A run is going, and it reads the settings too. Wait for it to end, or stop it.')
  const file = configFile()
  const kept = setAside(file)
  try {
    services.saveConfig({})
  } catch {
    try {
      renameSync(kept.copy, file)
    } catch {
      // Without a file the defaults count, so the pages have something to show.
      services.changes.tell('settings')
      throw new ApiError(500, `The new settings could not be written. The old file is now called ${kept.copy}`)
    }
    throw new ApiError(500, `The new settings could not be written. ${NOTHING_CHANGED} See whether the disk is full.`)
  }
  // Or the setup would pass over the locale, which was chosen once, and the
  // terminal app would not open its own. What was answered for a locale stays,
  // as the glossary and the memory of it do.
  changeTuiState(services, (state) => ({ ...state, wizard: { ...state.wizard, dismissed: false, skipped: [], confirmed: [] } }))
  services.changes.tell('settings')
  services.changes.tell('setup')
  // The switch for it is off now. An item that stays all the same goes when the
  // server starts the next time.
  await services.setStartAtSignIn(false).catch(() => {})
  return { state: 'reset', ...kept }
}

export const routes: Route[] = [{ method: 'POST', path: '/api/settings/reset', handler: reset }]
