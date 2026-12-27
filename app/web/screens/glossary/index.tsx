import Book from 'lucide-react/icons/book'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Empty until the "Statistics and Glossary in the shared design" workstream fills it.

export default function GlossaryScreen() {
  return <EmptyState icon={Book} title={strings.title} isPage>{strings.soon}</EmptyState>
}
