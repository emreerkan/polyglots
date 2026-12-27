import { homedir } from 'node:os'
import { join } from 'node:path'

function overrideRoot(): string | undefined {
  const value = process.env.POLYGLOTS_HOME
  return value && value.length > 0 ? value : undefined
}

export function configDir(): string {
  const root = overrideRoot()
  return root ? join(root, 'config') : join(homedir(), '.config', 'polyglots')
}

export function dataDir(): string {
  const root = overrideRoot()
  return root ? join(root, 'data') : join(homedir(), '.local', 'share', 'polyglots')
}

export function configFile(): string {
  return join(configDir(), 'config.json')
}

// The glossary editor's display preferences. Kept by the CLI rather than in
// the browser, because each run serves the page on a new port, and a new port
// is a new origin with empty storage.
export function glossaryEditorSettingsFile(): string {
  return join(configDir(), 'glossary-editor.json')
}

export function secretsFile(): string {
  return join(configDir(), '.env')
}

// What a polyglots command proves itself with to the running web interface
// (src/serve/session.ts).
export function serveSecretFile(): string {
  return join(configDir(), 'serve-secret')
}

export function dbFile(): string {
  return join(dataDir(), 'polyglots.db')
}

// Where the stats server on the fixed port leaves its address, so a second
// polyglots can use that server instead of starting another.
export function statsServerFile(): string {
  return join(dataDir(), 'stats-server.json')
}

// Where the running web interface says which port and process it is, so
// `doctor` finds one started with --port.
export function serveFile(): string {
  return join(dataDir(), 'serve.json')
}

// What the web interface keeps while it runs.
export function serveDir(): string {
  return join(dataDir(), 'serve')
}

// One folder for each run started from the web interface (src/serve/jobs.ts).
export function serveJobsDir(): string {
  return join(serveDir(), 'jobs')
}

// The folder the person sees, for files that are theirs and not polyglots' own.
// Under POLYGLOTS_HOME when that is set, like everything else: a test or a
// trial run that sets it must not write into the real home folder.
export function visibleDir(): string {
  return join(overrideRoot() ?? homedir(), 'polyglots')
}

// The short-lived pages that sign a browser in (src/serve/sign-in.ts). On
// Linux not beside the other data: a browser from Snap or Flatpak, as Ubuntu's
// own Firefox is, cannot read the hidden folders of the home folder. In a
// folder of their own, since the one around it is the person's and can have
// any mode.
export function signInDir(): string {
  return join(process.platform === 'linux' ? visibleDir() : serveDir(), 'sign-in')
}

export function jobsDbFile(): string {
  return join(dataDir(), 'jobs.db')
}
