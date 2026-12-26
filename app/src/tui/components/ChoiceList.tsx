import { Box, Text } from 'ink'
import { TOKENS } from '../../ui/tokens.js'
import { useGlyphs } from '../theme.js'

/** Rows to choose from, each with a line under it, the cursor on one. */
export function ChoiceList<T extends { id: string; label: string; cost: string }>({ options, at }: { options: readonly T[]; at: number }) {
  const glyphs = useGlyphs()
  return (
    <Box flexDirection="column">
      {options.map((o, i) => (
        <Box key={o.id} flexDirection="column">
          <Text>
            <Text {...TOKENS.accent.ink}>{i === at ? glyphs.next : ' '}</Text> <Text bold={i === at}>{o.label}</Text>
          </Text>
          <Text {...TOKENS.muted.ink}>
            {'    '}
            {o.cost}
          </Text>
        </Box>
      ))}
    </Box>
  )
}
