import { basename } from 'node:path'
import { reasonIn } from '../logs/excerpt.js'

/** Why a catalogue cannot be read, in one line. It can quote the file, and never has its path. */
export function checkReason(err: unknown, file: string): string {
  const { message = '', code } = (err ?? {}) as NodeJS.ErrnoException
  // The system's words for a file that cannot be opened have its path in them.
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return 'It cannot be opened.'
  return reasonIn(message.replaceAll(file, basename(file))) ?? 'No reason was given.'
}
