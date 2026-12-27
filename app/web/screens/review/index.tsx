import CircleCheck from 'lucide-react/icons/circle-check'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

export default function ReviewScreen() {
  return <EmptyState icon={CircleCheck} title={strings.title} isPage>{strings.soon}</EmptyState>
}
