import { basename, dirname, sep } from 'node:path'
import { CUT_MARK } from '../logs/excerpt.js'
import { textKeyMasker, textRedactor } from '../report/build.js'
import { fieldsOf } from './fields.js'
import type { JobEvent } from './api-types.js'

// What went wrong, in the words a run has for it, on its way to the page. Those
// words are often not polyglots' own: an agent's output, or the system's with a
// path in it. The window can be on a screen that others see, so a path is cut
// to the name of its file, and a key is masked. The terminal, the run's log and
// the events file keep the whole text.
//
// Here, and not where the text is written nor where it is shown: every message
// passes through this server to get to the page, and what the page masked would
// have left already. The stored keys and the home folder are the problem
// report's to find (src/report/build.ts), which has been through every way they
// are written and cut. A report keeps the rest of a path, because a maintainer
// reads it, and knows no key that is not stored. Both are added here.

const REDACTED = '[redacted]'

// Keys that are in a message without being stored, as one that was mistyped and
// is quoted back. Each needs more than a word has, or `sk-SK` and "bearer
// authentication" would go too, except before a cut, which can have left only
// the start of a key.
const KEYS = new RegExp(
  [
    `(?<![\\w-])sk-(?:(?=[\\w*-]*[A-Z\\d*])[\\w*-]{16,}|[\\w*-]+(?=${CUT_MARK}))`,
    `(?<![\\w-])AIza(?:[\\w-]{20,}|[\\w-]*(?=${CUT_MARK}))`,
    // DeepL's, of the free plan. One of the paid plan is a bare UUID, as the id
    // of a request or of a session is, and is known only when it is stored.
    '(?<![\\w-])(?=[\\w-]{0,99}\\d)[\\w-]{8,99}(?::|%3[Aa])fx\\b',
    `(?<=\\b(?:[Bb]earer|BEARER|[Bb]asic|BASIC)\\s{1,9})(?:(?=[\\w.~+/=-]{0,99}[\\d=])[\\w.~+/=-]{8,}|[\\w.~+/=-]{24,}|[\\w.~+/=-]+(?=${CUT_MARK}))`,
    // The name and the password in an address, as a proxy's.
    '(?<=://)[^\\s/@:]{1,255}:[^\\s/@]{1,255}(?=@)',
  ].join('|'),
  'g',
)

// The lengths are there for the time it takes: a message can be all that an
// agent has printed, and a pattern without an end goes over it again and again.
const QUOTED = /(["'`])((?:\/|~[\\/]|\\\\|[A-Za-z]:[\\/])[^\n]{0,1024}?)\1(?![\p{L}\p{N}])/u
const ADDRESS = /\b[a-z][a-z\d+.-]{1,20}:\/\/[^\s"'`<>,]+/u
// A space belongs to a folder's name where a backslash follows, which ordinary
// text does not have. Before a slash it does not: "/a/b.po and wp-plugins/x".
const WINDOWS_REST = `(?:[^\\\\/:*?"<>|\\n${CUT_MARK}]{1,255}\\\\+|[^\\s\\\\/:*?"'<>|,${CUT_MARK}]{1,255}/+)*[^\\s\\\\/:*?"'\`<>|,;()${CUT_MARK}]{0,255}${CUT_MARK}?`
const WINDOWS = new RegExp(
  `(?<![\\p{L}\\p{N}\\\\])(?:(?:\\\\\\\\[?.]\\\\)?[A-Za-z]:[\\\\/]+|~[\\\\/]+|\\\\{2,}[^\\s\\\\/:*?"<>|]{1,255}\\\\+)${WINDOWS_REST}`,
  'u',
)
// Two names at the least: "/usage" is what agy is asked, and no file. None that
// begins with a placeholder, and none after what ends a word or opens a tag.
const NAME = `(?:\\\\ |'(?=[\\p{L}\\p{N}])|[^\\s\\\\/"'\`<>|*?:;,()[\\]{}${CUT_MARK}]){1,255}`
const BEFORE = '(?<![\\p{L}\\p{N}\\p{M}_.~%$<>/\\\\*)\\]}-])'
const POSIX = new RegExp(`${BEFORE}/(?!%)${NAME}(?:/+${NAME})+/*${CUT_MARK}?`, 'u')
// The path of an address, whose host is not there. By what it begins with, or by
// the method before it, and not by a list of the folders that a computer has: a
// folder can have any name, and one that is not on such a list would be shown.
const WEB = '/(?:api/|wp-(?:admin|json|content|includes)/|projects/(?:wp-plugins|wp-themes|wp|meta|apps|patterns)/)'
const FOLDERS = '/(?:Users|home|root|var|private|tmp|opt|etc|usr|srv|mnt|media|Volumes|Library)/'
const WEB_PATH = new RegExp(
  `(?:${BEFORE}(?=${WEB})|(?<=\\b(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\\s)(?!${FOLDERS}))(?!\\S{0,1024}/\\.\\.)((?:/${NAME})+/?)`,
  'u',
)
const IS_WEB_PATH = new RegExp(`^(?!.*/\\.\\.)${WEB}`)

const PATHS = new RegExp([ADDRESS, QUOTED, WINDOWS, WEB_PATH, POSIX].map(({ source }) => source).join('|'), 'gu')
const IS_PATH = /^(?:[~\\A-Za-z]|\/(?!%)[^/]+\/+[^/])/

/** The name at the end of a path. One that a cut has ended can be the half of a folder's name, so nothing of it is kept. */
function nameIn(path: string, separator: RegExp): string {
  if (path.endsWith(CUT_MARK)) return CUT_MARK
  return path.split(separator).filter((name) => name !== '').at(-1) ?? path
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

function cutPaths(text: string): string {
  return text.replace(PATHS, (whole: string, quote?: string, quoted?: string, ofAddress?: string): string => {
    if (ofAddress !== undefined) return whole
    if (quote !== undefined && quoted !== undefined) {
      if (!IS_PATH.test(quoted) || IS_WEB_PATH.test(quoted)) return whole
      // A sentence that begins with a path, and not one path.
      if (/[:;,]\s/.test(quoted)) return `${quote}${cutPaths(quoted)}${quote}`
      return `${quote}${nameIn(quoted, quoted.startsWith('/') ? /\/+/ : /[\\/]+/)}${quote}`
    }
    if (whole.startsWith('file://')) return decoded(nameIn(whole, /\/+/))
    if (whole.startsWith('/')) return nameIn(whole, /\/+/).replaceAll('\\ ', ' ')
    return /^[a-z][a-z\d+.-]+:\/\//.test(whole) ? whole : nameIn(whole, /[\\/]+/)
  })
}

/**
 * The files of a run and the folders they are in, with what separates a folder
 * from a name, which goes with it. The longest first, so that a folder does not
 * take the beginning of its file. Undefined for none.
 */
function knownPaths(files: ReadonlyArray<string>): RegExp | undefined {
  const paths = files.flatMap((file) => {
    const folder = dirname(file)
    // A name alone, or a file at the top, which is every path's beginning.
    if (folder === '.' || dirname(folder) === folder) return []
    return [file, folder + sep, folder]
  })
  if (paths.length === 0) return undefined
  const all = [...new Set(paths)].sort((a, b) => b.length - a.length).map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  // Not within an address that goes on like it, nor the half of another name.
  return new RegExp(`(?<![\\p{L}\\p{N}_.~-])(?:${all.join('|')})`, 'gu')
}

/**
 * The same for a text that names a file or a folder which the person has to
 * find: that path stays whole. Its keys are masked all the same.
 */
export function textWithPath(path: string): (text: string) => string {
  const cut = textForPage()
  const keys = textKeyMasker()
  return (text) => (text.includes(path) ? keys(text).split(path).map(cut).join(path) : cut(text))
}

// What workingFolder says of the folder in the settings, whatever asked for it.
// Its name is there for the person to put it right.
const BROKEN_FOLDER = /^The folder for your files, (.+?), cannot be used/s

/**
 * Makes what a run said fit for the page. `files` are the paths the run is
 * known to work on, which are found also where they have a space and no quotes.
 * It is made for a few texts at a time and not kept, since the stored keys can
 * change while the server runs. Cut a text after this and never before: the
 * half of a key has no shape that is known here.
 */
export function textForPage(files: ReadonlyArray<string> = []): (text: string) => string {
  const redact = textRedactor()
  const known = knownPaths(files)
  return (text) => {
    const folder = BROKEN_FOLDER.exec(text)?.[1]
    if (folder !== undefined) return textWithPath(folder)(text)
    const out = known === undefined ? text : text.replace(known, (path) => (path.endsWith(sep) ? '' : basename(path)))
    return cutPaths(redact(out).replace(KEYS, REDACTED))
  }
}

// Wherever these are in an event, they say what went wrong. By the name and not
// by the kind of event, so that a new event is masked before anybody thinks of
// it. `message` is not among them: deeper than the event itself it is what is
// to be posted to the requester, which goes out as it was written.
const SAID = new Set(['reason', 'failed', 'stopped', 'detail'])

function masked(value: unknown, mask: (text: string) => string): unknown {
  if (Array.isArray(value)) return value.map((one) => masked(one, mask))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, one]) => [key, typeof one === 'string' && SAID.has(key) ? mask(one) : masked(one, mask)]),
  )
}

/** An event as the page gets it. The strings of a catalogue are as they are: a path in one is part of its text. */
export function eventForPage(event: JobEvent['event'], files: ReadonlyArray<string> = []): JobEvent['event'] {
  // Most of what a run says, and a run's strings are not to be read for keys.
  if (event.type === 'entries') return event
  const { file } = fieldsOf(event.item)
  // Made when it is wanted: it reads the file with the keys, and most events
  // say nothing in words.
  let made: ((text: string) => string) | undefined
  const mask = (text: string): string => (made ??= textForPage(typeof file === 'string' ? [...files, file] : files))(text)
  return {
    ...(masked(event, mask) as JobEvent['event']),
    ...(typeof event.message === 'string' ? { message: mask(event.message) } : {}),
  }
}
