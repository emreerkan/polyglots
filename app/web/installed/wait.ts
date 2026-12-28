// What the page for a server that is gone does: it waits for one.

export const LOOK_EVERY_MS = 2000
// The shortcut has a tab opened that signs this browser in, and this window
// hears of it. One that is loaded before has no token that is worth anything,
// and the server would open a second tab for it.
export const SIGN_IN_WAIT_MS = 4000

/** Whether polyglots answers. Another program on the port is no reason to load anything. */
async function isThere(): Promise<boolean> {
  try {
    const answer = await fetch('/api/health', { cache: 'no-store' })
    if (!answer.ok) return false
    const said = (await answer.json()) as { polyglots?: unknown } | null
    return said?.polyglots === true
  } catch {
    return false
  }
}

/** Calls goOn once, when polyglots is there. Returns the way to stop. */
export function waitForServer(goOn: () => void): () => void {
  // Good for once, and for the server that is gone.
  if (location.pathname === '/auth') history.replaceState(null, '', '/')
  let timer: ReturnType<typeof setTimeout> | undefined
  let isOver = false
  // Any value: this page stores none itself, and another window that stores
  // one has a server.
  const onStored = (): void => finish()
  const end = (): void => {
    isOver = true
    clearTimeout(timer)
    window.removeEventListener('storage', onStored)
  }
  function finish(): void {
    if (isOver) return
    end()
    goOn()
  }
  async function look(): Promise<void> {
    const found = await isThere()
    if (isOver) return
    if (!found) {
      timer = setTimeout(() => void look(), LOOK_EVERY_MS)
      return
    }
    window.addEventListener('storage', onStored)
    timer = setTimeout(finish, SIGN_IN_WAIT_MS)
  }
  void look()
  return end
}
