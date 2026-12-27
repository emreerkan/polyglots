// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router, useRouter } from '../../../web/app/router.js'

beforeEach(() => history.replaceState(null, '', '/'))
afterEach(cleanup)

const LINKS: Array<[string, React.AnchorHTMLAttributes<HTMLAnchorElement>]> = [
  ['here', { href: '/review/a%20b?x=1' }],
  ['elsewhere', { href: 'https://example.org/review' }],
  ['new tab', { href: '/review', target: '_blank' }],
  ['a file', { href: '/review', download: 'x' }],
  ['the server', { href: '/api/files/1' }],
  ['this page', { href: '#main' }],
]

function Page() {
  const { path, segments, query, navigate } = useRouter()
  return (
    <>
      <output>{JSON.stringify([path, segments])}</output>
      <i data-testid="query">{query.get('q')}</i>
      <button onClick={() => navigate('/?q=a%20b')}>ask</button>
      <button onClick={() => navigate('/settings')}>go</button>
      <button onClick={() => navigate('/settings', { replace: true })}>replace</button>
      {LINKS.map(([name, props]) => <a key={name} {...props}>{name}</a>)}
    </>
  )
}
const at = () => JSON.parse(screen.getByRole('status').textContent!) as [string, string[]]
const click = (name: string, init: MouseEventInit = {}) => {
  // On the link itself and not on something in it: happy-dom would follow the
  // link then while the click is still on its way up to the router.
  //
  // Seen last, after the router: whether the browser would follow the link.
  // It is stopped here, because there is nothing to follow it to.
  let followed = false
  const last = (e: Event) => { followed = !e.defaultPrevented; e.preventDefault() }
  window.addEventListener('click', last)
  fireEvent.click(screen.getByText(name), { button: 0, ...init })
  window.removeEventListener('click', last)
  return followed
}

describe('the router', () => {
  it('reads the place from the address, decoded, and takes a bad one as it is', () => {
    history.replaceState(null, '', '/review/a%2Fb/')
    const { unmount } = render(<Router><Page /></Router>)
    expect(at()).toEqual(['/review/a%2Fb', ['review', 'a/b']])
    unmount()
    history.replaceState(null, '', '/review/%zz')
    render(<Router><Page /></Router>)
    expect(at()[1]).toEqual(['review', '%zz'])
  })

  // A filter that a table keeps in the address is no other page.
  it('goes to the top of another page, and stays where it is when only the query changes', () => {
    const scroll = vi.spyOn(window, 'scrollTo')
    render(<Router><Page /></Router>)
    fireEvent.click(screen.getByText('ask'))
    expect(scroll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('go'))
    expect(scroll).toHaveBeenCalledTimes(1)
    // The same link once more, as people press it to go up.
    fireEvent.click(screen.getByText('go'))
    expect(scroll).toHaveBeenCalledTimes(2)
    scroll.mockRestore()
  })

  it('follows a plain link without loading the page again', () => {
    render(<Router><Page /></Router>)
    const push = vi.spyOn(history, 'pushState')
    expect(click('here')).toBe(false)
    expect(at()).toEqual(['/review/a%20b', ['review', 'a b']])
    expect([location.pathname + location.search, push.mock.calls.length]).toEqual(['/review/a%20b?x=1', 1])
    push.mockRestore()
  })

  it.each(['elsewhere', 'new tab', 'a file', 'the server', 'this page'])('leaves a link to %s to the browser', (name) => {
    render(<Router><Page /></Router>)
    expect(click(name)).toBe(true)
    expect(at()[0]).toBe('/')
  })

  it.each([{ button: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }])('leaves a click with %j to the browser, which opens a tab', (init) => {
    render(<Router><Page /></Router>)
    expect(click('here', init)).toBe(true)
    expect(at()[0]).toBe('/')
  })

  it('goes where a screen sends it, and back with the browser', () => {
    render(<Router><Page /></Router>)
    fireEvent.click(screen.getByText('go'))
    expect([at()[0], location.pathname]).toEqual(['/settings', '/settings'])
    act(() => {
      history.replaceState(null, '', '/stats')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(at()[0]).toBe('/stats')
  })

  it('has the query, and shows a change of it', () => {
    history.replaceState(null, '', '/?q=x')
    render(<Router><Page /></Router>)
    expect(screen.getByTestId('query').textContent).toBe('x')
    fireEvent.click(screen.getByText('ask'))
    expect([screen.getByTestId('query').textContent, at()[0]]).toEqual(['a b', '/'])
  })

  it('makes no new entry for the place it is at, or when it replaces', () => {
    render(<Router><Page /></Router>)
    const push = vi.spyOn(history, 'pushState')
    fireEvent.click(screen.getByText('replace'))
    fireEvent.click(screen.getByText('go'))
    expect(at()[0]).toBe('/settings')
    expect(push).not.toHaveBeenCalled()
    push.mockRestore()
  })
})
