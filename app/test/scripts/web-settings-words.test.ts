import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// N-60: a person who never opens a terminal cannot follow a command. The tests
// of the screen look at what it shows in the cases they make; this one at all
// that it could show. Not among them, since they know nothing of files.
const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../web/screens/settings')
const COMMAND = /polyglots (review|translate|fetch|setup|config|serve|rules|tm|glossary|template|locale|doctor|models|stats|split|lint|usage-stats)\b|ollama (pull|serve)|config set|npm /

it.each(readdirSync(DIR))('the settings name no command: %s', (file) => {
  expect(COMMAND.exec(readFileSync(join(DIR, file), 'utf8'))?.[0]).toBeUndefined()
})
