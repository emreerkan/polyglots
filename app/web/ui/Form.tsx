import type { ReactNode } from 'react'
import { Form as AriaForm } from 'react-aria-components/Form'
import './Panel.css'

export interface FormProps {
  /** Called with a press on the Button with `isSubmit`, or Enter in a field, and not while that button is pending or disabled. */
  onSubmit: () => void
  /** Fields and the Button with `isSubmit`, one below the other with a gap. */
  children: ReactNode
}

/**
 * Fields that count when a button is pressed. Whatever has a TextField and a
 * button that uses it stands in one, or Enter does nothing. Not for settings
 * that change at once.
 */
export function Form({ onSubmit, children }: FormProps) {
  return (
    <AriaForm
      className="ui-stack"
      // The browser's own check would not send a form with a field that shows
      // an error, and the error is often the answer to the last try.
      validationBehavior="aria"
      onSubmit={(event) => {
        event.preventDefault()
        // A pending button is no submit button for the browser, which then
        // sends a form with a single field all the same.
        const button = event.currentTarget.querySelector('[data-submit]')
        if (button?.matches('[data-pending], [data-disabled]')) return
        onSubmit()
      }}
    >
      {children}
    </AriaForm>
  )
}
