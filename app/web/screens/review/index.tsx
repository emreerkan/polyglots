import { useRouter } from '../../app/router.js'
import { ChooseFile } from './ChooseFile.js'
import { Run } from './Run.js'

/** /review chooses a file, and /review/<id> is one review, whatever has become of it. */
export default function ReviewScreen() {
  const [, id] = useRouter().segments
  return id === undefined ? <ChooseFile /> : <Run key={id} id={id} />
}
