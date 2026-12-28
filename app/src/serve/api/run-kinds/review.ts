import { basename, extname } from 'node:path'
import { outputPath } from '../../../commands/review.js'
import { refuseUnreadable } from '../../check-file.js'
import { ApiError } from '../../router.js'
import { choice } from './choices.js'
import type { RunKind } from './index.js'

export const review: RunKind = (body, services) => {
  const noAi = choice(body, 'noAi')
  const fresh = choice(body, 'fresh')
  const file = services.files.pathOf(body.fileId)
  if (extname(file).toLowerCase() !== '.po') throw new ApiError(400, 'Only a .po file can be reviewed.')
  refuseUnreadable(services, file)
  return {
    args: [file, ...(noAi ? ['--no-ai'] : []), ...(fresh ? ['--fresh'] : [])],
    files: [file],
    // Both: which one it is depends on the settings too, and the run reads
    // them by itself.
    writes: [outputPath(file, {}), outputPath(file, { noAi: true })],
    title: basename(file),
  }
}
