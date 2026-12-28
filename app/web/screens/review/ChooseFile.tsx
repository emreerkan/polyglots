import { useState } from 'react'
import type { SystemInfo } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { withQuery } from '../../lib/api.js'
import { useApi } from '../../lib/use-api.js'
import { ModelInUse } from '../../models/index.js'
import { FileField, FileUpload, RecentRuns, useFileChoice, useStartRun } from '../../runs/index.js'
import { Actions, Button, Callout, Checkbox, Form, PageHeader, Panel, TextField } from '../../ui/index.js'
import { strings } from './strings.js'

export function ChooseFile() {
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const choice = useFileChoice()
  const { start, isStarting, problem } = useStartRun()
  const { navigate } = useRouter()
  const [address, setAddress] = useState('')
  const [rulesOnly, setRulesOnly] = useState(false)
  const [fresh, setFresh] = useState(false)

  const info = system.data
  const hasNoReviewer = info?.reviewer === 'none'

  // Fetch has the rest of what there is to choose about a project.
  function fetchAddress(): void {
    if (address.trim() !== '') navigate(withQuery('/fetch', { project: address.trim() }))
  }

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
      <SettingsProblem from={info} reload={system.reload} />
      {/* With a file that cannot be read nobody knows, and the setup could save none. */}
      {info !== undefined && info.locale === undefined && info.hasBrokenSettings !== true && (
        <Callout tone="warn" title={strings.noLocale} action={<Button href="/setup">{strings.setUp}</Button>}>{strings.noLocaleWhat}</Callout>
      )}
      <Panel>
        <FileUpload choice={choice} />
        <Form onSubmit={fetchAddress}>
          <TextField label={strings.address} description={strings.addressWhat} value={address} onChange={setAddress} />
          <Actions><Button isSubmit>{strings.fetchIt}</Button></Actions>
        </Form>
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
          {!rulesOnly && <ModelInUse info={info} />}
          {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
          <Actions><Button isSubmit variant="primary" isPending={isStarting} isDisabled={choice.isBlocked} isPulsing={choice.isNext} takesFocus={choice.isNext && choice.isSent}>{strings.start}</Button></Actions>
        </Form>
      </Panel>
      <RecentRuns kind="review" title={strings.recent} empty={strings.noRecent} />
    </>
  )
}
