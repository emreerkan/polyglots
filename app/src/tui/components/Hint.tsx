import { Text } from 'ink'
import { TOKENS } from '../../ui/tokens.js'
import { KeyName } from './Chrome.js'

// A hint line inside a screen: segments joined by " · ", each starting with
// the keys it is about. The keys are drawn through the footer's KeyName, so a
// key reads the same in a screen as in the footer; the rest stays muted, as
// it always was. Every hint line in the TUI is one of these strings.
//
// The keys are read off the string rather than handed in as a list of
// { keys, does } pairs. A list was the obvious shape, but it would have
// turned some eighty hint lines, many of them conditional template strings,
// into arrays, for no change in what they say; a line that a test asserts as
// flat text would also be split across a type it does not care about. The
// grammar below is narrow on purpose: named keys, arrows, and one lowercase
// letter or symbol followed by a space, alone or joined by "/" or " or ". A
// segment that does not open with one (prose, a count, "Writing…") is left
// whole and muted, so the worst a misread can do is leave a key uncoloured.
// User text such as a template name must never go through here, since a
// name like "a b" would have its "a" read as a key: put it beside a Hint
// rather than in one.
const KEY = String.raw`(?:ctrl\+[a-z]|esc|enter|tab|space|backspace|pgup|pgdn|type|[↑↓←→]+|[a-z*?])`
const LEADING_KEYS = new RegExp(`^(${KEY}(?:(?:/| or )${KEY})*)(?= )`)
const SEPARATOR = ' · '

export interface HintProps {
  children: string
  // The words take the colour of the Text around the Hint instead of the
  // muted default: for a key hint at the end of a warning or an error, whose
  // prose is coloured as the sentence it finishes.
  plain?: boolean
}

export function Hint({ children, plain = false }: HintProps) {
  const words = plain ? {} : TOKENS.muted.ink
  // The key is a sibling of the muted words, never inside them: a dimmed
  // parent would dim the key's colour too, and it would no longer match the
  // footer's.
  return (
    <Text>
      {children.split(SEPARATOR).map((segment, i) => {
        const key = LEADING_KEYS.exec(segment)?.[1]
        return (
          <Text key={i}>
            {i > 0 && <Text {...words}>{SEPARATOR}</Text>}
            {key === undefined ? (
              <Text {...words}>{segment}</Text>
            ) : (
              <>
                <KeyName>{key}</KeyName>
                <Text {...words}>{segment.slice(key.length)}</Text>
              </>
            )}
          </Text>
        )
      })}
    </Text>
  )
}

export const BACK_HINT = 'esc/q back to menu'
export const DONE_HINT = 'enter/q back to menu'
// The done line of a review or translation, which can go on to the next file
// with the same choices as well as back to the menu.
export const RUN_DONE_HINT = 'a another file · enter/q back to menu'
