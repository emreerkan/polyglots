import type { JobKind } from '../../api-types.js'
import type { Services } from '../../services.js'
import { fetch } from './fetch.js'
import { review } from './review.js'
import { translate } from './translate.js'

export interface RunPlan {
  // For the command line, and so never a word the page sent: a path the
  // server has for an id, or a flag from a closed set. Paths are absolute, so
  // none of them reads as a flag, and there is no bare `--`, which would turn
  // the flags the job manager adds into file names.
  args: string[]
  // The files the run works on, by the paths that are in args. No other run
  // gets one of them until this one has ended.
  files: string[]
  // The files it will write beside them, by their paths. No other run reads or
  // writes one of them meanwhile. Empty for one that writes into its own files,
  // or that learns only on the way what it writes, as a fetch does.
  writes: string[]
  // What the page calls the run.
  title: string
}

/** Turns the body of a request into a run, or throws an ApiError. */
export type RunKind = (body: Record<string, unknown>, services: Services) => RunPlan

export const runKinds: Record<JobKind, RunKind> = { review, translate, fetch }
