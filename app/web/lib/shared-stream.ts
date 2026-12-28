import type { Changed, StreamMessage } from '../../src/serve/api-types.js'

// One event stream for all the windows of a browser.
//
// A browser keeps six connections to a server for all its windows together,
// and a stream holds one for as long as it is open. With one in each window
// the seventh got nothing at all, not even its page, and the shortcut opens a
// new window each time. So one window, the holder, reads the stream and hands
// what it says to the others over a BroadcastChannel.
//
// Who the holder is, a Web Lock says: the browser gives it to one window, and
// to the next in the queue in the moment that one is gone, however it went. A
// lock alone does not see a window that is there and does nothing, as one that
// hangs, so the others look for a sign of the holder and take its place when
// there is none.
//
// What a change of holder costs is told, not hidden: each stream that opens is
// news to every window, and whoever hears of it asks the server for what it
// may have missed (web/lib/events.ts). So nothing here has to be kept, and two
// holders for a moment do no harm.
//
// The channel is heard by every window and frame of this origin, and by
// nothing else. What goes over it is that something has changed, which run has
// said how much, and how the connection stands. Not what a run said: a window
// that shows the run asks the server for it, so a word that is forged or comes
// twice costs a question and shows nothing. Never the token or a code: this
// file is given neither. A page of another version can be on the channel too,
// so every word is looked at before it is taken.
//
// A browser without either of the two has a stream in each window, as all had
// before. None that the page is built for (scripts/web-build.mjs) is one, but
// a browser can refuse the lock by a setting.

const NAME = 'polyglots-events'

// The others look this often. The holder is asked only when it has said
// nothing since the last look, and is given up after this many looks in vain.
// Its answer is to a message, which a browser delivers to a hidden window at
// once, while it lets a timer there run once a minute: a holder that gave the
// signs by itself would be taken for dead.
const LOOK_EVERY_MS = 1000
const LOOKS_IN_VAIN = 3

/** open: as it should be, or not known yet. stopping: the server says that it ends. gone: nobody answers. */
export type Connection = 'open' | 'stopping' | 'gone'

interface Standing {
  isOpen: boolean
  connection: Connection
}

/** What one window says to the others. All but `ask` is the holder's. */
type Word =
  // Is there a holder, and how does it stand? isNew: from a window that has
  // just come, and so most likely from a server that is there.
  | { ask: true; isNew?: true }
  // isNew: the stream has opened in this moment, and what was said before may be lost.
  | { standing: Standing; isNew?: true }
  | { message: Told }

type Told = { changed: Changed } | { stopping: true } | { job: string; seq: number }

const KINDS: Record<Changed, true> = { setup: true, settings: true, jobs: true, session: true }
const CONNECTIONS: Record<Connection, true> = { open: true, stopping: true, gone: true }
const isOneOf = <T extends string>(all: Record<T, true>, value: unknown): value is T => typeof value === 'string' && Object.hasOwn(all, value)
const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

/** What was said on the channel, or undefined when it is no word of this version. */
function wordOf(data: unknown): Word | undefined {
  const { ask, standing, message, isNew } = fieldsOf(data)
  const news = isNew === true ? { isNew: true as const } : {}
  if (ask === true) return { ask, ...news }
  const { isOpen, connection } = fieldsOf(standing)
  if (typeof isOpen === 'boolean' && isOneOf(CONNECTIONS, connection)) return { standing: { isOpen, connection }, ...news }
  const { changed, stopping, job, seq } = fieldsOf(message)
  if (isOneOf(KINDS, changed)) return { message: { changed } }
  if (stopping === true) return { message: { stopping } }
  if (typeof job === 'string' && Number.isSafeInteger(seq) && (seq as number) >= 0) return { message: { job, seq: seq as number } }
  return undefined
}

export interface ReadHandlers {
  onOpen(): void
  /** status: of the refusal, 0 when nobody answered, undefined for a stream that was open until now. */
  onBreak(status: number | undefined): void
  onMessage(message: StreamMessage): void
}

export interface Hearing {
  /** From now on everything is heard, and what was said until now may not have been. */
  onOpen(): void
  onChanged(kind: Changed): void
  /** The next event of a run, from the server itself. */
  onEvent(event: Extract<StreamMessage, { job: string }>): void
  /** Another window has heard an event of this number. */
  onMoved(job: string, seq: number): void
  onConnection(): void
}

export interface SharedStream {
  /** Hears the stream from now on, and holds it when no other window does. */
  join(): void
  /** Lets it go. The next window has it at once. */
  leave(): void
  isOpen(): boolean
  connection(): Connection
}

/** What of the browser is used. Undefined where it has none. */
export interface Browser {
  locks: Pick<LockManager, 'request'> | undefined
  openChannel: ((name: string) => Pick<BroadcastChannel, 'postMessage' | 'onmessage' | 'close'>) | undefined
}

const thisBrowser = (): Browser => ({
  // null or nothing at an address that the browser holds unsafe.
  locks: (navigator.locks as LockManager | null | undefined) ?? undefined,
  openChannel: typeof BroadcastChannel === 'undefined' ? undefined : (name) => new BroadcastChannel(name),
})

/** read opens the stream, keeps it open over any number of breaks, and gives the way to stop. */
export function createSharedStream(read: (handlers: ReadHandlers) => () => void, hearing: Hearing, browser: Browser = thisBrowser()): SharedStream {
  let standing: Standing = { isOpen: false, connection: 'open' }
  let isJoined = false
  let channel: ReturnType<NonNullable<Browser['openChannel']>> | undefined
  // While this window is the holder.
  let stopReading: (() => void) | undefined
  /** Leaves the queue for the lock, or gives the lock back. */
  let giveUpPlace: (() => void) | undefined
  let looking: ReturnType<typeof setInterval> | undefined
  let hasHeard = false
  let inVain = 0

  const say = (word: Word): void => channel?.postMessage(word)

  function become(next: Standing, isNew = false): void {
    const before = standing
    standing = next
    if (next.connection !== before.connection) hearing.onConnection()
    if (isNew || (next.isOpen && !before.isOpen)) hearing.onOpen()
  }
  const stops = (): void => become({ ...standing, connection: 'stopping' })
  const tell = (next: Standing, isNew?: true): void => {
    // The others first: a listener here can end all this.
    say({ standing: next, ...(isNew && { isNew }) })
    become(next, isNew)
  }

  function hold(): void {
    // Not open yet, whatever the holder before has said. It also tells the
    // others that somebody has taken the place, before each of them does.
    tell({ ...standing, isOpen: false })
    start()
  }
  function start(): void {
    stopReading = read({
      onOpen: () => tell({ isOpen: true, connection: 'open' }, true),
      // A stream that has just ended says nothing of the server: the next try does.
      onBreak: (status) => tell({ isOpen: false, connection: status === undefined ? standing.connection : status === 0 ? 'gone' : 'open' }),
      onMessage: (message) => {
        if ('stopping' in message) {
          say({ message: { stopping: true } })
          stops()
        } else if ('changed' in message) {
          say({ message: { changed: message.changed } })
          hearing.onChanged(message.changed)
        } else {
          say({ message: { job: message.job, seq: message.seq } })
          hearing.onEvent(message)
        }
      },
    })
  }
  function letGo(): void {
    stopReading?.()
    stopReading = undefined
  }

  /** Each window has its own stream. */
  function holdAlone(): void {
    clearInterval(looking)
    channel?.close()
    channel = undefined
    hold()
  }

  /** Waits for the lock, or takes it from whoever has it. */
  function stand(locks: NonNullable<Browser['locks']>, isTaking = false): void {
    const leaving = new AbortController()
    let giveBack: (() => void) | undefined
    const mine = (giveUpPlace = (): void => {
      leaving.abort()
      giveBack?.()
    })
    const held = (): Promise<void> | undefined => {
      if (giveUpPlace !== mine) return undefined
      hold()
      return new Promise((resolve) => (giveBack = resolve))
    }
    // The browser refuses the two options together. One that takes does not wait.
    locks.request(NAME, isTaking ? { steal: true } : { signal: leaving.signal }, held).catch(() => {
      if (giveUpPlace !== mine) return
      if (giveBack === undefined) return holdAlone()
      // Another window took it, because this one was silent for too long.
      letGo()
      // What the next holder has said until now was passed over, as this one
      // still took itself for the holder. So its answer has to be news.
      become({ ...standing, isOpen: false })
      stand(locks)
      say({ ask: true })
    })
  }

  function look(locks: NonNullable<Browser['locks']>): void {
    if (stopReading !== undefined) return
    if (hasHeard) inVain = 0
    else {
      inVain += 1
      if (inVain > LOOKS_IN_VAIN) {
        inVain = 0
        giveUpPlace?.()
        stand(locks, true)
        return
      }
      say({ ask: true })
    }
    hasHeard = false
  }

  function onWord(word: Word | undefined): void {
    if (word === undefined) return
    if ('ask' in word) {
      if (stopReading === undefined) return
      if (word.isNew !== true || standing.connection !== 'gone') return say({ standing })
      // That window has its page from somewhere. So this one tries at once and
      // not after its wait, and says what it finds: the old answer would have
      // the new window tell the person that nothing runs. Without a word when
      // the try takes long, and the next question gets the old answer.
      letGo()
      start()
      return
    }
    hasHeard = true
    // The last words of a holder before this one.
    if (stopReading !== undefined) return
    if ('standing' in word) return become(word.standing, word.isNew)
    const { message } = word
    if ('stopping' in message) stops()
    else if ('changed' in message) hearing.onChanged(message.changed)
    else hearing.onMoved(message.job, message.seq)
  }

  return {
    isOpen: () => standing.isOpen,
    connection: () => standing.connection,

    join() {
      if (isJoined) return
      isJoined = true
      const { locks, openChannel } = browser
      if (locks === undefined || openChannel === undefined) return holdAlone()
      channel = openChannel(NAME)
      channel.onmessage = ({ data }: MessageEvent<unknown>) => onWord(wordOf(data))
      hasHeard = false
      inVain = 0
      // Without an answer there is no holder, and this window gets the lock.
      say({ ask: true, isNew: true })
      looking = setInterval(() => look(locks), LOOK_EVERY_MS)
      stand(locks)
    },

    leave() {
      if (!isJoined) return
      isJoined = false
      clearInterval(looking)
      const giveUp = giveUpPlace
      giveUpPlace = undefined
      letGo()
      giveUp?.()
      channel?.close()
      channel = undefined
      become({ isOpen: false, connection: 'open' })
    },
  }
}
