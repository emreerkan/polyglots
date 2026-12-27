import ArrowDownToLine from 'lucide-react/icons/arrow-down-to-line'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Fetch, and Translate.

export default function FetchScreen() {
  return <EmptyState icon={ArrowDownToLine} title={strings.title} isPage>{strings.soon}</EmptyState>
}
