/**
 * What is under way in the server itself, and would be cut off with it: an
 * import of a memory, the setup of an agent, a sync of the glossary. Not a
 * run, which has a process of its own and outlives the server.
 *
 * Whoever writes such a route, the Setup workstream before all, does its work
 * inside busy.while. As long as there is any, the server does not stop for
 * being idle, and refuses `polyglots serve --stop` and a newer version that
 * wants its place. Not for a request that only reads: it is over in a moment.
 */
export interface Busy {
  /** Does the work and gives what it gives. Counted until it has ended, well or not. */
  while<T>(work: () => T | Promise<T>): Promise<T>
  count(): number
}

export function createBusy(): Busy {
  let count = 0
  return {
    async while(work) {
      count += 1
      try {
        return await work()
      } finally {
        count -= 1
      }
    },
    count: () => count,
  }
}
