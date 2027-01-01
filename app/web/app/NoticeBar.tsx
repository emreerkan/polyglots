import X from 'lucide-react/icons/x'
import { Button, Callout } from '../ui/index.js'
import { NOTICES, type UseNotice } from './notices.js'
import { strings } from './strings.js'

/** Each source is a component of its own, so that its hooks are too. */
function Source({ use }: { use: UseNotice }) {
  const notice = use()
  if (notice === undefined) return null
  const { title, text, tone, icon, action, onDismiss } = notice
  return (
    <Callout
      isAnnounced
      {...(title === undefined ? {} : { title })}
      {...(tone === undefined ? {} : { tone })}
      {...(icon === undefined ? {} : { icon })}
      action={
        <>
          {action && ('href' in action ? <Button href={action.href}>{action.label}</Button> : <Button onPress={action.onPress} isPending={action.isPending ?? false}>{action.label}</Button>)}
          {onDismiss && <Button variant="quiet" icon={X} isIconOnly onPress={onDismiss}>{strings.closeNotice}</Button>}
        </>
      }
    >
      {typeof text === 'string' ? text : text.map((line, i) => <p key={i}>{line}</p>)}
    </Callout>
  )
}

/** What the sources of notices.ts have to say now. For the `notice` of the AppShell. */
export function NoticeBar({ sources = NOTICES }: { sources?: ReadonlyArray<UseNotice> }) {
  return sources.map((use, i) => <Source key={i} use={use} />)
}
