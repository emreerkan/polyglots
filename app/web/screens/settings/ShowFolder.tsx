import FolderOpen from 'lucide-react/icons/folder-open'
import type { RevealAnswer, RevealRequest } from '../../../src/serve/api-types.js'
import { api } from '../../lib/api.js'
import { useAction } from '../../lib/use-action.js'
import { Button, Callout, useToast } from '../../ui/index.js'
import { strings } from './strings.js'

/** Opens one of polyglots' own folders on the desktop. */
export function useShowFolder(folder: RevealRequest['folder'], label: string) {
  const toast = useToast()
  const show = useAction(async () => {
    if (!(await api.post<RevealAnswer>('/api/settings/reveal', { folder })).opened) toast(strings.notRevealed, { tone: 'warn' })
  })
  return {
    button: <Button icon={FolderOpen} isPending={show.isPending} onPress={() => void show.run()}>{label}</Button>,
    problem: show.problem !== undefined && <Callout tone="danger" isAnnounced>{show.problem}</Callout>,
  }
}
