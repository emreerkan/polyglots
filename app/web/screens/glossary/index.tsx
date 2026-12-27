import Book from 'lucide-react/icons/book'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Statistics and Glossary in the shared design.
// The document goes into web/embed/glossary/, and this screen shows it with
// <Embedded name="glossary" title={strings.title} isFilling />. Its data comes from routes in
// src/serve/api/glossary.ts, under the session. The server, the router and the
// policy need no change for it. Its styles measure by the window, so it wants
// the frame with `isFilling`: CLAUDE.md, "A document in a frame", has the rest.
// web/embed/sample/ is one to copy.

export default function GlossaryScreen() {
  return <EmptyState icon={Book} title={strings.title} isPage>{strings.soon}</EmptyState>
}
