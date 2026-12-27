import { useEffect } from 'react'

// The title of the window: "WooCommerce · Review · polyglots". Several windows
// are open at once, and in the list of windows the title is all there is to
// tell two runs apart.

let section: string | undefined
let name: string | undefined

function show(): void {
  document.title = [name, section, 'polyglots'].filter((part) => part !== undefined).join(' · ')
}

/** The section that is shown. The app says it. */
export function useSectionTitle(title: string): void {
  useEffect(() => {
    section = title
    show()
  }, [title])
}

/** The one thing in the section that the page is about, while it is shown. A PageHeader with a `section` says it by itself. */
export function useThingTitle(title: string | undefined): void {
  useEffect(() => {
    if (title === undefined) return
    name = title
    show()
    return () => {
      name = undefined
      show()
    }
  }, [title])
}
