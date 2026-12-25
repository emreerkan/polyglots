import { posix, win32 } from 'node:path'
import { variableKey } from '../spawn-plan.js'

// Where the agents' own installers put them, read from the installers on
// 2026-12-25: claude in ~/.local/bin on every system; agy there too, and in
// AppData\Local\agy\bin on Windows; codex in its own folder on Windows.
//
// A terminal keeps the PATH it was opened with, so an agent installed while
// polyglots was open was not found by it, nor by a new polyglots in the same
// window, however often the person checked again. And Claude Code's installer
// on Windows leaves the PATH alone, so there a new terminal did not find it
// either.
function installDirs(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  if (platform !== 'win32') return [posix.join(home, '.local', 'bin')]
  const local = env[variableKey(env, 'LOCALAPPDATA', platform)]
  return [
    win32.join(home, '.local', 'bin'),
    ...(local ? [win32.join(local, 'agy', 'bin'), win32.join(local, 'Programs', 'OpenAI', 'Codex', 'bin')] : []),
  ]
}

/**
 * Puts those folders at the end of this process's PATH, once at startup, so
 * everything that looks an agent up or starts one agrees without being told.
 * At the end, so an agent the person has put on the PATH themselves is still
 * the one that runs. Whether a folder exists is not asked: one that appears
 * later is the case this is for. Only this process and what it starts see it;
 * the person's own PATH is not touched.
 */
export function addInstallDirs(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): void {
  const sep = platform === 'win32' ? ';' : ':'
  const key = variableKey(env, 'PATH', platform)
  const have = (env[key] ?? '').split(sep).filter(Boolean)
  env[key] = [...have, ...installDirs(env, platform, home).filter((dir) => !have.includes(dir))].join(sep)
}
