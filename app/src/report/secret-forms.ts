// The ways in which a secret that is known can stand in a text. The redactor
// (build.ts) looks for each of them as it does for the secret itself.

// Below this a form says too little to be told from ordinary text, and is as
// short as the shortest value that is masked under any name.
const SHORTEST = 8

/**
 * What base64 makes of the secret wherever it stands in what was encoded, as
 * the password in "user:password" does. Three bytes become four characters,
 * so there are three ways, by how many bytes come before it. The characters at
 * either end depend on the neighbours too, and are left out: they hold a few
 * bits of its first and last byte.
 */
function inBase64(secret: string): string[] {
  const bytes = Buffer.from(secret)
  return [0, 1, 2].flatMap((before) => {
    const whole = Buffer.concat([Buffer.alloc(before), bytes])
    const known = Math.floor((whole.length * 8) / 6)
    const text = whole.toString('base64').slice(before === 0 ? 0 : before + 1, known)
    return [text, text.replaceAll('+', '-').replaceAll('/', '_')]
  })
}

/** In an address: with capitals in the escapes, as the standard wants them, or without. */
function inAddress(secret: string): string[] {
  let encoded: string
  try {
    encoded = encodeURIComponent(secret)
  } catch {
    // Half of a surrogate pair. No program that encodes it can have done so.
    return []
  }
  return [encoded, encoded.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase())]
}

/** The encoded forms of these secrets, without the secrets themselves. */
export function encodedForms(secrets: ReadonlyArray<string>): string[] {
  const known = new Set(secrets)
  return [...new Set(secrets.flatMap((secret) => [...inAddress(secret), ...inBase64(secret)]))].filter((form) => form.length >= SHORTEST && !known.has(form))
}

const NAME_OF_A_SECRET = /(?:KEY|TOKEN|SECRET|PASSWORD|PASS)$/i

/**
 * The values of the environment that are secrets by their names, such as
 * GITHUB_TOKEN. An agent that prints its environment prints these, and
 * polyglots reads none of them. By the name and the length both: TERM or LANG
 * would blank ordinary words all over a report.
 */
export const environmentSecrets = (env: NodeJS.ProcessEnv): string[] =>
  Object.entries(env).flatMap(([name, value]) => (value !== undefined && value.trim().length >= SHORTEST && NAME_OF_A_SECRET.test(name) ? [value.trim()] : []))

// A line break with the space around it, also as an agent's JSON has it: a
// backslash and a letter.
const BREAK = /[ \t]*(?:\r?\n|(?:\\r)?\\n)[ \t]*/g

/**
 * Finds what a line break has split. The text without its breaks, and where
 * each of its characters stood. Undefined for a text of one line.
 */
export function withoutBreaks(text: string): { joined: string; at: (index: number) => number } | undefined {
  const starts: number[] = [0]
  const shifts: number[] = [0]
  let joined = ''
  let from = 0
  let shift = 0
  for (const { 0: found, index } of text.matchAll(BREAK)) {
    joined += text.slice(from, index)
    from = index + found.length
    shift += found.length
    starts.push(joined.length)
    shifts.push(shift)
  }
  if (from === 0) return undefined
  joined += text.slice(from)
  return {
    joined,
    at(index) {
      let low = 0
      let high = starts.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (starts[middle]! <= index) low = middle
        else high = middle - 1
      }
      return index + shifts[low]!
    },
  }
}
