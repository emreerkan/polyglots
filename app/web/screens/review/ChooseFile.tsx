import { useState } from 'react'
import type { SystemInfo } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { FileField, FileUpload, RecentRuns, useFileChoice, useStartRun } from '../../runs/index.js'
import { Actions, Button, Callout, Checkbox, Form, PageHeader, Panel, TextField } from '../../ui/index.js'
import { strings } from './strings.js'

export function ChooseFile() {
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const choice = useFileChoice()
  const { start, isStarting, problem } = useStartRun()
  const [rulesOnly, setRulesOnly] = useState(false)
  const [fresh, setFresh] = useState(false)

  const info = system.data
  const hasNoReviewer = info?.reviewer === 'none'

  async function review(): Promise<void> {
    const file = choice.take()
    if (file === undefined) return
    const isStarted = await start({ kind: 'review', fileId: file.id, noAi: hasNoReviewer || rulesOnly, fresh })
    // Most refusals are about the file: it is gone, or in another folder now.
    if (!isStarted) choice.reload()
  }

  return (
    <>
      <PageHeader title={strings.title}>{strings.what}</PageHeader>
      {info?.problem !== undefined && <Callout tone="danger" title={strings.problemTitle}>{info.problem}</Callout>}
      {info !== undefined && info.locale === undefined && (
        <Callout tone="warn" title={strings.noLocale} action={<Button href="/setup">{strings.setUp}</Button>}>{strings.noLocaleWhat}</Callout>
      )}
      <Panel>
        <FileUpload choice={choice} />
        <TextField label={strings.address} type="url" value="" isDisabled description={strings.addressSoon} />
        <Form onSubmit={() => void review()}>
          <FileField choice={choice} folder={info?.workingFolder} />
          <Checkbox
            label={strings.rulesOnly}
            description={hasNoReviewer ? strings.rulesOnlyAlways : strings.rulesOnlyWhat(strings.reviewers[info?.reviewer ?? 'none'])}
            isSelected={hasNoReviewer || rulesOnly}
            onChange={setRulesOnly}
            isDisabled={hasNoReviewer}
          />
          <Checkbox label={strings.fresh} description={strings.freshWhat} isSelected={fresh} onChange={setFresh} />
          {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
          <Actions><Button isSubmit variant="primary" isPending={isStarting} isDisabled={choice.isAdding}>{strings.start}</Button></Actions>
        </Form>
      </Panel>
      <RecentRuns kind="review" title={strings.recent} empty={strings.noRecent} />
    </>
  )
}
