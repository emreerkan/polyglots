// What the page says when the server cannot: an ApiError's message is shown as
// it is.
export const strings = {
  noAnswer: 'polyglots does not answer. Open it again from its shortcut.',
  failed: (status: number) => `polyglots answered with an error (${status}).`,
  unreadable: 'polyglots gave an answer that this page cannot read. Reload the page.',
}
