import Trash2 from 'lucide-react/icons/trash-2'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CheckRequest, DraftEngineId, FetchGet, FetchRequest, ProjectInfo, ProjectsAnswer, ProjectWork, SystemInfo } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { SettingsProblem } from '../../broken-settings/index.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { ModelInUse } from '../../models/index.js'
import { useSettled } from '../../lib/use-settled.js'
import { RecentRuns, useStartRun } from '../../runs/index.js'
import { Actions, Button, Callout, Checkbox, Dialog, Form, NumberField, PageHeader, Panel, RadioGroup, Table, TextField } from '../../ui/index.js'
import { EngineChoice, useEngine } from '../translate/EngineChoice.js'
import { Found, isSearch, nameOf, ProjectName } from './ProjectSearch.js'
import { strings } from './strings.js'

// As long as the terminal app waits.
const TYPING_PAUSE_MS = 300
// MAX_PARALLEL in src/commands/batch.ts, which the server holds it to.
const MOST_AT_A_TIME = 8

/** What the address asks for. Waiting strings for whatever else stands there. */
const getOf = (asked: string | null): FetchGet => (asked === 'untranslated' || asked === 'approved' ? asked : 'waiting')

/** What the lookup of a project gave, in a line. */
function thereIs({ found }: ProjectWork): string {
  const ready = found.filter(({ state }) => state === 'ready')
  const [first, ...parts] = ready
  if (first !== undefined) return strings.thereIs(first.count ?? 0) + strings.andIn(parts.map(({ path, count = 0 }) => [path.split('/').at(-1)!, count]))
  const [one] = found
  if (one?.state === 'unreachable') return strings.notLookedUp(one.reason ?? '')
  return one?.state === 'not-found' ? strings.notThere : strings.nothingThere
}

export function ChooseProjects() {
  const system = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  const info = system.data
  const { query } = useRouter()
  const { start, isStarting, problem } = useStartRun()

  const [text, setText] = useState('')
  const asked = useSettled(text, TYPING_PAUSE_MS)
  const field = useRef<HTMLInputElement>(null)
  // With the text it was found for: Enter can come before the next search.
  const [first, setFirst] = useState<{ text: string; project: ProjectInfo }>()
  const onFirst = useCallback((project: ProjectInfo | undefined) => setFirst(project && { text: asked, project }), [asked])
  const enters = first?.text === text ? first.project : undefined
  const [chosen, setChosen] = useState<ReadonlyArray<ProjectInfo>>([])
  const [unknown, setUnknown] = useState<string[]>([])
  const [isMissing, setMissing] = useState(false)
  // The text of the box in the dialog, while that is open.
  const [pasted, setPasted] = useState<string>()

  const [get, setGet] = useState<FetchGet>(getOf(query.get('get')))
  const isReview = get !== 'untranslated'
  const [readme, setReadme] = useState(true)
  const [rulesOnly, setRulesOnly] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [engine, setEngine] = useState<DraftEngineId>()
  const writes = useEngine(engine)
  const [parallel, setParallel] = useState(1)
  // Beside what it was asked for: other strings are another number.
  const [work, setWork] = useState<{ get: FetchGet; readme: boolean; of: ProjectWork[] }>()

  const hasNoReviewer = info?.reviewer === 'none'
  const workOf = (id: string): ProjectWork | undefined => (work?.get === get && work.readme === readme ? work.of.find((one) => one.id === id) : undefined)
  const inAll = chosen.flatMap(({ id }) => workOf(id)?.found ?? []).reduce((sum, { count = 0 }) => sum + count, 0)

  function put(projects: ReadonlyArray<ProjectInfo>): void {
    setChosen((had) => [...had, ...projects.filter((project, i) => ![...had, ...projects.slice(0, i)].some(({ id }) => id === project.id))])
    setMissing(false)
  }
  /** Has the server read the lines, which gives each project its id. */
  async function read(lines: string): Promise<string[]> {
    const { projects, unknown } = await api.post<ProjectsAnswer>('/api/projects', { text: lines })
    put(projects)
    setUnknown(unknown)
    return unknown
  }

  const addTyped = useAction(async () => {
    // What is no project stays, to be put right.
    if ((await read(text)).length === 0) setText('')
  })
  function addFirst(): void {
    if (enters === undefined) return void addTyped.run()
    put([enters])
    setUnknown([])
    setText('')
  }
  const addPasted = useAction(async () => {
    await read(pasted ?? '')
    setPasted(undefined)
  })
  const addLinked = useAction(read)
  const linked = query.get('project')
  // Once for each address: a link on this very screen can bring another.
  const isRead = useRef<string>(undefined)
  useEffect(() => {
    if (linked === null || linked.trim() === '' || isRead.current === linked) return
    isRead.current = linked
    void addLinked.run(linked)
  }, [linked, addLinked])

  const check = useAction(async () => {
    const request: CheckRequest = { projectIds: chosen.map(({ id }) => id), get, readme }
    setWork({ get, readme, of: await api.post<ProjectWork[]>('/api/projects/check', request) })
  })

  async function begin(): Promise<void> {
    if (chosen.length === 0) return setMissing(true)
    const request: FetchRequest = {
      kind: 'fetch', projectIds: chosen.map(({ id }) => id), get, readme, fresh, parallel,
      ...(isReview ? { noAi: hasNoReviewer || rulesOnly } : engine === undefined ? {} : { engine }),
    }
    await start(request)
  }

  function remove({ id }: ProjectInfo): void {
    setChosen(chosen.filter((project) => project.id !== id))
    if (chosen.length === 1) field.current?.focus()
  }

  const suggestions = (project: ProjectInfo): ReactNode =>
    workOf(project.id)?.suggestions.map((one) => (
      <Button key={one.id} onPress={() => setChosen((had) => had.flatMap((p) => (p.id === project.id ? (had.some(({ id }) => id === one.id) ? [] : [one]) : [p])))}>{strings.takeOne(nameOf(one))}</Button>
    ))
  const hasSuggestions = chosen.some(({ id }) => (workOf(id)?.suggestions.length ?? 0) > 0)

  return (
    <>
      <PageHeader title={strings.title}>{strings.what}</PageHeader>
      <SettingsProblem from={info} reload={system.reload} />
      {/* With a file that cannot be read nobody knows, and the setup could save none. */}
      {info !== undefined && info.locale === undefined && info.hasBrokenSettings !== true && (
        <Callout tone="warn" title={strings.noLocale} action={<Button href="/setup">{strings.setUp}</Button>}>{strings.noLocaleWhat}</Callout>
      )}
      <Panel title={strings.projects}>
        <Form onSubmit={addFirst}>
          <TextField label={strings.project} description={strings.projectWhat} value={text} onChange={setText} inputRef={field} {...(isMissing ? { error: strings.addFirst } : {})} />
          <Actions>
            <Button isSubmit isPending={addTyped.isPending}>{strings.add}</Button>
            {enters !== undefined && <Button onPress={() => void addTyped.run()}>{strings.addTyped(text.trim())}</Button>}
            <Button onPress={() => setPasted('')}>{strings.pasteList}</Button>
          </Actions>
        </Form>
        {[addTyped.problem, addLinked.problem].map((one, i) => one !== undefined && <Callout key={i} tone="danger" isAnnounced>{one}</Callout>)}
        {unknown.length > 0 && <Callout tone="warn" isAnnounced>{unknown.map((line) => <p key={line}>{strings.unknown(line)}</p>)}</Callout>}
        {isSearch(text) && isSearch(asked) && (
          <Found
            text={asked.trim()}
            chosen={chosen}
            onAdd={(project) => {
              put([project])
              setUnknown([])
              // Its row goes, and the focus would go with it.
              field.current?.focus()
            }}
            onFirst={onFirst}
          />
        )}
        <Table
          label={strings.chosen}
          rows={chosen}
          empty={strings.noneChosen}
          columns={[
            {
              id: 'name',
              label: strings.columns.name,
              // One column for all of it, or Remove is out of a narrow window.
              render: (project) => {
                const work = workOf(project.id)
                return (
                  <>
                    <ProjectName project={project} />
                    <div>{strings.kinds[project.kind]}</div>
                    {work && <div>{thereIs(work)}</div>}
                  </>
                )
              },
            },
            { id: 'remove', label: strings.columns.remove, align: 'end', render: (project) => <Button variant="quiet" icon={Trash2} isIconOnly onPress={() => remove(project)}>{strings.removeOne(nameOf(project))}</Button> },
          ]}
        />
        {hasSuggestions && chosen.filter(({ id }) => (workOf(id)?.suggestions.length ?? 0) > 0).map((project) => (
          <div key={project.id}>
            <p>{strings.meant(nameOf(project))}</p>
            <Actions>{suggestions(project)}</Actions>
          </div>
        ))}
      </Panel>
      <Panel>
        <Form onSubmit={() => void begin()}>
          <RadioGroup
            label={strings.get}
            options={[
              { id: 'waiting', label: strings.waiting, description: strings.waitingWhat },
              { id: 'untranslated', label: strings.untranslated, description: strings.untranslatedWhat },
              { id: 'approved', label: strings.approved, description: strings.approvedWhat },
            ]}
            value={get}
            onChange={setGet}
          />
          {get === 'approved' && <p>{`${inAll > 0 ? strings.approvedInAll(inAll) : strings.approvedLong} ${strings.approvedStop}`}</p>}
          {isReview ? <p>{strings.replaces}</p> : <Callout tone="warn">{writes === 'none' ? strings.keepsFromMemory : strings.keeps}</Callout>}
          <Checkbox label={strings.readme} description={strings.readmeWhat} isSelected={readme} onChange={setReadme} />
          {isReview ? (
            <>
              <Checkbox label={strings.rulesOnly} description={hasNoReviewer ? strings.rulesOnlyAlways : strings.rulesOnlyWhat} isSelected={hasNoReviewer || rulesOnly} onChange={setRulesOnly} isDisabled={hasNoReviewer} />
              {!rulesOnly && <ModelInUse info={info} />}
            </>
          ) : (
            <EngineChoice value={engine} onChange={setEngine} info={info} />
          )}
          <Checkbox label={strings.fresh} description={isReview ? strings.freshReview : strings.freshTranslate} isSelected={fresh} onChange={setFresh} />
          <NumberField label={strings.parallel} description={strings.parallelWhat} min={1} max={MOST_AT_A_TIME} value={parallel} onChange={(value) => setParallel(value ?? 1)} />
          {[problem, check.problem].map((one, i) => one !== undefined && <Callout key={i} tone="danger" isAnnounced>{one}</Callout>)}
          <Actions>
            <Button isSubmit variant="primary" isPending={isStarting}>{isReview ? strings.startReview : strings.startTranslate}</Button>
            <Button isPending={check.isPending} isDisabled={chosen.length === 0} onPress={() => void check.run()}>{strings.check}</Button>
          </Actions>
          <p>{strings.checkWhat}</p>
        </Form>
      </Panel>
      <RecentRuns kind="fetch" title={strings.recent} empty={strings.noRecent} what={strings.columns.name} />
      <Dialog
        title={strings.pasteList}
        isOpen={pasted !== undefined}
        onClose={() => setPasted(undefined)}
        onSubmit={() => void addPasted.run()}
        actions={
          <>
            <Button onPress={() => setPasted(undefined)}>{strings.cancel}</Button>
            <Button isSubmit variant="primary" isPending={addPasted.isPending}>{strings.addThem}</Button>
          </>
        }
      >
        <TextField label={strings.projects} description={strings.pasteListWhat} rows={8} isMono value={pasted ?? ''} onChange={setPasted} />
        {addPasted.problem !== undefined && <Callout tone="danger" isAnnounced>{addPasted.problem}</Callout>}
      </Dialog>
    </>
  )
}
