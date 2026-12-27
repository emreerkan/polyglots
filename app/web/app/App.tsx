import Monitor from 'lucide-react/icons/monitor'
import Moon from 'lucide-react/icons/moon'
import Sun from 'lucide-react/icons/sun'
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import type { SystemInfo } from '../../src/serve/api-types.js'
import { useKey, useRegisteredKeys } from '../lib/keys.js'
import { session } from '../lib/session.js'
import { setTheme, THEMES, useTheme } from '../lib/theme.js'
import { useApi } from '../lib/use-api.js'
import FetchScreen from '../screens/fetch/index.js'
import GlossaryScreen from '../screens/glossary/index.js'
import HomeScreen from '../screens/home/index.js'
import ReviewScreen from '../screens/review/index.js'
import SettingsScreen from '../screens/settings/index.js'
import SetupScreen from '../screens/setup/index.js'
import StatsScreen from '../screens/stats/index.js'
import TranslateScreen from '../screens/translate/index.js'
import { AppShell, Button, Dialog, EmptyState, KeyList, NavItem, Segments, SideLink, PageLanguage, ToastProvider } from '../ui/index.js'
import Gallery from './gallery/index.js'
import { localeName } from './locale-name.js'
import { SECTIONS, type Section, type SectionId } from './nav.js'
import { Router, useRouter } from './router.js'
import { ScreenFailure } from './ScreenFailure.js'
import { SigningIn } from './SigningIn.js'
import { SignInRequests } from './SignInRequests.js'
import { strings } from './strings.js'

const SCREENS: Record<SectionId, ComponentType> = {
  home: HomeScreen,
  review: ReviewScreen,
  translate: TranslateScreen,
  fetch: FetchScreen,
  stats: StatsScreen,
  glossary: GlossaryScreen,
  settings: SettingsScreen,
}

// The places that no section leads to.
const OTHERS: Record<string, { title: string; Screen: ComponentType }> = {
  '/setup': { title: strings.setup, Screen: SetupScreen },
  '/_ui': { title: strings.gallery, Screen: Gallery },
}

// The screen has everything below its first part to itself, and reads the
// rest from the router.
function placeAt(path: string): { section?: Section; title: string; Screen: ComponentType } {
  const first = `/${path.split('/')[1] ?? ''}`
  const section = SECTIONS.find((s) => s.path === first)
  if (section) return { section, title: section.label, Screen: SCREENS[section.id] }
  return OTHERS[first] ?? { title: strings.nothingHere, Screen: NothingHere }
}

function NothingHere() {
  return (
    <EmptyState title={strings.nothingHere} isPage action={<Button href="/">{strings.goHome}</Button>}>
      {strings.nothingHereWhy}
    </EmptyState>
  )
}

function SectionLink({ section, isCurrent }: { section: Section; isCurrent: boolean }) {
  const { navigate } = useRouter()
  useKey(section.key, () => navigate(section.path), { label: section.label, group: strings.keysSections })
  return <NavItem href={section.path} icon={section.icon} shortcut={section.key} isCurrent={isCurrent}>{section.label}</NavItem>
}

function LocaleLink() {
  const { data } = useApi<SystemInfo>('/api/system/info', { on: ['setup', 'settings'] })
  // Nothing until it is known: "no locale yet" for a moment at each start
  // would alarm the people who have one.
  if (!data) return null
  const { locale } = data
  if (locale === undefined) return <SideLink href="/setup" title={strings.noLocale} />
  const name = localeName(locale)
  return name === undefined ? <SideLink href="/settings" title={locale} /> : <SideLink href="/settings" title={name} detail={locale} />
}

const THEME_ICONS = { light: Sun, dark: Moon, auto: Monitor }

function ThemeSwitch() {
  return (
    <Segments
      label={strings.theme}
      segments={THEMES.map((id) => ({ id, label: strings.themes[id], icon: THEME_ICONS[id] }))}
      value={useTheme()}
      onChange={setTheme}
    />
  )
}

function AllKeys() {
  const [isOpen, setOpen] = useState(false)
  const keys = useRegisteredKeys()
  const isOurs = ({ key }: { key: string }) => key === '?'
  const groups = [
    { title: strings.keysSections, keys: keys.filter((k) => k.group === strings.keysSections) },
    { title: strings.keysHere, keys: keys.filter((k) => k.group !== strings.keysSections && !isOurs(k)) },
    { title: strings.keysEverywhere, keys: keys.filter(isOurs) },
  ].filter((group) => group.keys.length > 0)
  return (
    <>
      <Button variant="quiet" shortcut="?" onPress={() => setOpen(true)}>{strings.allKeys}</Button>
      <Dialog title={strings.keys} isOpen={isOpen} onClose={() => setOpen(false)}>
        <KeyList groups={groups} />
      </Dialog>
    </>
  )
}

// A file that is dropped beside its target is opened by the browser, in the
// place of the application.
function useNoStrayFiles(): void {
  useEffect(() => {
    const keep = (event: DragEvent): void => {
      // Taken by a FileDrop, or words that go into a field.
      if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      if (event.type === 'dragover') event.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', keep)
    window.addEventListener('drop', keep)
    return () => {
      window.removeEventListener('dragover', keep)
      window.removeEventListener('drop', keep)
    }
  }, [])
}

function Shell() {
  const { path } = useRouter()
  const { section, title, Screen } = placeAt(path)
  const main = useRef<HTMLElement>(null)
  const shown = useRef(path)
  useNoStrayFiles()

  useEffect(() => {
    document.title = `${title} · polyglots`
  }, [title])

  useEffect(() => {
    // Not at the start, where the browser reads the page from its top anyway.
    if (shown.current === path) return
    shown.current = path
    // What had the focus is gone with the screen, or is the link in the
    // sidebar: from here a screen reader reads the new screen, and Tab goes
    // into it. A field that a screen has focused by itself keeps it.
    if (!main.current!.contains(document.activeElement)) main.current!.focus({ preventScroll: true })
  }, [path])

  return (
    <AppShell
      mainRef={main}
      place={path}
      nav={SECTIONS.map((s) => <SectionLink key={s.id} section={s} isCurrent={s === section} />)}
      footer={<><LocaleLink /><ThemeSwitch /></>}
      foot={<AllKeys />}
    >
      <ScreenFailure place={path}>
        <Screen />
      </ScreenFailure>
    </AppShell>
  )
}

function Window() {
  const state = useSyncExternalStore(session.subscribe, session.state)
  // The address stays while the window waits, so it goes on where it was.
  if (state.status !== 'signed-in') return <SigningIn isTabOpening={state.opening} number={state.number} ended={state.ended} />
  return (
    <ToastProvider>
      <Router>
        <Shell />
        <SignInRequests />
      </Router>
    </ToastProvider>
  )
}

export function App() {
  return (
    <PageLanguage>
      <Window />
    </PageLanguage>
  )
}
