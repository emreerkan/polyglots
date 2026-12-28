// What a reader of a log does not see, or sees in another place than where it
// is: the characters that turn the direction of a text, those without a width,
// the control characters, and the tags, which spell a sentence that nobody sees.
// A carriage return alone counts too, as it has a field show two lines where a
// log has one.
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e01ef}]|\r(?!\n)/gu

/** The text with each of them written out, as \u202e. Only for reading: what is sent keeps them. */
export const withVisible = (text: string): string =>
  text.replace(UNSEEN, (character) => {
    const code = character.codePointAt(0)!.toString(16)
    return code.length > 4 ? `\\u{${code}}` : `\\u${code.padStart(4, '0')}`
  })
