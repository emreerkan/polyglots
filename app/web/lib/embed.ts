import { createApi, type Api } from './api.js'
import { keyOf } from './key-of.js'
import { TOKEN_KEY } from './session.js'
import { readStored } from './stored.js'
import { applyStoredTheme, followTheme } from './theme-store.js'

// What a document in a frame of the page has from it. The document is
// web/embed/<name>/, and a screen shows it with <Embedded name="<name>" />.
//
//   // web/embed/stats/main.ts
//   import '../../ui/tokens.css'
//   import '../../ui/base.css'
//   import './stats.css'
//   const { api } = startEmbedded()
//   const report = await api.get<StatsReport>('/api/stats')
//
// The styles of the first two are the page's colours and its text. React is
// not needed, and only what the document imports is in its script.
//
// It holds no data when it comes, since the server gives it to anybody, and
// asks for all of it with `api`. It has no stream of events: a browser keeps
// six connections to a server for all its windows, and the page has one.

/** What a document says to the page around it. */
export type EmbedMessage =
  | { polyglots: 'height'; height: number }
  // As keyOf gives it.
  | { polyglots: 'key'; key: string }

export interface EmbeddedDocument {
  /** The same as the page's, with the page's token. A failure has words to show. */
  api: Api
  /** Takes everything back. For tests: a document goes with its frame. */
  end(): void
}

/**
 * Call it once, first of all: until then the page says that the document
 * loads. It has the theme follow the page's, the frame grow and shrink with the
 * document, and the letters of the page work while the focus is in here. A key
 * that the document takes for itself it keeps with preventDefault.
 */
export function startEmbedded(): EmbeddedDocument {
  applyStoredTheme()
  const stopFollowing = followTheme()

  // Opened by itself, it is its own parent, and would talk to itself.
  const page = window.parent === window ? undefined : window.parent
  const tell = (message: EmbedMessage): void => page?.postMessage(message, location.origin)

  let told: number | undefined
  const measure = (): void => {
    // Of the element and not of the window, which is as high as the frame was
    // made, so that a frame could only ever grow.
    const height = Math.ceil(document.documentElement.getBoundingClientRect().height)
    if (height === told) return
    told = height
    tell({ polyglots: 'height', height })
  }
  const watching = new ResizeObserver(measure)
  watching.observe(document.documentElement)
  measure()

  const onKeyDown = (event: KeyboardEvent): void => {
    const key = keyOf(event)
    if (key !== undefined) tell({ polyglots: 'key', key })
  }
  document.addEventListener('keydown', onKeyDown)

  return {
    api: createApi({
      // Read at each request: the page is given another token when the server
      // was started again.
      state: () => {
        const token = readStored(TOKEN_KEY)
        return token === null ? { status: 'signing-in', opening: false } : { status: 'signed-in', token }
      },
      // The page finds out by itself, and while it signs in, this document is
      // not there. Two that ask would open two tabs.
      refused: () => {},
    }),
    end() {
      stopFollowing()
      watching.disconnect()
      document.removeEventListener('keydown', onKeyDown)
    },
  }
}
