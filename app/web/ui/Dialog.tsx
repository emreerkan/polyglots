import X from 'lucide-react/icons/x'
import type { ReactNode } from 'react'
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from 'react-aria-components/Modal'
import { Actions, Button } from './Button.js'
import { Form } from './Form.js'
import { Stack } from './Panel.js'
import { strings } from './strings.js'
import './Dialog.css'

export interface DialogProps {
  /** The question, or what it is about. */
  title: string
  isOpen: boolean
  /** Escape, the cross, or a press beside it. */
  onClose: () => void
  /** Stands one below the other, as in a Panel. */
  children: ReactNode
  /** The Buttons at its foot, the one that does it last. They stand side by side by themselves. */
  actions?: ReactNode
  /** It has fields, and this is what happens with them: a press on the Button with `isSubmit` among the actions, or Enter in a field. No Form around the fields then. */
  onSubmit?: () => void
  /** Something is lost by the answer. Only a button closes it then, not Escape and not a press beside it, and a screen reader reads it at once. */
  isWarning?: boolean
}

/**
 * Asks something before going on, or shows something for a moment, over the
 * page. Not for a form of more than a few fields, nor for what a Callout can
 * say in place. No letter key works while it is open.
 */
export function Dialog({ title, isOpen, onClose, children, actions, onSubmit, isWarning = false }: DialogProps) {
  const inside = (
    <>
      <Stack>{children}</Stack>
      {actions !== undefined && <Actions>{actions}</Actions>}
    </>
  )
  return (
    <ModalOverlay
      className="ui-veil"
      isOpen={isOpen}
      isDismissable={!isWarning}
      isKeyboardDismissDisabled={isWarning}
      // The letters of the page stop for it: web/lib/keys.ts.
      data-modal
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Modal className="ui-dialog-box">
        <AriaDialog className="ui-dialog" role={isWarning ? 'alertdialog' : 'dialog'}>
          <div className="ui-dialog-head">
            <Heading slot="title" level={2}>{title}</Heading>
            <Button variant="quiet" icon={X} isIconOnly onPress={onClose}>{strings.close}</Button>
          </div>
          {/* Around both: a button outside of a form sends nothing. */}
          {onSubmit === undefined ? inside : <Form onSubmit={onSubmit}>{inside}</Form>}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  )
}
