import { Box, Text } from 'ink'
import { TOKENS } from '../../ui/tokens.js'
import { WORDMARK } from '../../ui/wordmark.js'
import { FULL_VERSION } from '../../version.js'
import { ASCII_GLYPHS } from '../../ui/glyphs.js'
import type { KeyHelp } from '../keys.js'
import { STEP_LABELS, type SetupStatus } from '../setup.js'
import { SETUP_STEPS, type SetupStep } from '../state.js'
import { useGlyphs } from '../theme.js'
import { localeDisplayName } from '../../wporg/locales.js'

// The frame's top and bottom: wordmark and status above, keys and the run
// indicator below. Kept apart from the screens so every screen gets them
// without drawing them itself.

// A key as the frame names it: the footer's key column and the header's (l)
// and (p) hints draw it through this one component, so a key reads as a key
// wherever it is printed. Only the key takes the colour; the parentheses round
// a header hint stay muted, as the footer's text beside a key is.
export function KeyName({ children }: { children: string }) {
  return <Text {...TOKENS.accent.ink}>{children}</Text>
}

// A key hint in the header: muted parentheses round the key. The key is a
// sibling of the parentheses, never inside them, and a KeyHint is never put
// inside a muted Text either: Ink applies a parent's dim to everything nested
// in it, so a key there came out dim cyan, fainter than the footer's.
function KeyHint({ k }: { k: string }) {
  return (
    <Text>
      <Text {...TOKENS.muted.ink}>(</Text>
      <KeyName>{k}</KeyName>
      <Text {...TOKENS.muted.ink}>)</Text>
    </Text>
  )
}

export interface HeaderProps {
  wordmark: boolean
  // The locale every run is for. Absent means none is configured, which the
  // header says outright rather than leaving the slot empty.
  locale?: string
  provider: string
  // Show the (p) hint after the provider: true only where p works (home).
  providerKey?: boolean
  model?: string
  // What the provider check adds: the model's quota, or, signed out, what to
  // do about it in place of the model.
  providerNote?: { text: string; replacesModel?: true; warn?: true }
  status: SetupStatus
  // The step the setup status has focus on, when home has moved focus there.
  focusedStep?: SetupStep
  statsUrl?: string
  statsError?: string
  // A newer version on npm, when the update check found one.
  update?: string
}

function StepMark({ step, status, focused }: { step: SetupStep; status: SetupStatus; focused: boolean }) {
  const glyphs = useGlyphs()
  const state = status.steps[step]
  const mark = state === 'done' ? glyphs.ok : state === 'missing' ? glyphs.fail : '?'
  const token = state === 'done' ? TOKENS.success : state === 'missing' ? TOKENS.warn : TOKENS.muted
  return (
    <Text>
      {focused ? <Text {...TOKENS.accent.ink}>{glyphs.next} </Text> : ' '}
      <Text {...token.ink}>{mark}</Text> <Text bold={focused}>{STEP_LABELS[step]}</Text>
    </Text>
  )
}

// The locale part: id, name and the key that changes it. An unknown locale's
// name is its id, which is not printed twice. Row 1 of the wide header, and
// the front of the right side of the narrow one.
function LocaleLabel({ locale }: { locale?: string | undefined }) {
  if (locale === undefined) {
    return (
      <Text>
        <Text {...TOKENS.muted.ink}>locale</Text> <Text {...TOKENS.warn.ink}>none</Text> <KeyHint k="l" />
      </Text>
    )
  }
  const name = localeDisplayName(locale)
  return (
    <Text>
      <Text {...TOKENS.muted.ink}>locale</Text> {locale}
      {name === locale ? '' : <Text {...TOKENS.muted.ink}> · {name}</Text>} <KeyHint k="l" />
    </Text>
  )
}

// The provider part, with the model and note trailing: truncate-end cuts from
// the right, so in the narrow layout, where the locale label precedes this,
// the model and quota go before the locale does.
function ProviderParts({
  provider,
  providerKey,
  model,
  note,
}: {
  provider: string
  providerKey?: boolean | undefined
  model?: string | undefined
  note?: HeaderProps['providerNote']
}) {
  const shownModel = note?.replacesModel ? undefined : model
  return (
    <>
      <Text {...TOKENS.muted.ink}>review</Text> {provider}
      {providerKey ? (
        <Text>
          {' '}
          <KeyHint k="p" />
        </Text>
      ) : null}
      {shownModel ? <Text {...TOKENS.muted.ink}> · {shownModel}</Text> : null}
      {note ? (
        <Text {...TOKENS.muted.ink}>
          {' · '}
          <Text {...(note.warn ? TOKENS.warn.ink : TOKENS.muted.ink)}>{note.text}</Text>
        </Text>
      ) : null}
    </>
  )
}

function ProviderLine(props: Parameters<typeof ProviderParts>[0]) {
  return (
    <Text wrap="truncate-end">
      <ProviderParts {...props} />
    </Text>
  )
}

// Narrow row 1, right side: locale first so truncate-end drops the model and
// quota before it.
function NarrowLocaleProviderLine({ locale, ...rest }: Parameters<typeof ProviderParts>[0] & { locale?: string | undefined }) {
  return (
    <Text wrap="truncate-end">
      <LocaleLabel locale={locale} />
      <Text {...TOKENS.muted.ink}> · </Text>
      <ProviderParts {...rest} />
    </Text>
  )
}

function SetupLine({ status, focusedStep }: { status: SetupStatus; focusedStep?: SetupStep | undefined }) {
  return (
    <Text wrap="truncate-end">
      <Text {...TOKENS.muted.ink}>setup</Text>{' '}
      <Text {...(status.done === status.total ? TOKENS.success.ink : TOKENS.warn.ink)}>
        {status.done}/{status.total}
      </Text>
      {SETUP_STEPS.map((step) => (
        <StepMark key={step} step={step} status={status} focused={focusedStep === step} />
      ))}
    </Text>
  )
}

// An OSC 8 hyperlink: terminals that support it make the text clickable, and
// the rest print the text alone. The whole address is the target because the
// server's token is in its path; the label is only host and port.
const link = (url: string, text: string) => `\u001b]8;;${url}\u0007${text}\u001b]8;;\u0007`

function StatsLine({ url, error }: { url?: string | undefined; error?: string | undefined }) {
  const glyphs = useGlyphs()
  if (!url && !error) return null
  // An error can come while the server is still up, from one bad request, so
  // the two are shown side by side rather than one in place of the other.
  return (
    <Text wrap="truncate-end">
      {url ? (
        <Text>
          <Text {...TOKENS.success.ink}>{glyphs.bullet}</Text> <Text {...TOKENS.muted.ink}>stats</Text>{' '}
          {link(url, url.replace(/^https?:\/\//, '').replace(/\/.*$/, ''))}
        </Text>
      ) : null}
      {url && error ? '  ' : ''}
      {error ? (
        <Text>
          <Text {...TOKENS.warn.ink}>{glyphs.warn}</Text> <Text {...TOKENS.muted.ink}>stats: {error}</Text>
        </Text>
      ) : null}
    </Text>
  )
}

function Version({ update }: { update?: string | undefined }) {
  const glyphs = useGlyphs()
  return (
    <Text>
      <Text {...TOKENS.heading.ink}>polyglots</Text> <Text {...TOKENS.muted.ink}>{FULL_VERSION}</Text>
      {update ? (
        <Text {...TOKENS.warn.ink}>
          {' '}
          {glyphs.warn} {update} available
        </Text>
      ) : null}
    </Text>
  )
}

// Wide row 1: the locale, then the version and the update notice. The row
// must stay one line, because App reserves a fixed four rows for the header
// and a wrapped row would push the body down at the 24-row minimum. Only the
// language name may give way (a long one such as "Portuguese (Portugal,
// AO90)" plus an update notice does not fit beside the wordmark at 80
// columns): the id is what a run acts on and the update notice is the one
// part meant to be noticed, so both stay whole. The name sits in a shrinkable
// box that truncates; if even an empty name leaves no room, it goes to zero
// width and the row stays on one line.
function LocaleLine({ locale, update }: { locale?: string | undefined; update?: string | undefined }) {
  const name = locale === undefined ? locale : localeDisplayName(locale)
  const showName = locale !== undefined && name !== locale
  return (
    <Box>
      <Box flexShrink={0}>
        <Text>
          <Text {...TOKENS.muted.ink}>locale</Text> {locale === undefined ? <Text {...TOKENS.warn.ink}>none</Text> : locale}
        </Text>
      </Box>
      {showName ? (
        <Box flexShrink={1}>
          <Text wrap="truncate-end" {...TOKENS.muted.ink}>
            {' · '}
            {name}
          </Text>
        </Box>
      ) : null}
      <Box flexShrink={0}>
        <Text>
          {' '}
          <KeyHint k="l" />
          <Text {...TOKENS.muted.ink}>{' · '}</Text>
          <Version update={update} />
        </Text>
      </Box>
    </Box>
  )
}

export function Header({ wordmark, locale, provider, providerKey, model, providerNote, status, focusedStep, statsUrl, statsError, update }: HeaderProps) {
  const glyphs = useGlyphs()
  // Narrow terminals stack the status under the name: side by side, the
  // setup line alone is wider than the space beside the wordmark.
  if (!wordmark || glyphs === ASCII_GLYPHS) {
    return (
      <Box flexDirection="column" width="100%" flexShrink={0}>
        <Box justifyContent="space-between">
          <Box flexShrink={0} marginRight={1}>
            <Version update={update} />
          </Box>
          <NarrowLocaleProviderLine locale={locale} provider={provider} providerKey={providerKey} model={model} note={providerNote} />
        </Box>
        <Box justifyContent="space-between">
          <SetupLine status={status} focusedStep={focusedStep} />
          <StatsLine url={statsUrl} error={statsError} />
        </Box>
      </Box>
    )
  }
  return (
    <Box justifyContent="space-between" width="100%" flexShrink={0}>
      <Box flexDirection="column" flexShrink={0}>
        {WORDMARK.map((line, i) => (
          <Text key={i} {...TOKENS.accent.ink}>
            {line}
          </Text>
        ))}
      </Box>
      <Box flexDirection="column" alignItems="flex-end">
        <LocaleLine locale={locale} update={update} />
        <ProviderLine provider={provider} providerKey={providerKey} model={model} note={providerNote} />
        <SetupLine status={status} focusedStep={focusedStep} />
        <StatsLine url={statsUrl} error={statsError} />
      </Box>
    </Box>
  )
}

export interface FooterProps {
  keys: KeyHelp[]
  busy: boolean
}

export function Footer({ keys, busy }: FooterProps) {
  const glyphs = useGlyphs()
  return (
    <Box width="100%" justifyContent="space-between" flexShrink={0}>
      <Text wrap="truncate-end">
        {keys.map((k, i) => (
          <Text key={i}>
            {i > 0 ? '  ' : ''}
            <KeyName>{k.keys}</KeyName> <Text {...TOKENS.muted.ink}>{k.does}</Text>
          </Text>
        ))}
      </Text>
      <Box flexShrink={0}>
        {busy ? (
          <Text>
            {' '}
            <Text {...TOKENS.warn.ink}>{glyphs.bullet}</Text> running
          </Text>
        ) : null}
      </Box>
    </Box>
  )
}
