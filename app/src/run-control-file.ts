import { readFileSync, statSync, watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { RunControl } from './run-control.js'

/**
 * Drives a run's control from a file another program writes: `pause`, `resume`
 * or `stop`. A file and not a signal, because Windows has no signal a process
 * can handle. Returns the function that stops watching.
 *
 * Polled as well as watched, since file watching says nothing on some network
 * and Windows folders; the watch is only there to make the answer prompt. It
 * is on the folder, because the file need not exist yet and may be replaced by
 * a rename, and either would leave a watch on the file itself blind.
 *
 * A word is obeyed when it is written, not for as long as it stands there. It
 * stays in the file afterwards, and a review can be driven by keys too, so
 * obeying it at each poll would pause again a run its `r` key had resumed.
 *
 * The timer deliberately holds the process open, unlike the progress line's.
 * A run parked at its gate is a promise and nothing else, and a child started
 * with no stdin has no other handle: Node would exit in the middle of the
 * pause. So the caller must call the returned function however its run ends.
 */
export function watchControlFile(path: string, control: RunControl, opts: { pollMs?: number } = {}): () => void {
  let obeyed: string | undefined
  let watching = true

  const read = (): void => {
    // An event already on its way when watching stopped.
    if (!watching) return
    let word: string
    let version: string
    try {
      // The time is read first: a write between the two is then read twice,
      // where the other order would miss it.
      const { mtimeMs } = statSync(path)
      word = readFileSync(path, 'utf8').trim()
      version = `${mtimeMs} ${word}`
    } catch {
      return // not there yet, or being replaced: the next poll reads it
    }
    if (version === obeyed) return
    obeyed = version
    if (word === 'pause') control.pause()
    else if (word === 'resume') control.resume()
    else if (word === 'stop') control.stop()
  }

  // At once, for a word written before the run got this far.
  read()
  const timer = setInterval(read, opts.pollMs ?? 1000)
  const unwatch = watchFolder(path, read)

  return () => {
    watching = false
    clearInterval(timer)
    unwatch()
  }
}

// A folder that cannot be watched, or stops being watchable, is left to the poll.
function watchFolder(path: string, onChange: () => void): () => void {
  const name = basename(path)
  try {
    const watcher = watch(dirname(path), (_event, changed) => {
      // Some systems do not say which file it was.
      if (changed === null || changed === name) onChange()
    })
    watcher.on('error', () => watcher.close())
    return () => watcher.close()
  } catch {
    return () => {}
  }
}
