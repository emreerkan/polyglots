import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

// Which place of the page is shown, by the path in the address. The server
// answers the page for every path it does not know, so any place can be
// reloaded, kept as a bookmark and opened in another tab.
//
// A link is a plain <a href> anywhere in the page, one inside a dialog
// included. It is followed here when nothing but a plain click asks for it,
// and everything else a link can do is left to the browser.

export interface NavigateOptions {
  /** Takes the place of the one before in the history: for an address that only led here. */
  replace?: boolean
}

export interface Place {
  /** Without a slash at its end, and still encoded: '/review/a%20b'. */
  path: string
  /** The parts of the path, decoded: ['review', 'a b']. Empty for the home page. */
  segments: string[]
  /** What follows the question mark. */
  query: URLSearchParams
  navigate: (to: string, options?: NavigateOptions) => void
}

const PlaceContext = createContext<Place | undefined>(undefined)

// As one text, so that React sees a change of either.
const currentPlace = (): string => (location.pathname.replace(/\/+$/, '') || '/') + location.search

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    // A percent sign that somebody typed.
    return segment
  }
}

/** The address a click leads to inside the page, or undefined when the browser is to follow it. */
function placeOf(event: MouseEvent): string | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined
  const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null | undefined
  if (!link || link.hasAttribute('download') || (link.target !== '' && link.target !== '_self')) return undefined
  // To a part of this page, as the way past the sidebar is.
  if (link.getAttribute('href')!.startsWith('#')) return undefined
  const to = new URL(link.href, location.href)
  if (to.origin !== location.origin || to.pathname.startsWith('/api/')) return undefined
  return to.pathname + to.search + to.hash
}

export function Router({ children }: { children: ReactNode }) {
  const [at, setAt] = useState(currentPlace)

  const navigate = useMemo(() => {
    return (to: string, { replace = false }: NavigateOptions = {}): void => {
      const same = to === location.pathname + location.search + location.hash
      const before = location.pathname
      history[replace || same ? 'replaceState' : 'pushState'](null, '', to)
      setAt(currentPlace())
      // A query is a filter or a tab of the page that is there: what the
      // person looks at stays under their eyes. The same address once more is
      // a press on the link of this very page, to go up.
      if (same || location.pathname !== before) window.scrollTo(0, 0)
    }
  }, [])

  useEffect(() => {
    const onBack = (): void => setAt(currentPlace())
    const onClick = (event: MouseEvent): void => {
      const to = placeOf(event)
      if (to === undefined) return
      event.preventDefault()
      navigate(to)
    }
    window.addEventListener('popstate', onBack)
    document.addEventListener('click', onClick)
    return () => {
      window.removeEventListener('popstate', onBack)
      document.removeEventListener('click', onClick)
    }
  }, [navigate])

  const place = useMemo(() => {
    const [path = '/', search = ''] = at.split(/\?(.*)/s)
    return { path, segments: path.split('/').filter((s) => s !== '').map(decoded), query: new URLSearchParams(search), navigate }
  }, [at, navigate])
  return <PlaceContext value={place}>{children}</PlaceContext>
}

/** Where the page is, and the way to go elsewhere after something was done. What a person can choose is a link. */
export function useRouter(): Place {
  const place = useContext(PlaceContext)
  if (!place) throw new Error('useRouter needs the Router around it.')
  return place
}
