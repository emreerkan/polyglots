import { mountEditor } from '../../../src/glossary/editor/page/editor.js'
import { sessionHost } from '../../../src/glossary/editor/page/session-host.js'
import { EDITOR_CSS } from '../../../src/glossary/editor/page/styles.js'
import { startEmbedded } from '../../lib/embed.js'
import '../../ui/tokens.css'
import '../../ui/base.css'
import './glossary.css'

// The glossary editor, which `polyglots glossary edit` shows as a page of its
// own, as a part of the web interface. What it does is in
// src/glossary/editor/page/; here is what it stands on, and the colours.

const { api } = startEmbedded()

// Before the sheet of this document, which has the last word.
const sheet = document.createElement('style')
sheet.textContent = EDITOR_CSS
document.head.prepend(sheet)

/** Only to read it can throw, where a browser keeps nothing for a page. */
function ownStorage(): Storage | undefined {
  try {
    return window.sessionStorage
  } catch {
    return undefined
  }
}

// It says by itself why a glossary could not be loaded, and nothing more is to
// be shown for it.
mountEditor(document.getElementById('root')!, sessionHost({ api, storage: ownStorage() })).catch(() => {})
