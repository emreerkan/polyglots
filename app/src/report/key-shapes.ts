import { CUT_MARK } from '../logs/excerpt.js'

// Credentials that nobody has told polyglots of, found by their shape: a key
// that was mistyped and is quoted back, one of another program that an agent
// has printed, a password in the address of a proxy.
//
// In one place for the two that need it: what goes into a problem report
// (build.ts), and what a run says to the page of the web interface
// (src/serve/page-text.ts). A shape that only one of them knew would go out by
// the other.
//
// Each shape needs more than a word has, or `sk-SK` and "bearer
// authentication" would go too, except before a cut, which can have left only
// the start of a key. The lengths are there for the time it takes: a text can
// be all that an agent has printed.

const REDACTED = '[redacted]'

const KEYS = new RegExp(
  [
    `(?<![\\w-])sk-(?:(?=[\\w*-]*[A-Z\\d*])[\\w*-]{16,}|[\\w*-]+(?=${CUT_MARK}))`,
    `(?<![\\w-])AIza(?:[\\w-]{20,}|[\\w-]*(?=${CUT_MARK}))`,
    // DeepL's, of the free plan. One of the paid plan is a bare UUID, as the id
    // of a request or of a session is, and is known only when it is stored.
    '(?<![\\w-])(?=[\\w-]{0,99}\\d)[\\w-]{8,99}(?::|%3[Aa])fx\\b',
  ].join('|'),
  'g',
)

// After the word that says what comes: with a digit, or as long as no word is.
// Basic is base64, so a capital after a small letter tells it from a word too.
const BEARER = new RegExp(`\\b(bearer\\s{1,9})(?:(?=[\\w.~+/=-]{0,99}\\d)[\\w.~+/=-]{8,}|[\\w.~+/=-]{24,}|[\\w.~+/=-]+(?=${CUT_MARK}))`, 'gi')
const BASIC = new RegExp(`\\b([Bb]asic\\s{1,9})(?:(?=[\\w+/-]{0,99}(?:\\d|=|[a-z][A-Z]))[\\w+/-]{8,}={0,2}|[\\w+/-]+(?=${CUT_MARK}))`, 'g')
// The name goes with the password: it is often a mail address or a token. The
// slashes can have a backslash each, as PHP writes them into JSON.
const IN_ADDRESS = /(:(?:\\?\/){2})[^\s/@"'`<>\\]{1,512}@/g

/** The text with [redacted] in the place of what has the shape of a credential. */
export const maskKeyShapes = (text: string): string =>
  text.replace(KEYS, REDACTED).replace(BEARER, `$1${REDACTED}`).replace(BASIC, `$1${REDACTED}`).replace(IN_ADDRESS, `$1${REDACTED}@`)
