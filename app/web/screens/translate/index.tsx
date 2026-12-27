import Languages from 'lucide-react/icons/languages'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Fetch, and Translate.

export default function TranslateScreen() {
  return <EmptyState icon={Languages} title={strings.title} isPage>{strings.soon}</EmptyState>
}
