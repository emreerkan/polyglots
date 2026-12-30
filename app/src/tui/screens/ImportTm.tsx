import { basename } from 'node:path'
import { useEffect, useState } from 'react'
import { Box, Text } from 'ink'
import { keptLine } from '../../commands/tm-fetch.js'
import type { TmFetchPlan, TmFetchProgress, TmFetchResult } from '../../commands/tm-fetch.js'
import type { TmImportProgress, TmImportResult } from '../../commands/tm-import.js'
import { configuredLocale } from '../../config.js'
import type { DataClient } from '../../data/download.js'
import { TOKENS } from '../../ui/tokens.js'
import { useCommands, useConfig } from '../commands.js'
import { NeedsLocale } from '../components/NeedsLocale.js'
import { FilePicker } from '../components/FilePicker.js'
import { BACK_HINT, DONE_HINT, Hint } from '../components/Hint.js'
import { useBackKeys } from '../hooks/useBackKeys.js'
import { useKeys } from '../hooks/useKeys.js'
import { useTask } from '../hooks/useTask.js'
import { useTmListing } from '../hooks/useTmListing.js'
import { useGlyphs } from '../theme.js'
import type { Locale } from '../../types.js'

export interface ImportTmProps {
  // Opens setup at the locale step; see NeedsLocale.
  onSetup?: () => void
  cwd: string
  onBack: () => void
}

// The .po exports translate.wordpress.org hands out import as well as TMX, so
// the picker offers both; leaving .po out made the menu import less than the CLI.
const TM_EXTENSIONS = ['.tmx', '.po']
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const n = (v: number) => v.toLocaleString('en-US')

export function ImportTm(props: ImportTmProps) {
  const { config } = useConfig()
  const locale = configuredLocale(config)
  if (locale === undefined) {
    return (
      <NeedsLocale
        title="Import Translation Memory"
        needs="Importing a memory"
        onBack={props.onBack}
        {...(props.onSetup === undefined ? {} : { onSetup: props.onSetup })}
      />
    )
  }
  return <ImportTmInLocale {...props} locale={locale} />
}

type Choice = 'fetch' | 'file'

// Two ways in: the locale's published memory from polyglots-data, or a file
// of one's own. The fetch is offered only once the manifest says the vault has
// the locale, and is listed first then, since a verified memory of the
// locale's own projects is the better start for someone who has none. Until
// the manifest answers, or when it cannot, the file is the only way in and
// nothing waits on the network.
function ImportTmInLocale({ cwd, onBack, locale }: ImportTmProps & { locale: Locale }) {
  const { error: configError } = useConfig()
  const glyphs = useGlyphs()
  const listing = useTmListing(locale)
  const [chosen, setChosen] = useState<Choice>()
  // The highlighted option by id, not by row: the fetch is put above the
  // file when the manifest answers, which happens while the menu is on
  // screen, and a row index would move the highlight onto it under the
  // person's finger. It starts on whatever is first when the menu is drawn,
  // which is the file until the manifest has answered, and stays there.
  const [selected, setSelected] = useState<Choice>(() => (listing.status === 'listed' ? 'fetch' : 'file'))
  const options: { id: Choice; label: string; detail: string }[] = [
    ...(listing.status === 'listed'
      ? [{ id: 'fetch' as const, label: 'Fetch from polyglots-data', detail: "the locale's published memory, checked against its sha512" }]
      : []),
    { id: 'file', label: 'Import a file…', detail: '.tmx or .po, from PoEdit or translate.wordpress.org' },
  ]
  const cursor = Math.max(0, options.findIndex((o) => o.id === selected))
  const choosing = chosen === undefined
  // Esc before anything is imported goes back one step. With two ways in that
  // is the choice between them, so someone who opened the fetch to read its
  // summary can take their own file instead without reopening the screen; a
  // menu of one was never shown as a choice, and esc leaves as it always did.
  // Once an import has run, every way out leaves (onDone).
  const back = options.length > 1 ? () => setChosen(undefined) : onBack

  useBackKeys(onBack, { enabled: choosing })
  useKeys({
    importChoice: {
      move: choosing
        ? (_input, key) => setSelected(options[key.upArrow ? Math.max(0, cursor - 1) : Math.min(options.length - 1, cursor + 1)]!.id)
        : undefined,
      choose: choosing ? () => setChosen(options[cursor]!.id) : undefined,
    },
  })

  return (
    <Box flexDirection="column">
      <Text bold>Import Translation Memory</Text>
      {configError && <Text color="yellow">Config error, using defaults: {configError}</Text>}
      {choosing && (
        <>
          {options.map((o, i) => (
            <Text key={o.id}>
              <Text {...TOKENS.accent.ink}>{i === cursor ? glyphs.next : ' '}</Text> <Text bold={i === cursor}>{o.label}</Text>{' '}
              <Text {...TOKENS.muted.ink}>{o.detail}</Text>
            </Text>
          ))}
          {listing.status === 'loading' && <Text {...TOKENS.muted.ink}>Checking polyglots-data…</Text>}
          {listing.status === 'offline' && <Text {...TOKENS.muted.ink}>Could not reach polyglots-data: {listing.message}</Text>}
          <Hint>{`${options.length > 1 ? '↑↓ move · ' : ''}enter choose · ${BACK_HINT}`}</Hint>
        </>
      )}
      {chosen === 'fetch' && listing.status === 'listed' && <TmFetch locale={locale} client={listing.client} onBack={back} onDone={onBack} />}
      {chosen === 'file' && <ImportFile cwd={cwd} locale={locale} onBack={back} onDone={onBack} />}
    </Box>
  )
}

function ImportFile({ cwd, locale, onBack, onDone }: { cwd: string; locale: Locale; onBack: () => void; onDone: () => void }) {
  const commands = useCommands()
  const [file, setFile] = useState<string>()
  const [progress, setProgress] = useState<TmImportProgress[]>([])
  const task = useTask<TmImportResult>()

  const running = task.state.status === 'running'
  const finished = task.state.status === 'done' || task.state.status === 'error'

  useBackKeys(finished ? onDone : onBack, { enabled: !running })
  useKeys({ finished: { close: finished ? onDone : undefined } })

  const pick = (path: string) => {
    setFile(path)
    setProgress([])
    task.run(() =>
      commands.importTmx([path], {
        locale: locale,
        onProgress: (e) => setProgress((prev) => [...prev, e]),
      }),
    )
  }

  if (file === undefined) {
    return (
      <>
        <FilePicker dir={cwd} extensions={TM_EXTENSIONS} onPick={pick} />
        <Hint>{BACK_HINT}</Hint>
      </>
    )
  }
  return (
    <>
      {running && <Text>Importing {basename(file)}…</Text>}
      {progress.map((p) => (
        <Text key={p.file}>
          {basename(p.file)}: {count(p.entries, 'entry', 'entries')}, {p.upserted} new or updated
        </Text>
      ))}
      {task.state.status === 'done' && (
        <Text bold>
          Imported {count(task.state.result.entries, 'entry', 'entries')} ({task.state.result.upserted} new or updated) from{' '}
          {count(task.state.result.files, 'file', 'files')}.
        </Text>
      )}
      {task.state.status === 'error' && <Text color="red">Import failed: {task.state.message}</Text>}
      {finished && <Hint>{DONE_HINT}</Hint>}
    </>
  )
}

export interface TmFetchProps {
  locale: Locale
  // A client whose manifest is the one already read to decide the fetch was
  // worth offering (useTmListing), so the plan does not ask again.
  client: DataClient
  // Esc before or instead of importing.
  onBack: () => void
  // Enter, or esc, once the import has finished or failed, saying which: the
  // wizard records its memory step as confirmed only on an import, since a
  // failed fetch confirmed would read as a memory that is there.
  onDone: (outcome: 'imported' | 'failed') => void
  doneHint?: string
}

/**
 * tm fetch on a screen: the same plan and summary the CLI prints, one key to
 * go ahead, progress while the file downloads and imports, and the CLI's
 * result line. The setup wizard embeds it as its memory step, the way it
 * embeds the glossary sync, so the step and the menu cannot drift apart.
 */
export function TmFetch({ locale, client, onBack, onDone, doneHint = DONE_HINT }: TmFetchProps) {
  const commands = useCommands()
  const plan = useTask<TmFetchPlan>()
  const run = useTask<TmFetchResult>()
  const [progress, setProgress] = useState<TmFetchProgress>()
  const removal = useTask<number>()
  const [isAsking, setAsking] = useState(false)

  useEffect(() => {
    plan.run(() => commands.planTmFetch(locale, client))
  }, [])

  const ready = plan.state.status === 'done' ? plan.state.result : undefined
  const importing = run.state.status === 'running'
  const finished = run.state.status === 'done' || run.state.status === 'error'
  // Offered once the import is in, and gone after a yes, whatever came of it.
  const replaced = run.state.status === 'done' ? run.state.result.replaced : undefined
  const old = replaced?.rows.length ?? 0
  const canRemove = old > 0 && removal.state.status === 'idle'
  const isBusy = importing || removal.state.status === 'running'
  const done = () => onDone(run.state.status === 'done' ? 'imported' : 'failed')

  // Not while importing: the rows are going in, and leaving would only hide
  // the result. Once it has finished, every way out is the way on.
  useBackKeys(finished ? done : onBack, { enabled: !isBusy && !isAsking })
  useKeys({
    tmReplaced: {
      offer: canRemove && !isAsking ? () => setAsking(true) : undefined,
      yes: isAsking && replaced !== undefined
        ? () => {
            setAsking(false)
            removal.run(() => commands.removeReplaced(replaced))
          }
        : undefined,
      no: isAsking ? () => setAsking(false) : undefined,
    },
    tmFetch: {
      start:
        ready !== undefined && run.state.status === 'idle'
          ? () => run.run(() => commands.runTmFetch(ready, client, { onProgress: setProgress }))
          : undefined,
    },
    finished: { close: finished && !isAsking && !isBusy ? done : undefined },
  })

  if (plan.state.status === 'idle' || plan.state.status === 'running') return <Text>Checking polyglots-data…</Text>
  if (plan.state.status === 'error') {
    return (
      <>
        <Text color="red">{plan.state.message}</Text>
        <Hint>{BACK_HINT}</Hint>
      </>
    )
  }
  const summary = plan.state.result.summary
  return (
    <>
      {summary.map((line, i) => (
        <Text key={i}>{line}</Text>
      ))}
      {run.state.status === 'idle' && <Hint>{`y download and import · ${BACK_HINT}`}</Hint>}
      {importing && (
        <Text>
          {progress?.phase === 'importing' ? `Importing ${n(progress.done)} of ${n(progress.total)}…` : 'Downloading…'}
        </Text>
      )}
      {run.state.status === 'done' && (
        <Text bold>
          Imported {n(run.state.result.added)} new strings ({n(run.state.result.present)} already present) from {n(run.state.result.projects)} projects in{' '}
          {(run.state.result.ms / 1000).toFixed(1)}s.
        </Text>
      )}
      {canRemove && replaced !== undefined && (
        <>
          <Text>{n(old)} {old === 1 ? 'string' : 'strings'} here {old === 1 ? 'is' : 'are'} not in polyglots-data any more, because your locale has replaced or removed {old === 1 ? 'it' : 'them'}.</Text>
          {keptLine(replaced) !== undefined && <Text dimColor>{keptLine(replaced)}</Text>}
        </>
      )}
      {isAsking && (
        <>
          <Text color="yellow">Remove {old === 1 ? 'it' : `these ${n(old)} strings`} from your memory? Your own strings stay.</Text>
          <Hint>y remove · n keep</Hint>
        </>
      )}
      {removal.state.status === 'running' && <Text>Removing…</Text>}
      {removal.state.status === 'done' && <Text bold>Removed {n(removal.state.result)} {removal.state.result === 1 ? 'string' : 'strings'}.</Text>}
      {removal.state.status === 'error' && <Text color="red">Nothing removed: {removal.state.message}</Text>}
      {run.state.status === 'error' && <Text color="red">Fetch failed: {run.state.message}</Text>}
      {finished && !isAsking && !isBusy && <Hint>{canRemove ? `r remove them · ${doneHint}` : doneHint}</Hint>}
    </>
  )
}
