import { useEffect, useMemo, useState } from 'react'
import { Box, Text } from 'ink'
import {
  antigravityFixSteps,
  applyResultLines,
  commandLine,
  type AntigravityApplyResult,
  type AntigravityPlan,
} from '../../agent/antigravity-setup.js'
import type { AgentStatus } from '../../agent/discover.js'
import type { Locale } from '../../types.js'
import { TOKENS } from '../../ui/tokens.js'
import { errorMessage, useCommands } from '../commands.js'
import { useKeys } from '../hooks/useKeys.js'
import { useGlyphs } from '../theme.js'
import { CommandText } from './CommandText.js'
import { Hint } from './Hint.js'

// antigravity's setup as three rows, each with its state and, when something
// is left to do, the exact command or JSON, then one key that makes both
// changes after saying what they are. The agents screen and the wizard's
// reviewer step both draw it. Before, the app said only "missing permission
// rules (see <docs URL>)", and a person who had just installed agy from the
// docs had to find a terminal, a file they had never opened, and the right
// paths, while the app knew all three.

export interface AntigravitySetupProps {
  // discovery's antigravity, which says whether agy is installed at all.
  agent: AgentStatus
  locale: Locale
  // After an apply: discovery runs again, since it decides whether
  // antigravity is usable now.
  onApplied: () => void
  // While the question is up, so the screen can switch off its own enter and
  // esc: each useKeys hears every key, and enter would also choose a
  // reviewer, esc also skip the step or leave the screen.
  onAsking?: (asking: boolean) => void
  // The wizard draws nothing when nothing is left to do, so a person with a
  // ready agy reads the reviewer list and not three ticks about it.
  onlyWhenNeeded?: boolean
  // On the root rather than on a wrapper, so a panel that draws nothing
  // leaves no blank line either.
  marginTop?: number
}

// doctor writes the steps as plain lines, so the terminal, not Ink, wraps
// them, and a copy of a wrapped line comes out whole.
const WHOLE = 'polyglots doctor prints it whole, to copy.'

type Phase = { kind: 'idle' } | { kind: 'asking' } | { kind: 'applying' } | { kind: 'applied'; lines: string[]; failed: boolean }

export function AntigravitySetup({ agent, locale, onApplied, onAsking, onlyWhenNeeded = false, marginTop = 0 }: AntigravitySetupProps) {
  const commands = useCommands()
  const glyphs = useGlyphs()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  // Read again after an apply, and whenever discovery has answered again,
  // since either can mean agy's files changed.
  const [epoch, setEpoch] = useState(0)
  const reading = useMemo((): { plan?: AntigravityPlan; error?: string } => {
    try {
      return { plan: commands.antigravityPlan(locale) }
    } catch (err) {
      return { error: errorMessage(err) }
    }
  }, [commands, locale, agent, epoch])
  const { plan } = reading
  const steps = plan === undefined ? [] : antigravityFixSteps(plan)
  const asking = phase.kind === 'asking'
  useEffect(() => onAsking?.(asking), [asking])
  // A panel that goes away mid-question, when discovery answers again and
  // agy is gone, must not leave the screen's enter and esc switched off.
  useEffect(() => () => onAsking?.(false), [])

  const apply = (chosen: AntigravityPlan) => {
    setPhase({ kind: 'applying' })
    commands.applyAntigravitySetup(chosen).then(
      (result: AntigravityApplyResult) => {
        setPhase({ kind: 'applied', lines: applyResultLines(result), failed: result.server.state === 'failed' || result.rules.state === 'failed' })
        setEpoch((e) => e + 1)
        onApplied()
      },
      (err: unknown) => {
        setPhase({ kind: 'applied', lines: [`Could not set antigravity up: ${errorMessage(err)}`], failed: true })
        setEpoch((e) => e + 1)
      },
    )
  }

  const canApply = plan !== undefined && steps.length > 0 && phase.kind !== 'applying'
  useKeys({
    agentSetupConfirm: {
      yes: asking && plan !== undefined ? () => apply(plan) : undefined,
      no: asking ? () => setPhase({ kind: 'idle' }) : undefined,
    },
    agentSetup: { apply: !asking && canApply ? () => setPhase({ kind: 'asking' }) : undefined },
  })

  if (agent.path === undefined) return null
  if (onlyWhenNeeded && steps.length === 0 && phase.kind !== 'applied') return null
  if (reading.error !== undefined) {
    return (
      <Box marginTop={marginTop}>
        <Text {...TOKENS.warn.ink}>  Could not read antigravity's setup: {reading.error}</Text>
      </Box>
    )
  }
  if (plan === undefined) return null

  if (asking) {
    const server = plan.server.state === 'missing' || plan.server.state === 'stale-locale'
    const rules = plan.rules.state === 'missing' && plan.rules.missing.length > 0
    return (
      <Box flexDirection="column" marginTop={marginTop}>
        <Text bold>This will:</Text>
        {server && (
          <>
            <Text>  {glyphs.bullet} run this, which registers the polyglots tools with agy for {locale}:</Text>
            <Box paddingLeft={6}>
              <CommandText command={commandLine(plan.server.argv)} indent={6} whole={WHOLE} />
            </Box>
          </>
        )}
        {server && plan.server.launchWarning !== undefined && <Text {...TOKENS.warn.ink}>      Not done: {plan.server.launchWarning}</Text>}
        {rules && (
          <Text>
            {'  '}
            {glyphs.bullet} add {plan.rules.missing.join(', ')} to permissions.allow in {plan.rules.file}, changing nothing else in it and
            keeping a copy of the file as it was
          </Text>
        )}
        <Hint>y  enter make the changes · n  esc change nothing</Hint>
      </Box>
    )
  }

  const row = (ok: boolean | undefined, label: string, state: string) => (
    <Text>
      {'  '}
      <Text {...(ok === true ? TOKENS.success.ink : ok === false ? TOKENS.warn.ink : TOKENS.muted.ink)}>
        {ok === true ? glyphs.ok : ok === false ? glyphs.fail : glyphs.warn}
      </Text>{' '}
      {label}: {state}
    </Text>
  )
  const { server, rules } = plan
  const serverText =
    server.state === 'ok' ? 'yes' : server.state === 'stale-locale' ? `for ${server.registeredLocale}, not ${locale}` : (server.detail ?? server.state)
  const rulesText = rules.state === 'ok' ? 'yes' : (rules.detail ?? rules.state)
  return (
    <Box flexDirection="column" marginTop={marginTop}>
      {row(true, 'agy found', agent.path)}
      {row(server.state === 'ok' ? true : server.state === 'unknown' ? undefined : false, `Tools registered for ${locale}`, serverText)}
      {(server.state === 'missing' || server.state === 'stale-locale') && (
        <Box paddingLeft={6}>
          <CommandText command={commandLine(server.argv)} indent={6} whole={WHOLE} />
        </Box>
      )}
      {(server.state === 'missing' || server.state === 'stale-locale') && server.launchWarning !== undefined && (
        <Text {...TOKENS.warn.ink}>      {server.launchWarning}</Text>
      )}
      {row(rules.state === 'ok' ? true : rules.state === 'unknown' ? undefined : false, 'Tools allowed', rulesText)}
      {rules.state === 'missing' && rules.missing.length > 0 && (
        <Box flexDirection="column">
          <Text>      add to {rules.file}:</Text>
          {rules.json.split('\n').map((line, i) => (
            <Text key={i} {...TOKENS.accent.ink}>
              {'      '}
              {line}
            </Text>
          ))}
        </Box>
      )}
      {phase.kind === 'applying' && <Text {...TOKENS.muted.ink}>  Setting antigravity up…</Text>}
      {phase.kind === 'applied' &&
        phase.lines.map((line) => (
          <Text key={line} {...(phase.failed && line.startsWith('Could not') ? TOKENS.error.ink : TOKENS.success.ink)}>
            {'  '}
            {line}
          </Text>
        ))}
      {canApply && <Hint>a set antigravity up: register the tools and allow them</Hint>}
    </Box>
  )
}
