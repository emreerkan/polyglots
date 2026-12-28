import type { Changed, JobEvent, RunDetail, StreamMessage } from '../../src/serve/api-types.js'
import { ApiError, createApi, send } from './api.js'
import { session as pageSession, type Session } from './session.js'
import { createSharedStream, type Browser, type Connection, type ReadHandlers } from './shared-stream.js'

export type { Connection }

// What the server says without being asked: the events of a run, and that
// something changed. It comes as server-sent events, read here with fetch
// because the browser's EventSource cannot send the session's header.
//
// There is one stream for all the windows of a browser, and which of them has
// it is web/lib/shared-stream.ts's to say. It has the events of every run and
// the notices. A stream for each watched run would need a connection for each,
// and there are six.
//
// So what was said before a window heard anything, or while no window had the
// stream, has to be asked for. The events of a run have numbers without a gap,
// and GET /api/runs/:id gives those after a number: that is how a screen that
// watches one gets each of them, once and in order. A window that has not the
// stream hears of each event only that it is there, and asks in the same way.
// Notices have none, and one that is lost is lost, so whenever a stream opens
// every listener is told.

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
   * stream opens and there was none before, since what was said until then is
   * lost. So ask the server again each time. Returns the way to stop.
   */
  onChanged(kind: Changed, listener: () => void): () => void
  /** Whether there is a server, as far as the stream knows. The same until something changes, as React's useSyncExternalStore needs. */
  connection(): Connection
  onConnection(listener: () => void): () => void
  /** Whether a change would be heard now. When not, every listener is told as soon as it would. */
  isListening(): boolean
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

function parsed(text: string): StreamMessage | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as StreamMessage) : undefined
  } catch {
    return undefined
  }
}

/**
 * The messages of a stream, whose bytes are cut anywhere. Each is one `data:`
 * line; the comments are for nobody. One that cannot be read is passed over:
 * thrown on, it would pass for a lost connection, and the server would be
 * asked for the same one again each second.
 */
async function* messagesOf(body: ReadableStream<Uint8Array>, onUnreadable: () => void): AsyncGenerator<StreamMessage> {
  const reader = body.getReader()
  const text = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const blocks = (rest + text.decode(value, { stream: true })).split('\n\n')
      rest = blocks.pop()!
      for (const block of blocks) {
        if (!block.startsWith('data: ')) continue
        const message = parsed(block.slice('data: '.length))
        if (message === undefined) onUnreadable()
        else yield message
      }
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

/** A run that a screen watches. */
interface Watched {
  id: string
  /** The number of the last event that the screen has. */
  last: number | undefined
  /** Events that came while those before them are asked for. */
  held: JobEvent[]
  isAsking: boolean
  /** The stream opened anew meanwhile, so an answer can be older than what was lost. */
  isAskedAgain: boolean
  onEvent: (event: JobEvent) => void
  onRefused: ((error: ApiError) => void) | undefined
  stopping: AbortController
}

/** browser: for tests, which have several windows in one. */
export function createEvents(session: Session, browser?: Browser): Events {
  const api = createApi(session)
  let hasReported = false
  // Once: the next ones are most likely of the same kind. And not what is in
  // it, which can be somebody's text.
  const reportUnreadable = (): void => {
    if (!hasReported) console.error('polyglots sent a message that this page cannot read.')
    hasReported = true
  }
  const isSignedIn = (): boolean => session.state().status === 'signed-in'

  /** Keeps the stream open until it is stopped. Without the session it is: see balance. */
  function keepOpen({ onOpen, onBreak, onMessage }: ReadHandlers): () => void {
    const stopping = new AbortController()
    const { signal } = stopping

    async function run(): Promise<void> {
      let failures = 0
      while (!signal.aborted) {
        let error: unknown
        try {
          const answer = await send(session, '/api/events', { signal })
          failures = 0
          onOpen()
          for await (const message of messagesOf(answer.body!, reportUnreadable)) {
            if (signal.aborted) return
            onMessage(message)
          }
        } catch (err) {
          error = err
        }
        if (signal.aborted) return
        const status = error instanceof ApiError ? error.status : undefined
        onBreak(status)
        // There is another token already, or this would have been stopped.
        if (signal.aborted || status === 401) continue
        await wait(WAITS_MS[Math.min(failures, WAITS_MS.length - 1)]!, signal)
        failures += 1
      }
    }
    void run()
    return () => stopping.abort()
  }

  const listeners: Record<Changed, Set<() => void>> = { setup: new Set(), settings: new Set(), jobs: new Set(), session: new Set() }
  const tell = (kind: Changed): void => [...(listeners[kind] ?? [])].forEach(call)
  const connectionListeners = new Set<() => void>()
  const watched = new Set<Watched>()

  function give(run: Watched, { seq, event }: JobEvent): void {
    if (run.stopping.signal.aborted || (run.last !== undefined && seq <= run.last)) return
    // Before the screen has it, so a screen that throws is not given the same
    // event again.
    run.last = seq
    call(() => run.onEvent({ seq, event }))
  }

  /** Has the screen get what it may have missed, and then what came meanwhile. */
  async function catchUp(run: Watched): Promise<void> {
    run.isAskedAgain = true
    // What came before the gap is in the next answer, and after it is more.
    run.held = []
    if (run.isAsking) return
    run.isAsking = true
    const { signal } = run.stopping
    let failures = 0
    while (run.isAskedAgain && !signal.aborted) {
      run.isAskedAgain = false
      try {
        const { events: page, more } = await api.get<RunDetail>(`/api/runs/${encodeURIComponent(run.id)}`, { query: { after: run.last }, signal })
        failures = 0
        for (const e of page) give(run, e)
        if (more) run.isAskedAgain = true
      } catch (err) {
        if (signal.aborted) break
        const status = err instanceof ApiError ? err.status : 0
        // The stream ends with the session, and the next one asks again.
        if (status === 401 && !isSignedIn()) break
        if (status >= 400 && status < 500 && status !== 401) {
          forget(run)
          if (run.onRefused) call(() => run.onRefused!(err as ApiError))
          break
        }
        if (status !== 401) await wait(WAITS_MS[Math.min(failures, WAITS_MS.length - 1)]!, signal)
        failures += 1
        run.isAskedAgain = true
      }
    }
    run.isAsking = false
    for (const e of run.held.splice(0)) give(run, e)
  }

  const stream = createSharedStream(
    keepOpen,
    {
      onOpen: () => {
        ;(Object.keys(listeners) as Changed[]).forEach(tell)
        for (const run of [...watched]) void catchUp(run)
      },
      onConnection: () => [...connectionListeners].forEach(call),
      onChanged: tell,
      // One question at a time for each run, however many events come meanwhile.
      onMoved: (job, seq) => {
        for (const run of [...watched]) if (run.id === job && (run.last === undefined || seq > run.last)) void catchUp(run)
      },
      onEvent: ({ job, seq, event }) => {
        for (const run of [...watched]) {
          if (run.id !== job) continue
          // One that does not follow on the last: whatever swallowed those
          // between, the server has them.
          if (!run.isAsking && seq > (run.last ?? -1) + 1) void catchUp(run)
          if (run.isAsking) run.held.push({ seq, event })
          else give(run, { seq, event })
        }
      },
    },
    browser,
  )

  // A window that the browser puts aside, to bring it back when the person
  // goes back to it, keeps its connections and its lock for a while and
  // answers nobody.
  let isAside = false
  let looksForThat = false
  const putAside = (is: boolean) => (): void => {
    isAside = is
    balance()
  }
  function lookForThat(): void {
    if (looksForThat) return
    looksForThat = true
    window.addEventListener('pagehide', putAside(true))
    window.addEventListener('pageshow', putAside(false))
    document.addEventListener('freeze', putAside(true))
    document.addEventListener('resume', putAside(false))
  }

  // Has the window at the stream while anything here wants to hear it, and
  // there is a token to ask with. One that waits for a sign-in could hold the
  // place and bring nothing.
  function balance(): void {
    const isWanted = watched.size > 0 || Object.values(listeners).some((set) => set.size > 0)
    if (isWanted) lookForThat()
    if (isWanted && !isAside && isSignedIn()) stream.join()
    else stream.leave()
  }
  function forget(run: Watched): void {
    watched.delete(run)
    run.stopping.abort()
    balance()
  }

  session.subscribe(balance)

  return {
    isListening: stream.isOpen,
    connection: stream.connection,

    onConnection(listener) {
      const own = (): void => listener()
      connectionListeners.add(own)
      return () => void connectionListeners.delete(own)
    },

    watchJob(id, onEvent, { after, onRefused } = {}) {
      const run: Watched = { id, last: after, held: [], isAsking: false, isAskedAgain: false, onEvent, onRefused, stopping: new AbortController() }
      watched.add(run)
      // Otherwise the stream asks, once it is open.
      if (stream.isOpen()) void catchUp(run)
      balance()
      return () => forget(run)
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
