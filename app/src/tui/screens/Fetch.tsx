import { useEffect, useRef, useState } from 'react'
import { Box, Text } from 'ink'
import { providerLabel } from '../local.js'
import { fetchOutDir, projectInput, type Ready, type Resolution } from '../../commands/fetch.js'
import { describeResolution, endOfResolution, waitNotice, type ProjectEnd } from '../../commands/fetch-report.js'
import { arrangeResults } from '../../commands/project-search.js'
import type { Locale } from '../../types.js'
import type { FoundProject } from '../../wporg/directory-search.js'
import { parseProjectLines, type FetchStatus } from '../../wporg/projects.js'
import { configuredLocale } from '../../config.js'
import { useCommands, useConfig } from '../commands.js'
import { BatchRun, type BatchStage } from '../components/BatchRun.js'
import { NeedsLocale } from '../components/NeedsLocale.js'
import { ProjectProgress } from '../components/ProjectProgress.js'
import { ProjectResults } from '../components/ProjectResults.js'
import { checkRows, downloadRows, queuedRows, type ProgressRow } from '../fetch-progress.js'
import { DONE_HINT, Hint } from '../components/Hint.js'
import { useKeys } from '../hooks/useKeys.js'
import { useProjectSearch } from '../hooks/useProjectSearch.js'
import { useTypingWhile } from '../input.js'
import { useSize } from '../size.js'
import { useFooterStage } from '../footer-stage.js'

export interface FetchProps {
  // The folder the app runs in, where the exports go unless fetchDir is set.
  cwd: string
  // Opens setup at the locale step; see NeedsLocale.
  onSetup?: () => void
  onBack: () => void
}

// The order on screen. Approved strings are last: they are looked at now and
// then, and the other two every day.
const CHOICES: ReadonlyArray<{ status: FetchStatus; label: string }> = [
  { status: 'waiting', label: 'Waiting strings, to review' },
  { status: 'untranslated', label: 'Untranslated strings, to translate' },
  { status: 'approved', label: 'Approved strings, to review again' },
]

// After resolved, the batch's own stages (options, running, summary) belong
// to BatchRun, which local files marked in the review and translate pickers
// share.
type Stage = 'list' | 'get' | 'resolving' | 'resolved' | 'batch'

// The frame and everything else on the list step: header, footer, title, the
// two lines of the field, the spaces, the row for the typed text, the hint.
const ROWS_AROUND_RESULTS = 14

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Fetch a list of projects from translate.wordpress.org and review or translate
 * every one, from the menu.
 *
 * The steps follow the CLI's: the list, what to get, how each project resolved,
 * the action's options, the run, and a table of how each ended. What to get is
 * asked before the list is checked rather than after, because the check depends
 * on it: a plugin's branch is the one with more strings in that status, and a
 * project with nothing in it is skipped.
 */
export function Fetch(props: FetchProps) {
  const { config } = useConfig()
  const locale = configuredLocale(config)
  if (locale === undefined) {
    return (
      <NeedsLocale
        title="Fetch from translate.wordpress.org"
        needs="Fetching"
        onBack={props.onBack}
        {...(props.onSetup === undefined ? {} : { onSetup: props.onSetup })}
      />
    )
  }
  return <FetchInLocale {...props} locale={locale} />
}

function FetchInLocale({ cwd, onBack, locale }: FetchProps & { locale: Locale }) {
  const commands = useCommands()
  const { config, error: configError } = useConfig()
  const outDir = fetchOutDir(config, cwd)
  const [stage, setStage] = useState<Stage>('list')
  const [lines, setLines] = useState<string[]>([])
  const [current, setCurrent] = useState('')
  const [status, setStatus] = useState<FetchStatus>('waiting')
  // A plugin's readme beside its code, as --no-readme decides on the CLI.
  const [readme, setReadme] = useState(true)
  const [resolutions, setResolutions] = useState<Resolution[]>([])
  const [resolveError, setResolveError] = useState<string | undefined>(undefined)
  // The latest backoff, shown under the checking line.
  const [waiting, setWaiting] = useState<string | undefined>(undefined)
  const [batchStage, setBatchStage] = useState<BatchStage>('options')
  // Each line while the list is checked, and each export while it downloads.
  const [checking, setChecking] = useState<ProgressRow[]>([])
  const [downloads, setDownloads] = useState<ProgressRow[]>([])
  // Asking whether to stop the check part way.
  const [confirming, setConfirming] = useState(false)
  // The check's requests, cancelled by a yes or by the screen going away.
  // Without it the lookups went on behind the menu, and their answer landed
  // on a screen that was no longer there.
  const abort = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => abort.current?.abort(), [])

  const review = status !== 'untranslated'
  const ready = resolutions.filter((r): r is Ready => r.state === 'ready')
  const shown = stage
  useFooterStage(shown === 'batch' ? (batchStage === 'summary' ? 'done' : batchStage) : undefined)

  const resolve = (chosen: FetchStatus) => {
    const refs = parseProjectLines(lines.join('\n'))
    const controller = new AbortController()
    abort.current = controller
    setStage('resolving')
    setResolveError(undefined)
    setChecking(queuedRows(refs.map(projectInput)))
    commands
      .resolveProjects(refs, {
        locale,
        status: chosen,
        readme,
        signal: controller.signal,
        onWait: (ms) => setWaiting(waitNotice(ms)),
        onProgress: (e) => setChecking((rows) => checkRows(rows, e, chosen)),
      })
      .then(
        (r) => !controller.signal.aborted && setResolutions(r),
        (err: unknown) => !controller.signal.aborted && setResolveError(err instanceof Error ? err.message : String(err)),
      )
      .finally(() => {
        if (controller.signal.aborted) return
        setWaiting(undefined)
        setConfirming(false)
        setStage('resolved')
      })
  }

  // Leaves the check or the downloads, whichever is running: both keep their
  // requests in abort.
  const stopAndLeave = () => {
    abort.current?.abort()
    onBack()
  }

  // The downloads are fetch's part of the batch; BatchRun runs what they
  // leave on disk, the same way it runs files marked in a picker.
  const prepare = async (onWait: (notice: string | undefined) => void) => {
    const controller = new AbortController()
    abort.current = controller
    const ends = new Map<string, ProjectEnd>()
    for (const r of resolutions) {
      const end = endOfResolution(r, status)
      if (end) ends.set(r.input, end)
    }
    setDownloads(queuedRows(ready.map((r) => r.input)))
    const fetched = await commands.fetchProjects(ready, {
      locale,
      status,
      outDir,
      signal: controller.signal,
      onWait: (ms) => onWait(waitNotice(ms)),
      onProgress: (e) => setDownloads((rows) => downloadRows(rows, e)),
    })
    const items = fetched.flatMap((f) => {
      if (f.state === 'failed') {
        ends.set(f.input, { tally: 'failed', detail: `download failed: ${f.reason}` })
        return []
      }
      return [{ input: f.input, file: f.file }]
    })
    return { items, ends }
  }

  // A pasted list arrives as one chunk with its line breaks in it, so a chunk is
  // split rather than taken as one line.
  const type = (input: string) => {
    const parts = (current + input).split(/\r\n|\r|\n/)
    const complete = parts.slice(0, -1).map((l) => l.trim()).filter((l) => l !== '')
    if (complete.length > 0) setLines((prev) => [...prev, ...complete])
    setCurrent(parts[parts.length - 1]!)
  }

  useTypingWhile(shown === 'list')

  // Moves on from the list once it names at least one project.
  const endList = (all: string[]) => {
    if (parseProjectLines(all.join('\n')).length === 0) return
    setLines(all)
    setCurrent('')
    setStage('get')
  }
  const listing = shown === 'list'
  const { rows } = useSize()

  const { results, searching } = useProjectSearch(listing ? current : '')
  const arranged = results && arrangeResults(current, results, parseProjectLines(lines.join('\n')))
  // In a short window the last results give way, not the field, the row that
  // adds the text as typed or the hint under it.
  const room = Math.max(3, rows - ROWS_AROUND_RESULTS - lines.length)
  const found = arranged && { ...arranged, rows: arranged.rows.slice(0, room) }
  // The row the arrows chose, for the text they chose it under: new text
  // starts at the top again.
  const [moved, setMoved] = useState<{ text: string; at: number } | undefined>(undefined)
  // The last row is the text as typed. It is where a text that names a project
  // already on the list starts, since the first result is then another one.
  const typedRow = found ? found.rows.length : 0
  const at = moved?.text === current ? Math.min(moved.at, typedRow) : found?.onList ? typedRow : 0
  // The rows last shown, kept in sight while the next search runs.
  const [lastRows, setLastRows] = useState<FoundProject[]>([])
  useEffect(() => {
    if (found) setLastRows(found.rows)
    else if (!searching) setLastRows([])
  }, [results, searching])
  // The batch's stages bind their own keys, back included, in BatchRun.
  const batch = shown === 'batch'
  const resolving = shown === 'resolving'
  useKeys({
    // Only escape leaves the list: q is a letter that slugs contain. While
    // the list is checked, both ask first (fetchAbort).
    back: { esc: batch || resolving ? undefined : onBack, q: batch || listing || resolving ? undefined : onBack },
    fetchAbort: {
      leave: resolving && !confirming ? () => setConfirming(true) : undefined,
      yes: resolving && confirming ? stopAndLeave : undefined,
      no: resolving && confirming ? () => setConfirming(false) : undefined,
    },
    fetchList: {
      move: found
        ? (_input, key) => {
            const count = typedRow + 1
            setMoved({ text: current, at: (at + (key.upArrow ? count - 1 : 1)) % count })
          }
        : undefined,
      add: listing
        ? () => {
            const line = current.trim()
            if (line === '') return endList(lines)
            setLines((prev) => [...prev, found?.rows[at]?.path ?? line])
            setCurrent('')
          }
        : undefined,
      done: listing
        ? () => {
            const line = current.trim()
            endList(line === '' ? lines : [...lines, line])
          }
        : undefined,
      erase: listing
        ? () => {
            if (current.length > 0) setCurrent((c) => c.slice(0, -1))
            else if (lines.length > 0) {
              setCurrent(lines[lines.length - 1]!)
              setLines((prev) => prev.slice(0, -1))
            }
          }
        : undefined,
      type: listing ? type : undefined,
    },
    fetchGet: {
      choose:
        shown === 'get'
          ? (_input, key) => {
              const step = key.upArrow || key.leftArrow ? CHOICES.length - 1 : 1
              setStatus((s) => CHOICES[(CHOICES.findIndex((c) => c.status === s) + step) % CHOICES.length]!.status)
            }
          : undefined,
      readme: shown === 'get' ? () => setReadme((r) => !r) : undefined,
      check: shown === 'get' ? () => resolve(status) : undefined,
    },
    fetchResolved: {
      next:
        shown === 'resolved'
          ? () => {
              if (ready.length === 0) return onBack()
              setStage('batch')
            }
          : undefined,
    },
  })

  const width = Math.max(0, ...resolutions.map((r) => r.input.length))

  return (
    <Box flexDirection="column">
      <Text bold>Fetch from translate.wordpress.org</Text>
      {configError && <Text color="yellow">Config error, using defaults: {configError}</Text>}
      {shown !== 'list' && shown !== 'get' && <Text dimColor>Provider: {providerLabel(config.reviewProvider)}</Text>}

      {shown === 'list' && (
        <>
          <Text>Projects: type a name to search, or paste a slug, a path (wp/dev) or a URL</Text>
          {lines.map((line, i) => (
            <Text key={i}>  {line}</Text>
          ))}
          <Text>
            ❯ {current}
            <Text inverse> </Text>
            {searching && <Text dimColor>  searching…</Text>}
          </Text>
          {found && <ProjectResults rows={found.rows} typed={current.trim()} at={at} onList={found.onList} failed={results.failed} />}
          {searching && lastRows.length > 0 && <ProjectResults rows={lastRows} typed="" at={undefined} onList={false} failed={[]} />}
          <Hint>{`${found ? '↑↓ choose · ' : ''}enter adds a project · enter on an empty line continues · esc back to menu`}</Hint>
        </>
      )}

      {shown === 'get' && (
        <>
          <Text>What to get for {plural(parseProjectLines(lines.join('\n')).length, 'project', 'projects')}:</Text>
          {CHOICES.map((choice) => (
            <Text key={choice.status}>
              {status === choice.status ? '❯ ' : '  '}
              {choice.label}
            </Text>
          ))}
          <Text dimColor>Plugin readme: {readme ? 'also fetched' : 'not fetched, code only'}</Text>
          <Hint>↑↓ choose · r readme · enter check the list · esc back to menu</Hint>
        </>
      )}

      {shown === 'resolving' && <ProjectProgress title="Checking projects" rows={checking} working="checking..." />}
      {shown === 'resolving' && waiting && <Text color="yellow">{waiting}</Text>}
      {shown === 'resolving' &&
        (confirming ? (
          <>
            <Text color="yellow">Stop checking and go back to the menu?</Text>
            <Hint>y stop · n keep checking</Hint>
          </>
        ) : (
          <Hint>q stop and go back to the menu</Hint>
        ))}

      {shown === 'resolved' && (
        <>
          {resolveError && <Text color="red">Could not check the list: {resolveError}</Text>}
          {resolutions.map((r) => (
            <Text key={r.input} {...(r.state === 'ready' ? {} : { dimColor: true, strikethrough: r.state !== 'unreachable' })}>
              {'  '}
              {r.input.padEnd(width)}
              {'  '}
              {describeResolution(r, status)}
            </Text>
          ))}
          {ready.length === 0 ? (
            <>
              <Text color="yellow">Nothing to do: no project on the list has {status} strings.</Text>
              <Hint>{DONE_HINT}</Hint>
            </>
          ) : (
            <>
              {/* Here and not for the others: this is the choice that can be
                  every string of a project, and the last place before it costs. */}
              {status === 'approved' && (
                <Text>
                  {ready.reduce((sum, r) => sum + r.count, 0)} approved strings in all. You can stop a long run, and the same list goes on from there.
                </Text>
              )}
              <Hint>enter to continue · esc back to menu</Hint>
            </>
          )}
        </>
      )}

      {shown === 'batch' && (
        <BatchRun
          action={review ? 'review' : 'translate'}
          {...(status === 'approved' ? { approved: true as const } : {})}
          noun={{ one: 'project', many: 'projects' }}
          inputs={resolutions.map((r) => r.input)}
          prepare={prepare}
          preparing={<Downloads rows={downloads} outDir={outDir} onStop={stopAndLeave} />}
          preparingKeys
          locale={{ fixed: locale }}
          after={`Saves to ${outDir}`}
          onLeave={onBack}
          leaveHint="esc back to menu"
          onBack={onBack}
          onStage={setBatchStage}
        />
      )}
    </Box>
  )
}

// The downloads, while BatchRun prepares the run. It binds its own q and
// escape (preparingKeys), so leaving asks first here as it does on the check.
function Downloads({ rows, outDir, onStop }: { rows: ProgressRow[]; outDir: string; onStop: () => void }) {
  const [confirming, setConfirming] = useState(false)
  useKeys({
    fetchAbort: {
      leave: confirming ? undefined : () => setConfirming(true),
      yes: confirming ? onStop : undefined,
      no: confirming ? () => setConfirming(false) : undefined,
    },
  })
  return (
    <Box flexDirection="column">
      <ProjectProgress title="Downloading exports" rows={rows} working="downloading..." />
      {confirming ? (
        <>
          <Text color="yellow">Stop the downloads and go back to the menu? Exports already saved stay in {outDir}.</Text>
          <Hint>y stop · n keep going</Hint>
        </>
      ) : (
        <Hint>q stop and go back to the menu</Hint>
      )}
    </Box>
  )
}
