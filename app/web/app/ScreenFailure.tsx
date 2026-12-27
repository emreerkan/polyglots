import { Component, type ReactNode } from 'react'
import { Button, Callout } from '../ui/index.js'
import { strings } from './strings.js'

interface Props {
  /** Where the page is. Another place is another try. */
  place: string
  children: ReactNode
}

interface State {
  error?: unknown
  place: string
}

/**
 * Keeps a mistake in one screen to that screen. Without it React takes the
 * whole page away, and leaves an empty window with no way to another section.
 */
export class ScreenFailure extends Component<Props, State> {
  override state: State = { place: this.props.place }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): State | null {
    return props.place === state.place ? null : { place: props.place, error: undefined }
  }

  override render(): ReactNode {
    const { error } = this.state
    if (error === undefined) return this.props.children
    return (
      <Callout tone="danger" title={strings.failed} isAnnounced action={<Button onPress={() => location.reload()}>{strings.reload}</Button>}>
        {strings.failedWhat} <code>{error instanceof Error ? error.message : String(error)}</code>
      </Callout>
    )
  }
}
