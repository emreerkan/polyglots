import { useState } from 'react'
import type { ReplyAnswer } from '../../../src/serve/api-types.js'
import { withQuery } from '../../lib/api.js'
import { useApi } from '../../lib/use-api.js'
import { useSettled } from '../../lib/use-settled.js'
import { Actions, Button, Callout, CopyButton, Loaded, Panel, Select, TextField } from '../../ui/index.js'
import { strings } from './strings.js'

/**
 * What to post to the requester. The server writes it, with the functions the
 * terminal app has, and is asked again for each template and name. It is the
 * source of HTML with other people's text in it, so it only ever stands in a
 * field, as text.
 *
 * isWhole: nothing was left undone. Only then can there be a reply, which is
 * a verdict on all of it.
 */
export function Reply({ id, isWhole }: { id: string; isWhole: boolean }) {
  const [template, setTemplate] = useState<string>()
  const [requester, setRequester] = useState('')
  const asked = useSettled(requester)
  const { data, error, reload } = useApi<ReplyAnswer>(withQuery(`/api/runs/${encodeURIComponent(id)}/reply`, { template, requester: asked || undefined }))
  // The last answer stays until the next: the fields are around it, and the
  // one that is typed in would be gone in the middle of a name. It is not to
  // be copied then, as it greets somebody else.
  const [shown, setShown] = useState<ReplyAnswer>()
  if (data !== undefined && data !== shown) setShown(data)
  const isStale = data === undefined || asked !== requester

  return (
    <Loaded from={{ data: shown, error, reload }} label={strings.loadingReply}>
      {({ reply, message, templates, template: used, caution, canMakeTemplate }) => {
        const hasNoTemplate = isWhole && templates.length === 0
        if (reply === undefined && message === undefined && !hasNoTemplate) return null
        return (
          <Panel title={strings.replyTitle}>
            {reply !== undefined && (
              <>
                <Select label={strings.template} options={templates.map((name) => ({ id: name, label: name }))} value={template ?? used ?? null} onChange={setTemplate} />
                <TextField label={strings.requester} description={strings.requesterWhat} value={requester} onChange={setRequester} />
              </>
            )}
            {caution !== undefined && <Callout tone="warn">{caution}</Callout>}
            {/* One or the other: the reply has the message in it. */}
            {(reply ?? message) !== undefined && (
              <>
                <TextField label={reply === undefined ? strings.message : strings.reply} description={strings.replyWhat} rows={reply === undefined ? 5 : 10} isMono isReadOnly value={(reply ?? message)!} />
                <Actions>
                  <CopyButton text={(reply ?? message)!} isDisabled={isStale}>{reply === undefined ? strings.copyMessage : strings.copyReply}</CopyButton>
                </Actions>
              </>
            )}
            {hasNoTemplate && (
              <>
                <p>{strings.noTemplate}</p>
                {/* The settings have the templates of their own locale, and not
                    of the one that this file is in. */}
                {canMakeTemplate === true ? <Actions><Button href="/settings?tab=replies">{strings.makeTemplate}</Button></Actions> : <p>{strings.otherLocale}</p>}
              </>
            )}
          </Panel>
        )
      }}
    </Loaded>
  )
}
