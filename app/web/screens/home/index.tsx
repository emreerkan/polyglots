import House from 'lucide-react/icons/house'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Home, the runs list and notifications.

export default function HomeScreen() {
  return <EmptyState icon={House} title={strings.title} isPage>{strings.soon}</EmptyState>
}
