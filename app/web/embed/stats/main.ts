import { boot } from '../../../src/stats/page/client.js'
import type { Range, StatsPayload } from '../../../src/stats/page/model.js'
import { RULES, SERIES_COLOURS } from '../../../src/stats/page/styles.js'
import type { ApiError } from '../../lib/api.js'
import { startEmbedded } from '../../lib/embed.js'
import '../../ui/tokens.css'
import '../../ui/base.css'
import './stats.css'

// The statistics, which `polyglots stats` shows as a page of its own, as a part
// of the web interface. What they draw and how they behave is in
// src/stats/page/; here is where the numbers come from, and the colours.

const { api } = startEmbedded()

// Before the sheet of this document, which has the last word.
const sheet = document.createElement('style')
sheet.textContent = SERIES_COLOURS + RULES
document.head.prepend(sheet)

const ask = (range: Range): Promise<StatsPayload> => api.get<StatsPayload>('/api/stats', { query: { range } })

async function start(): Promise<void> {
  const root = document.getElementById('root')!
  try {
    const payload = await ask('all')
    boot(document, window, {
      part: {
        payload,
        load: (range) => ask(range).catch((err: ApiError) => (err.status === 503 ? 'busy' : undefined)),
      },
    })
  } catch (err) {
    const why = document.createElement('p')
    why.setAttribute('role', 'alert')
    why.textContent = (err as Error).message
    const again = document.createElement('button')
    again.type = 'button'
    again.textContent = 'Try again'
    again.addEventListener('click', () => void start())
    root.replaceChildren(why, again)
  }
}

void start()
