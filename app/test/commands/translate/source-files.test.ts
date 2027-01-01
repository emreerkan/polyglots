import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { translateFile } from '../../../src/commands/translate.js'
import type { DraftEngine, ReviewInput, ReviewResult } from '../../../src/types.js'
import { makeWorkspace, type Workspace } from './helpers.js'

const CATALOGUE = `msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"
"Language: tr\\n"
"Plural-Forms: nplurals=2; plural=n > 1;\\n"

#: a.php:1
msgid "One"
msgstr ""

#: b.php:1
msgid "Two"
msgstr ""

#: a.php:2
msgid "Three"
msgstr ""

#: b.php:2
msgid "Four"
msgstr ""
`

let ws: Workspace

beforeEach(async () => {
  ws = await makeWorkspace()
  await writeFile(ws.file, CATALOGUE, 'utf8')
})

afterEach(async () => {
  await ws.cleanup()
})

it('drafts and reviews the strings of one source file together, and keeps the order of the file (#142)', async () => {
  const drafted: string[][] = []
  const reviewed: string[][] = []
  const engine: DraftEngine = {
    name: 'deepl',
    async translate(units) {
      drafted.push(units.map((u) => u.msgid))
      return units.map((u) => ({ key: u.key, drafts: [`tr ${u.msgid}`] }))
    },
  }
  const review = async (inputs: ReviewInput[]): Promise<ReviewResult[]> => {
    reviewed.push(inputs.map((i) => i.msgid))
    return inputs.map((i) => ({ key: i.key, text: i.drafts, fuzzy: false, reason: 'ok' }))
  }
  await translateFile({ file: ws.file, locale: 'tr', mode: 'pending', draftEngine: 'deepl', engine, review, batchSize: 2, mcpConfigPath: join(ws.home, 'mcp.json') })

  const together = [['One', 'Three'], ['Two', 'Four']]
  expect(drafted).toEqual(together)
  expect(reviewed).toEqual(together)
  expect([...(await readFile(ws.file, 'utf8')).matchAll(/^msgid "(.+)"$/gm)].map((m) => m[1])).toEqual(['One', 'Two', 'Three', 'Four'])
})
