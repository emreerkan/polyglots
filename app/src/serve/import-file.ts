import type { Locale } from '../types.js'
import { askOwnProcess } from './own-process.js'

// A file of the person's own can have 50 MB: 12 seconds were measured for a
// .tmx of that size, and 16 for a .po. So a process of its own reads it, for
// the reasons in own-process.ts.
//
// Not the command `tm import`: it takes its file as a pattern, and says what it
// did in a sentence, which would have to be read back.

export type ImportAnswer = { count: number } | { message: string; code?: string }

/**
 * Reads the file, and gives how many entries or terms were in it. Rejects with
 * the reason of the import, its code included, and when the signal ends it.
 */
export async function importFile(kind: 'memory' | 'glossary', file: string, locale: Locale, signal: AbortSignal): Promise<number> {
  const answer = await askOwnProcess<ImportAnswer>('import-child', [kind, file, locale], signal)
  if ('count' in answer) return answer.count
  throw Object.assign(new Error(answer.message), answer.code === undefined ? {} : { code: answer.code })
}
