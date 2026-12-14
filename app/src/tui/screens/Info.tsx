import { useState } from 'react'
import { Box, Text } from 'ink'
import { configDir, dataDir } from '../../paths.js'
import { TOKENS } from '../../ui/tokens.js'
import { VERSION } from '../../version.js'
import { errorMessage, useCommands } from '../commands.js'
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
      <Text {...TOKENS.heading.ink}>polyglots {VERSION}</Text>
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
// other on/off key, though only the app acts on it.
type Setting =
  | { in: 'app'; key: keyof TuiState['settings']; label: string; note: string }
  | { in: 'config'; key: 'autoSyncGlossary'; label: string; note: string }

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
]

export function Interface({ onBack }: { onBack: () => void }) {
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
  const [at, setAt] = useState(0)
  const [error, setError] = useState<string>()
  const isOn = (setting: Setting): boolean => (setting.in === 'config' ? autoSync : state.settings[setting.key])
  useBackKeys(onBack)
  useKeys({
    interface: {
      move: (_input, key) => (key.upArrow ? setAt((a) => Math.max(0, a - 1)) : setAt((a) => Math.min(SETTINGS.length - 1, a + 1))),
      toggle: () => {
        const setting = SETTINGS[at]!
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
    },
  })
  return (
    <Box flexDirection="column">
      <Text {...TOKENS.heading.ink}>App settings</Text>
      <Text {...TOKENS.muted.ink}>What only the app does. Saved in {tuiStateFile()} unless a setting says otherwise.</Text>
      <Text> </Text>
      {SETTINGS.map((s, i) => (
        <Box key={s.key} flexDirection="column">
          <Text>
            <Text {...TOKENS.accent.ink}>{i === at ? glyphs.next : ' '}</Text> [{isOn(s) ? 'x' : ' '}] {s.label}
          </Text>
          <Text {...TOKENS.muted.ink} wrap="wrap">
            {'      '}
            {s.note}
          </Text>
        </Box>
      ))}
      {error && <Text {...TOKENS.error.ink}>Could not save that: {error}</Text>}
    </Box>
  )
}
