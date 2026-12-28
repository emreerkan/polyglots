import type { ReactNode } from 'react'
import type { SetupProblem } from '../../src/serve/api-types.js'
import { api } from '../lib/api.js'
import { useAction } from '../lib/use-action.js'
import { Actions, Button, Callout } from '../ui/index.js'
import { strings } from './strings.js'

/** Why a button did nothing: the server's own words. */
export function Refused({ why }: { why: string | undefined }) {
  return why === undefined ? null : <Callout tone="danger" isAnnounced>{why}</Callout>
}

/** Ends work in the server. What else can be done meanwhile stands before it. */
export function Stop({ work, children }: { work: 'reviewer' | 'glossary' | 'memory'; children?: ReactNode }) {
  const cancel = useAction(() => api.post('/api/setup/cancel', { work }))
  return (
    <>
      <Refused why={cancel.problem} />
      <Actions>
        {children}
        <Button isPending={cancel.isPending} onPress={() => void cancel.run()}>{strings.stop}</Button>
      </Actions>
    </>
  )
}

/** How work in the server failed. */
export function Failed({ title, problem, isNews }: { title: string; problem: SetupProblem; isNews: boolean }) {
  return <Callout tone="danger" title={title} isAnnounced={isNews}>{strings.problems[problem]}</Callout>
}
