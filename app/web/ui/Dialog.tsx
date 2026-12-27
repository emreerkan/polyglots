import X from 'lucide-react/icons/x'
import type { ReactNode } from 'react'
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from 'react-aria-components/Modal'
import { Actions, Button } from './Button.js'
import { strings } from './strings.js'
import './Dialog.css'

export interface DialogProps {
  /** The question, or what it is about. */
  title: string
  isOpen: boolean
  /** Escape, the cross, or a press beside it. */
  onClose: () => void
  children: ReactNode
  /** The Buttons at its foot, the one that does it last. */
  actions?: ReactNode
  /** Something is lost by the answer: only a button answers it, and a screen reader reads it at once. */
  isWarning?: boolean
}

/**
 * Asks something before going on, or shows something for a moment, over the
 * page. Not for a form of more than a few fields, nor for what a Callout can
 * say in place. No letter key works while it is open.
 */
export function Dialog({ title, isOpen, onClose, children, actions, isWarning = false }: DialogProps) {
  return (
    <ModalOverlay
      className="ui-veil"
      isOpen={isOpen}
      isDismissable={!isWarning}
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
          <div>{children}</div>
          {actions !== undefined && <Actions>{actions}</Actions>}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  )
}
