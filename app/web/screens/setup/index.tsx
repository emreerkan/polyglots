import Sparkles from 'lucide-react/icons/sparkles'
import { EmptyState } from '../../ui/index.js'
import { strings } from './strings.js'

// Empty until the "Setup" workstream fills it.

export default function SetupScreen() {
  return <EmptyState icon={Sparkles} title={strings.title} isPage>{strings.soon}</EmptyState>
}
