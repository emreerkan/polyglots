import { useEffect, useRef } from 'react'
import type { SystemInfo } from '../../src/serve/api-types.js'
import { readStored, store } from '../lib/stored.js'
import { useRouter } from './router.js'

// The setup opens by itself for a person who is new here, in the place of a
// Home that has nothing to show yet.
//
// Here and not in the home screen, since it is about how the window began and
// not about what Home is: to that screen a press on "Home" and the start of
// the window are the same, and the link in the sidebar would lead to a wizard.

/** That the setup was open in this browser once, whoever opened it. Left before its end, it is not to come back by itself: Home says what is missing. */
export const OPENED_KEY = 'polyglots-setup-opened'

const isNew = ({ setup, problem }: SystemInfo): boolean =>
  // With a config that cannot be read everything seems to be missing, and what
  // the person needs is the reason. The locale stands for the rest: all but
  // the AI and the keys belong to one, and an AI that is only installed counts
  // as done before anybody has chosen it.
  problem === undefined && setup.finished !== true && setup.steps.locale === 'missing'

/** Leads from the home page to the setup, when that is where the window began. For the part of the app that is there only with a session, so a sign-in comes first. */
export function useFirstStart(info: SystemInfo | undefined): void {
  const { path, segments, navigate } = useRouter()
  const isSetup = segments[0] === 'setup'
  // Until the person goes anywhere else.
  const isStart = useRef(path === '/')
  useEffect(() => {
    if (path !== '/') isStart.current = false
    if (isSetup) store(OPENED_KEY, 'yes')
  }, [path, isSetup])
  useEffect(() => {
    if (!isStart.current || info === undefined) return
    // Known now, one way or the other: what changes later is no first start.
    isStart.current = false
    // In the place of Home, or the way back would lead to a page that the
    // person has never seen.
    if (isNew(info) && readStored(OPENED_KEY) === null) navigate('/setup', { replace: true })
  }, [info, navigate])
}
