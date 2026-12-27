import Book from 'lucide-react/icons/book'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

export default function GlossaryScreen() {
  return <EmptyState icon={Book} title={strings.title} isPage>{strings.soon}</EmptyState>
}
