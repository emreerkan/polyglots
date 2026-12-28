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
//
// Notices have no numbers, so one that is sent while no stream is open is
// lost. Therefore a stream that is not needed any more goes on until the next
// one is there, and when there was none at all, every listener is told.

// How long to wait before asking again, while nothing answers. The last one stays.
const WAITS_MS = [1000, 2000, 5000]

// How long the old stream goes on beside the new one. What the server sent on
// it before the new one was open can still be on its way.
const OVERLAP_MS = 1000

export interface WatchOptions {
  /** The number of the last event the screen has already. */
  after?: number
  /** The server does not know the run, or refuses it for another reason. Nothing more comes. */
  onRefused?: (error: ApiError) => void
}

/** open: as it should be, or not known yet. stopping: the server says that it ends. gone: nobody answers. */
export type Connection = 'open' | 'stopping' | 'gone'

export interface Events {
  /** Gives every event of a run once and in order, over any number of broken connections. Returns the way to stop. */
  watchJob(id: string, onEvent: (event: JobEvent) => void, options?: WatchOptions): () => void
  /**
   * Says that something of this kind has changed, or may have: also when a
   * stream opens and there was none before, since what was said until then is
   * lost. So ask the server again each time. Returns the way to stop.
   */
  onChanged(kind: Changed, listener: () => void): () => void
  /** Whether there is a server, as far as the streams know. The same until something changes, as React's useSyncExternalStore needs. */
  connection(): Connection
  onConnection(listener: () => void): () => void
  /** For a window with no stream of its own, which hears of both from the one that has it. */
  hearStopping(): void
  hearConnection(connection: Connection): void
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

interface StreamHandlers {
  // Asked at each connection, since the number to go on from moves.
  path: () => string
  onOpen: () => void
  /** The connection ended, and is tried again. status: of the refusal, 0 when nobody answered, undefined for one that was open until now. */
  onBreak: (status: number | undefined) => void
  onMessage: (message: StreamMessage) => void
  /** Ends it at a refusal. Without this it is tried again as after a break: the general stream has nothing else to offer. */
  onRefused?: (error: ApiError) => void
}

/** One stream, from the first try to the last. */
interface Stream {
  isOpen: boolean
  /** The next one is awaited, or has just come. It tells of changes and of nothing else. */
  isRetiring: boolean
  stop: () => void
}

export function createEvents(session: Session): Events {
  let hasReported = false
  // Once: the next ones are most likely of the same kind. And not what is in
  // it, which can be somebody's text.
  const reportUnreadable = (): void => {
    if (!hasReported) console.error('polyglots sent a message that this page cannot read.')
    hasReported = true
  }

  /** Keeps a stream open until it is stopped, or refused for good. */
  function keepOpen({ path, onOpen, onBreak, onMessage, onRefused }: StreamHandlers): () => void {
    const stopping = new AbortController()
    const { signal } = stopping

    async function run(): Promise<void> {
      let failures = 0
      while (!signal.aborted) {
        await signedIn(session, signal)
        if (signal.aborted) return
        let error: unknown
        try {
          const answer = await send(session, path(), { signal })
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
        const refused = error instanceof ApiError ? error.status : undefined
        onBreak(refused)
        if (signal.aborted) return
        const status = refused ?? 0
        // The session is asking for another token already.
        if (status === 401) continue
        if (status >= 400 && status < 500 && onRefused) {
          onRefused(error as ApiError)
          return
        }
        await wait(WAITS_MS[Math.min(failures, WAITS_MS.length - 1)]!, signal)
        failures += 1
      }
    }
    void run()
    return () => stopping.abort()
  }

  const listeners: Record<Changed, Set<() => void>> = { setup: new Set(), settings: new Set(), jobs: new Set(), session: new Set() }
  const tell = (kind: Changed): void => [...(listeners[kind] ?? [])].forEach(call)
  const tellAll = (): void => (Object.keys(listeners) as Changed[]).forEach(tell)
  const hasListeners = (): boolean => Object.values(listeners).some((set) => set.size > 0)

  // In the order they were started. The general one is among them while there
  // is one.
  const streams = new Set<Stream>()
  let general: Stream | undefined
  const isListening = (): boolean => [...streams].some((s) => s.isOpen)

  let connection: Connection = 'open'
  const connectionListeners = new Set<() => void>()
  function become(next: Connection): void {
    if (connection === next) return
    connection = next
    ;[...connectionListeners].forEach(call)
  }

  function drop(stream: Stream): void {
    streams.delete(stream)
    if (stream === general) general = undefined
    stream.stop()
  }

  /** Lets the old streams go, a moment after there is another that is open. */
  function relieve(): void {
    const isRelieved = (): boolean => [...streams].some((s) => s.isOpen && !s.isRetiring)
    if (!isRelieved() || ![...streams].some((s) => s.isRetiring)) return
    setTimeout(() => {
      // Asked again: by now the new one can be gone, or an old one needed.
      if (isRelieved()) [...streams].filter((s) => s.isRetiring).forEach(drop)
    }, OVERLAP_MS)
  }

  function start(handlers: Pick<StreamHandlers, 'path' | 'onRefused'> & { onEvent?: (message: { job: string } & JobEvent) => void }): Stream {
    const { path, onRefused, onEvent } = handlers
    const stream: Stream = { isOpen: false, isRetiring: false, stop: () => {} }
    streams.add(stream)
    stream.stop = keepOpen({
      path,
      onOpen: () => {
        const wasListening = isListening()
        stream.isOpen = true
        become('open')
        if (!wasListening) tellAll()
        relieve()
      },
      onBreak: (status) => {
        stream.isOpen = false
        // Not for a stream that has just ended: the next try says more.
        if (status !== undefined && !isListening()) become(status === 0 ? 'gone' : 'open')
        if (stream.isRetiring) drop(stream)
      },
      onMessage: (message) => {
        if ('stopping' in message) become('stopping')
        else if ('changed' in message) {
          // Of several runs that are watched only the first tells. An old
          // stream tells too: whether the new one was in time for the same
          // notice is not known, and twice is better than never.
          if (stream.isRetiring || stream === [...streams].find((s) => s.isOpen && !s.isRetiring)) tell(message.changed)
        } else if (!stream.isRetiring) onEvent?.(message)
      },
      ...(onRefused === undefined ? {} : { onRefused }),
    })
    return stream
  }

  /** The stream has done its work. It stays for the notices when no other would bring them now. */
  function retire(stream: Stream): void {
    if (stream.isOpen && hasListeners() && ![...streams].some((s) => s !== stream && s.isOpen && !s.isRetiring)) stream.isRetiring = true
    else drop(stream)
  }

  // Has the general stream there when it is needed: somebody listens, and no
  // watched run brings the notices.
  function balance(): void {
    const isWatching = [...streams].some((s) => s !== general && !s.isRetiring)
    if (!hasListeners()) {
      for (const stream of [...streams]) if (stream === general || stream.isRetiring) drop(stream)
    } else if (!isWatching) {
      general ??= start({ path: () => '/api/events' })
      // A run was watched for less time than its stream took to open.
      general.isRetiring = false
      relieve()
    } else if (general && !general.isRetiring) retire(general)
  }

  return {
    isListening,

    connection: () => connection,
    hearStopping: () => become('stopping'),
    hearConnection: become,

    onConnection(listener) {
      connectionListeners.add(listener)
      return () => void connectionListeners.delete(listener)
    },

    watchJob(id, onEvent, { after, onRefused } = {}) {
      let last = after
      const stream = start({
        path: () => withQuery('/api/events', { job: id, after: last }),
        onEvent: ({ job, seq, event }) => {
          if (job !== id || (last !== undefined && seq <= last)) return
          // Before the screen has it, so a screen that throws is not given
          // the same event again.
          last = seq
          call(() => onEvent({ seq, event }))
        },
        onRefused: (error) => {
          drop(stream)
          balance()
          if (onRefused) call(() => onRefused(error))
        },
      })
      balance()
      return () => {
        if (!streams.has(stream)) return
        retire(stream)
        balance()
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
