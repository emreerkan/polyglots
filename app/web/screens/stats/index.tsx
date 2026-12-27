import ChartNoAxesColumn from 'lucide-react/icons/chart-no-axes-column'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Empty until the "Statistics and Glossary in the shared design" workstream fills it.

export default function StatsScreen() {
  return <EmptyState icon={ChartNoAxesColumn} title={strings.title} isPage>{strings.soon}</EmptyState>
}
