import { useEffect, useRef, useState } from 'react'
import { Box, Text } from 'ink'
import type { ConnectResult, ConnectStage } from '../../agent/connect.js'
import type { AgentStatus } from '../../agent/discover.js'
import { installHint } from '../../agent/install-hints.js'
import { docsUrl } from '../../docs-links.js'
import { TOKENS } from '../../ui/tokens.js'
import { errorMessage, useCommands } from '../commands.js'
import { useKeys } from '../hooks/useKeys.js'
import { useGlyphs } from '../theme.js'
import { Hint } from './Hint.js'

// An agent being made ready: what is done, what is going on now, and on a
// failure what to do next, in words for someone who has never installed a
// command. The work is connectAgent's (src/agent/connect.ts).
//
// One question at most, before a download. Connecting antigravity asks none:
// the list says what enter will do before it is pressed, only the rules
// polyglots needs are added, and the file is kept as it was beside it.

export const CONNECT_NOTE = 'polyglots will connect to Antigravity. Your other settings stay the same.'

const STAGES: readonly ConnectStage[] = ['install', 'sign-in', 'connect']

type Failure = Extract<ConnectResult, { state: 'failed' }>
type Phase = { kind: 'ask' } | { kind: 'running'; stage: ConnectStage; url?: string } | { kind: 'failed'; failure: Failure }

export interface AgentConnectProps {
  agent: AgentStatus
  onReady: () => void
  // Back to the list, from the question, a cancel or a failure.
  onLeave: () => void
  onQuit?: () => void
}

export function AgentConnect({ agent, onReady, onLeave, onQuit }: AgentConnectProps) {
  const commands = useCommands()
  const glyphs = useGlyphs()
  const { provider } = agent
  const hint = installHint(provider, process.platform)
  const name = hint.product.replace(/^the /, '').replace(/ CLI$/, '')
  const asks = agent.path === undefined && agent.binSource === 'default'
  const [phase, setPhase] = useState<Phase>(asks ? { kind: 'ask' } : { kind: 'running', stage: 'install' })
  const [at, setAt] = useState(0)
  const [copied, setCopied] = useState<boolean>()
  const [guide, setGuide] = useState<'opened' | 'failed'>()
  // The attempt going on. An answer from any other one, cancelled or
  // replaced, is dropped.
  const attempt = useRef<AbortController>(undefined)

  const start = () => {
    const mine = new AbortController()
    attempt.current = mine
    setPhase({ kind: 'running', stage: 'install' })
    setCopied(undefined)
    setGuide(undefined)
    const settle = (result: ConnectResult) => {
      if (attempt.current !== mine || mine.signal.aborted) return
      if (result.state === 'ready') onReady()
      else if (result.state === 'cancelled') onLeave()
      else {
        setAt(0)
        setPhase({ kind: 'failed', failure: result })
      }
    }
    commands
      .connectAgent(provider, {
        signal: mine.signal,
        onUpdate: (update) => {
          if (attempt.current === mine && !mine.signal.aborted) setPhase({ kind: 'running', ...update })
        },
      })
      .then(settle, (err: unknown) => settle({ state: 'failed', stage: 'install', detail: errorMessage(err) }))
  }
  useEffect(() => {
    if (!asks) start()
    // Leaving the screen ends an installer or a sign-in still going.
    return () => attempt.current?.abort()
  }, [])

  const options =
    phase.kind !== 'failed'
      ? []
      : [
          { label: 'Try again', run: start },
          {
            label: 'Open the guide in your browser',
            run: () => void commands.openInBrowser(docsUrl(provider)).then((ok) => setGuide(ok ? 'opened' : 'failed')),
          },
          { label: 'Choose another AI', run: onLeave },
          ...(phase.failure.stage === 'install' && onQuit !== undefined ? [{ label: 'Quit polyglots', run: onQuit }] : []),
        ]
  const url = phase.kind === 'running' ? phase.url : undefined
  useKeys({
    agentConnect: {
      move: phase.kind === 'failed' ? (_input, key) => setAt((a) => Math.min(options.length - 1, Math.max(0, a + (key.upArrow ? -1 : 1)))) : undefined,
      choose: phase.kind === 'ask' ? start : phase.kind === 'failed' ? () => options[at]?.run() : undefined,
      copy: url === undefined ? undefined : () => setCopied(commands.copyText(url)),
      leave: () => {
        attempt.current?.abort()
        onLeave()
      },
    },
  })

  if (phase.kind === 'ask') {
    return (
      <Box flexDirection="column">
        <Text bold>
          Install {name} from {hint.vendor}?
        </Text>
        <Text> </Text>
        <Text>
          polyglots downloads it from {hint.vendor}, then your browser opens so you can sign in.
          {provider === 'antigravity' ? ` Then ${CONNECT_NOTE}` : ''}
        </Text>
        <Text> </Text>
        <Hint>enter install · esc choose another AI</Hint>
      </Box>
    )
  }

  if (phase.kind === 'failed') {
    const { failure } = phase
    return (
      <Box flexDirection="column">
        <Text {...TOKENS.warn.ink}>polyglots could not finish the setup.</Text>
        <Text>{whatHappened(failure, name)}</Text>
        {failure.stage === 'install' && failure.detail !== undefined && <Text {...TOKENS.muted.ink}>The reason given: {failure.detail}</Text>}
        {failure.stage === 'connect' && <Text {...TOKENS.muted.ink}>For someone who can help you: polyglots doctor shows the details.</Text>}
        <Text> </Text>
        {options.map((o, i) => (
          <Text key={o.label}>
            <Text {...TOKENS.accent.ink}>{i === at ? glyphs.next : ' '}</Text> <Text bold={i === at}>{o.label}</Text>
          </Text>
        ))}
        {guide === 'opened' && <Text {...TOKENS.success.ink}>The guide is open in your browser.</Text>}
        {guide === 'failed' && <Text>Could not open a browser. The guide is at {docsUrl(provider)}</Text>}
      </Box>
    )
  }

  const now = STAGES.indexOf(phase.stage)
  const labels: Record<ConnectStage, [waiting: string, doing: string, done: string]> = {
    install: ['Install', agent.path === undefined ? 'Installing. This can take a few minutes.' : 'Checking', 'Installed'],
    'sign-in': ['Sign in', 'Sign in: continue in your browser', 'Signed in'],
    connect: ['Connect to polyglots', 'Connecting to polyglots', 'Connected'],
  }
  return (
    <Box flexDirection="column">
      <Text bold>Setting up {name}</Text>
      <Text> </Text>
      {STAGES.filter((s) => s !== 'connect' || provider === 'antigravity').map((s, i) => (
        <Text key={s} {...(i > now ? TOKENS.muted.ink : {})}>
          <Text {...(i < now ? TOKENS.success.ink : TOKENS.accent.ink)}>{i < now ? glyphs.ok : i === now ? glyphs.next : ' '}</Text>{' '}
          {labels[s][i < now ? 2 : i === now ? 1 : 0]}
        </Text>
      ))}
      <Text> </Text>
      {copied === true && <Text {...TOKENS.success.ink}>Link copied. Paste it into your browser.</Text>}
      {copied === false && url !== undefined && <Text>Could not copy the link. It is: {url}</Text>}
      <Hint>{url === undefined ? 'esc stop' : 'Browser did not open? · c copy the sign-in link · esc stop'}</Hint>
    </Box>
  )
}

function whatHappened(failure: Failure, name: string): string {
  if (failure.notFound) return `${name} was installed, but polyglots cannot find it yet. Quit, then start polyglots again in a new terminal window.`
  if (failure.stage === 'install') return `${name} is not ready. Check your internet connection, then try again.`
  if (failure.stage === 'sign-in') return 'The sign-in did not finish.'
  return `${name} is installed, but polyglots could not connect to it.`
}
