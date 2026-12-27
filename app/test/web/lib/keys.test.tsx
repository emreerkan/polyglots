// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registeredKeys, useKey, type KeyOptions } from '../../../web/lib/keys.js'
import { Dialog, ToastProvider, useToast } from '../../../web/ui/index.js'

afterEach(cleanup)

function Teller() {
  const toast = useToast()
  return <button onClick={() => toast('Failed.', { tone: 'danger' })}>tell</button>
}

function Bound({ k = 'r', on, ...options }: { k?: string; on: () => void } & Partial<KeyOptions>) {
  useKey(k, on, { label: 'Review', ...options })
  return null
}

const press = (init: KeyboardEventInit, target: Element = document.body) => fireEvent.keyDown(target, init)

describe('a key', () => {
  it('calls its handler, and the browser does nothing else with it', () => {
    const on = vi.fn()
    render(<Bound on={on} />)
    // fireEvent answers false when the default was prevented.
    expect(press({ key: 'r', code: 'KeyR' })).toBe(false)
    expect(press({ key: 'q', code: 'KeyQ' })).toBe(true)
    expect(on).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Alt', { altKey: true }],
    ['Shift', { shiftKey: true, key: 'R' }],
    ['a key held down', { repeat: true }],
    ['a composition', { isComposing: true }],
  ])('does nothing with %s', (_, init) => {
    const on = vi.fn()
    render(<Bound on={on} />)
    press({ key: 'r', code: 'KeyR', ...init })
    expect(on).not.toHaveBeenCalled()
  })

  it('works with caps lock on', () => {
    const on = vi.fn()
    render(<Bound on={on} />)
    press({ key: 'R', code: 'KeyR' })
    expect(on).toHaveBeenCalledTimes(1)
  })

  // The people who use this translate into Russian, Greek and Arabic, and
  // their keyboard is often set so.
  it('is the key in its place on a keyboard with other letters', () => {
    const on = vi.fn()
    render(<Bound on={on} />)
    press({ key: 'к', code: 'KeyR' })
    expect(on).toHaveBeenCalledTimes(1)
  })

  it('that is a sign works wherever the keyboard has it', () => {
    const on = vi.fn()
    render(<Bound k="?" on={on} />)
    press({ key: '?', code: 'Minus', shiftKey: true })
    expect(on).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an input', <input data-testid="t" />],
    ['a textarea', <textarea data-testid="t" />],
    ['a select', <select data-testid="t" />],
    ['an editable text', <div data-testid="t" contentEditable suppressContentEditableWarning tabIndex={0} />],
    ['a dialog', <div role="dialog"><button data-testid="t" /></div>],
    ['a dialog that warns', <div role="alertdialog"><button data-testid="t" /></div>],
    ['a menu', <div role="menu"><button data-testid="t" /></div>],
    ['an open list', <div role="listbox"><button data-testid="t" /></div>],
    ['a table', <div role="grid"><button data-testid="t" /></div>],
    ['a tree', <div role="tree"><button data-testid="t" /></div>],
  ])('does nothing while %s has the focus', (_, element) => {
    const on = vi.fn()
    render(<>{element}<Bound on={on} /></>)
    const target = screen.getByTestId('t')
    target.focus()
    expect(document.activeElement).toBe(target)
    press({ key: 'r', code: 'KeyR' }, target)
    expect(on).not.toHaveBeenCalled()
  })

  // As after a press on the text of the dialog, which takes the focus nowhere.
  it('does nothing while a dialog is open, wherever the focus is, and works beside a toast', () => {
    const on = vi.fn()
    const { rerender } = render(<><Bound on={on} /><Dialog title="Sure?" isOpen onClose={() => {}}>x</Dialog></>)
    act(() => (document.activeElement as HTMLElement).blur())
    press({ key: 'r', code: 'KeyR' })
    expect(on).not.toHaveBeenCalled()
    rerender(<ToastProvider><Bound on={on} /><Teller /></ToastProvider>)
    fireEvent.click(screen.getByText('tell'))
    act(() => screen.getByRole('button', { name: 'Close' }).focus())
    press({ key: 'r', code: 'KeyR' }, document.activeElement!)
    expect(on).toHaveBeenCalledTimes(1)
  })

  it('works while a button has the focus', () => {
    const on = vi.fn()
    render(<><button>x</button><Bound on={on} /></>)
    screen.getByRole('button').focus()
    press({ key: 'r', code: 'KeyR' }, screen.getByRole('button'))
    expect(on).toHaveBeenCalledTimes(1)
  })

  it('that something else has used already does nothing here', () => {
    const on = vi.fn()
    render(<><button onKeyDown={(e) => e.preventDefault()}>x</button><Bound on={on} /></>)
    press({ key: 'r', code: 'KeyR' }, screen.getByRole('button'))
    expect(on).not.toHaveBeenCalled()
  })
})

describe('the registered keys', () => {
  it('are those of what is on the page now, and a key calls the handler of the last render', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const { rerender, unmount } = render(<Bound on={first} group="Sections" />)
    expect(registeredKeys()).toEqual([{ key: 'r', label: 'Review', group: 'Sections' }])
    rerender(<Bound on={second} group="Sections" />)
    press({ key: 'r', code: 'KeyR' })
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1])
    unmount()
    expect(registeredKeys()).toEqual([])
    press({ key: 'r', code: 'KeyR' })
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('leave out one that is off', () => {
    const on = vi.fn()
    render(<Bound on={on} isDisabled />)
    press({ key: 'r', code: 'KeyR' })
    expect([on.mock.calls.length, registeredKeys()]).toEqual([0, []])
  })

  // Of two handlers for one key one would never run, and the list would show
  // both. The person who writes the second sees this at once.
  it('refuse a key that is taken', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<><Bound on={() => {}} /><Bound on={() => {}} label="Repair" /></>)).toThrow(/"r".*Review.*Repair/)
    report.mockRestore()
  })
})
