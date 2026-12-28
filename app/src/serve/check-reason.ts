import { basename } from 'node:path'
import { reasonIn } from '../logs/excerpt.js'

/** Why a catalogue cannot be read, in one line. It can quote the file, and never has its path. */
export function checkReason(err: unknown, file: string): string {
  const { message = '', code } = (err ?? {}) as NodeJS.ErrnoException
  // The loader's own slip where there is no header to read (#117), whose words
  // are about the code and not about the file. By that very slip: another
  // TypeError is another mistake, and this line would send the person looking
  // for a header that is there.
  if (err instanceof TypeError && /undefined.*'Plural-Forms'/.test(message)) return 'It does not begin with a header, as a .po file does.'
  // The system's words for a file that cannot be opened have its path in them.
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return 'It cannot be opened.'
  return reasonIn(message.replaceAll(file, basename(file))) ?? 'No reason was given.'
}
