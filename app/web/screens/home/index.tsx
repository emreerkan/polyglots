import House from 'lucide-react/icons/house'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Empty until the "Home, the runs list and notifications" workstream fills it.

export default function HomeScreen() {
  return <EmptyState icon={House} title={strings.title} isPage>{strings.soon}</EmptyState>
}
