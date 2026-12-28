// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import House from 'lucide-react/icons/house'
import { useState, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registeredKeys } from '../../../web/lib/keys.js'
import {
  Actions, AppShell, Button, Callout, Checkbox, CheckboxGroup, ComboBox, CopyButton, Dialog, EmptyState, EntryList, ExternalLink, FileDrop, Form, KeyHint, LiveRegion, Loaded, NavItem,
  aboutText, clockText, NumberField, PageHeader, Panel, ProgressBar, RadioGroup, Select, StatGrid, StatTile, StatusList, Steps, Switch, Table, Tabs, Tag, TextField, timeText, ToastProvider, useToast,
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

describe('Panel', () => {
  it('has what leads on from it at the end of the line of its title', () => {
    render(<Panel title="Result" action={<a href="/settings">Settings</a>}>x</Panel>)
    const link = within(screen.getByRole('region', { name: 'Result' })).getByRole('link', { name: 'Settings' })
    expect(link.closest('.ui-panel-head')).toBe(screen.getByRole('heading', { name: 'Result' }).parentElement)
  })
})

describe('StatusList', () => {
  const said = () => document.querySelector('.ui-hidden[aria-live]')!.textContent

  it('has a row for each thing, with how it stands, why, and what to do about it', () => {
    const onPress = vi.fn()
    render(<StatusList label="Turkish" items={[
      { id: 'glossary', label: 'Glossary', state: '513 terms', tone: 'success' },
      { id: 'rules', label: 'Rules', state: 'Not downloaded', tone: 'warn', detail: 'There was no answer.', action: <Button onPress={onPress}>Try again</Button> },
    ]} />)
    const rows = within(screen.getByRole('list', { name: 'Turkish' })).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual(['Glossary513 terms', 'RulesNot downloadedThere was no answer.Try again'])
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Try again' }))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('keeps the focus in the row whose button is gone once it was pressed', () => {
    const list = (isWorking: boolean) => <StatusList label="Turkish" items={[{ id: 'a', label: 'Glossary', state: 'Done' }, { id: 'memory', label: 'Memory', state: 'x', isWorking, ...(isWorking ? {} : { action: <Button onPress={() => {}}>Try again</Button> }) }]} />
    const { rerender } = render(list(false))
    act(() => screen.getByRole('button').focus())
    rerender(list(true))
    expect(document.activeElement).toBe(screen.getAllByRole('listitem')[1])
    // Not for one that the person has left.
    rerender(list(false))
    act(() => screen.getByRole('button').focus())
    act(() => screen.getByRole('button').blur())
    rerender(list(true))
    expect(document.activeElement).toBe(document.body)
  })

  it('reads out how a thing ended, and neither how it stood at first nor each number on the way', () => {
    const list = (state: string, isWorking: boolean) => <><LiveRegion /><StatusList label="Turkish" items={[{ id: 'memory', label: 'Memory', state, isWorking }]} /></>
    const { rerender } = render(list('In progress', true))
    rerender(list('5,000 of 8,000 strings', true))
    expect(said()).toBe('')
    rerender(list('8,000 strings', false))
    expect(said()).toBe('Memory: 8,000 strings')
    rerender(list('8,000 strings', false))
    expect(said()).toBe('Memory: 8,000 strings')
  })

  it('has a bar in the place of the words while something is done, with its true value for a reader', () => {
    const list = (memory: object) => <StatusList label="Turkish" items={[{ id: 'glossary', label: 'Glossary', state: 'In progress', isWorking: true }, { id: 'memory', label: 'Memory', state: '100 of 8,000 strings', ...memory }]} />
    const { rerender } = render(list({ isWorking: true, value: 100, max: 8000 }))
    const [glossary, memory] = screen.getAllByRole('progressbar')
    // The end of the first is not known, so it has no value to tell.
    expect([glossary!.getAttribute('aria-label'), glossary!.getAttribute('aria-valuenow')]).toEqual(['Glossary: In progress', null])
    expect(['aria-label', 'aria-valuenow', 'aria-valuemax', 'aria-valuetext'].map((name) => memory!.getAttribute(name))).toEqual(['Memory', '100', '8000', '100 of 8,000 strings'])
    // Not rounded up: nothing is at its end before it is.
    expect(memory!.textContent).toBe('1%')
    const place = memory!.parentElement!
    rerender(list({ state: '8,000 strings', tone: 'success' }))
    expect(screen.getAllByRole('progressbar')).toHaveLength(1)
    // The same element, whose height the styles keep.
    expect(place.textContent).toBe('8,000 strings')
    expect(place.className).toContain('ui-status-state')
  })
})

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

  it('that is the next one to press can pulse, in its own place', () => {
    const { rerender } = render(<Button onPress={() => {}}>Next</Button>)
    expect(screen.getByRole('button').classList.contains('ui-button-pulsing')).toBe(false)
    rerender(<Button isPulsing onPress={() => {}}>Next</Button>)
    expect(screen.getByRole('button').classList.contains('ui-button-pulsing')).toBe(true)
    rerender(<Button isPulsing href="/setup/memory">Next</Button>)
    expect(screen.getByRole('link').classList.contains('ui-button-pulsing')).toBe(true)
  })

  it.each([
    ['a button', <Button key="b" takesFocus onPress={() => {}}>Next</Button>],
    ['a link', <Button key="b" takesFocus href="/setup/memory">Next</Button>],
  ])('that takes the focus gets it once, when what had it is gone: %s', (_what, next) => {
    const { rerender } = render(<main tabIndex={-1}><button>Get it</button></main>)
    act(() => screen.getByText('Get it').focus())
    rerender(<main tabIndex={-1}><button key="other">Other</button>{next}</main>)
    expect(document.activeElement).toBe(screen.getByText('Next'))
    act(() => screen.getByText('Other').focus())
    rerender(<main tabIndex={-1}><button key="other">Other</button>{next}<p>more</p></main>)
    expect(document.activeElement).toBe(screen.getByText('Other'))
  })

  // The app puts the focus there when a screen is opened.
  it('that takes the focus gets it from the page around it', () => {
    const page = (takesFocus: boolean) => <main tabIndex={-1}><Button takesFocus={takesFocus} onPress={() => {}}>Next</Button></main>
    const { rerender } = render(page(false))
    act(() => screen.getByRole('main').focus())
    rerender(page(true))
    expect(document.activeElement).toBe(screen.getByText('Next'))
  })

  it('that takes the focus gets it from the button that chose a file', () => {
    const page = (takesFocus: boolean) => <><FileDrop label="Drop it" buttonLabel="Choose a file" accept={['.po']} onFile={() => {}} /><Button takesFocus={takesFocus} onPress={() => {}}>Next</Button></>
    const { rerender } = render(page(false))
    act(() => screen.getByRole('button', { name: 'Choose a file' }).focus())
    rerender(page(true))
    expect(document.activeElement).toBe(screen.getByText('Next'))
  })

  it.each([
    ['a field', <TextField key="f" label="Name" value="a" onChange={() => {}} />, 'textbox'],
    ['a box of lines', <TextField key="f" label="Name" rows={3} value="a" onChange={() => {}} />, 'textbox'],
    ['a checkbox', <Checkbox key="f" label="Rules only" isSelected={false} onChange={() => {}} />, 'checkbox'],
    ['a radio button', <RadioGroup key="f" label="Engine" options={[{ id: 'a', label: 'A' }]} value="a" onChange={() => {}} />, 'radio'],
    ['another button', <a key="f" href="/x">Elsewhere</a>, 'link'],
  ])('that takes the focus leaves it to a person who has gone to %s', (_what, field, role) => {
    const { rerender } = render(<>{field}<Button onPress={() => {}}>Next</Button></>)
    const there = screen.getByRole(role)
    act(() => there.focus())
    expect(document.activeElement).toBe(there)
    rerender(<>{field}<Button takesFocus onPress={() => {}}>Next</Button></>)
    expect(document.activeElement).toBe(there)
  })

  // A press on the text of a dialog leaves the focus on the page itself, where
  // it would be free to take.
  it('that takes the focus leaves it to a dialog', () => {
    const over = document.body.appendChild(document.createElement('div'))
    over.setAttribute('data-modal', '')
    try {
      const { rerender } = render(<Button onPress={() => {}}>Next</Button>)
      expect(document.activeElement).toBe(document.body)
      rerender(<Button takesFocus onPress={() => {}}>Next</Button>)
      expect(document.activeElement).toBe(document.body)
    } finally {
      over.remove()
    }
  })

  it('that is only an icon keeps its words for those who cannot see it', () => {
    render(<Button icon={House} isIconOnly onPress={() => {}}>Go home</Button>)
    const button = screen.getByRole('button', { name: 'Go home' })
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    // And for those who see it and do not know the icon.
    expect(button.title).toBe('Go home')
  })

  it('that leads somewhere is a link', () => {
    render(<Button href="/review">Review a file</Button>)
    expect(screen.getByRole('link', { name: 'Review a file' }).getAttribute('href')).toBe('/review')
  })
})

// In the window of the installed app there is no way back from another site.
describe('a link that leaves polyglots', () => {
  const attributes = (link: HTMLElement) => [link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]

  it('opens in a new tab, and says so', () => {
    render(<><ExternalLink href="https://wordpress.org/support/">the forum</ExternalLink><Button href="https://translate.wordpress.org/">Open the project</Button></>)
    const link = screen.getByRole('link', { name: 'the forum (opens in a new tab)' })
    expect(attributes(link)).toEqual(['https://wordpress.org/support/', '_blank', 'noopener noreferrer'])
    expect(link.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    const button = screen.getByRole('link', { name: 'Open the project (opens in a new tab)' })
    expect(attributes(button)).toEqual(['https://translate.wordpress.org/', '_blank', 'noopener noreferrer'])
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('has the hint in the name of a button that is only an icon', () => {
    render(<Button href="https://wordpress.org/" icon={House} isIconOnly>WordPress.org</Button>)
    expect(attributes(screen.getByRole('link', { name: 'WordPress.org (opens in a new tab)' }))[1]).toBe('_blank')
  })

  // An address can come from a file or from a server.
  it.each(['data:text/html,x', 'vscode://file/x', 'javascript:alert(1)', 'mailto:a@b.c', 'https://', 'http://[x'])('is only its words when the address is no web address: %s', (href) => {
    render(<><p><ExternalLink href={href}>the forum</ExternalLink></p><Button href={href}>Open it</Button><Button href={href} icon={House} isIconOnly>Go home</Button></>)
    expect(screen.queryByRole('link')).toBeNull()
    expect(document.querySelector('a')).toBeNull()
    for (const words of ['the forum', 'Open it', 'Go home']) expect(screen.getByText(words)).toBeDefined()
    expect(document.body.textContent).not.toContain('new tab')
  })

  it('is one with the protocol of the page left out, too', () => {
    render(<ExternalLink href="//wordpress.org/support/">the forum</ExternalLink>)
    expect(attributes(screen.getByRole('link'))[1]).toBe('_blank')
  })

  it('is none that leads to a place in the page', () => {
    render(<><Button href="/review">Review a file</Button><Button href={`${location.origin}/stats`}>Statistics</Button></>)
    for (const name of ['Review a file', 'Statistics']) expect(attributes(screen.getByRole('link', { name })).slice(1)).toEqual([null, null])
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

  it.each([
    ['Select', <Select label="F" options={[]} value={null} onChange={() => {}} error="Choose one." />],
    ['ComboBox', <ComboBox label="F" options={[]} value={null} onChange={() => {}} error="Choose one." />],
    ['RadioGroup', <RadioGroup label="F" options={[{ id: 'a', label: 'A' }]} value={null} onChange={() => {}} error="Choose one." />],
    ['Switch', <Switch label="F" isSelected={false} onChange={() => {}} error="Choose one." />],
    ['Checkbox', <Checkbox label="F" isSelected={false} onChange={() => {}} error="Choose one." />],
  ])('%s shows its error once, and only while there is one', (_, field) => {
    const { rerender } = render(field)
    expect(screen.getAllByText('Choose one.')).toHaveLength(1)
    rerender({ ...field, props: { ...field.props, error: undefined } } as ReactElement)
    expect(screen.queryByText('Choose one.')).toBeNull()
  })

  it('TextField shows the text of a catalogue in its own direction, and other text not', () => {
    render(<><TextField label="Translation" isCatalogueText value="أضف" /><TextField label="Key" value="x" /></>)
    expect(['Translation', 'Key'].map((name) => screen.getByRole('textbox', { name }).getAttribute('dir'))).toEqual(['auto', null])
  })

  describe('ComboBox', () => {
    const LOCALES = [
      { id: 'tr_TR', label: 'Türkçe', description: 'Turkish' },
      { id: 'de_DE', label: 'Deutsch', description: 'German' },
      { id: 'ar', label: 'العربية', description: 'Arabic' },
    ]
    const show = (onChange = vi.fn(), list = LOCALES, first: string | null = null) => {
      render(<Held<string | null> first={first}>{(value, set) => <ComboBox label="Locale" description="What you translate into" options={list} value={value} onChange={(v) => { onChange(v); set(v) }} />}</Held>)
      const input = screen.getByRole('combobox', { name: 'Locale' }) as HTMLInputElement
      act(() => input.focus())
      return { input, onChange }
    }
    const options = () => screen.queryAllByRole('option').map((o) => o.textContent)

    // By any name the person knows it: Turkish, Türkçe without the right
    // keyboard, or the code.
    it.each([['turk'], ['türk'], ['TR_'], ['Turkish']])('finds a value by %j, and takes it with Enter', async (typed) => {
      const { input, onChange } = show()
      fireEvent.change(input, { target: { value: typed } })
      await waitFor(() => expect(options()).toEqual(['TürkçeTurkish']))
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'Enter' })
      fireEvent.keyUp(input, { key: 'Enter' })
      expect(onChange.mock.calls).toEqual([['tr_TR']])
      expect(input.value).toBe('Türkçe')
    })

    // In the order of the alphabet, as the page gives them.
    const NEAR = [
      { id: 'az-tr', label: 'Azərbaycan (az_TR)', description: 'Azerbaijani (Türkiye)' },
      { id: 'pt-ao', label: 'Português (pt_AO)', description: 'Portuguese (Angola)' },
      { id: 'ka', label: 'ქართული', description: 'Georgian, ka_GE' },
      { id: 'tr', label: 'Türkçe', description: 'Turkish, tr_TR' },
      { id: 'tk', label: 'Türkmençe', description: 'Turkmen, tuk' },
      { id: 'kir', label: 'Кыргызча', description: 'Kirghiz, ky_KY' },
    ]
    it.each([
      ['Türk', ['tr', 'tk', 'az-tr']],
      ['turk', ['tr', 'tk', 'az-tr']],
      ['TÜRKİ', ['tr', 'az-tr']],
      // The letter that a Turkish keyboard has for a capital I.
      ['kırg', ['kir']],
      ['port', ['pt-ao']],
      // By its code, which no name begins with.
      ['tr', ['tr', 'az-tr']],
    ])('has the best match for %j first, and Enter takes the one that is highlighted', async (typed, ids) => {
      const { input, onChange } = show(vi.fn(), NEAR)
      fireEvent.change(input, { target: { value: typed } })
      const wordsOf = (id: string) => NEAR.filter((one) => one.id === id).map(({ label, description }) => label + description).join()
      await waitFor(() => expect(options()).toEqual(ids.map(wordsOf)))
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      const highlighted = document.getElementById(input.getAttribute('aria-activedescendant')!)!
      expect(highlighted.textContent).toBe(options()[0])
      fireEvent.keyDown(input, { key: 'Enter' })
      fireEvent.keyUp(input, { key: 'Enter' })
      expect(onChange.mock.calls).toEqual([[ids[0]]])
    })

    it('keeps its own order while nothing is typed, whatever is chosen', async () => {
      show(vi.fn(), NEAR, 'tr')
      fireEvent.click(document.querySelector('.ui-combo button')!)
      await waitFor(() => expect(options()).toEqual(NEAR.map(({ label, description }) => label + description)))
    })

    it('opens with its button, on all of them', async () => {
      show()
      fireEvent.click(document.querySelector('.ui-combo button')!)
      await waitFor(() => expect(options()).toHaveLength(3))
    })

    it('says so when nothing fits', async () => {
      const { input } = show()
      fireEvent.change(input, { target: { value: 'xyz' } })
      expect(await screen.findByText('Nothing fits.')).toBeDefined()
      fireEvent.change(input, { target: { value: '' } })
      await waitFor(() => expect(options()).toHaveLength(3))
    })
  })

  describe('NumberField', () => {
    const show = (props: { first?: number | null; error?: string } = {}) => {
      const onChange = vi.fn()
      const { first = 100, ...rest } = props
      render(<Held<number | null> first={first}>{(value, set) => <NumberField label="Batch size" description="Strings in one batch." min={1} max={500} value={value} onChange={(v) => { onChange(v); set(v) }} {...rest} />}</Held>)
      return { input: screen.getByRole('textbox', { name: 'Batch size' }) as HTMLInputElement, onChange }
    }
    const type = (input: HTMLInputElement, value: string) => {
      act(() => input.focus())
      fireEvent.change(input, { target: { value } })
      act(() => input.blur())
    }

    it('takes a number that is typed once the field is left, no less and no more than it may', () => {
      const { input, onChange } = show()
      expect(document.getElementById(input.getAttribute('aria-describedby')!.split(' ')[0]!)!.textContent).toBe('Strings in one batch.')
      type(input, '40')
      expect(onChange.mock.calls).toEqual([[40]])
      type(input, '9000')
      expect(onChange).toHaveBeenLastCalledWith(500)
      expect(input.value).toBe('500')
    })

    it('goes up and down by the arrows and by its buttons', () => {
      const { input, onChange } = show()
      act(() => input.focus())
      fireEvent.keyDown(input, { key: 'ArrowUp' })
      expect(onChange).toHaveBeenLastCalledWith(101)
      fireEvent.click(screen.getByRole('button', { name: /Decrease/ }))
      expect(onChange).toHaveBeenLastCalledWith(100)
    })

    it('is null while it is empty, and not a number that is none', () => {
      const { input, onChange } = show()
      type(input, '')
      expect(onChange.mock.calls).toEqual([[null]])
      expect(input.value).toBe('')
    })

    it('shows its error', () => {
      const { input } = show({ first: null, error: 'Enter a number.' })
      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(screen.getAllByText('Enter a number.')).toHaveLength(1)
    })
  })

  it('CheckboxGroup has a name, and gives all that are chosen, in the order of the list', () => {
    const onChange = vi.fn()
    const options = [{ id: 'woo', label: 'WooCommerce', description: '12 waiting' }, { id: 'bp', label: 'BuddyPress' }, { id: 'jp', label: 'Jetpack' }] as const
    render(<Held<ReadonlyArray<string>> first={['jp']}>{(value, set) => <CheckboxGroup label="Projects" description="Those with something to review." error={value.length === 0 ? 'Choose one.' : undefined} options={options} value={value as Array<'jp'>} onChange={(v) => { onChange(v); set(v) }} />}</Held>)
    const group = screen.getByRole('group', { name: 'Projects' })
    const box = (name: string) => within(group).getByRole('checkbox', { name }) as HTMLInputElement
    expect([box('WooCommerce').checked, box('Jetpack').checked]).toEqual([false, true])
    expect(document.getElementById(box('WooCommerce').getAttribute('aria-describedby')!.split(' ')[0]!)!.textContent).toBe('12 waiting')
    fireEvent.click(box('WooCommerce'))
    expect(onChange).toHaveBeenLastCalledWith(['woo', 'jp'])
    fireEvent.click(box('Jetpack'))
    fireEvent.click(box('WooCommerce'))
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(screen.getAllByText('Choose one.')).toHaveLength(1)
  })

  it('RadioGroup moves with the arrows', () => {
    const onChange = vi.fn()
    render(<RadioGroup label="Engine" options={[{ id: 'deepl', label: 'DeepL', description: 'Needs a key' }, { id: 'none', label: 'None' }]} value="deepl" onChange={onChange} />)
    expect(screen.getByRole('radiogroup', { name: 'Engine' })).toBeDefined()
    pressOn(screen.getByRole('radio', { name: 'DeepL' }), 'ArrowDown')
    expect(onChange.mock.calls).toEqual([['none']])
  })
})

describe('Form', () => {
  const show = (button: object = {}) => {
    const onSubmit = vi.fn()
    render(<Form onSubmit={onSubmit}><TextField label="Name" value="x" error="Taken." onChange={() => {}} /><Button isSubmit {...button}>Save</Button></Form>)
    return { onSubmit, form: document.querySelector('form')! }
  }

  it('is sent with its button and with Enter in a field, an error from the last time included, and the page stays', () => {
    const { onSubmit, form } = show()
    const button = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    // What makes a browser send the form with Enter.
    expect([button.type, form.contains(button), form.noValidate || form.checkValidity()]).toEqual(['submit', true, true])
    fireEvent.click(button)
    expect(onSubmit.mock.calls).toEqual([[]])
    // false: the browser's own way, which loads another page, is off.
    expect(fireEvent.submit(form)).toBe(false)
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it.each([{ isPending: true }, { isDisabled: true }])('is not sent while its button is %j', (state) => {
    const { onSubmit, form } = show(state)
    fireEvent.click(screen.getByRole('button'))
    fireEvent.submit(form)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('Loaded', () => {
  const reload = vi.fn()
  const show = (from: { data?: string[]; error?: { message: string } }) => (
    <Loaded from={{ data: from.data, error: from.error, reload }} label="Loading your runs">
      {(runs) => <EntryList entries={runs.map((id) => ({ id, source: id, tone: 'neutral', status: 'x' }))} empty="No run yet." />}
    </Loaded>
  )

  it('says that it loads, and not that there is nothing', () => {
    const { rerender } = render(show({}))
    expect(screen.getByRole('progressbar', { name: 'Loading your runs' })).toBeDefined()
    expect(screen.queryByText('No run yet.')).toBeNull()
    rerender(show({ data: [] }))
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('No run yet.')).toBeDefined()
  })

  it('says what failed, with a way to try again, and keeps what it had', () => {
    const { rerender } = render(show({ error: { message: 'polyglots does not answer.' } }))
    expect(screen.getByText('polyglots does not answer.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(reload).toHaveBeenCalledTimes(1)
    rerender(show({ data: ['a.po'], error: { message: 'polyglots does not answer.' } }))
    expect(screen.getByText('polyglots does not answer.')).toBeDefined()
    expect(screen.getByText('a.po')).toBeDefined()
  })
})

describe('Dialog', () => {
  it('that warns is answered with a button only', async () => {
    const onClose = vi.fn()
    render(<Dialog title="Stop?" isWarning isOpen onClose={onClose} actions={<><Button onPress={onClose}>Go on</Button><Button onPress={onClose}>Stop</Button></>}><p>a</p><p>b</p></Dialog>)
    const dialog = screen.getByRole('alertdialog')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    const veil = document.querySelector('.ui-veil')!
    fireEvent.pointerDown(veil, { button: 0 })
    fireEvent.pointerUp(veil, { button: 0 })
    fireEvent.click(veil)
    expect(onClose).not.toHaveBeenCalled()
    // Beside each other without the author's help, and its text with a gap.
    expect(screen.getByRole('button', { name: 'Stop' }).parentElement!.className).toBe('ui-actions')
    expect(within(dialog).getByText('a').parentElement!.className).toBe('ui-stack')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { isPending: true }])('sends its fields with Enter and with its button, when that is %j', (state) => {
    const onSubmit = vi.fn()
    render(
      <Dialog title="Add a term" isOpen onClose={() => {}} onSubmit={onSubmit} actions={<><Button onPress={() => {}}>Cancel</Button><Button isSubmit {...state}>Add</Button></>}>
        <TextField label="Term" value="cart" onChange={() => {}} />
      </Dialog>,
    )
    const button = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement
    const form = screen.getByRole('textbox').closest('form')!
    expect(form.contains(button)).toBe(true)
    fireEvent.click(button)
    expect(onSubmit).toHaveBeenCalledTimes('isPending' in state ? 0 : 1)
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledTimes('isPending' in state ? 0 : 2)
  })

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

describe('many toasts', () => {
  function Teller() {
    const toast = useToast()
    const [n, setN] = useState(1)
    return (
      <>
        <Button onPress={() => { toast(`Failure ${n}`, { tone: 'danger' }); setN(n + 1) }}>Fail</Button>
        <Button onPress={() => toast('Saved.')}>Save</Button>
      </>
    )
  }
  const seen = () => screen.queryAllByText(/^(Failure|Saved)/).filter((e) => !e.closest('[hidden]')).map((e) => e.textContent)

  it('show the newest three, and say how many failures lie behind them', () => {
    vi.useFakeTimers()
    render(<ToastProvider><Teller /></ToastProvider>)
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByText('Fail'))
    expect(seen()).toEqual(['Failure 4', 'Failure 3', 'Failure 2'])
    fireEvent.click(screen.getByText('Save'))
    expect(seen()).toEqual(['Saved.', 'Failure 4', 'Failure 3'])
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    expect(seen()).toEqual(['Saved.', 'Failure 4', 'Failure 3', 'Failure 2', 'Failure 1'])
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(seen()).toHaveLength(3)
  })
})

describe('what shows a state', () => {
  it('ProgressBar says where it is, in numbers and in words', () => {
    render(<ProgressBar label="Batch 5 of 14" note="about 6 minutes left" value={5} max={14} />)
    const bar = screen.getByRole('progressbar', { name: 'Batch 5 of 14' })
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['5', '14'])
    expect(bar.textContent).toContain('about 6 minutes left')
  })

  it('ProgressBar has begun as soon as it is there, and tells nobody that something is done', () => {
    const fill = () => (document.querySelector('.ui-progress-fill') as HTMLElement).style.inlineSize
    const { rerender } = render(<ProgressBar label="Batch 1 of 9" value={0} max={9} />)
    const bar = screen.getByRole('progressbar')
    expect(fill()).toBe('3%')
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuetext')]).toEqual(['0', '0%'])
    // The name is read out with it, so what stands beside that is what is new.
    rerender(<ProgressBar label="Getting the memory" note="5,000 of 69,302 strings" value={5000} max={69_302} />)
    expect(bar.getAttribute('aria-valuetext')).toBe('Getting the memory, 5,000 of 69,302 strings')
    rerender(<ProgressBar label="Batch 5 of 10" value={4} max={10} />)
    expect(bar.getAttribute('aria-valuetext')).toBe('40%')
    expect(fill()).toBe('40%')
    rerender(<ProgressBar label="10 of 10 batches" value={10} max={10} />)
    expect([fill(), bar.getAttribute('aria-valuenow')]).toEqual(['100%', '10'])
  })

  it('ProgressBar shows that work goes on where nothing moves, and not while it is paused', () => {
    const { container, rerender } = render(<ProgressBar label="Batch 1 of 9" value={0} max={9} isWorking time="1:40" />)
    // The time is beside the name and no part of it, or it would be another each second.
    expect(screen.getByRole('progressbar', { name: 'Batch 1 of 9' }).textContent).toContain('Batch 1 of 9 · 1:40')
    expect(container.querySelector('.ui-progress-working')).not.toBeNull()
    // For who has asked for less motion.
    expect(container.querySelector('.ui-progress-mark')!.textContent).toBe('Working')
    rerender(<ProgressBar label="Paused" value={0} max={9} isWorking isPaused />)
    expect(container.querySelector('.ui-progress-working, .ui-progress-mark')).toBeNull()
  })

  it.each([[0, '0:00'], [999, '0:00'], [100_000, '1:40'], [59 * 60_000 + 59_000, '59:59'], [3_600_000, '1:00:00'], [2 * 3_600_000 + 5 * 60_000 + 9000, '2:05:09'], [-5, '0:00']])('clockText of %i is %s', (ms, words) => {
    expect(clockText(ms)).toBe(words)
  })

  it.each([undefined, 0])('ProgressBar with no known end (value %s of 0) has no number', (value) => {
    render(<ProgressBar label="Reading" value={value} max={0} />)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
  })

  it('StatTile writes its number as the page is written, whatever the browser speaks', () => {
    render(<StatGrid><StatTile value={1359} label="approved" /><StatTile value="12 min" label="time" /></StatGrid>)
    expect(screen.getByText('1,359').parentElement!.textContent).toContain('approved')
    expect(screen.getByText('12 min')).toBeDefined()
  })

  // An element that comes together with its words is not read out by every
  // screen reader. One that was there before, and is given words, is.
  it('Callout is announced only when it comes as an answer, by the region that is always there', () => {
    vi.useFakeTimers()
    const page = (callout: ReactElement) => <><LiveRegion />{callout}</>
    const { rerender } = render(page(<Callout tone="warn" title="No reviewer">Choose one.</Callout>))
    const region = document.querySelector('.ui-hidden[data-live-announcer]')!
    expect(region.getAttribute('aria-live')).toBe('polite')
    // Those of the tests before this one are not gone yet.
    const old = region.children.length
    const news = () => [...region.children].slice(old).map((one) => one.textContent)
    expect(news()).toEqual([])
    rerender(page(<Callout tone="danger" title="It failed" isAnnounced><p>Not signed in.</p><p>Run <code>claude</code>.</p></Callout>))
    expect(document.querySelector('.ui-hidden[data-live-announcer]')).toBe(region)
    expect(news()).toEqual(['It failed Not signed in. Run claude.'])
    // Drawn again it says nothing new.
    rerender(page(<Callout tone="danger" title="It failed" isAnnounced><p>Not signed in.</p><p>Run <code>claude</code>.</p></Callout>))
    expect(news()).toHaveLength(1)
    rerender(page(<Callout tone="success" isAnnounced>Done.</Callout>))
    expect(news().at(-1)).toBe('Done.')
    // Nobody finds old news when they read through the page.
    act(() => vi.advanceTimersByTime(10_000))
    expect(news()).toEqual([])
    expect(region.children).toHaveLength(old)
    expect(screen.queryByRole('alert')).toBeNull()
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
        <PageHeader section="Review" title="WooCommerce" actions={<><Button href="/x">Open</Button><Button href="/y">Save</Button></>}>1,359 strings</PageHeader>
        <Panel title="Result" note="today"><Tag tone="success">Approved</Tag><KeyHint k="?">all keys</KeyHint></Panel>
        <EmptyState icon={House} title="Nothing yet" action={<Button href="/review">Review a file</Button>}>Your runs appear here.</EmptyState>
      </>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'WooCommerce' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Open' }).parentElement!.className).toBe('ui-actions')
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toBe('ResulttodayApproved?all keys')
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing yet' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Review a file' })).toBeDefined()
  })
})

describe('Tabs', () => {
  it('shows one part, moves by the arrows, and does not draw the others', () => {
    function Page() {
      const [tab, setTab] = useState<'general' | 'keys'>('general')
      return <Tabs label="Settings" value={tab} onChange={setTab} tabs={[{ id: 'general', label: 'General', content: <p>the locale</p> }, { id: 'keys', label: 'API keys', content: <p>the keys</p> }]} />
    }
    render(<Page />)
    const list = screen.getByRole('tablist', { name: 'Settings' })
    const tab = (name: string) => within(list).getByRole('tab', { name })
    expect([tab('General').getAttribute('aria-selected'), screen.getByRole('tabpanel', { name: 'General' }).textContent]).toEqual(['true', 'the locale'])
    expect(screen.queryByText('the keys')).toBeNull()
    pressOn(tab('General'), 'ArrowRight')
    expect(screen.getByRole('tabpanel', { name: 'API keys' }).textContent).toBe('the keys')
    expect(document.activeElement).toBe(tab('API keys'))
  })
})

describe('a long Table', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `row ${i}` }))
  const table = (n: number, limit?: number) => <Table label="Runs" columns={[{ id: 'n', label: 'Name', render: (r: { name: string }) => r.name }]} rows={rows(n)} {...(limit === undefined ? {} : { limit })} />
  const shown = () => screen.getAllByRole('rowheader').length

  it('shows its first rows, says how many there are, and gives more when it is asked', () => {
    const { rerender } = render(table(25, 10))
    expect(shown()).toBe(10)
    expect(screen.getByText('10 of 25')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }))
    expect(shown()).toBe(20)
    const last = screen.getByRole('button', { name: 'Show 5 more' })
    act(() => last.focus())
    fireEvent.click(last)
    expect(shown()).toBe(25)
    expect(screen.queryByRole('button')).toBeNull()
    // The button is gone, and Tab goes on from where it was.
    expect(document.activeElement!.textContent).toBe('25 of 25')
    // One that is short from the start says nothing of it.
    rerender(table(10, 10))
    expect(screen.queryByText('10 of 10')).toBeNull()
  })

  it('has fifty at first, and ends at five hundred, which it says', () => {
    render(table(1359, 450))
    fireEvent.click(screen.getByRole('button', { name: 'Show 50 more' }))
    expect(shown()).toBe(500)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('500 of 1,359. A table shows no more than 500 rows.')).toBeDefined()
    cleanup()
    render(table(60))
    expect(shown()).toBe(50)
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

  it('EntryList shows a long text whole when it is asked to, and never cuts what we say about it', () => {
    const source = `${'word '.repeat(60)}end`
    const note = `was “${'kelime '.repeat(60)}son”`
    render(<EntryList entries={[{ id: '1', source, translation: 'kısa', note, tone: 'accent', status: 'Repaired' }, entries[1]]} />)
    const [long, short] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement]
    expect(long.textContent).not.toContain('end')
    expect(long.textContent).toContain('…')
    expect(long.textContent).toContain(note)
    expect(within(short).queryByRole('button')).toBeNull()
    const more = within(long).getByRole('button', { name: 'Show all' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    // Every one of them has the same name.
    expect(document.getElementById(more.getAttribute('aria-describedby')!)!.textContent).toMatch(/^word word/)
    pressOn(more, 'Enter')
    expect(long.textContent).toContain(source)
    expect(within(long).getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('EntryList says what was there before, in the direction of its own', () => {
    const was = `${'kelime '.repeat(60)}son`
    render(<EntryList entries={[{ id: '1', source: 'Coupon code', translation: 'رمز القسيمة', was: 'رمز', tone: 'accent', status: 'Repaired' }, { id: '2', source: 'x', translation: 'y', was, note: 'the glossary', tone: 'accent', status: 'Repaired' }]} />)
    const [first, second] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement]
    expect(first.textContent).toBe('Coupon codeرمز القسيمة · was “رمز”Repaired')
    expect(screen.getByText('رمز').tagName).toBe('BDI')
    expect(screen.getByText('رمز').getAttribute('dir')).toBe('auto')
    expect(second.textContent).not.toContain('son')
    expect(second.textContent).toContain('the glossary')
    fireEvent.click(within(second).getByRole('button', { name: 'Show all' }))
    expect(second.textContent).toContain(was)
  })

  it('EntryList with a count and no title has no empty heading', () => {
    render(<EntryList note="3 of 9" entries={entries} />)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByText('3 of 9')).toBeDefined()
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

it('aboutText writes how long something takes, in whole minutes', () => {
  expect([20_000, 60_000, 360_000, 3_600_000, 3_900_000, 7_260_000].map(aboutText)).toEqual([
    'less than a minute', 'about 1 minute', 'about 6 minutes', 'about 1 hour', 'about 1 hour and 5 minutes', 'about 2 hours and 1 minute',
  ])
})

it('timeText writes a time as the page is written, in the time zone of the computer', () => {
  const at = new Date(2026, 11, 27, 14, 5).getTime()
  expect(timeText(at).replace(/\s/g, ' ')).toBe('Dec 27, 2026, 2:05 PM')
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

  it('copies nothing while it is disabled', () => {
    const writeText = vi.fn(() => Promise.resolve())
    copyWith(writeText)
    render(<CopyButton text="old" isDisabled>Copy</CopyButton>)
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(writeText).not.toHaveBeenCalled()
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
  const shell = (place = '/') =>
      <AppShell place={place} nav={<><NavItem href="/" icon={House} shortcut="h" isCurrent>Home</NavItem><NavItem href="/review" icon={House} shortcut="r">Review</NavItem></>} footer={<span>tr_TR</span>}>
        <p>The page</p>
      </AppShell>

  it('has the sections, the page, and a way past the sections', () => {
    render(shell())
    const nav = screen.getByRole('navigation', { name: 'Sections' })
    expect(within(nav).getAllByRole('link').map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([['/', 'page'], ['/review', null]])
    expect(within(nav).getByRole('link', { name: 'Review' }).textContent).toBe('Reviewr')
    expect(screen.getByRole('main').textContent).toBe('The page')
    expect(document.querySelector(screen.getByRole('link', { name: 'Skip to the page' }).getAttribute('href')!)).toBe(screen.getByRole('main'))
  })

  it('stays closed when the person comes back to where they opened it', () => {
    const { rerender } = render(shell())
    const menu = screen.getByRole('button', { name: 'Sections' })
    expect(menu.getAttribute('title')).toBe('Sections')
    pressOn(menu, 'Enter')
    rerender(shell('/review'))
    rerender(shell('/'))
    expect(menu.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens and closes the sections on a narrow window, and closes them when one is chosen', () => {
    const { rerender } = render(shell())
    const menu = screen.getByRole('button', { name: 'Sections' })
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    pressOn(menu, 'Enter')
    expect(menu.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(menu.getAttribute('aria-controls')!)!.contains(screen.getByRole('navigation'))).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Review' }))
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    // A letter goes there too, and touches nothing in the sidebar.
    pressOn(menu, 'Enter')
    rerender(shell('/review'))
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    pressOn(menu, 'Enter')
    const link = screen.getByRole('link', { name: 'Review' })
    act(() => link.focus())
    fireEvent.keyDown(link, { key: 'Escape' })
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    // What had the focus is hidden now.
    expect(document.activeElement).toBe(menu)
  })
})
