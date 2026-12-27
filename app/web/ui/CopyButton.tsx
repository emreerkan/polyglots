import Check from 'lucide-react/icons/check'
import Copy from 'lucide-react/icons/copy'
import { useEffect, useState } from 'react'
import { Button } from './Button.js'
import { strings } from './strings.js'

// How long it says what became of it.
const SAID_MS = 2500

export interface CopyButtonProps {
  /** What is copied, as it is: plain text. */
  text: string
  children: string
  variant?: 'primary' | 'secondary'
  shortcut?: string
}

/** Copies a text and says that it did. Show the text too, in a TextField that is only read, when it is more than a line. */
export function CopyButton({ text, children, variant = 'secondary', shortcut }: CopyButtonProps) {
  const [said, setSaid] = useState<'copied' | 'copyFailed'>()
  useEffect(() => {
    if (said === undefined) return
    const timer = setTimeout(() => setSaid(undefined), SAID_MS)
    return () => clearTimeout(timer)
  }, [said])
  // Inside a promise, because in a page with no clipboard the property is not
  // there at all, and that throws.
  const copy = () => void Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => setSaid('copied'), () => setSaid('copyFailed'))
  return (
    <>
      <Button variant={variant} icon={said === 'copied' ? Check : Copy} onPress={copy} {...(shortcut === undefined ? {} : { shortcut })}>
        {said === undefined ? children : strings[said]}
      </Button>
      <span role="status" className="ui-hidden">{said !== undefined && strings[said]}</span>
    </>
  )
}
