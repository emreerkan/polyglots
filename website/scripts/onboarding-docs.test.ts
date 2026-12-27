import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { INSTALL_HINTS } from '../../app/src/agent/install-hints.js'

// The pages a newcomer, or the agent helping them, reads first. Each of them
// once said `npm install -g polyglots` as if that were the whole job, and the
// antigravity page gave a registration only bash could run. These checks keep
// the parts of the text that a Windows user or an agent depends on from
// quietly sliding back: they test what the words promise, not their wording.

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

/** The text from a heading to the next heading of the same or a higher level. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split('\n')
  const start = lines.findIndex((l) => l.replace(/^#+\s*/, '') === heading && l.startsWith('#'))
  assert.notEqual(start, -1, `no heading "${heading}"`)
  const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 1
  const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l) && (/^#+/.exec(l)?.[0].length ?? 9) <= level)
  return lines.slice(start, end === -1 ? undefined : end).join('\n')
}

/** Code blocks only, where a command someone copies lives. */
const codeBlocks = (markdown: string) => [...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? '')

test('the antigravity page gives no command that only bash can run', () => {
  for (const block of codeBlocks(read('docs/antigravity.md'))) {
    assert.ok(!block.includes('$('), `bash-only substitution in:\n${block}`)
    assert.ok(!/\\\n/.test(block), `bash-only line continuation in:\n${block}`)
  }
})

test('the antigravity page puts the automatic path before the manual one', () => {
  // By section, not by first mention: the page's introduction already names
  // --configure-agent, and that alone would pass with the manual steps still
  // the first thing a reader is told to do.
  const page = read('docs/antigravity.md')
  const automatic = section(page, 'Let polyglots set it up')
  const manual = section(page, 'Set it up yourself')
  assert.ok(automatic.includes('polyglots setup') && automatic.includes('--configure-agent'), 'the automatic section names neither setup nor --configure-agent')
  assert.ok(manual.includes('agy mcp add'), 'the manual section has no agy mcp add')
  assert.ok(page.indexOf(automatic) < page.indexOf(manual), 'the manual section comes before the automatic one')
})

test('the agent runbook names the whole chain before setup', () => {
  const start = section(read('docs/agents.md'), 'Start here')
  for (const part of ['Node.js 24', 'npm install -g polyglots', 'claude', 'agy', 'codex', 'sign', 'desktop app', 'polyglots doctor']) {
    assert.ok(start.includes(part), `Start here does not mention ${part}`)
  }
})

test('the agent runbook says how to set antigravity up, and only with a yes', () => {
  const agents = read('docs/agents.md')
  const agy = section(agents, 'Setting up antigravity')
  for (const part of ['setup', '--json', 'fixSteps', '--configure-agent']) {
    assert.ok(agy.includes(part), `the antigravity section does not mention ${part}`)
  }
  const never = section(agents, 'Never')
  for (const part of ['command(', 'always-proceed', 'mcp_config.json', '--dangerously-skip-permissions']) {
    assert.ok(never.includes(part), `the Never list does not mention ${part}`)
  }
})

test('getting started says what else is needed after the install', () => {
  const install = section(read('docs/getting-started.md'), 'Install')
  for (const part of ['agent', 'desktop app', 'polyglots doctor', 'polyglots setup']) {
    assert.ok(install.includes(part), `the Install section does not mention ${part}`)
  }
})

test('the site install text does not present npm install as the whole job', () => {
  for (const path of ['website/src/components/Install.astro', 'website/src/pages/llms.txt.ts']) {
    const text = read(path)
    assert.ok(text.includes('polyglots setup'), `${path} does not name polyglots setup`)
    assert.ok(/agent/i.test(text) && /sign/i.test(text), `${path} does not say an agent CLI must be installed and signed in`)
  }
})

test('the agent runbook acts on fixSteps even when setup says ready', () => {
  // A registration for another locale leaves the provider step done and
  // ready true, with fixSteps attached. A runbook that stopped only on
  // ready false sent the agent straight to a review that looked up another
  // locale's glossary.
  const step = section(read('docs/agents.md'), 'Start here').split('\n2. **Set it up.**')[1]?.split('\n3. ')[0] ?? ''
  assert.ok(/fixSteps[^.]*even\s+when\s+`ready`\s+is\s+true/.test(step), 'step 2 does not say to act on fixSteps when ready is true')
})

// Someone with no development experience stops at "npm is not recognized",
// and then at PowerShell refusing npm's own script. The installers have
// neither, so they come first; whoever takes npm still needs the way past both.
test('the install page puts npm last, with the commands that install Node.js', () => {
  const page = read('docs/install.md')
  assert.ok(page.indexOf('install.sh') < page.indexOf('\n## With npm\n'), 'npm comes before the installer')
  const npm = section(page, 'With npm').replace(/\s+/g, ' ')
  for (const part of ['winget install OpenJS.NodeJS.LTS', 'brew install node', 'new terminal', 'running scripts is disabled', 'Set-ExecutionPolicy -Scope CurrentUser RemoteSigned', 'EACCES']) {
    assert.ok(npm.includes(part), `the npm section does not mention ${part}`)
  }
  assert.ok(read('website/src/components/Install.astro').includes('docs/install/'), 'the install box does not link to the install page')
})

// An agent runs the line for the person: an app that takes over its terminal
// would leave it waiting for keys nobody presses.
test('the agent runbook installs without opening the app', () => {
  const agents = section(read('docs/agents.md'), 'Start here').replace(/\s+/g, ' ')
  assert.ok(agents.includes('install.sh | sh -s -- --no-open'))
  assert.ok(agents.includes('install.ps1))) -NoOpen'))
  assert.ok(agents.includes('npm install -g polyglots'))
})

test('every agent the wizard links to has a page', () => {
  for (const page of ['claude', 'antigravity', 'codex']) {
    assert.ok(/^# /m.test(read(`docs/${page}.md`)), `docs/${page}.md has no title`)
  }
  assert.ok(read('docs/claude.md').includes('claude auth login'))
})

test("each agent's page has the install commands the app shows", () => {
  // The app shortens a command to fit a narrow window and sends the person to
  // this page for the whole of it.
  for (const [provider, hint] of Object.entries(INSTALL_HINTS)) {
    const blocks = codeBlocks(read(`docs/${provider}.md`)).join('\n')
    for (const command of [hint.windows.command, hint.unix.command, hint.signIn.command]) {
      assert.ok(blocks.includes(command), `docs/${provider}.md does not have: ${command}`)
    }
  }
})
