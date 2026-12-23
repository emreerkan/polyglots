import { Box, Text, useWindowSize } from 'ink'
import { TOKENS } from '../../ui/tokens.js'
import { MAX_FRAME_COLUMNS } from '../size.js'

// A command for the person to copy, kept on one line. Ink breaks a Text that
// is wider than its box with real newlines, and indents what follows, so a
// Windows agy command, about 170 characters and wider than the frame ever
// gets, came off the screen with a newline inside "C:\Program Files\...".
// Pasted into PowerShell, that ran half a command or registered a path agy
// can never start. Wrapped, a command is worse than shortened: a shortened
// one is visibly incomplete, and the note says where the whole of it is,
// printed by something that writes plain lines and leaves the wrapping to
// the terminal.
//
// The note is decided from the window rather than measured from the box,
// which Ink does not offer during render. The margin covers the frame's own
// padding; erring wide only shows the note a little early.

const FRAME_PADDING = 4

export interface CommandTextProps {
  command: string
  // Columns to the left of the command inside the frame: its indent, and
  // whatever the boxes around it already take.
  indent: number
  // Where the whole command can be copied from, finishing "copy it whole from"
  // or a sentence of its own: shown only when the command does not fit.
  whole: string
}

export function CommandText({ command, indent, whole }: CommandTextProps) {
  const { columns } = useWindowSize()
  const room = Math.min(columns, MAX_FRAME_COLUMNS) - FRAME_PADDING - indent
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end" {...TOKENS.accent.ink}>
        {command}
      </Text>
      {command.length > room && <Text {...TOKENS.muted.ink}>Shortened to fit the screen: {whole}</Text>}
    </Box>
  )
}
