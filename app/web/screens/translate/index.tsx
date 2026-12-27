import { useRouter } from '../../app/router.js'
import { ChooseFile } from './ChooseFile.js'
import { Run } from './Run.js'

// Owner: Fetch, and Translate.

/** /translate chooses a file, and /translate/<id> is one translation, whatever has become of it. */
export default function TranslateScreen() {
  const [, id] = useRouter().segments
  return id === undefined ? <ChooseFile /> : <Run key={id} id={id} />
}
