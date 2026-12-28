import { basename, extname } from 'node:path'
import { refuseUnreadable } from '../../check-file.js'
import { ApiError } from '../../router.js'
import { engineFlag } from '../draft-engines.js'
import { choice } from './choices.js'
import type { RunKind } from './index.js'

// Owner: Fetch, and Translate.

export const translate: RunKind = async (body, services) => {
  const { mode } = body
  if (mode !== 'pending' && mode !== 'all') throw new ApiError(400, 'What to translate must be pending or all.')
  const fresh = choice(body, 'fresh')
  const engine = await engineFlag(body.engine, services)
  const file = services.files.pathOf(body.fileId)
  if (extname(file).toLowerCase() !== '.po') throw new ApiError(400, 'Only a .po file can be translated.')
  refuseUnreadable(services, file)
  return {
    // The command asks before it goes over what is translated already. The page
    // has said it where it is chosen, as the terminal app does.
    args: [file, ...(mode === 'all' ? ['--all', '--yes'] : []), ...engine, ...(fresh ? ['--fresh'] : [])],
    // It writes into the file itself.
    files: [file],
    writes: [],
    title: basename(file),
  }
}
