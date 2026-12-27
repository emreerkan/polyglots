import { basename, extname } from 'node:path'
import { outputPath } from '../../../commands/review.js'
import { ApiError } from '../../router.js'
import type { RunKind } from './index.js'

/** A choice that is on or off, or was left out. */
function choice(body: Record<string, unknown>, name: string): boolean {
  const value = body[name] ?? false
  if (typeof value !== 'boolean') throw new ApiError(400, `${name} must be true or false.`)
  return value
}

export const review: RunKind = (body, services) => {
  const noAi = choice(body, 'noAi')
  const fresh = choice(body, 'fresh')
  const file = services.files.pathOf(body.fileId)
  if (extname(file).toLowerCase() !== '.po') throw new ApiError(400, 'Only a .po file can be reviewed.')
  return {
    args: [file, ...(noAi ? ['--no-ai'] : []), ...(fresh ? ['--fresh'] : [])],
    files: [file],
    // Both: which one it is depends on the settings too, and the run reads
    // them by itself.
    writes: [outputPath(file, {}), outputPath(file, { noAi: true })],
    title: basename(file),
  }
}
