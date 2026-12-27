import X from 'lucide-react/icons/x'
import { createContext, useContext, useState, type ReactNode } from 'react'
// Not final in React Aria yet, as the names say. They are used in this file
// only, so a change of theirs is a change here.
import {
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as ToastContent,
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

/** Has the toasts of the whole page. The app has it once, around everything. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [{ queue, show }] = useState(() => {
    const queue = new ToastQueue<ToastText>({ maxVisibleToasts: 3 })
    // One that tells of a failure stays: the person may be looking elsewhere,
    // and there would be nothing left to say why it is not done.
    const show: ShowToast = (text, { tone = 'accent' } = {}) => void queue.add({ text, tone }, tone === 'danger' ? {} : { timeout: SHOWN_MS })
    return { queue, show }
  })
  return (
    <ToastContext value={show}>
      {children}
      <ToastRegion queue={queue} className="ui-toasts" aria-label={strings.notices}>
        {({ toast }) => (
          <AriaToast toast={toast} className={`ui-toast ${toneClass(toast.content.tone)}`}>
            <ToastContent className="ui-toast-text">{toast.content.text}</ToastContent>
            <Button variant="quiet" icon={X} isIconOnly onPress={() => queue.close(toast.key)}>{strings.close}</Button>
          </AriaToast>
        )}
      </ToastRegion>
    </ToastContext>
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
