import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { loadPo } from '../../src/po/po-file.js'
import { checkReason } from '../../src/serve/check-reason.js'

// Why a file cannot be read, in a line for a person.

it('says of a file without a header what the loader says, without the path (#117)', async () => {
  const path = join(process.env.POLYGLOTS_HOME!, 'a.po')
  writeFileSync(path, 'msgid "Cart"\nmsgstr "Sepet"\n')
  expect(checkReason(await loadPo(path).catch((err: unknown) => err), path)).toBe('a.po has no header entry (msgid ""); add one before loading the catalogue')
})

it('gives every other mistake its own first line, without the path', () => {
  expect(checkReason(new TypeError("Cannot read properties of undefined (reading 'msgstr')"), '/f/a.po')).toBe("Cannot read properties of undefined (reading 'msgstr')")
  expect(checkReason(new Error('/f/a.po is odd\nsecond'), '/f/a.po')).toBe('a.po is odd')
  expect(checkReason(Object.assign(new Error("EACCES: open '/f/a.po'"), { code: 'EACCES' }), '/f/a.po')).toBe('It cannot be opened.')
})
