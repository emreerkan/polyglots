import type { ReviewProvider } from '../types.js'
import type { FixStep } from './antigravity-setup.js'
import type { AgentStatus } from './discover.js'

// How to get each agent CLI onto a machine and signed in, by platform. The
// one place this is written: the wizard's reviewer step, doctor and, later,
// the website's install pages all read it, so a vendor changing its
// installer is one edit rather than three that drift.
//
// Written because polyglots used to say only "claude not on PATH". The
// people who most need the next step are the least likely to know it: a
// locale representative who has the Claude, Gemini or Antigravity desktop
// app has an account and an app, and no idea that the app does not put a
// command on the PATH. So every entry says that too.
//
// Each command is copied from the vendor's own page, named beside it with
// the date it was read. Nothing here is guessed: a vendor that documents no
// command for a platform would get its page instead. One command per
// platform, the vendor's recommended one, because a list of four ways to
// install is a question the person cannot answer. Windows gets the
// PowerShell form, since PowerShell is the terminal Windows opens by default;
// the vendors' Command Prompt forms are kept for the website, which has room
// for both.

export type HintPlatform = 'darwin' | 'win32' | 'linux'

export interface InstallCommand {
  // The terminal the command is written for, as it is named to the person.
  shell: string
  command: string
}

export interface InstallHint {
  provider: ReviewProvider
  // What the person would call the thing they are installing.
  product: string
  bin: string
  install: InstallCommand
  // Other documented forms on the same platform, not shown in the app.
  alternatives: InstallCommand[]
  // The vendor's install page, for every other way and for help.
  page: string
  signIn: { command: string; note: string }
  desktopNote: string
}

interface Entry {
  product: string
  bin: string
  page: string
  signIn: { command: string; note: string }
  desktopNote: string
  unix: InstallCommand
  windows: InstallCommand
  windowsAlternatives?: InstallCommand[]
}

const BASH = 'Terminal'
const POWERSHELL = 'PowerShell'

export const INSTALL_HINTS: Record<ReviewProvider, Entry> = {
  // https://code.claude.com/docs/en/setup (read 2026-12-23): the native
  // installer for macOS, Linux and WSL, irm for PowerShell, and the .cmd for
  // Command Prompt. The page says to sign in by running claude; claude auth
  // login is the same sign-in without opening a session, and is what
  // polyglots' own signed-out message already names.
  claude: {
    product: 'Claude Code',
    bin: 'claude',
    page: 'https://code.claude.com/docs/en/setup',
    signIn: { command: 'claude auth login', note: 'and follow the browser prompts, with your Claude account' },
    desktopNote: 'The Claude desktop app does not include it.',
    unix: { shell: BASH, command: 'curl -fsSL https://claude.ai/install.sh | bash' },
    windows: { shell: POWERSHELL, command: 'irm https://claude.ai/install.ps1 | iex' },
    windowsAlternatives: [
      { shell: 'Command Prompt', command: 'curl -fsSL https://claude.ai/install.cmd -o install.cmd && install.cmd && del install.cmd' },
    ],
  },
  // https://antigravity.google/docs/getting-started (read 2026-12-23): the
  // installer puts agy in ~/.local/bin, or AppData\Local\agy\bin on Windows.
  // The sign-in, agy login, is from the same site's Authenticate page, and
  // agy --help lists it.
  antigravity: {
    product: 'the Antigravity CLI',
    bin: 'agy',
    page: 'https://antigravity.google/docs/getting-started',
    signIn: { command: 'agy login', note: 'and sign in with your Google account in the browser' },
    desktopNote: 'The Antigravity and Gemini desktop apps do not include it.',
    unix: { shell: BASH, command: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
    windows: { shell: POWERSHELL, command: 'irm https://antigravity.google/cli/install.ps1 | iex' },
    windowsAlternatives: [
      {
        shell: 'Command Prompt',
        command: 'curl -fsSL https://antigravity.google/cli/install.cmd -o install.cmd && install.cmd && del install.cmd',
      },
    ],
  },
  // https://developers.openai.com/codex/cli (read 2026-12-23) for the macOS
  // and Linux installer; the Windows line is the README's at
  // https://github.com/openai/codex, which wraps irm in powershell -c, so the
  // one line works from Command Prompt as well. codex login is from
  // https://developers.openai.com/codex/auth.
  codex: {
    product: 'the Codex CLI',
    bin: 'codex',
    page: 'https://developers.openai.com/codex/cli',
    signIn: { command: 'codex login', note: 'and sign in with your ChatGPT account in the browser' },
    desktopNote: 'The ChatGPT and Codex desktop apps do not include it.',
    unix: { shell: BASH, command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' },
    windows: { shell: POWERSHELL, command: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"' },
  },
}

/** The accounts a person might have, in the order asked, and the agent each one signs in to. */
export const ACCOUNTS: readonly { label: string; provider: ReviewProvider }[] = [
  { label: 'Claude', provider: 'claude' },
  { label: 'Google', provider: 'antigravity' },
  { label: 'ChatGPT', provider: 'codex' },
]

/** Anything not macOS or Windows takes the Linux entry: every vendor's installer there is the same shell script. */
export function hintPlatform(platform: NodeJS.Platform): HintPlatform {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

export function installHint(provider: ReviewProvider, platform: NodeJS.Platform): InstallHint {
  const e = INSTALL_HINTS[provider]
  const windows = hintPlatform(platform) === 'win32'
  return {
    provider,
    product: e.product,
    bin: e.bin,
    install: windows ? e.windows : e.unix,
    alternatives: windows ? (e.windowsAlternatives ?? []) : [],
    page: e.page,
    signIn: e.signIn,
    desktopNote: e.desktopNote,
  }
}

/**
 * What is left of install and sign-in, given what discovery found. A CLI
 * that is on the PATH is not told to install it again, and one found is
 * told to sign in only when it said it is signed out: an unknown sign-in
 * beside a setup that is missing is the setup's problem, and a sign-in step
 * there sends the person the wrong way. With no status, both: the person who
 * has only said which account they have.
 */
export function installSteps(hint: InstallHint, agent?: AgentStatus): FixStep[] {
  const steps: FixStep[] = []
  if (agent?.path === undefined) {
    steps.push({
      title: `Install ${hint.product}, the ${hint.bin} command. ${hint.desktopNote} In ${hint.install.shell === BASH ? 'a terminal' : hint.install.shell}, run:`,
      command: hint.install.command,
    })
  }
  if (agent?.path === undefined || agent.auth.state === 'signed-out') {
    steps.push({ title: `Sign in: run this ${hint.signIn.note}:`, command: hint.signIn.command })
  }
  return steps
}
