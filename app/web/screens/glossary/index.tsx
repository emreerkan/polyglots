import Book from 'lucide-react/icons/book'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Statistics and Glossary in the shared design.
// The document goes into web/embed/glossary/, and this screen shows it with
// <Embedded name="glossary" title={strings.title} />. Its data comes from routes in
// src/serve/api/glossary.ts, under the session. Neither needs a change of the server,
// the router or the policy, and web/embed/sample/ is one to copy.

export default function GlossaryScreen() {
  return <EmptyState icon={Book} title={strings.title} isPage>{strings.soon}</EmptyState>
}
