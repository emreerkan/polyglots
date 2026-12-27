// What the page says when the server cannot, or when the page itself made a
// mistake. An ApiError's message is shown as it is.
export const strings = {
  noAnswer: 'polyglots does not answer. Open it again from its shortcut.',
  failed: (status: number) => `polyglots answered with an error (${status}).`,
  unreadable: 'polyglots gave an answer that this page cannot read. Reload the page.',
  mistake: 'That did not work, because of a mistake in polyglots itself. Reload the page and try again.',
}
