import CircleCheck from 'lucide-react/icons/circle-check'
import FileText from 'lucide-react/icons/file-text'
import LoaderCircle from 'lucide-react/icons/loader-circle'
import TriangleAlert from 'lucide-react/icons/triangle-alert'
import { useEffect } from 'react'
import { Icon } from './Icon.js'
import { announce } from './LiveRegion.js'
import { toneClass } from './tone.js'
import './FileRow.css'

export interface FileRowProps {
  name: string
  /** What is known of it: "1,359 strings". */
  detail?: string | undefined
  /** How it stands, in a word or two: "Ready". Left out while nothing is known. */
  state?: string | undefined
  /** It cannot be used as it is. The state says so. */
  isWarning?: boolean
  /** That is being found out: "Checking…". */
  isWorking?: boolean
  /** Why, in a line of its own. It can quote the file, and is shown as text. */
  reason?: string | undefined
  /** The person has just brought it, so a screen reader reads out how it stands. */
  isAnnounced?: boolean
}

/**
 * The one file that is about to be worked on. That its name stands in a field
 * says that it was typed, and not that it is here and in order. For several
 * files, or what a run wrote, use Table.
 */
export function FileRow({ name, detail, state, isWarning = false, isWorking = false, reason, isAnnounced = false }: FileRowProps) {
  const words = isAnnounced && !isWorking && state !== undefined ? [name, detail, state, reason].filter((part) => part !== undefined).join(', ') : undefined
  useEffect(() => {
    if (words !== undefined) announce(words)
  }, [words])
  return (
    <div className="ui-file">
      <Icon of={FileText} />
      <span className="ui-file-text">
        <bdi dir="auto" className="ui-file-name">{name}</bdi>
        {detail !== undefined && <span className="ui-file-detail">{detail}</span>}
      </span>
      {state !== undefined && (
        <span className={`ui-file-state ${toneClass(isWorking ? 'accent' : isWarning ? 'warn' : 'success')}${isWorking ? ' ui-file-working' : ''}`}>
          <Icon of={isWorking ? LoaderCircle : isWarning ? TriangleAlert : CircleCheck} />{state}
        </span>
      )}
      {reason !== undefined && <bdi dir="auto" className="ui-file-reason">{reason}</bdi>}
    </div>
  )
}
