import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Its styles come first in app.css.
import './ui/index.js'
import { App } from './app/App.js'
import { registerWorker } from './installed/register.js'
import { session } from './lib/session.js'
import { applyStoredTheme } from './lib/theme.js'

// To the browser localhost is another place than 127.0.0.1, with a storage of
// its own. The tab that signs a page in opens at 127.0.0.1, so a page at
// localhost would never hear of the token.
if (location.hostname === 'localhost') {
  location.replace(location.href.replace('//localhost', '//127.0.0.1'))
} else {
  applyStoredTheme()
  // Not waited for: it takes the code out of the address at once, and the page
  // shows what it is doing.
  void session.start()
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
  registerWorker()
}
