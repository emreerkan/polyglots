import { basename } from 'node:path'
import { reasonIn } from '../logs/excerpt.js'
import { loadPo } from '../po/po-file.js'
import type { FileCheck } from './api-types.js'

// Reads one catalogue as a run would, as a process of its own: check-file.ts
// starts it and says why. Its argument is a path of the server's.

const [file = ''] = process.argv.slice(2)

function reasonOf(err: unknown): string {
  // The loader's own slip where there is no header to read (#117). Its words
  // are about the code and not about the file.
  if (err instanceof TypeError) return 'It does not begin with a header, as a .po file does.'
  const { message = '', code } = (err ?? {}) as NodeJS.ErrnoException
  // The system's words for a file that cannot be opened have its path in them.
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return 'It cannot be opened.'
  return reasonIn(message.replaceAll(file, basename(file))) ?? 'No reason was given.'
}

const answer = await loadPo(file).then(
  (po): FileCheck => ({ state: 'ready', strings: po.units('all').length }),
  (err: unknown): FileCheck => ({ state: 'unreadable', reason: reasonOf(err) }),
)
process.stdout.write(`${JSON.stringify(answer)}\n`)
