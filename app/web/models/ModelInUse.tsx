import type { SystemInfo } from '../../src/serve/api-types.js'
import { isAgent } from './ModelField.js'
import { strings } from './strings.js'

/**
 * Who reviews and with which model, beside the button that starts a run: a slow
 * model makes hours of what takes minutes with another, and nobody should learn
 * that from the clock. Nothing for the reviewers without a model to choose.
 */
export function ModelInUse({ info }: { info: SystemInfo | undefined }) {
  if (info === undefined || !isAgent(info.reviewer)) return null
  return <p>{strings.reviewsWith(strings.names[info.reviewer], info.model)} {info.isSlow === true && `${strings.slow} `}<a href="/settings?tab=ai">{strings.change}</a></p>
}
