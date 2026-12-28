import { importGlossaryCsv } from '../commands/glossary-import.js'
import { importTmx } from '../commands/tm-import.js'
import type { ImportAnswer } from './import-file.js'

// Reads one file of the person's into the memory or the glossary, as a process
// of its own: import-file.ts starts it and says why. Its arguments are made by
// the server. It answers with one line of JSON, and its database writes are
// one transaction, so when it is ended half way nothing is added.

const [kind, file = '', locale = ''] = process.argv.slice(2)

async function run(): Promise<number> {
  if (kind === 'memory') return (await importTmx([file], { locale })).entries
  const { replaced, added } = await importGlossaryCsv({ file, locale })
  return replaced + added
}

const answer = await run().then(
  (count): ImportAnswer => ({ count }),
  (err: unknown): ImportAnswer => {
    const { message, code } = err as NodeJS.ErrnoException
    return { message: message ?? String(err), ...(typeof code === 'string' ? { code } : {}) }
  },
)
process.stdout.write(`${JSON.stringify(answer)}\n`)
