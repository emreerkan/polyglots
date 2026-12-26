import { useMemo, useState } from 'react'
import { Box, Text } from 'ink'
import type { AgentStatus } from '../../agent/discover.js'
import { agentModel, codexChoiceText } from '../../agent/providers.js'
import { CODEX_EFFORTS, DEFAULT_CONFIG } from '../../config.js'
import type { PolyglotsConfig } from '../../types.js'
import { errorMessage, useCommands } from '../commands.js'
import { agentChoices, needsConnecting } from '../agent-rows.js'
import { AgentConnect, CONNECT_NOTE } from '../components/AgentConnect.js'
import { ChoiceList } from '../components/ChoiceList.js'
import { Hint } from '../components/Hint.js'
import { useBackKeys } from '../hooks/useBackKeys.js'
import { useKeys } from '../hooks/useKeys.js'

export interface AgentsProps {
  agents?: AgentStatus[]
  checking: boolean
  error?: string
  // Re-runs discovery with refresh. Held by the caller, so the menu sees the
  // same answer this screen does.
  onRecheck: () => void
  // After an agent was set up here: a re-check that also drops what an
  // earlier check said about its sign-in.
  onConnected: () => void
  onBack: () => void
}

/**
 * What is ready and what is left, one row per AI, with the setup on enter.
 * Paths, versions and commands are doctor's.
 *
 * No live probe here, deliberately. A key press in a menu must never be able
 * to spend a request; that check is `polyglots doctor --live`, typed on
 * purpose.
 */
export function Agents({ agents, checking, error, onRecheck, onConnected, onBack }: AgentsProps) {
  const commands = useCommands()
  // Here rather than in App settings, which hold what only the app does:
  // the CLI acts on this key too, and this is the screen about what the
  // agents do. Read fresh, so a config set debug typed since is what shows.
  const [debug, setDebug] = useState(() => {
    try {
      return commands.loadConfig().debug === true
    } catch {
      return false
    }
  })
  const [saveError, setSaveError] = useState<string>()
  // Held in state so the line re-renders after a save; the config on disk is
  // still the one place it is read from.
  const [config, setConfig] = useState<PolyglotsConfig>(() => {
    try {
      return commands.loadConfig()
    } catch {
      return DEFAULT_CONFIG
    }
  })
  const [connecting, setConnecting] = useState<AgentStatus>()
  const [cursor, setCursor] = useState(0)
  const rows = useMemo(() => agentChoices(agents ?? [], (a) => needsConnecting(a, commands.antigravityPlan)), [agents, commands])
  const at = Math.min(cursor, Math.max(0, rows.length - 1))
  const row = rows[at]
  const idle = connecting === undefined
  useBackKeys(onBack, { enabled: idle })
  useKeys({
    agents: {
      move: idle ? (_input, key) => setCursor(Math.min(rows.length - 1, Math.max(0, at + (key.upArrow ? -1 : 1)))) : undefined,
      setUp: idle && row?.agent !== undefined && !row.ready ? () => setConnecting(row.agent) : undefined,
      recheck: checking || !idle ? undefined : onRecheck,
      debug: !idle ? undefined : () => {
        try {
          setDebug(commands.saveConfig({ debug: !debug }).debug === true)
          setSaveError(undefined)
        } catch (err) {
          setSaveError(errorMessage(err))
        }
      },
      effort: !idle ? undefined : () => {
        // The eight values in order, then the key is removed, which hands the
        // choice back to codex's own config. Cycled from what polyglots config
        // holds, not from what resolved: a press must move this setting, and
        // an effort codex's config.toml supplies is not ours to step from.
        const own = config.codex ?? {}
        const at = own.effort === undefined ? -1 : CODEX_EFFORTS.indexOf(own.effort)
        const next = CODEX_EFFORTS[at + 1]
        const { effort: _previous, ...rest } = own
        try {
          setConfig(commands.saveConfig({ codex: next === undefined ? rest : { ...rest, effort: next } }))
          setSaveError(undefined)
        } catch (err) {
          setSaveError(errorMessage(err))
        }
      },
    },
  })
  const codexText = codexChoiceText(agentModel('codex', config))
  if (connecting !== undefined) {
    return (
      <AgentConnect
        agent={connecting}
        onReady={() => {
          setConnecting(undefined)
          onConnected()
        }}
        onLeave={() => setConnecting(undefined)}
      />
    )
  }
  return (
    <Box flexDirection="column">
      <Text bold>AI agents</Text>
      {checking && <Text dimColor>Checking agents…</Text>}
      {error && <Text color="red">Could not check agents: {error}</Text>}
      {rows.length > 0 && (
        <Box marginTop={1}>
          <ChoiceList options={rows.map((r) => ({ ...r, cost: r.agent?.model === undefined || !r.ready ? r.cost : `${r.cost} Model: ${r.agent.model}` }))} at={at} />
        </Box>
      )}
      {row?.id === 'antigravity' && !row.ready && row.agent?.path !== undefined && (
        <Box marginTop={1}>
          <Text>{CONNECT_NOTE}</Text>
        </Box>
      )}
      <Box marginTop={1} flexDirection="column">
        <Text>
          Debug mode: <Text color={debug ? 'yellow' : undefined}>{debug ? 'on' : 'off'}</Text>
        </Text>
        <Text dimColor>
          {debug
            ? '  Each batch\'s prompt and agent output are saved beside each run log, catalogue text included.'
            : '  When on, each batch\'s prompt and agent output are saved beside the run log, to find out why a batch failed.'}
        </Text>
        <Text>
          Codex: {codexText.model}, effort {codexText.effort}
        </Text>
        {saveError && <Text color="red">Could not save that: {saveError}</Text>}
      </Box>
      <Text dimColor>For paths, versions and commands, run polyglots doctor in a terminal.</Text>
      <Box marginTop={1}>
        <Hint>{`${row !== undefined && !row.ready ? 'enter set it up · ' : ''}r re-check · d debug mode · e codex effort · esc/q back to menu`}</Hint>
      </Box>
    </Box>
  )
}
