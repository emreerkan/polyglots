import ChartNoAxesColumn from 'lucide-react/icons/chart-no-axes-column'
import type { StatsStatus } from '../../../src/serve/api-types.js'
import { useApi } from '../../lib/use-api.js'
import { Button, Embedded, EmptyState, Loaded, PageHeader } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Statistics and Glossary in the shared design.
// The statistics are a document of their own, web/embed/stats/, with their
// numbers from src/serve/api/stats.ts. They are those of the locale in the
// settings, so the frame has the locale for its key: with another one it is
// made anew, and asks again.

export default function StatsScreen() {
  const status = useApi<StatsStatus>('/api/stats/status', { on: ['jobs', 'settings'] })
  const locale = status.data?.locale
  if (status.data?.hasRuns === false) {
    return (
      <EmptyState icon={ChartNoAxesColumn} title={strings.none} isPage action={<Button variant="primary" href="/review">{strings.review}</Button>}>
        {strings.noneWhat(locale?.name)}
      </EmptyState>
    )
  }
  return (
    <>
      <PageHeader title={strings.title}>{status.data && strings.runsFor(locale?.name)}</PageHeader>
      <Loaded from={status} label={strings.loading}>
        {() => <Embedded key={locale?.id ?? ''} name="stats" title={strings.title} />}
      </Loaded>
    </>
  )
}
