import Bell from 'lucide-react/icons/bell'
import { Button, useToast } from '../ui/index.js'
import { askPermission, usePermission, useRunNotifications } from './notifications.js'
import { strings } from './strings.js'

/** The button that asks for the permission, on the screen of a run that goes on. It is there until the person has answered, and never where the browser has no notifications. */
export function NotifyButton() {
  return usePermission() === 'default' ? <Ask /> : null
}

function Ask() {
  const toast = useToast()
  // Not pending meanwhile: the browser's question can be left without an
  // answer, and then nothing ever comes back.
  const ask = async (): Promise<void> => {
    if ((await askPermission()) === 'granted') toast(strings.willNotify, { tone: 'success' })
  }
  return <Button icon={Bell} onPress={() => void ask().catch(() => {})}>{strings.notify}</Button>
}

/** Tells of the runs that end while nobody looks. The app has it once, beside the screens, since the person can be on any of them. */
export function RunNotifications() {
  return usePermission() === 'granted' ? <Watching /> : null
}

function Watching() {
  useRunNotifications()
  return null
}
