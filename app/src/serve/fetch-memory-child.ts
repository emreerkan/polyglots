import { text } from 'node:stream/consumers'
import { runTmFetch, type TmFetchPlan } from '../commands/tm-fetch.js'
import { dataClient } from '../data/download.js'
import type { FetchAnswer } from './fetch-memory.js'

// Downloads and imports a published memory, as a process of its own:
// fetch-memory.ts starts it, with the plan on its input, and says why. Each
// piece it writes is one transaction, so ending it leaves whole ones only.

const say = (line: object): void => void process.stdout.write(`${JSON.stringify(line)}\n`)

const plan = JSON.parse(await text(process.stdin)) as TmFetchPlan
const answer = await runTmFetch(plan, dataClient, { onProgress: (progress) => say({ progress }) }).then(
  (result): FetchAnswer => ({ result }),
  (err: unknown): FetchAnswer => {
    const { message, code } = err as NodeJS.ErrnoException
    return { message: message ?? String(err), ...(typeof code === 'string' ? { code } : {}) }
  },
)
say(answer)
