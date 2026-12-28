import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { COMMAND } from '../web/command-words.js'

// N-60: a person who never opens a terminal cannot follow a command. The tests
// of the screen look at what it shows in the cases they make; this one at all
// that it could show. Not among them, since they know nothing of files.
const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../web/screens/settings')

it.each(readdirSync(DIR))('the settings name no command: %s', (file) => {
  expect(COMMAND.exec(readFileSync(join(DIR, file), 'utf8'))?.[0]).toBeUndefined()
})

it('knows a command from the name of a product', () => {
  for (const command of ['polyglots setup', 'agy mcp add', 'codex login', 'claude --version', 'run claude auth']) expect(command).toMatch(COMMAND)
  for (const words of ['Uses your Claude subscription', 'the Codex limits of your ChatGPT plan', 'polyglots then runs', 'polyglots keeps no copy']) expect(words).not.toMatch(COMMAND)
})
