import X from 'lucide-react/icons/x'
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
// Not final in React Aria yet, as the names say. They are used in this file
// only, so a change of theirs is a change here.
import {
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastList as ToastList,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as ToastRegion,
} from 'react-aria-components/Toast'
import { Button } from './Button.js'
import { strings } from './strings.js'
import { toneClass, type Tone } from './tone.js'
import './Toast.css'

// Time to read a line, and to reach the cross.
const SHOWN_MS = 6000

interface ToastText {
  text: string
  tone: Tone
}

export interface ToastOptions {
  tone?: Tone
}

export type ShowToast = (text: string, options?: ToastOptions) => void

const ToastContext = createContext<ShowToast | undefined>(undefined)

// How many show at once. The newest, since they answer what was just done.
const SHOWN = 3

/** Has the toasts of the whole page. The app has it once, around everything. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [{ queue, show }] = useState(() => {
    // All of them, and those that show are chosen below. The queue's own limit
    // keeps the rest without a word, and a failure must not be lost behind
    // three others.
    const queue = new ToastQueue<ToastText>()
    // One that tells of a failure stays: the person may be looking elsewhere,
    // and there would be nothing left to say why it is not done.
    const show: ShowToast = (text, { tone = 'accent' } = {}) => void queue.add({ text, tone }, tone === 'danger' ? {} : { timeout: SHOWN_MS })
    return { queue, show }
  })
  return (
    <ToastContext value={show}>
      {children}
      <Toasts queue={queue} />
    </ToastContext>
  )
}

function Toasts({ queue }: { queue: ToastQueue<ToastText> }) {
  const toasts = useSyncExternalStore((listener) => queue.subscribe(listener), () => queue.visibleToasts)
  const [wantsAll, setWantsAll] = useState(false)
  const behind = toasts.length - SHOWN
  // Asked for once, not for every crowd to come.
  if (wantsAll && behind <= 0) setWantsAll(false)
  return (
    <ToastRegion queue={queue} className="ui-toasts" aria-label={strings.notices}>
      <ToastList<ToastText> className="ui-toast-list">
        {({ toast }) => (
          <AriaToast toast={toast} className={`ui-toast ${toneClass(toast.content.tone)}`} hidden={!wantsAll && toasts.indexOf(toast) >= SHOWN} data-toast>
            <ToastContent className="ui-toast-text">{toast.content.text}</ToastContent>
            <Button variant="quiet" icon={X} isIconOnly onPress={() => queue.close(toast.key)}>{strings.close}</Button>
          </AriaToast>
        )}
      </ToastList>
      {behind > 0 && <Button onPress={() => setWantsAll(!wantsAll)}>{wantsAll ? strings.fewerToasts : strings.moreToasts(behind)}</Button>}
    </ToastRegion>
  )
}

/**
 * Gives the function that shows a line at the edge of the window for a few
 * seconds: `toast('Saved.')`. For what may pass unseen. What a person must act
 * on is a Callout, and what they must answer a Dialog.
 */
export function useToast(): ShowToast {
  const show = useContext(ToastContext)
  if (!show) throw new Error('useToast needs a ToastProvider around it.')
  return show
}
