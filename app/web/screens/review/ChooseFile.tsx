import { useEffect, useRef, useState } from 'react'
import { MAX_UPLOAD_BYTES, type FileInfo, type SystemInfo } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { useStartRun } from '../../runs/index.js'
import { Actions, Button, Callout, Checkbox, ComboBox, FileDrop, Form, Loaded, PageHeader, Panel, ProgressBar, TextField, timeText } from '../../ui/index.js'
import { RecentReviews } from './RecentReviews.js'
import { strings } from './strings.js'

export function ChooseFile() {
  // On jobs too: a run writes its result into the same folder.
  const files = useApi<FileInfo[]>('/api/files', { on: ['jobs', 'settings'] })
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const { query } = useRouter()
  const { start, isStarting, problem } = useStartRun()
  // The name of the file that is sent.
  const [adding, setAdding] = useState('')
  // Beside the list that was there when it was sent. The next list has the last
  // word: when that one lacks the file, somebody has removed it since.
  const [added, setAdded] = useState<{ file: FileInfo; list: FileInfo[] | undefined }>()
  const latestList = useRef(files.data)
  useEffect(() => {
    latestList.current = files.data
  })
  const [picked, setPicked] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)
  const [rulesOnly, setRulesOnly] = useState(false)
  const [fresh, setFresh] = useState(false)

  const listed = files.data ?? []
  const known = added !== undefined && added.list === files.data && !listed.some((f) => f.id === added.file.id) ? [added.file, ...listed] : listed
  const wanted = query.get('file')
  const id = picked ?? wanted
  const asked = known.find((f) => f.id === id)
  // A review would write its result beside its own last result.
  const offered = known.filter((f) => f.isReviewOutput !== true)
  const file = asked?.isReviewOutput === true ? undefined : asked
  // An id is good for one start of the server, so an old link says this too.
  const isLinkGone = picked === null && wanted !== null && files.data !== undefined && asked === undefined

  const info = system.data
  const hasNoReviewer = info?.reviewer === 'none'

  const add = useAction(async (chosen: File) => {
    setAdding(chosen.name)
    const saved = await api.upload<FileInfo>('/api/files', chosen, { query: { name: chosen.name } })
    setAdded({ file: saved, list: latestList.current })
    setPicked(saved.id)
    setMissing(false)
    files.reload()
  })

  async function review(): Promise<void> {
    if (file === undefined) {
      setMissing(true)
      return
    }
    const isStarted = await start({ kind: 'review', fileId: file.id, noAi: hasNoReviewer || rulesOnly, fresh })
    // Most refusals are about the file: it is gone, or in another folder now.
    if (!isStarted) files.reload()
  }

  return (
    <>
      <PageHeader title={strings.title}>{strings.what}</PageHeader>
      {info?.problem !== undefined && <Callout tone="danger" title={strings.problemTitle}>{info.problem}</Callout>}
      {info !== undefined && info.locale === undefined && (
        <Callout tone="warn" title={strings.noLocale} action={<Button href="/setup">{strings.setUp}</Button>}>{strings.noLocaleWhat}</Callout>
      )}
      <Panel>
        <FileDrop
          label={strings.drop}
          note={strings.dropNote}
          buttonLabel={strings.choose}
          accept={['.po']}
          maxBytes={MAX_UPLOAD_BYTES}
          onFile={(chosen) => void add.run(chosen)}
          isDisabled={add.isPending}
        />
        {add.isPending && <ProgressBar label={strings.adding(adding)} />}
        {add.problem !== undefined && <Callout tone="danger" isAnnounced>{add.problem}</Callout>}
        <TextField label={strings.address} type="url" value="" isDisabled description={strings.addressSoon} />
        <Form onSubmit={() => void review()}>
          <Loaded from={files} label={strings.loadingFiles}>
            {() => (
              <ComboBox
                label={strings.file}
                description={offered.length === 0 ? strings.noFiles : strings.fileWhere(info?.workingFolder)}
                placeholder={strings.filePlaceholder}
                options={offered.map(({ id, name, modifiedAt }) => ({ id, label: name, description: timeText(modifiedAt) }))}
                value={file?.id ?? null}
                onChange={(id) => {
                  setPicked(id)
                  setMissing(false)
                }}
                error={asked?.isReviewOutput === true ? strings.isReviewOutput(asked.name) : isMissing ? strings.chooseFirst : isLinkGone ? strings.linkGone : undefined}
              />
            )}
          </Loaded>
          <Checkbox
            label={strings.rulesOnly}
            description={hasNoReviewer ? strings.rulesOnlyAlways : strings.rulesOnlyWhat(strings.reviewers[info?.reviewer ?? 'none'])}
            isSelected={hasNoReviewer || rulesOnly}
            onChange={setRulesOnly}
            isDisabled={hasNoReviewer}
          />
          <Checkbox label={strings.fresh} description={strings.freshWhat} isSelected={fresh} onChange={setFresh} />
          {problem !== undefined && <Callout tone="danger" isAnnounced>{problem}</Callout>}
          <Actions><Button isSubmit variant="primary" isPending={isStarting} isDisabled={add.isPending}>{strings.start}</Button></Actions>
        </Form>
      </Panel>
      <RecentReviews />
    </>
  )
}
