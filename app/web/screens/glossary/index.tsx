import Book from 'lucide-react/icons/book'
import type { GlossaryStatus } from '../../../src/serve/api-types.js'
import { useRouter } from '../../app/router.js'
import { useApi } from '../../lib/use-api.js'
import { Actions, Button, Embedded, EmptyState, Loaded, PageHeader, ProgressBar } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Statistics and Glossary in the shared design.
// The editor is a document of its own, web/embed/glossary/, which reads and
// saves by src/serve/api/glossary.ts, for the locale in the settings. So the
// frame has the locale for its key. It keeps what is not saved by itself when
// it is taken away (src/glossary/editor/page/session-host.ts), and it stays
// through everything else that is told of here: its own save is.

/** /glossary, and /glossary?write=1 for somebody who begins one with nothing in it. */
export default function GlossaryScreen() {
  const { query } = useRouter()
  const status = useApi<GlossaryStatus>('/api/glossary/status', { on: ['setup', 'settings'] })
  const { locale, hasTerms, isComing } = status.data ?? {}

  if (status.data !== undefined && locale === undefined) {
    return (
      <EmptyState icon={Book} title={strings.noLocale} isPage action={<Button variant="primary" href="/setup">{strings.chooseLocale}</Button>}>
        {strings.noLocaleWhat}
      </EmptyState>
    )
  }
  const isOpen = hasTerms === true || query.has('write')
  if (locale !== undefined && !isOpen && !isComing) {
    return (
      <EmptyState
        icon={Book}
        title={strings.none(locale.name)}
        isPage
        action={<Actions><Button variant="primary" href="/settings?tab=locale">{strings.get}</Button><Button href="/glossary?write=1">{strings.write}</Button></Actions>}
      >
        {strings.noneWhat}
      </EmptyState>
    )
  }
  return (
    <>
      <PageHeader title={strings.title}>{locale && strings.termsFor(locale.name)}</PageHeader>
      <Loaded from={status} label={strings.loading}>
        {() => (isOpen ? <Embedded key={locale!.id} name="glossary" title={strings.title} isFilling /> : <ProgressBar label={strings.coming(locale!.name)} />)}
      </Loaded>
    </>
  )
}
