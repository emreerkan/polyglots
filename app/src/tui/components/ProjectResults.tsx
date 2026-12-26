import { Box, Text } from 'ink'
import type { SearchSource } from '../../commands/project-search.js'
import { displayWidth, padTo, truncate } from '../../ui/layout.js'
import { TOKENS } from '../../ui/tokens.js'
import type { FoundProject } from '../../wporg/directory-search.js'
import { isPathType, type ProjectType } from '../../wporg/projects.js'
import { frameSize, useSize } from '../size.js'
import { useGlyphs } from '../theme.js'

const KIND: Record<ProjectType, string> = { 'wp-plugins': 'plugin', 'wp-themes': 'theme', wp: 'core', meta: 'meta', apps: 'app' }
const KIND_WIDTH = 6
const NAME_MAX = 44
const NAME_MIN = 12
// Below this a name says too little, and the installs beside it are dropped.
const NAME_WITH_INSTALLS = 26

const SOURCE: Record<SearchSource, string> = {
  listed: 'The core and meta list',
  plugins: 'Plugin search',
  themes: 'Theme search',
}

const installsOf = (p: FoundProject) => (p.installs ? `${p.installs.toLocaleString('en-US')}+ installs` : '')

/**
 * What a search found, and the text itself as the last row.
 *
 * `at` is the row the cursor is on, or undefined for the rows of an earlier
 * search, kept in sight while the next one runs: they are dimmed and have no
 * cursor, because enter does not take one of them.
 */
export function ProjectResults({
  rows,
  typed,
  at,
  onList,
  failed,
}: {
  rows: readonly FoundProject[]
  typed: string
  at: number | undefined
  onList: boolean
  failed: readonly SearchSource[]
}) {
  const glyphs = useGlyphs()
  const { columns } = frameSize(useSize())
  // The slug is what gets added, and tells two plugins of one name apart, so
  // the name gives way first and the installs go before the slug is cut.
  const id = (p: FoundProject) => (isPathType(p.type) ? p.path : p.slug)
  const idWidth = Math.max(0, ...rows.map((p) => displayWidth(id(p))))
  const left = columns - 4 - KIND_WIDTH - idWidth - 4
  const installs = Math.max(0, ...rows.map((p) => installsOf(p).length))
  const longest = Math.max(0, ...rows.map((p) => displayWidth(p.name)))
  const withInstalls = left - installs - 2 >= Math.min(NAME_WITH_INSTALLS, longest)
  const nameWidth = Math.max(
    NAME_MIN,
    Math.min(NAME_MAX, withInstalls ? left - installs - 2 : left, longest),
  )
  const cursor = (i: number) => <Text {...TOKENS.accent.ink}>{i === at ? glyphs.next : ' '}</Text>
  const old = at === undefined
  return (
    <Box flexDirection="column" marginTop={1}>
      {onList && !old && <Text {...TOKENS.warn.ink}>  Already on the list.</Text>}
      {rows.map((p, i) => (
        <Text key={p.path} wrap="truncate-end" dimColor={old}>
          {'  '}
          {cursor(i)} <Text bold={i === at}>{padTo(truncate(p.name, nameWidth), nameWidth)}</Text>
          {'  '}
          {KIND[p.type].padEnd(KIND_WIDTH)}
          {'  '}
          {padTo(id(p), idWidth)}
          {withInstalls ? `  ${installsOf(p).padStart(installs)}` : ''}
        </Text>
      ))}
      {!old && rows.length === 0 && !onList && failed.length === 0 && <Text {...TOKENS.muted.ink}>    No project has this name.</Text>}
      {!old && (
        <Text wrap="truncate-end">
          {'  '}
          {cursor(rows.length)} <Text bold={at === rows.length}>Add "{typed}" as typed</Text>
        </Text>
      )}
      {!old && failed.map((source) => (
        <Text key={source} {...TOKENS.warn.ink}>
          {'  '}
          {SOURCE[source]} did not answer.
        </Text>
      ))}
    </Box>
  )
}
