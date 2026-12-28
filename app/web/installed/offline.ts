import '../ui/bare-styles.js'
import { applyStoredTheme } from '../lib/theme-store.js'
import { waitForServer } from './wait.js'

// The page of a window whose server does not run. The browser keeps it
// (worker.ts) and shows it at whatever address the window has, so that loading
// that again is all it takes to go on.
applyStoredTheme()
waitForServer(() => location.reload())
