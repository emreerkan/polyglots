import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Empty until the "Settings and About" workstream fills it.

export default function SettingsScreen() {
  return <EmptyState icon={SlidersHorizontal} title={strings.title} isPage>{strings.soon}</EmptyState>
}
