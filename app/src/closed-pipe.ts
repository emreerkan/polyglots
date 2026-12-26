/**
 * Lets a command finish when whatever read its output has gone, as in
 * `polyglots review a.po 2>&1 | head -3`.
 *
 * Writing to a pipe nobody reads fails with EPIPE, which Node reports as an
 * `error` event on the stream and, with no listener, turns into a crash. That
 * ended a review part way, its run left as running and no file written, or gave
 * exit 1 to one that had finished.
 *
 * Other tools end quietly at this point, and a tool whose only product is its
 * output should. Here the output is mostly a report on work that lands in files,
 * and that work may be paid for, so the lines are dropped and the command keeps
 * going to its own exit code.
 *
 * Only for the process's own streams, from its entry points: `main` runs many
 * times in one process under test, and would add a listener each time.
 */
export function ignoreClosedPipe(streams: readonly NodeJS.WritableStream[]): void {
  for (const stream of streams) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      // Thrown from the listener, any other failure ends the process as it
      // would have with no listener: a full disk must not pass for success.
      if (error.code !== 'EPIPE') throw error
    })
  }
}
