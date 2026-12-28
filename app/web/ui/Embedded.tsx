import { useEffect, useRef, useState } from 'react'
import type { EmbedMessage } from '../lib/embed.js'
import { pressKey } from '../lib/keys.js'
import { Loaded } from './Loaded.js'
import { strings } from './strings.js'
import './Embedded.css'

export interface EmbeddedProps {
  /** The folder of the document in web/embed/. */
  name: string
  /** What is in it, for a screen reader: "Statistics". */
  title: string
  /** It fills the window under the header, in its whole width, and scrolls inside, for a document whose head stays in place, or that measures by the height of its window. */
  isFilling?: boolean
}

// The script of the document has run by the time the frame has loaded, and its
// message is on its way.
const PATIENCE_MS = 2000

function messageOf(data: unknown): EmbedMessage | undefined {
  const { polyglots, height, key } = (data ?? {}) as Record<string, unknown>
  if (polyglots === 'height' && Number.isFinite(height)) return { polyglots, height: height as number }
  if (polyglots === 'key' && typeof key === 'string') return { polyglots, key }
  return undefined
}

/**
 * A document of web/embed/ as a part of a screen: something that was made
 * before this page and is too large to be made anew from components. It is as
 * high as what is in it, so nothing in it scrolls by itself: `position: sticky`
 * holds nothing there, 100vh is the height of the whole document, and a menu
 * must have its place inside. One that needs a window of a height gets it with
 * `isFilling`, one on a screen at most. Whatever is new is made of components, with
 * no frame.
 */
export function Embedded({ name, title, isFilling = false }: EmbeddedProps) {
  const [tries, setTries] = useState(0)
  // Another frame and not the same once more: that would be one more step for
  // the browser's way back.
  return <Frame key={`${name} ${tries}`} name={name} title={title} isFilling={isFilling} onAgain={() => setTries(tries + 1)} />
}

function Frame({ name, title, isFilling, onAgain }: Required<EmbeddedProps> & { onAgain: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>()
  const [hasLoaded, setLoaded] = useState(false)
  const [isLate, setLate] = useState(false)

  useEffect(() => {
    const hear = ({ source, origin, data }: MessageEvent): void => {
      if (source !== frame.current?.contentWindow || origin !== location.origin) return
      const message = messageOf(data)
      if (message?.polyglots === 'height') setHeight(message.height)
      else if (message) pressKey(message.key)
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [])

  // A frame says that it has loaded for a refusal of the server too, which is a
  // document like any other to it.
  useEffect(() => {
    if (!hasLoaded) return
    const timer = setTimeout(() => setLate(true), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [hasLoaded])

  const isReady = height !== undefined
  return (
    <>
      <Loaded
        from={{ data: isReady ? true : undefined, error: isLate && !isReady ? { message: strings.notEmbedded(title) } : undefined, reload: onAgain }}
        label={strings.embedding(title)}
      >
        {() => null}
      </Loaded>
      {/* There from the start, but not seen: it has to be as wide as it will
          be, or the height it gives is that of another. */}
      <iframe
        ref={frame}
        className={`ui-embedded${isFilling ? ' ui-embedded-filling' : ''}${isReady ? '' : ' ui-embedded-waiting'}`}
        src={`/embed/${name}/`}
        title={title}
        style={{ blockSize: isFilling ? undefined : `${height ?? 0}px` }}
        onLoad={() => setLoaded(true)}
      />
    </>
  )
}
