import ChartNoAxesColumn from 'lucide-react/icons/chart-no-axes-column'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Owner: Statistics and Glossary in the shared design.
// The document goes into web/embed/stats/, and this screen shows it with
// <Embedded name="stats" title={strings.title} />. Its data comes from routes in
// src/serve/api/stats.ts, under the session. Neither needs a change of the server,
// the router or the policy, and web/embed/sample/ is one to copy.

export default function StatsScreen() {
  return <EmptyState icon={ChartNoAxesColumn} title={strings.title} isPage>{strings.soon}</EmptyState>
}
