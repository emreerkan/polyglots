import { spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'

// A server that a shortcut or the sign-in starts has the few folders of the
// system on its PATH, and none that the person's shell adds. An agent that
// Homebrew or npm has installed is then not found, though the same polyglots
// finds it in a terminal. So the shell is asked, as editors do it.

const MARK = '__polyglots_path__'
const TIMEOUT_MS = 3000
// How long to listen after the shell has ended.
const REST_MS = 500

function ask(shell: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    // As for a new terminal window, since some have their folders in the file
    // for that alone. In a group of its own, which is ended whole: what such a
    // file starts can wait for a person.
    const child = spawn(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], { env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let said = ''
    let rest: NodeJS.Timeout | undefined
    const end = (): void => {
      clearTimeout(timer)
      clearTimeout(rest)
      child.stdout.destroy()
      child.unref()
      resolve(said)
    }
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // It has just ended.
      }
      end()
    }, timeoutMs)
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      said += text
      // Not at its end: something it has left behind can keep the pipe open.
      if (said.split(MARK).length === 3) end()
    })
    child.on('error', end)
    // "close" is when the pipe has ended too. "exit" alone can come before the
    // answer has been read, and an agent was then not found, once in 300 starts
    // on a busy computer. The pipe may never end, when the shell has left
    // something behind that holds it, so it gets a moment and no more.
    child.on('close', end)
    child.on('exit', () => {
      rest = setTimeout(end, REST_MS)
    })
  })
}

/** Puts the folders of the person's shell before those that are on the PATH. Changes nothing in a terminal, where they are there, nor when the shell gives none. */
export async function addShellPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, timeoutMs: number = TIMEOUT_MS): Promise<void> {
  if (platform === 'win32' || env.TERM !== undefined || env.SHELL === undefined || !isAbsolute(env.SHELL)) return
  const [, path = ''] = (await ask(env.SHELL, env, timeoutMs)).split(MARK)
  // A relative one is another folder for each program.
  const folders = path.split(':').filter((folder) => isAbsolute(folder))
  if (folders.length === 0) return
  const had = (env.PATH ?? '').split(':').filter((folder) => folder !== '' && !folders.includes(folder))
  env.PATH = [...folders, ...had].join(':')
}
