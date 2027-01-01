import { existsSync } from 'node:fs'
import { useState } from 'react'
import { Box, Text } from 'ink'
import { batchAdvice } from '../../agent/providers.js'
import { fetchOutDir } from '../../commands/fetch.js'
import { DEFAULT_CONFIG } from '../../config.js'
import { configDir, dataDir } from '../../paths.js'
import { localReviewBatchSize } from '../../review/local.js'
import { TOKENS } from '../../ui/tokens.js'
import { FULL_VERSION } from '../../version.js'
import { batchSizeChoices } from '../batch-size.js'
import { errorMessage, useCommands } from '../commands.js'
import { FilePicker } from '../components/FilePicker.js'
import { useBackKeys } from '../hooks/useBackKeys.js'
import { useKeys } from '../hooks/useKeys.js'
import { GLOBAL_KEYS, SCREEN_KEYS } from '../keys.js'
import { walk } from '../menu.js'
import { tuiStateFile, type TuiState } from '../state.js'
import { useGlyphs } from '../theme.js'
import { KeyName } from '../components/Chrome.js'
import { Hint } from '../components/Hint.js'

// Help, About and App settings: the three screens that only show
// or toggle something, gathered so each stays a few lines.

export const DOCS_HOME = 'https://ada.tools/polyglots/docs/'

interface Line {
  text: string
  kind: 'heading' | 'body' | 'key' | 'blank'
  keys?: string
}

/** The help page as lines, so it can scroll in whatever height the frame has. */
export function helpLines(): Line[] {
  const lines: Line[] = [
    { kind: 'heading', text: 'Everywhere' },
    ...GLOBAL_KEYS.map((k): Line => ({ kind: 'key', keys: k.keys, text: k.does })),
    { kind: 'blank', text: '' },
  ]
  for (const { node, keys } of walk()) {
    lines.push({ kind: 'heading', text: `${keys.join(' ')}  ${node.label}` })
    lines.push({ kind: 'body', text: node.help })
    for (const k of SCREEN_KEYS[node.id]) lines.push({ kind: 'key', keys: k.keys, text: k.does })
    lines.push({ kind: 'blank', text: '' })
  }
  lines.push({ kind: 'body', text: `More in the documentation: ${DOCS_HOME}` })
  return lines
}

export function Help({ height, onBack }: { height: number; onBack: () => void }) {
  const lines = helpLines()
  const room = Math.max(3, height - 1)
  const [top, setTop] = useState(0)
  const last = Math.max(0, lines.length - room)
  useBackKeys(onBack)
  useKeys({
    helpPage: {
      line: (_input, key) => (key.upArrow ? setTop((t) => Math.max(0, t - 1)) : setTop((t) => Math.min(last, t + 1))),
      page: (_input, key) => (key.pageUp ? setTop((t) => Math.max(0, t - room)) : setTop((t) => Math.min(last, t + room))),
    },
  })
  return (
    <Box flexDirection="column">
      {lines.slice(top, top + room).map((l, i) =>
        l.kind === 'heading' ? (
          <Text key={i} {...TOKENS.heading.ink} wrap="truncate-end">
            {l.text}
          </Text>
        ) : l.kind === 'key' ? (
          <Text key={i} wrap="truncate-end">
            {'  '}
            <KeyName>{(l.keys ?? '').padEnd(12)}</KeyName> {l.text}
          </Text>
        ) : (
          <Text key={i} wrap="truncate-end">
            {l.text || ' '}
          </Text>
        ),
      )}
      <Hint>{`↑↓ scroll · space page · ${top + 1}–${Math.min(lines.length, top + room)} of ${lines.length} · esc back`}</Hint>
    </Box>
  )
}

export function About({ onBack }: { onBack: () => void }) {
  useBackKeys(onBack)
  useKeys({ about: { close: onBack } })
  const row = (label: string, value: string) => (
    <Text>
      <Text {...TOKENS.muted.ink}>{label.padEnd(10)}</Text> {value}
    </Text>
  )
  return (
    <Box flexDirection="column">
      <Text {...TOKENS.heading.ink}>polyglots {FULL_VERSION}</Text>
      <Text>Translates and reviews WordPress .po files with machine drafts, translation memory and AI review.</Text>
      <Text> </Text>
      {row('config', configDir())}
      {row('data', dataDir())}
      {row('docs', DOCS_HOME)}
      {row('source', 'https://github.com/emreerkan/polyglots')}
      {row('licence', 'MIT')}
    </Box>
  )
}

// Where a setting is kept. Most live in tui.json, which only the app reads.
// The automatic glossary sync is a config key instead (autoSyncGlossary in
// config.json), so that it is set and listed with polyglots config like every
// other on/off key, though only the app acts on it. The default batch size is
// a config key too, and the commands use it as well; it is offered here
// because the run forms each start from it and none of them saves it. So is
// the folder fetch saves in, which its screen shows and cannot change.
type Setting =
  | { in: 'app'; key: keyof TuiState['settings']; label: string; note: string }
  | { in: 'config'; key: 'autoSyncGlossary'; label: string; note: string }
  | { in: 'batch'; key: 'batchSize'; label: string; note: string }
  | { in: 'folder'; key: 'fetchDir'; label: string; note: string }

const SETTINGS: Setting[] = [
  {
    in: 'app',
    key: 'exitSummary',
    label: 'Print the last output path after quitting',
    note: 'The app draws on its own screen, which the terminal throws away on exit. This leaves one line behind naming the file the last run wrote.',
  },
  {
    in: 'config',
    key: 'autoSyncGlossary',
    label: 'Sync a changed glossary by itself',
    note: 'Only when wp.org says it changed, no run is going, and no local edit would be removed. Otherwise home asks. Kept in the config as autoSyncGlossary.',
  },
  {
    in: 'batch',
    key: 'batchSize',
    label: 'Default batch size',
    note: 'How many entries go to the AI in one call. Every review and translation starts with it, commands included, and a run can still use another. Kept in the config as batchSize.',
  },
  {
    in: 'folder',
    key: 'fetchDir',
    label: 'Folder for fetched files',
    note: 'Where Fetch saves the files it downloads, commands included. Kept in the config as fetchDir.',
  },
]

export function Interface({ cwd, onBack }: { cwd: string; onBack: () => void }) {
  const commands = useCommands()
  const glyphs = useGlyphs()
  const [state, setState] = useState<TuiState>(() => commands.loadTuiState())
  // Read fresh on opening, as the agents screen reads debug, so a config set
  // typed in another terminal since is what shows.
  const [autoSync, setAutoSync] = useState(() => {
    try {
      return commands.loadConfig().autoSyncGlossary === true
    } catch {
      return false
    }
  })
  const [config, setConfig] = useState(() => {
    try {
      return commands.loadConfig()
    } catch {
      return DEFAULT_CONFIG
    }
  })
  // The run forms' own ladder, fixed when the screen opens, so a size of the
  // person's own is still there to step back to after they step off it.
  const [sizes] = useState(() => batchSizeChoices(config.batchSize))
  const [at, setAt] = useState(0)
  const [error, setError] = useState<string>()
  const isOn = (setting: Extract<Setting, { in: 'app' | 'config' }>): boolean => (setting.in === 'config' ? autoSync : state.settings[setting.key])
  const setSize = (pick: (index: number) => number) => {
    try {
      // From the file rather than the render: two presses can come before
      // one, and the second would repeat the first.
      const index = sizes.indexOf(commands.loadConfig().batchSize)
      const size = sizes[pick(index)]
      if (size === undefined) return
      setConfig(commands.saveConfig({ batchSize: size }))
      setError(undefined)
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  const [picking, setPicking] = useState(false)
  const setFolder = (dir: string | undefined) => {
    setPicking(false)
    try {
      setConfig(dir === undefined ? commands.unsetConfig('fetchDir') : commands.saveConfig({ fetchDir: dir }))
      setError(undefined)
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  const chosenFolder = config.fetchDir?.trim() ? fetchOutDir(config, cwd) : undefined
  useBackKeys(picking ? () => setPicking(false) : onBack)
  useKeys({
    interface: {
      move: (_input, key) => (key.upArrow ? setAt((a) => Math.max(0, a - 1)) : setAt((a) => Math.min(SETTINGS.length - 1, a + 1))),
      toggle: () => {
        const setting = SETTINGS[at]!
        if (setting.in === 'batch') {
          setSize((i) => (i + 1) % sizes.length)
          return
        }
        if (setting.in === 'folder') {
          setPicking(true)
          return
        }
        if (setting.in === 'config') {
          // saveConfig merges the patch onto the file as it is now, so this
          // flips the one key and keeps whatever else was set since.
          try {
            setAutoSync(commands.saveConfig({ autoSyncGlossary: !autoSync }).autoSyncGlossary === true)
            setError(undefined)
          } catch (err) {
            setError(errorMessage(err))
          }
          return
        }
        // Patched onto the file as it is now, as App's record does, not onto
        // the copy read at mount: this screen stays mounted while the app
        // writes the same file (a locale change's recent list, the version
        // seen, a locale deleted from the picker), and saving the old copy
        // would put all of that back. The value flipped is the one on screen.
        let fresh: TuiState
        try {
          fresh = commands.loadTuiState()
        } catch {
          fresh = state
        }
        const next: TuiState = { ...fresh, settings: { ...fresh.settings, [setting.key]: !state.settings[setting.key] } }
        try {
          commands.saveTuiState(next)
          setState(next)
          setError(undefined)
        } catch (err) {
          setError(errorMessage(err))
        }
      },
      change: SETTINGS[at]!.in === 'batch' ? (_input, key) => setSize((i) => (key.leftArrow ? Math.max(0, i - 1) : Math.min(sizes.length - 1, i + 1))) : undefined,
      unset: SETTINGS[at]!.in === 'folder' && chosenFolder !== undefined ? () => setFolder(undefined) : undefined,
    },
  }, { isActive: !picking })
  const advice = batchAdvice(config.reviewProvider, config.batchSize)
  if (picking) {
    return (
      <Box flexDirection="column">
        <Text {...TOKENS.heading.ink}>App settings · where should fetched files go?</Text>
        <FilePicker dir={chosenFolder !== undefined && existsSync(chosenFolder) ? chosenFolder : cwd} extensions={[]} chooseDir onPick={setFolder} />
        <Hint>enter to use the highlighted folder · esc to go back</Hint>
      </Box>
    )
  }
  const line = (s: Setting): string => {
    if (s.in === 'batch') return `    ${s.label}: ${config.batchSize} entries`
    if (s.in === 'folder') return `    ${s.label}: ${chosenFolder ?? 'the folder polyglots runs in'}`
    return `[${isOn(s) ? 'x' : ' '}] ${s.label}`
  }
  return (
    <Box flexDirection="column">
      <Text {...TOKENS.heading.ink}>App settings</Text>
      <Text {...TOKENS.muted.ink}>How the app behaves. Saved in {tuiStateFile()} unless a setting says otherwise.</Text>
      <Text> </Text>
      {SETTINGS.map((s, i) => (
        <Box key={s.key} flexDirection="column">
          <Text>
            <Text {...TOKENS.accent.ink}>{i === at ? glyphs.next : ' '}</Text> {line(s)}
          </Text>
          <Text {...TOKENS.muted.ink} wrap="wrap">
            {'      '}
            {s.note}
          </Text>
          {s.in === 'folder' && i === at && <Hint>{`      enter to choose${chosenFolder === undefined ? '' : ' · backspace for the folder polyglots runs in'}`}</Hint>}
          {s.in === 'batch' && config.reviewProvider === 'local' && (
            <Text {...TOKENS.muted.ink}>{'      '}The local reviewer uses {localReviewBatchSize(config.batchSize)}: its context holds no more.</Text>
          )}
          {s.in === 'batch' && advice !== undefined && <Text {...TOKENS.warn.ink}>{'      '}{advice}</Text>}
        </Box>
      ))}
      {error && <Text {...TOKENS.error.ink}>Could not save that: {error}</Text>}
    </Box>
  )
}
