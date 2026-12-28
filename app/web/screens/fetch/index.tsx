import { useRouter } from '../../app/router.js'
import { ChooseProjects } from './ChooseProjects.js'
import { Run } from './Run.js'

// Owner: Fetch, and Translate.

/** /fetch chooses projects, and /fetch/<id> is one fetch, whatever has become of it. */
export default function FetchScreen() {
  const [, id] = useRouter().segments
  return id === undefined ? <ChooseProjects /> : <Run key={id} id={id} />
}
