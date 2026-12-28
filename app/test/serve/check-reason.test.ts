import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { loadPo } from '../../src/po/po-file.js'
import { checkReason } from '../../src/serve/check-reason.js'

// Why a file cannot be read, in a line for a person.

const HEADER = 'It does not begin with a header, as a .po file does.'

it('knows a file without a header by the very slip that the loader makes there (#117)', async () => {
  const path = join(process.env.POLYGLOTS_HOME!, 'a.po')
  writeFileSync(path, 'msgid "Cart"\nmsgstr "Sepet"\n')
  expect(checkReason(await loadPo(path).catch((err: unknown) => err), path)).toBe(HEADER)
})

it('gives every other mistake its own first line, without the path', () => {
  expect(checkReason(new TypeError("Cannot read properties of undefined (reading 'msgstr')"), '/f/a.po')).toBe("Cannot read properties of undefined (reading 'msgstr')")
  expect(checkReason(new Error('/f/a.po is odd\nsecond'), '/f/a.po')).toBe('a.po is odd')
  expect(checkReason(Object.assign(new Error("EACCES: open '/f/a.po'"), { code: 'EACCES' }), '/f/a.po')).toBe('It cannot be opened.')
})
