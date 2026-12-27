// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import House from 'lucide-react/icons/house'
import { useState, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registeredKeys } from '../../../web/lib/keys.js'
import {
  Actions, AppShell, Button, Callout, Checkbox, CopyButton, Dialog, EmptyState, EntryList, FileDrop, KeyHint, NavItem,
  PageHeader, Panel, ProgressBar, RadioGroup, Select, StatGrid, StatTile, Steps, Switch, Table, Tag, TextField, ToastProvider, useToast,
} from '../../../web/ui/index.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Focuses the element, as Tab would reach it, and presses the key there. */
function pressOn(element: HTMLElement, key: string): void {
  act(() => element.focus())
  expect(document.activeElement).toBe(element)
  expect(element.tabIndex).toBeGreaterThanOrEqual(0)
  fireEvent.keyDown(element, { key })
  fireEvent.keyUp(element, { key })
}

describe('Button', () => {
  it.each(['Enter', ' '])('is pressed from the keyboard (%j) and with a click', (key) => {
    const onPress = vi.fn()
    render(<Button onPress={onPress}>Start</Button>)
    const button = screen.getByRole('button', { name: 'Start' })
    pressOn(button, key)
    fireEvent.click(button)
    expect(onPress.mock.calls).toEqual([[], []])
  })

  it('shows its key, works by it, and is in the list of keys under its own words', () => {
    const onPress = vi.fn()
    render(<Button shortcut="p" onPress={onPress}>Pause</Button>)
    // The key is not part of the name: "Pause p" is what a screen reader would say.
    expect(screen.getByRole('button', { name: 'Pause' }).textContent).toBe('Pausep')
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP' })
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(registeredKeys()).toMatchObject([{ key: 'p', label: 'Pause' }])
  })

  it.each([{ isDisabled: true }, { isPending: true }])('does nothing by click or key when %j', (state) => {
    const onPress = vi.fn()
    render(<Button shortcut="p" onPress={onPress} {...state}>Pause</Button>)
    fireEvent.click(screen.getByRole('button'))
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP' })
    expect(onPress).not.toHaveBeenCalled()
  })

  it('that is only an icon keeps its words for those who cannot see it', () => {
    render(<Button icon={House} isIconOnly onPress={() => {}}>Go home</Button>)
    const button = screen.getByRole('button', { name: 'Go home' })
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
  })

  it('that leads somewhere is a link', () => {
    render(<Button href="/review">Review a file</Button>)
    expect(screen.getByRole('link', { name: 'Review a file' }).getAttribute('href')).toBe('/review')
  })
})

describe('the fields', () => {
  function Held<T>({ first, children }: { first: T; children: (value: T, set: (value: T) => void) => ReactElement }) {
    const [value, set] = useState(first)
    return children(value, set)
  }

  it('TextField has a label, a description and an error, tied to the input', () => {
    render(
      <Held first="">
        {(value, set) => <TextField label="Address" description="From the address bar" error={value === 'x' ? 'Not an address' : undefined} value={value} onChange={set} />}
      </Held>,
    )
    const input = screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement
    const described = () => (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).join('|')
    expect(described()).toContain('From the address bar')
    expect(input.getAttribute('aria-invalid')).toBeNull()
    fireEvent.change(input, { target: { value: 'x' } })
    expect(input.value).toBe('x')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(described()).toContain('Not an address')
  })

  it('TextField can have several lines', () => {
    render(<TextField label="Reply" rows={4} isReadOnly value={'a\nb'} />)
    const area = screen.getByRole('textbox', { name: 'Reply' })
    expect([area.tagName, area.getAttribute('rows')]).toEqual(['TEXTAREA', '4'])
  })

  it('Select opens and chooses from the keyboard', async () => {
    const onChange = vi.fn()
    render(
      <Held first="claude">
        {(value, set) => (
          <Select label="Reviewer" options={[{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }]} value={value} onChange={(v) => { onChange(v); set(v) }} />
        )}
      </Held>,
    )
    const button = screen.getByRole('button', { name: /Reviewer/ })
    expect(button.textContent).toContain('Claude')
    pressOn(button, 'ArrowDown')
    const list = await screen.findByRole('listbox')
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude', 'Codex'])
    const codex = within(list).getByRole('option', { name: 'Codex' })
    pressOn(codex, 'Enter')
    expect(onChange.mock.calls).toEqual([['codex']])
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(button.textContent).toContain('Codex')
  })

  it.each([['Switch', Switch, 'switch'], ['Checkbox', Checkbox, 'checkbox']] as const)('%s turns on and off, and has its description', (_, Component, role) => {
    const onChange = vi.fn()
    render(<Component label="Rules only" description="No AI is asked" isSelected={false} onChange={onChange} />)
    const box = screen.getByRole(role, { name: 'Rules only' })
    expect(box.tabIndex).toBe(0)
    fireEvent.click(box)
    expect(onChange.mock.calls).toEqual([[true]])
    expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toBe('No AI is asked')
  })

  it('RadioGroup moves with the arrows', () => {
    const onChange = vi.fn()
    render(<RadioGroup label="Engine" options={[{ id: 'deepl', label: 'DeepL', description: 'Needs a key' }, { id: 'none', label: 'None' }]} value="deepl" onChange={onChange} />)
    expect(screen.getByRole('radiogroup', { name: 'Engine' })).toBeDefined()
    pressOn(screen.getByRole('radio', { name: 'DeepL' }), 'ArrowDown')
    expect(onChange.mock.calls).toEqual([['none']])
  })
})

describe('Dialog', () => {
  function Asking() {
    const [isOpen, setOpen] = useState(false)
    return (
      <>
        <Button onPress={() => setOpen(true)}>Stop</Button>
        <Dialog title="Stop the run?" isOpen={isOpen} onClose={() => setOpen(false)} actions={<Button onPress={() => setOpen(false)}>Stop it</Button>}>
          What is done is kept.
        </Dialog>
      </>
    )
  }

  it('takes the focus, closes with Escape and gives the focus back', async () => {
    render(<Asking />)
    const opener = screen.getByRole('button', { name: 'Stop' })
    pressOn(opener, 'Enter')
    const dialog = screen.getByRole('dialog', { name: 'Stop the run?' })
    expect(dialog.textContent).toContain('What is done is kept.')
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })

  it('has a button that closes it', async () => {
    render(<Asking />)
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('Toast', () => {
  function Teller({ tone }: { tone?: 'danger' }) {
    const toast = useToast()
    return <Button onPress={() => toast('Saved.', tone ? { tone } : {})}>Save</Button>
  }

  it('is announced, can be closed, and goes away by itself', async () => {
    vi.useFakeTimers()
    render(<ToastProvider><Teller /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(screen.getByRole('alert').textContent).toContain('Saved.')
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.queryByText('Saved.')).toBeNull()
  })

  // A person who looked away has to find out what went wrong.
  it('stays when it tells of a failure, until it is closed', async () => {
    vi.useFakeTimers()
    render(<ToastProvider><Teller tone="danger" /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(screen.getByText('Saved.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.queryByText('Saved.')).toBeNull()
  })
})

describe('what shows a state', () => {
  it('ProgressBar says where it is, in numbers and in words', () => {
    render(<ProgressBar label="Batch 5 of 14" note="about 6 minutes left" value={5} max={14} />)
    const bar = screen.getByRole('progressbar', { name: 'Batch 5 of 14' })
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['5', '14'])
    expect(bar.textContent).toContain('about 6 minutes left')
  })

  it.each([undefined, 0])('ProgressBar with no known end (value %s of 0) has no number', (value) => {
    render(<ProgressBar label="Reading" value={value} max={0} />)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
  })

  it('StatTile writes its number as the reader does', () => {
    render(<StatGrid><StatTile value={1359} label="approved" /><StatTile value="12 min" label="time" /></StatGrid>)
    expect(screen.getByText((1359).toLocaleString()).parentElement!.textContent).toContain('approved')
    expect(screen.getByText('12 min')).toBeDefined()
  })

  it('Callout is announced only when it comes as an answer', () => {
    const { rerender } = render(<Callout tone="warn" title="No reviewer">Choose one.</Callout>)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<Callout tone="danger" isAnnounced>It failed.</Callout>)
    expect(screen.getByRole('alert').textContent).toBe('It failed.')
    rerender(<Callout tone="success" isAnnounced>Done.</Callout>)
    expect(screen.getByRole('status').textContent).toBe('Done.')
  })

  it('Steps says which one is current, and goes only where it may', () => {
    const onSelect = vi.fn()
    render(<Steps label="Setup" steps={[{ id: 'locale', label: 'Locale', isDone: true }, { id: 'ai', label: 'AI' }, { id: 'keys', label: 'Keys' }]} current="ai" onSelect={onSelect} />)
    const steps = screen.getAllByRole('listitem')
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual([null, 'step', null])
    expect(screen.getAllByRole('button')).toHaveLength(1)
    pressOn(screen.getByRole('button', { name: /Locale/ }), 'Enter')
    expect(onSelect.mock.calls).toEqual([['locale']])
  })

  it('Tag, KeyHint, Panel, PageHeader and EmptyState show what they are given', () => {
    render(
      <>
        <PageHeader section="Review" title="WooCommerce" actions={<Actions><Button href="/x">Open</Button></Actions>}>1,359 strings</PageHeader>
        <Panel title="Result" note="today"><Tag tone="success">Approved</Tag><KeyHint k="?">all keys</KeyHint></Panel>
        <EmptyState icon={House} title="Nothing yet" action={<Button href="/review">Review a file</Button>}>Your runs appear here.</EmptyState>
      </>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'WooCommerce' })).toBeDefined()
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toBe('ResulttodayApproved?all keys')
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing yet' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Review a file' })).toBeDefined()
  })
})

describe('what shows a catalogue', () => {
  const entries = [
    { id: '1', source: '<b>Add</b> to cart', translation: 'أضف إلى السلة', tone: 'success', status: 'Approved' },
    { id: '2', source: 'Coupon code', translation: 'Kupon kodu', note: 'was “Kupon Kodu”', tone: 'accent', status: 'Repaired' },
    { id: '3', source: 'Backorder', tone: 'neutral', status: 'Waiting' },
  ] as const

  it('EntryList shows text as text, each in its own direction', () => {
    render(<EntryList title="Latest strings" note="3 of 9" entries={entries} translationLang="tr" />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '<b>Add</b> to cartأضف إلى السلةApproved',
      'Coupon codeKupon kodu · was “Kupon Kodu”Repaired',
      'BackorderWaiting',
    ])
    expect(rows[0]!.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>Add</b> to cart').getAttribute('dir')).toBe('auto')
    const translation = screen.getByText('أضف إلى السلة')
    expect([translation.getAttribute('dir'), translation.getAttribute('lang')]).toEqual(['auto', 'tr'])
  })

  it('EntryList says so when it is empty', () => {
    render(<EntryList title="Latest strings" entries={[]} empty="No string yet." />)
    expect(screen.getByText('No string yet.')).toBeDefined()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('Table has named columns and rows, and is entered with the keyboard', () => {
    render(
      <Table
        label="Runs"
        columns={[
          { id: 'file', label: 'File', render: (r: { id: string; file: string; n: number }) => r.file },
          { id: 'n', label: 'Strings', align: 'end', render: (r) => r.n },
        ]}
        rows={[{ id: 'a', file: 'a.po', n: 3 }, { id: 'b', file: 'b.po', n: 5 }]}
      />,
    )
    const table = screen.getByRole('grid', { name: 'Runs' })
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['File', 'Strings'])
    expect(within(table).getAllByRole('rowheader').map((c) => c.textContent)).toEqual(['a.po', 'b.po'])
    act(() => table.focus())
    expect(table.contains(document.activeElement)).toBe(true)
  })

  it('Table says so when it is empty', () => {
    render(<Table label="Runs" columns={[{ id: 'f', label: 'File', render: () => '' }]} rows={[]} empty="No run yet." />)
    expect(screen.getByText('No run yet.')).toBeDefined()
  })
})

describe('FileDrop', () => {
  const choose = (...files: File[]) => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(input, 'files', { value: files, configurable: true })
    fireEvent.change(input)
  }
  const drop = (onFile: (file: File) => void) =>
    render(<FileDrop label="Drop a .po file here" buttonLabel="Choose a file" accept={['.po']} maxBytes={10} onFile={onFile} />)

  it('takes a file that is chosen', () => {
    const onFile = vi.fn()
    drop(onFile)
    expect(screen.getByRole('button', { name: 'Choose a file' }).tabIndex).toBe(0)
    const file = new File(['msgid'], 'Tr.PO')
    choose(file)
    expect(onFile.mock.calls).toEqual([[file]])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['of another kind', [new File(['x'], 'a.txt')], /\.po/],
    ['that is too large', [new File(['x'.repeat(11)], 'a.po')], /10 bytes/],
    ['with a second one', [new File(['x'], 'a.po'), new File(['x'], 'b.po')], /one file/],
  ])('refuses a file %s, and says why', (_, files, words) => {
    const onFile = vi.fn()
    drop(onFile)
    choose(...files)
    expect(onFile).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(words)
    choose(new File(['x'], 'a.po'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('CopyButton', () => {
  beforeEach(() => vi.useFakeTimers())
  const copyWith = (writeText: (text: string) => Promise<void>) => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  }

  it('copies, says so, and is ready again', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    copyWith(writeText)
    render(<CopyButton text={'<a href="x">y</a>'}>Copy the reply</CopyButton>)
    fireEvent.click(screen.getByRole('button', { name: 'Copy the reply' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(writeText.mock.calls).toEqual([['<a href="x">y</a>']])
    expect(screen.getByRole('status').textContent).toBe('Copied')
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(screen.getByRole('button', { name: 'Copy the reply' })).toBeDefined()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('says so when the browser does not let it', async () => {
    copyWith(() => Promise.reject(new DOMException('denied', 'NotAllowedError')))
    render(<CopyButton text="x">Copy</CopyButton>)
    fireEvent.click(screen.getByRole('button'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('status').textContent).toMatch(/could not/i)
  })
})

describe('AppShell', () => {
  const shell = () =>
    render(
      <AppShell nav={<><NavItem href="/" icon={House} shortcut="h" isCurrent>Home</NavItem><NavItem href="/review" icon={House} shortcut="r">Review</NavItem></>} footer={<span>tr_TR</span>}>
        <p>The page</p>
      </AppShell>,
    )

  it('has the sections, the page, and a way past the sections', () => {
    shell()
    const nav = screen.getByRole('navigation', { name: 'Sections' })
    expect(within(nav).getAllByRole('link').map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([['/', 'page'], ['/review', null]])
    expect(within(nav).getByRole('link', { name: 'Review' }).textContent).toBe('Reviewr')
    expect(screen.getByRole('main').textContent).toBe('The page')
    expect(document.querySelector(screen.getByRole('link', { name: 'Skip to the page' }).getAttribute('href')!)).toBe(screen.getByRole('main'))
  })

  it('opens and closes the sections on a narrow window, and closes them when one is chosen', () => {
    shell()
    const menu = screen.getByRole('button', { name: 'Sections' })
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    pressOn(menu, 'Enter')
    expect(menu.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(menu.getAttribute('aria-controls')!)!.contains(screen.getByRole('navigation'))).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Review' }))
    expect(menu.getAttribute('aria-expanded')).toBe('false')
  })
})
