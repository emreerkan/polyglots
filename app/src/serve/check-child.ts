import { loadPo } from '../po/po-file.js'
import type { FileCheck } from './api-types.js'
import { checkReason } from './check-reason.js'

// Reads one catalogue as a run would, as a process of its own: check-file.ts
// starts it and says why. Its argument is a path of the server's.

const [file = ''] = process.argv.slice(2)

const answer = await loadPo(file).then(
  (po): FileCheck => ({ state: 'ready', strings: po.units('all').length }),
  (err: unknown): FileCheck => ({ state: 'unreadable', reason: checkReason(err, file) }),
)
process.stdout.write(`${JSON.stringify(answer)}\n`)
