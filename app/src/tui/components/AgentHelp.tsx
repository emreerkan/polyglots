import { useState } from 'react'
import { Box, Text } from 'ink'
import type { AgentStatus } from '../../agent/discover.js'
import { docsUrl } from '../../docs-links.js'
import { ACCOUNTS, hintPlatform, installHint, installSteps } from '../../agent/install-hints.js'
import { TOKENS } from '../../ui/tokens.js'
import { useKeys } from '../hooks/useKeys.js'
import { CommandText } from './CommandText.js'
import { Hint } from './Hint.js'

// The wizard's reviewer step, when discovery found no agent ready. It used
// to say only "No review agent is ready", and point at Check AI agents,
// which says what each agent is missing in words like "claude not on PATH".
// That is true and of no use to the person who most often sees it: someone
// with a Claude, Google or ChatGPT account, perhaps a desktop app, and no
// idea there is a command to install. So the question is put in their terms,
// which account they have, and the answer is the vendor's own install and
// sign-in commands for this platform, from src/agent/install-hints.ts.
//
// Each agent's page on polyglots' own site is linked as well. The commands
// are enough when they work; the page is for when they do not, and for
// someone who would rather read in a browser than in a terminal.

const PLATFORM_NAME = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as const

export interface AgentHelpProps {
  agents: AgentStatus[]
  platform: NodeJS.Platform
  // While discovery runs again after r.
  checking?: boolean
  onRecheck?: () => void
  // The app's own quit, which asks first while a run is going.
  onQuit?: () => void
}

export function AgentHelp({ agents, platform, checking = false, onRecheck, onQuit }: AgentHelpProps) {
  const [chosen, setChosen] = useState<number | undefined>(undefined)
  useKeys({
    agentHelp: {
      account: (input) => setChosen(Number(input) - 1),
      recheck: checking || onRecheck === undefined ? undefined : () => onRecheck(),
      quit: onQuit === undefined ? undefined : () => onQuit(),
    },
  })
  const width = Math.max(...agents.map((a) => a.provider.length))
  const labelWidth = Math.max(...ACCOUNTS.map((a) => a.label.length))
  const account = chosen === undefined ? undefined : ACCOUNTS[chosen]
  const hint = account === undefined ? undefined : installHint(account.provider, platform)
  const agent = account === undefined ? undefined : agents.find((a) => a.provider === account.provider)
  const steps = hint === undefined ? [] : installSteps(hint, agent)
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text {...TOKENS.warn.ink}>No AI agent is ready to review yet. What polyglots found:</Text>
      {agents.map((a) => (
        <Text key={a.provider}>
          {'  '}
          {a.provider.padEnd(width)}
          {'  '}
          <Text {...TOKENS.muted.ink}>{a.reason ?? (a.usable ? 'ready' : 'not ready')}</Text>
        </Text>
      ))}
      <Text> </Text>
      <Text>
        Which account do you have?{' '}
        {ACCOUNTS.map((a, i) => (
          <Text key={a.label}>
            {i > 0 && <Text {...TOKENS.muted.ink}> · </Text>}
            <Text {...TOKENS.accent.ink}>{i + 1}</Text> <Text bold={i === chosen}>{a.label}</Text>
          </Text>
        ))}
      </Text>
      {account === undefined && (
        <Box flexDirection="column" marginTop={1}>
          <Text>Press its number for the steps here, or follow the guide in your browser:</Text>
          {ACCOUNTS.map((a) => (
            <Text key={a.label}>
              {'  '}
              {a.label.padEnd(labelWidth)}
              {'  '}
              <Text {...TOKENS.muted.ink}>{docsUrl(a.provider)}</Text>
            </Text>
          ))}
        </Box>
      )}
      {hint !== undefined && account !== undefined && (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>
            {account.label}: {hint.product.replace(/^the /, '')} on {PLATFORM_NAME[hintPlatform(platform)]}
          </Text>
          {steps.length === 0 && (
            <Text>
              {'  '}
              {hint.bin} is installed and signed in{agent?.reason === undefined ? '.' : `; ${agent.reason}.`}
            </Text>
          )}
          {steps.map((step, i) => (
            // Padded boxes rather than leading spaces, so a title that wraps
            // stays under its number instead of running back to the margin.
            <Box key={step.title} paddingLeft={2}>
              <Text>{i + 1}. </Text>
              <Box flexDirection="column">
                <Text>{step.title}</Text>
                {step.command !== undefined && <CommandText command={step.command} indent={5} whole={`copy it whole from ${hint.page}`} />}
              </Box>
            </Box>
          ))}
          {steps.length > 0 && (
            // An installer adds its folder to the PATH of new terminals at
            // most, not to this one, so a re-check from an app started before
            // the install can still miss it. Claude Code's on Windows only
            // prints that the folder is missing from the PATH, which is what
            // the guide under these steps is for. Said here rather than left for the
            // person to find out from a re-check that changes nothing.
            <Box paddingLeft={2}>
              <Text>{steps.length + 1}. </Text>
              <Box>
                <Text>Press r here to check again. If it is still not found, press q to quit polyglots, open a new terminal window and start polyglots again.</Text>
              </Box>
            </Box>
          )}
          <Box paddingLeft={2}>
            <Text>The guide, with help when it is not found: {docsUrl(account.provider)}</Text>
          </Box>
          <Box paddingLeft={2}>
            <Text {...TOKENS.muted.ink}>Other ways to install, and help: {hint.page}</Text>
          </Box>
        </Box>
      )}
      {checking ? <Text {...TOKENS.muted.ink}>Checking again…</Text> : <Hint>1 2 3 say which account · r check again · q quit</Hint>}
    </Box>
  )
}
