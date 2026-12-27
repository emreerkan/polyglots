import type { Changed, JobEvent, StreamMessage } from '../../src/serve/api-types.js'
import { ApiError, send, withQuery } from './api.js'
import { session as pageSession, type Session } from './session.js'

// What the server says without being asked: the events of a run, and that
// something changed. It comes as server-sent events, read here with fetch
// because the browser's EventSource cannot send the session's header.
//
// A page has one stream open where it can. A browser keeps six connections to
// a server for all its windows together, and a stream holds one for as long
// as it is open: with two in each window, the fourth window could ask for
// nothing at all. Every stream carries the notices, so those of a watched run
// serve for both, and the general one is open only while no run is watched.

// How long to wait before asking again, while nothing answers. The last one stays.
const WAITS_MS = [1000, 2000, 5000]

export interface WatchOptions {
  /** The number of the last event the screen has already. */
  after?: number
  /** The server does not know the run, or refuses it for another reason. Nothing more comes. */
  onRefused?: (error: ApiError) => void
}

export interface Events {
  /** Gives every event of a run once and in order, over any number of broken connections. Returns the way to stop. */
  watchJob(id: string, onEvent: (event: JobEvent) => void, options?: WatchOptions): () => void
  /**
   * Says that something of this kind has changed, or may have: also when a
   * connection is made, since what was said before it is lost. So ask the
   * server again each time. Returns the way to stop.
   */
  onChanged(kind: Changed, listener: () => void): () => void
}

/** Resolves after the time, or at once when the signal ends it. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

/** Resolves when there is a token, or when the signal ends the wait. */
function signedIn(session: Session, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => {
      if (session.state().status !== 'signed-in' && !signal.aborted) return
      stop()
      signal.removeEventListener('abort', look)
      resolve()
    }
    const stop = session.subscribe(look)
    signal.addEventListener('abort', look)
    look()
  })
}

/** The messages of a stream, whose bytes are cut anywhere. Each is one `data:` line; the comments are for nobody. */
async function* messagesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamMessage> {
  const reader = body.getReader()
  const text = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const blocks = (rest + text.decode(value, { stream: true })).split('\n\n')
      rest = blocks.pop()!
      for (const block of blocks) if (block.startsWith('data: ')) yield JSON.parse(block.slice('data: '.length)) as StreamMessage
    }
  } finally {
    // Also when the caller stops in the middle: the connection is given back.
    reader.cancel().catch(() => {})
  }
}

// A mistake in a screen is that screen's. Thrown on, it would pass for a lost
// connection here, and be tried again without a word.
function call(listener: () => void): void {
  try {
    listener()
  } catch (err) {
    console.error(err)
  }
}

interface StreamHandlers {
  // Asked at each connection, since the number to go on from moves.
  path: () => string
  onOpen: () => void
  onMessage: (message: StreamMessage) => void
  onRefused?: (error: ApiError) => void
}

export function createEvents(session: Session): Events {
  /** Keeps a stream open until it is stopped, or refused for good. */
  function keepOpen({ path, onOpen, onMessage, onRefused }: StreamHandlers): () => void {
    const stopping = new AbortController()
    const { signal } = stopping

    async function run(): Promise<void> {
      let failures = 0
      while (!signal.aborted) {
        await signedIn(session, signal)
        if (signal.aborted) return
        try {
          const answer = await send(session, path(), { signal })
          failures = 0
          onOpen()
          for await (const message of messagesOf(answer.body!)) {
            if (signal.aborted) return
            onMessage(message)
          }
        } catch (err) {
          if (signal.aborted) return
          const status = err instanceof ApiError ? err.status : 0
          // The session is asking for another token already.
          if (status === 401) continue
          if (status >= 400 && status < 500) {
            onRefused?.(err as ApiError)
            return
          }
        }
        await wait(WAITS_MS[Math.min(failures, WAITS_MS.length - 1)]!, signal)
        failures += 1
      }
    }
    void run()
    return () => stopping.abort()
  }

  const listeners: Record<Changed, Set<() => void>> = { setup: new Set(), settings: new Set(), jobs: new Set() }
  const tell = (kind: Changed): void => [...listeners[kind]].forEach(call)
  const tellAll = (): void => (Object.keys(listeners) as Changed[]).forEach(tell)

  // The streams of watched runs. The first of them carries the notices: with
  // two, each notice comes twice.
  const watched = new Set<object>()
  const carrier = (): object | undefined => watched.values().next().value
  let stopGeneral: (() => void) | undefined

  function balance(): void {
    const wanted = watched.size === 0 && Object.values(listeners).some((set) => set.size > 0)
    if (wanted) {
      stopGeneral ??= keepOpen({
        path: () => '/api/events',
        onOpen: tellAll,
        onMessage: (message) => {
          if ('changed' in message) tell(message.changed)
        },
      })
    } else {
      stopGeneral?.()
      stopGeneral = undefined
    }
  }

  return {
    watchJob(id, onEvent, { after, onRefused } = {}) {
      const me = {}
      let last = after
      const leave = (): void => {
        watched.delete(me)
        balance()
      }
      watched.add(me)
      balance()
      const stop = keepOpen({
        path: () => withQuery('/api/events', { job: id, after: last }),
        onOpen: () => {
          if (carrier() === me) tellAll()
        },
        onMessage: (message) => {
          if ('changed' in message) {
            if (carrier() === me) tell(message.changed)
          } else if (message.job === id && (last === undefined || message.seq > last)) {
            // Before the screen has it, so a screen that throws is not given
            // the same event again.
            last = message.seq
            call(() => onEvent({ seq: message.seq, event: message.event }))
          }
        },
        onRefused: (error) => {
          leave()
          if (onRefused) call(() => onRefused(error))
        },
      })
      return () => {
        stop()
        leave()
      }
    },

    onChanged(kind, listener) {
      // Its own function, so a listener given twice is there twice.
      const own = (): void => listener()
      listeners[kind].add(own)
      balance()
      return () => {
        listeners[kind].delete(own)
        balance()
      }
    },
  }
}

export const events = createEvents(pageSession)
