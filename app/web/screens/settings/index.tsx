import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

export default function SettingsScreen() {
  return <EmptyState icon={SlidersHorizontal} title={strings.title} isPage>{strings.soon}</EmptyState>
}
