import { useState } from 'react'
import type { DraftEngineId, SystemInfo, TranslateRequest } from '../../../src/serve/api-types.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { useApi } from '../../lib/use-api.js'
import { FileField, FileUpload, RecentRuns, useFileChoice, useStartRun } from '../../runs/index.js'
import { Actions, Button, Callout, Checkbox, Form, PageHeader, Panel, RadioGroup } from '../../ui/index.js'
import { EngineChoice, useEngine } from './EngineChoice.js'
import { strings } from './strings.js'

export function ChooseFile() {
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const info = system.data
  const choice = useFileChoice()
  const { start, isStarting, problem } = useStartRun()
  const [mode, setMode] = useState<TranslateRequest['mode']>('pending')
  const [engine, setEngine] = useState<DraftEngineId>()
  const writes = useEngine(engine)
  const [fresh, setFresh] = useState(false)

  async function translate(): Promise<void> {
    const file = choice.take()
    if (file === undefined) return
    const isStarted = await start({ kind: 'translate', fileId: file.id, mode, fresh, ...(engine === undefined ? {} : { engine }) })
    // Most refusals are about the file: it is gone, or in another folder now.
    if (!isStarted) choice.reload()
  }

  const [overwrites, overwritesWhat] =
    writes === 'none' ? [strings.overwritesFromMemory, strings.overwritesFromMemoryWhat]
    : mode === 'all' ? [strings.overwritesAll, strings.overwritesAllWhat]
    : [strings.overwritesFuzzy, strings.overwritesFuzzyWhat]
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
        <Form onSubmit={() => void translate()}>
          <FileField choice={choice} folder={info?.workingFolder} />
          <RadioGroup
            label={strings.mode}
            options={[
              { id: 'pending', label: strings.pending, description: strings.pendingWhat },
              { id: 'all', label: strings.all, description: strings.allWhat },
            ]}
            value={mode}
            onChange={setMode}
          />
          {/* There before the start and not asked after it: it is the one way
              in which a translation loses what a person has written. */}
          <Callout tone="warn" title={overwrites}>
            <p>{overwritesWhat}</p>
            <p>{strings.isCopy}</p>
          </Callout>
          <EngineChoice value={engine} onChange={setEngine} info={info} />
          <Checkbox label={strings.fresh} description={strings.freshWhat} isSelected={fresh} onChange={setFresh} />
          {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
          <Actions><Button isSubmit variant="primary" isPending={isStarting} isDisabled={choice.isBlocked} isPulsing={choice.isNext} takesFocus={choice.isNext && choice.isSent}>{strings.start}</Button></Actions>
        </Form>
      </Panel>
      <RecentRuns kind="translate" title={strings.recent} empty={strings.noRecent} />
    </>
  )
}
