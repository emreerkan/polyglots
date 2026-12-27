import type { SystemInfo } from '../../../src/serve/api-types.js'
import { startEmbedded } from '../../lib/embed.js'
import '../../ui/tokens.css'
import '../../ui/base.css'
import './sample.css'

// The smallest document that uses all that a frame has from the page: its
// colours, its token, its keys, and a height that changes. The gallery shows
// it at /_ui, and it is what proves the build of web/embed/. Copy it for a new
// one; its words are in the document, since nobody will translate them.

const { api } = startEmbedded()

document.querySelector('button')!.addEventListener('click', () => {
  const line = document.createElement('p')
  line.textContent = 'One more line, and the frame is higher.'
  document.body.append(line)
})

const version = document.getElementById('version')!
api.get<SystemInfo>('/api/system/info').then(
  (info) => (version.textContent = `The server is polyglots ${info.version}.`),
  (error: Error) => (version.textContent = error.message),
)
