import { useState } from 'react'
import type { AgentModelsAnswer, ReviewersAnswer, ReviewerState, SetupWorks } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { useApi } from '../../lib/use-api.js'
import { isAgent, ModelField, modelsPath, modelStrings, useModels } from '../../models/index.js'
import { Actions, Button, Callout, Dialog, Form, Loaded, Panel, ProgressBar, RadioGroup, Table } from '../../ui/index.js'
import { Failed, Refused, StepNav, Stop, type StepProps } from './Step.js'
import { pathOf } from './steps.js'
import { strings } from './strings.js'
import { useWasGoing, useWorks } from './use-works.js'

type Id = ReviewersAnswer['chosen']
type Agent = NonNullable<SetupWorks['reviewer']>['reviewer']
type Row = { id: Agent; state: ReviewerState }

// What is done for these opens the agent's own page to sign in. Each of the
// three signs in by a program for the terminal, so each page can end that way.
const SIGNS_IN: readonly ReviewerState[] = ['not-installed', 'signed-out']

const isAnAi = (id: Id): boolean => id !== 'none'

export function ReviewerStep({ setup }: StepProps) {
  const reviewers = useApi<ReviewersAnswer>('/api/setup/reviewers', { on: ['setup'] })
  const works = useWorks()
  const work = works.data?.reviewer
  const isNews = useWasGoing(work)
  const [asking, setAsking] = useState<Agent>()

  const connect = useAction(async (reviewer: Agent, install: boolean) => {
    setAsking(undefined)
    await api.post('/api/setup/reviewers/connect', { reviewer, install })
    works.reload()
  })
  const check = useAction(async () => {
    await api.post('/api/setup/reviewers/check')
    reviewers.reload()
  })
  const begin = ({ id, state }: Row): void => (state === 'not-installed' ? setAsking(id) : void connect.run(id, false))

  if (work?.state === 'running') {
    return (
      <>
        <Connecting work={work} />
        <StepNav step="ai" isDone={false} />
      </>
    )
  }
  return (
    <>
      <Loaded from={reviewers} label={strings.loadingReviewers}>
        {({ chosen, choices }) => {
          const ready = choices.filter(({ state }) => state === 'ready').map(({ id }) => id)
          const others = choices.filter((one): one is Row => one.state !== 'ready' && isAgent(one.id))
          const failed = work?.state === 'failed' ? others.find(({ id }) => id === work.reviewer) : undefined
          const othersPanel = others.length > 0 && (
            <Panel title={strings.others}>
              <p>{strings.othersWhat}</p>
              {others.some(({ state }) => SIGNS_IN.includes(state)) && <p>{strings.signInEnds}</p>}
              <Table
                label={strings.others}
                rows={others}
                columns={[
                  { id: 'reviewer', label: strings.columns.reviewer, render: ({ id }) => strings.reviewers[id] },
                  { id: 'state', label: strings.columns.state, render: ({ state }) => strings.states[state] },
                  { id: 'action', label: strings.columns.action, render: (row) => <SetUp row={row} isPending={connect.isPending} onPress={() => begin(row)} /> },
                ]}
              />
              <Refused why={check.problem} />
              <Actions><Button isPending={check.isPending} onPress={() => void check.run()}>{strings.checkAgain}</Button></Actions>
            </Panel>
          )
          return (
            <>
              {work?.state === 'done' && chosen === work.reviewer && ready.includes(chosen) && <Callout tone="success" isAnnounced={isNews}>{strings.isReady(work.reviewer)}</Callout>}
              {work?.state === 'failed' && failed !== undefined && <Failed title={strings.notReady(work.reviewer)} problem={work.problem} isNews={isNews} />}
              <Refused why={connect.problem} />
              {/* The others come first while there is no AI to choose: the only button would be the one for none. */}
              {!ready.some(isAnAi) && othersPanel}
              {/* Anew when the choice was made elsewhere, as by an AI that has just been set up. */}
              <Ready key={chosen} chosen={ready.includes(chosen) ? chosen : null} ready={ready} isNew={setup.setup.finished !== true} />
              {ready.some(isAnAi) && othersPanel}
            </>
          )
        }}
      </Loaded>
      <StepNav step="ai" isDone={setup.setup.steps.provider === 'done'} isQuiet />
      {asking !== undefined && (
        <Dialog
          title={strings.installTitle(asking)}
          isOpen
          onClose={() => setAsking(undefined)}
          actions={
            <>
              <Button onPress={() => setAsking(undefined)}>{strings.cancel}</Button>
              <Button variant="primary" onPress={() => void connect.run(asking, true)}>{strings.installNow}</Button>
            </>
          }
        >
          <p>{strings.installWhat(asking)}</p>
          <p>{strings.signInEnds}</p>
          {asking === 'antigravity' && <p>{strings.connectWhat}</p>}
        </Dialog>
      )}
    </>
  )
}

/**
 * The model that is chosen for a person who has none yet, neither in polyglots
 * nor in the AI's own settings. Not after the setup was gone through once: who
 * comes back has reviewed with the AI's default, and another model would judge
 * all of it again without having been asked for.
 */
const firstModel = (answer: AgentModelsAnswer | undefined, isNew: boolean): string | undefined =>
  isNew && answer !== undefined && answer.chosen === undefined && answer.own === undefined ? answer.recommended : undefined

/** Those that can check at once. */
function Ready({ chosen, ready, isNew }: { chosen: Id | null; ready: Id[]; isNew: boolean }) {
  const { navigate } = useRouter()
  const [picked, setPicked] = useState<Id | null>(null)
  const [isMissing, setMissing] = useState(false)
  const value = picked ?? chosen
  const agent = isAgent(value) ? value : undefined
  const models = useModels(agent)
  // With the AI that it was picked for: the next one has other models.
  const [model, setModel] = useState<{ of: Agent; id: string }>()
  const pickedModel = model !== undefined && model.of === agent ? model.id : undefined
  const save = useAction(async () => {
    // Pressed before the AI has said what it has, it waits for that, which is
    // seconds: the first review would run with the slow default otherwise. No
    // answer is no reason to stay here.
    const isWanted = agent !== undefined && isNew && pickedModel === undefined
    const answer = !isWanted ? undefined : (models.data ?? (await api.get<AgentModelsAnswer>(modelsPath(agent)).catch(() => undefined)))
    const id = pickedModel ?? firstModel(answer, isNew)
    await api.put('/api/setup/reviewer', { reviewer: value, ...(id === undefined ? {} : { model: id }) })
    navigate(pathOf('drafts'))
  })
  return (
    <Panel title={strings.ready}>
      <Form onSubmit={() => (value === null ? setMissing(true) : void save.run())}>
        <RadioGroup
          label={strings.whichReviewer}
          options={ready.map((id) => ({ id, label: strings.reviewers[id], description: strings.costs[id] }))}
          value={value}
          onChange={(id) => {
            setPicked(id)
            setMissing(false)
          }}
          error={isMissing ? strings.reviewerMissing : undefined}
        />
        {agent !== undefined && (
          <>
            <ModelField
              key={agent}
              agent={agent}
              from={models}
              value={pickedModel ?? models.data?.chosen?.id ?? firstModel(models.data, isNew) ?? ''}
              onChange={(id) => setModel({ of: agent, id })}
            />
            <p>{modelStrings.judgedAgain}</p>
          </>
        )}
        <Refused why={save.problem} />
        <Actions><Button isSubmit variant="primary" isPending={save.isPending}>{strings.useReviewer}</Button></Actions>
      </Form>
    </Panel>
  )
}

/** The button that does what is left. An AI that polyglots cannot help has a way to its own guide. */
function SetUp({ row: { id, state }, isPending, onPress }: { row: Row; isPending: boolean; onPress: () => void }) {
  if (state === 'broken' || state === 'not-found') return <Button href={strings.guides[id]}>{strings.guide}</Button>
  const words = { 'not-installed': strings.install, 'signed-out': strings.signIn, 'not-connected': strings.connect, ready: strings.connect }[state]
  return <Button isPending={isPending} onPress={onPress}>{words(id)}</Button>
}

/** An AI that is being set up. */
function Connecting({ work }: { work: Extract<NonNullable<SetupWorks['reviewer']>, { state: 'running' }> }) {
  return (
    <Panel title={strings.settingUp(work.reviewer)}>
      <ProgressBar label={strings.stages[work.stage](work.installs)} />
      {work.stage === 'sign-in' && <><p>{strings.signInHow}</p><p>{strings.signInEnds}</p></>}
      {work.stage === 'connect' && <p>{strings.connectWhat}</p>}
      <Stop work="reviewer">
        {work.signInUrl !== undefined && work.stage === 'sign-in' && <Button href={work.signInUrl}>{strings.openSignIn}</Button>}
      </Stop>
    </Panel>
  )
}
