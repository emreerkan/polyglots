// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GLOSSARY_POS } from '../../../src/glossary/csv.js'
import { createModel, currentRows, diffOf, setCell, type EditorModel } from '../../../src/glossary/editor/model.js'
import { mountEditor } from '../../../src/glossary/editor/page/editor.js'
import type { EditorHost, LoadedGlossary, SaveResult } from '../../../src/glossary/editor/page/host.js'
import { importedFrom, localHost } from '../../../src/glossary/editor/page/local-host.js'
import { EDITOR_CSS } from '../../../src/glossary/editor/page/styles.js'
import { DEFAULT_SETTINGS, type EditorSettings } from '../../../src/glossary/editor/settings.js'
import type { EffectiveRow } from '../../../src/glossary/types.js'

const eff = (term: string, translation: string, pos = 'noun', origin: EffectiveRow['origin'] = 'wporg', notes = ''): EffectiveRow => ({
  term, pos, translation, notes, origin,
})

const ROWS: EffectiveRow[] = [
  eff('course', 'kurs'),
  eff('quiz', 'sınav', 'noun', 'changed', 'Not "test".'),
  eff('lesson', 'ders'),
  eff('post', 'yazı'),
  eff('post', 'yayımla', 'verb'),
]

interface FakeHost extends EditorHost {
  saves: Array<{ m: EditorModel; stamp: string | undefined }>
  discards: string[]
}

function fakeHost(loaded: Partial<LoadedGlossary> = {}, over: Partial<EditorHost> = {}): FakeHost {
  const host: FakeHost = {
    saves: [],
    discards: [],
    saveLabel: 'Save',
    load: async () => ({ mode: 'db', locale: 'tr', rows: ROWS, stamp: 's1', ...loaded }),
    save: async (m, stamp) => {
      host.saves.push({ m, stamp })
      return { ok: true, stamp: 's2' }
    },
    discard: async (stamp) => {
      host.discards.push(stamp)
      return { ok: true }
    },
    ...over,
  }
  return host
}

let root: HTMLElement

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})

afterEach(() => {
  vi.restoreAllMocks()
})

const flush = () => new Promise((r) => setTimeout(r, 0))
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const cell = (id: number, field: string) => root.querySelector<HTMLElement>(`tr[data-id="${id}"] td[data-field="${field}"]`)!
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }))
const byText = (text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.hidden && norm(b.getAttribute('aria-label') ?? b.textContent).startsWith(text))!
const count = () => norm(root.querySelector('.ge-count')?.textContent)
const visibleTerms = () => [...root.querySelectorAll('tbody tr td[data-field="term"]')].map((td) => norm(td.textContent))

/** Focus a cell, press Enter to edit it, type a value and press Enter. */
function edit(id: number, field: string, value: string): void {
  const td = cell(id, field)
  td.focus()
  key(td, 'Enter')
  const input = td.querySelector('input')!
  input.value = value
  key(input, 'Enter')
}

describe('mountEditor', () => {
  it('mounts from a restored model, keeping its edits against the as-opened values, and drops it after a save', async () => {
    const restored = createModel([eff('course', 'kurs'), eff('lesson', 'ders')], 'csv')
    setCell(restored, restored.rows[0]!.id, 'translation', 'ders kitabı')
    const host = fakeHost({ mode: 'csv', rows: currentRows(restored), model: restored }, { saveLabel: 'Export' })
    delete host.discard
    const { model } = await mountEditor(root, host)
    expect(diffOf(model()).changed.map((c) => [c.from.translation, c.to.translation])).toEqual([['kurs', 'ders kitabı']])
    byText('Export').click()
    await flush()
    expect(diffOf(model()).changed).toEqual([])
  })

  it('shows the warning a host returns when the work cannot be kept', async () => {
    const warn = 'Not kept.'
    const host = fakeHost({ mode: 'csv', rows: [eff('a', 'b')] }, { persist: () => warn })
    await mountEditor(root, host)
    edit(1, 'translation', 'x')
    expect((root.querySelector('.ge-notice') as HTMLElement).textContent).toBe('Not kept.')
  })

  it('draws the columns in order, with the part of speech as a select of the GlotPress values', async () => {
    await mountEditor(root, fakeHost())
    const heads = [...root.querySelectorAll('thead th')].map((th) => norm(th.textContent)).slice(0, 4)
    expect(heads).toEqual(['Term', 'Part of speech', 'Translation', 'Comment'])
    expect(visibleTerms()).toEqual(['course', 'quiz', 'lesson', 'post', 'post'])

    const pos = cell(1, 'pos')
    pos.focus()
    key(pos, 'Enter')
    const options = [...pos.querySelectorAll('option')].map((o) => o.value)
    expect(options).toEqual(['', ...GLOSSARY_POS])
    expect(pos.querySelector('select')!.value).toBe('noun')
  })

  it('commits a cell on Enter, marks the row changed and moves down', async () => {
    const ed = await mountEditor(root, fakeHost())
    expect(count()).toBe('0 changed · 0 added')
    edit(1, 'translation', 'eğitim')
    expect(norm(cell(1, 'translation').textContent)).toBe('eğitim')
    expect(cell(1, 'term').classList.contains('ge-changed')).toBe(true)
    expect(count()).toBe('1 changed · 0 added')
    expect(document.activeElement).toBe(cell(2, 'translation'))
    expect(diffOf(ed.model()).changed).toHaveLength(1)
  })

  it('cancels a cell edit on Escape', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(1, 'translation')
    td.focus()
    key(td, 'Enter')
    const input = td.querySelector('input')!
    input.value = 'eğitim'
    key(input, 'Escape')
    expect(cell(1, 'translation').querySelector('input')).toBeNull()
    expect(norm(cell(1, 'translation').textContent)).toBe('kurs')
    expect(count()).toBe('0 changed · 0 added')
    expect(document.activeElement).toBe(cell(1, 'translation'))
  })

  it('keeps what was typed when another cell of the same row is clicked, and lands there', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(1, 'translation')
    td.focus()
    key(td, 'Enter')
    td.querySelector('input')!.value = 'eğitim'
    cell(1, 'notes').focus()
    expect(norm(cell(1, 'translation').textContent)).toBe('eğitim')
    expect(document.activeElement).toBe(cell(1, 'notes'))
    expect(count()).toBe('1 changed · 0 added')
  })

  it('starts editing on a printable key, replacing the value with it', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(3, 'notes')
    td.focus()
    key(td, 'x')
    expect(td.querySelector('input')!.value).toBe('x')
  })

  describe('a click in a cell', () => {
    const open = () => root.querySelector<HTMLInputElement | HTMLSelectElement>('.ge-editing input, .ge-editing select')
    const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    afterEach(() => void delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint)

    it('opens it at once, with the caret at the end, and the next one keeps what was typed', async () => {
      await mountEditor(root, fakeHost())
      click(cell(1, 'translation'))
      expect(document.activeElement).toBe(open())
      expect([open()!.value, (open() as HTMLInputElement).selectionStart]).toEqual(['kurs', 4])
      open()!.value = 'eğitim'
      click(open()!)
      expect(open()!.value).toBe('eğitim')
      click(cell(2, 'notes'))
      expect([norm(cell(1, 'translation').textContent), open()!.closest('td')]).toEqual(['eğitim', cell(2, 'notes')])
      click(cell(2, 'pos'))
      expect(open()!.tagName).toBe('SELECT')
    })

    it('puts the caret where the click was, when the browser can say', async () => {
      await mountEditor(root, fakeHost())
      const text = cell(1, 'translation').firstChild
      Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: text, offset: 2 }) })
      click(cell(1, 'translation'))
      expect((open() as HTMLInputElement).selectionStart).toBe(2)
    })

    it('opens none for a button in the row, a deleted row, or words that were marked to be copied', async () => {
      await mountEditor(root, fakeHost())
      edit(1, 'translation', 'eğitim')
      click(byText('Revert'))
      expect([open(), norm(cell(1, 'translation').textContent)]).toEqual([null, 'kurs'])
      cell(3, 'term').focus()
      byText('Delete row').click()
      click(cell(3, 'translation'))
      expect(open()).toBeNull()
      const press = (x: number) => cell(2, 'translation').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: 5 }))
      press(40)
      getSelection()!.selectAllChildren(cell(2, 'translation'))
      click(cell(2, 'translation'))
      expect(open()).toBeNull()
      // The next click is no drag, and opens it although the words are still marked.
      press(5)
      click(cell(2, 'translation'))
      expect(open()).not.toBeNull()
    })

    it('shows the list of the parts of speech at once, and opens the cell where a browser refuses that', async () => {
      const show = vi.fn()
      const proto = HTMLSelectElement.prototype as { showPicker?: unknown }
      const before = proto.showPicker
      try {
        proto.showPicker = show
        await mountEditor(root, fakeHost())
        click(cell(1, 'translation'))
        expect(show).not.toHaveBeenCalled()
        click(cell(1, 'pos'))
        expect(show.mock.contexts).toEqual([open()])
        show.mockImplementation(() => { throw new DOMException('no', 'NotAllowedError') })
        click(cell(2, 'pos'))
        expect(open()!.closest('td')).toBe(cell(2, 'pos'))
      } finally {
        proto.showPicker = before
      }
    })
  })

  it('moves focus between cells with the arrow keys and Tab', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(1, 'term')
    td.focus()
    key(td, 'ArrowRight')
    expect(document.activeElement).toBe(cell(1, 'pos'))
    key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement).toBe(cell(2, 'pos'))
    key(document.activeElement!, 'Tab')
    expect(document.activeElement).toBe(cell(2, 'translation'))
    key(document.activeElement!, 'Tab', { shiftKey: true })
    key(document.activeElement!, 'ArrowLeft')
    expect(document.activeElement).toBe(cell(2, 'term'))
  })

  // Tab from an open cell is how a row gets filled in one pass, so the next
  // cell opens too; from a cell that is only in focus, Tab only moves.
  it('commits on Tab from an open cell and opens the next one, wrapping to the next row', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(1, 'term')
    td.focus()
    key(td, 'Enter')
    const input = td.querySelector('input')!
    input.value = 'courses'
    key(input, 'Tab')
    expect(norm(cell(1, 'term').textContent)).toBe('courses')
    const select = cell(1, 'pos').querySelector('select')!
    expect(document.activeElement).toBe(select)
    key(select, 'Tab', { shiftKey: true })
    expect(document.activeElement).toBe(cell(1, 'term').querySelector('input'))
    key(document.activeElement!, 'Escape')
    const notes = cell(1, 'notes')
    notes.focus()
    key(notes, 'Enter')
    key(notes.querySelector('input')!, 'Tab')
    expect(document.activeElement).toBe(cell(2, 'term').querySelector('input'))
  })

  describe('the keys that the tooltips name, in an open cell', () => {
    const type = (value: string) => {
      const td = cell(1, 'translation')
      td.focus()
      key(td, 'Enter')
      const input = td.querySelector('input')!
      input.value = value
      return input
    }

    it.each(['ctrlKey', 'metaKey'])('keep what was typed and add or duplicate a row, with %s', async (held) => {
      const { model } = await mountEditor(root, fakeHost())
      expect(key(type('eğitim'), 'Enter', { [held]: true })).toBe(false)
      expect([count(), model().rows[0]!.translation]).toEqual(['1 changed · 1 added', 'eğitim'])
      const added = document.activeElement!.closest('tr')!
      expect([added.previousElementSibling, (document.activeElement as HTMLElement).dataset.field]).toEqual([cell(1, 'term').closest('tr'), 'term'])
      expect(key(type('kurslar'), 'd', { [held]: true })).toBe(false)
      expect([count(), visibleTerms().slice(0, 2)]).toEqual(['1 changed · 2 added', ['course duplicate', 'course duplicate']])
    })

    it('leave Ctrl+Backspace to the text, which the tooltip says', async () => {
      await mountEditor(root, fakeHost())
      expect(key(type('two words'), 'Backspace', { ctrlKey: true })).toBe(true)
      expect(count()).toBe('0 changed · 0 added')
      expect(byText('Delete row').dataset.tip).toContain('Escape first')
      key(document.activeElement!, 'Escape')
      key(document.activeElement!, 'Backspace', { ctrlKey: true })
      expect(count()).toContain('1 deleted')
    })
  })

  it('keeps the focus on a toggle and on the head of a column, so that a second press takes it back', async () => {
    await mountEditor(root, fakeHost())
    for (const find of [() => byText('local edits'), () => byText('Translation')]) {
      const before = find()
      before.focus()
      before.click()
      expect(find()).not.toBe(before)
      expect(document.activeElement).toBe(find())
      find().click()
      expect(document.activeElement).toBe(find())
    }
    edit(1, 'translation', '')
    byText('problems 1').focus()
    byText('problems 1').click()
    edit(1, 'translation', 'kurs')
    // The last problem is gone, and with it the toggle that is pressed here.
    byText('problems 0').focus()
    byText('problems 0').click()
    expect(document.activeElement).toBe(byText('local edits'))
  })

  describe('the arrow keys', () => {
    const open = () => root.querySelector<HTMLInputElement>('.ge-editing input, .ge-editing select')!
    const at = () => {
      const td = open().closest('td')!
      return [Number(td.closest('tr')!.dataset.id), td.dataset.field]
    }
    /** Opens a cell, with the caret or the marked text at these places. */
    const begin = (id: number, field: string, start?: number, end = start) => {
      cell(id, field).focus()
      key(cell(id, field), 'Enter')
      if (start !== undefined) open().setSelectionRange(start, end!)
    }
    const press = (k: string, init: KeyboardEventInit = {}) => !key(document.activeElement!, k, init)

    it('go up and down in the column at once, keep what was typed, and stop at the first and the last row', async () => {
      const { model } = await mountEditor(root, fakeHost())
      begin(2, 'translation', 2)
      open().value = 'test'
      open().setSelectionRange(2, 2)
      expect(press('ArrowDown')).toBe(true)
      expect([at(), open().value, open().selectionStart]).toEqual([[3, 'translation'], 'ders', 2])
      expect(diffOf(model()).changed.map(({ to }) => to.translation)).toEqual(['test'])
      expect(cell(2, 'term').classList.contains('ge-changed')).toBe(true)
      press('ArrowUp')
      press('ArrowUp')
      expect(at()).toEqual([1, 'translation'])
      open().value = 'x'
      expect(press('ArrowUp')).toBe(true)
      expect([at(), open().value]).toEqual([[1, 'translation'], 'x'])
      begin(5, 'translation')
      press('ArrowDown')
      expect(at()).toEqual([5, 'translation'])
    })

    it('go left from the start and right from the end of the text, and through it in between', async () => {
      await mountEditor(root, fakeHost())
      begin(1, 'translation', 2)
      expect([press('ArrowLeft'), press('ArrowRight'), at()]).toEqual([false, false, [1, 'translation']])
      open().setSelectionRange(4, 4)
      expect(press('ArrowLeft')).toBe(false)
      expect(press('ArrowRight')).toBe(true)
      expect([at(), open().selectionStart]).toEqual([[1, 'notes'], 0])
      begin(1, 'translation', 0)
      expect(press('ArrowRight')).toBe(false)
      open().setSelectionRange(0, 0)
      press('ArrowLeft')
      expect(at()).toEqual([1, 'pos'])
      press('ArrowLeft')
      // At its end, so that the next press goes on through the text.
      expect([at(), open().selectionStart]).toEqual([[1, 'term'], 'course'.length])
    })

    it('go from the last cell of a row to the first of the next and back, and nowhere from the ends of the table', async () => {
      await mountEditor(root, fakeHost())
      begin(1, 'notes')
      press('ArrowRight')
      expect(at()).toEqual([2, 'term'])
      open().setSelectionRange(0, 0)
      press('ArrowLeft')
      expect(at()).toEqual([1, 'notes'])
      begin(1, 'term', 0)
      press('ArrowLeft')
      expect(at()).toEqual([1, 'term'])
      begin(5, 'notes')
      press('ArrowRight')
      expect([at(), document.querySelectorAll('tbody tr').length]).toEqual([[5, 'notes'], 5])
    })

    it('are left to the field with marked text, with another key held, and while a word is composed', async () => {
      await mountEditor(root, fakeHost())
      begin(2, 'translation', 0, 5)
      expect([press('ArrowLeft'), press('ArrowRight')]).toEqual([false, false])
      open().setSelectionRange(0, 0)
      for (const held of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) {
        for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowDown']) expect(press(k, held)).toBe(false)
      }
      expect(at()).toEqual([2, 'translation'])
    })

    it('leave the list of the parts of speech as any cell, and never choose in it', async () => {
      await mountEditor(root, fakeHost())
      begin(2, 'pos')
      press('ArrowDown')
      expect(at()).toEqual([3, 'pos'])
      press('ArrowUp')
      press('ArrowRight')
      expect(at()).toEqual([2, 'translation'])
      begin(2, 'pos')
      press('ArrowLeft')
      expect(at()).toEqual([2, 'term'])
      begin(2, 'pos')
      // This opens the list, on every system.
      expect(press('ArrowDown', { altKey: true })).toBe(false)
      expect(count()).toBe('0 changed · 0 added')
    })

    it('turn round in a text that is written from the right', async () => {
      await mountEditor(root, fakeHost())
      begin(1, 'translation', 0)
      expect(open().dir).toBe('auto')
      open().value = 'محتوى'
      open().style.direction = 'rtl'
      open().setSelectionRange(0, 0)
      expect(press('ArrowLeft')).toBe(false)
      open().setSelectionRange(5, 5)
      press('ArrowLeft')
      expect(at()).toEqual([1, 'pos'])
    })

    it('go by the rows and columns that are shown, and by a deleted one without opening it', async () => {
      await mountEditor(root, fakeHost({}, { settings: { load: async () => ({ ...DEFAULT_SETTINGS, sort: 'term-desc', columns: { pos: false, notes: true } }), save: async () => {} } }))
      expect(visibleTerms()).toEqual(['quiz', 'post', 'post', 'lesson', 'course'])
      begin(2, 'term')
      press('ArrowRight')
      expect(at()).toEqual([2, 'translation'])
      cell(4, 'term').focus()
      byText('Delete row').click()
      begin(2, 'term')
      press('ArrowDown')
      expect([open(), document.activeElement]).toEqual([null, cell(4, 'term')])
      press('ArrowDown')
      expect(document.activeElement).toBe(cell(5, 'term'))
    })

    it('go round the end of a row from a cell that is only in focus too', async () => {
      await mountEditor(root, fakeHost())
      cell(1, 'notes').focus()
      press('ArrowRight')
      expect(document.activeElement).toBe(cell(2, 'term'))
      press('ArrowLeft')
      expect(document.activeElement).toBe(cell(1, 'notes'))
      cell(1, 'term').focus()
      press('ArrowLeft')
      expect(document.activeElement).toBe(cell(1, 'term'))
    })
  })

  it('disables Save while a problem remains, and says how many', async () => {
    await mountEditor(root, fakeHost())
    edit(1, 'translation', '')
    const save = byText('Save')
    expect(save.disabled).toBe(true)
    expect(norm(root.querySelector('.ge-reason')?.textContent)).toContain('Fix 1 row first: “course” (empty translation)')
    expect(norm(cell(1, 'translation').textContent)).toBe('empty translation')
    expect(byText('problems 1')).toBeDefined()
  })

  it('filters as the search is typed, over term, translation and comment', async () => {
    await mountEditor(root, fakeHost())
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!
    search.value = 'sın'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    expect(visibleTerms()).toEqual(['quiz'])
    search.value = 'test'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    expect(visibleTerms()).toEqual(['quiz'])
  })

  it('says how to begin in a glossary with nothing in it, and that nothing matches in any other', async () => {
    const empty = () => root.querySelector<HTMLElement>('.ge-empty')!
    await mountEditor(root, fakeHost({ rows: [] }))
    expect([empty().hidden, empty().textContent]).toEqual([false, 'No terms yet. Add row begins the first one.'])
    root.querySelector<HTMLElement>('.ge-empty [data-action="add"]')!.click()
    expect(empty().hidden).toBe(true)
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!
    search.value = 'zzz'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    expect([empty().hidden, empty().textContent]).toEqual([false, 'No rows match.'])
  })

  const posFilter = () => root.querySelector<HTMLSelectElement>('select[aria-label="Filter by part of speech"]')!
  const choose = (pos: string) => {
    posFilter().value = pos
    posFilter().dispatchEvent(new Event('change', { bubbles: true }))
  }

  it('filters by the part of speech in a list, beside the other filters', async () => {
    await mountEditor(root, fakeHost())
    expect([...posFilter().options].map((o) => [o.value, o.text])).toEqual([['', 'All parts of speech'], ['noun', 'noun'], ['verb', 'verb']])
    choose('verb')
    expect(visibleTerms()).toEqual(['post'])
    choose('noun')
    byText('local edits').click()
    expect(byText('local edits').getAttribute('aria-pressed')).toBe('true')
    expect(visibleTerms()).toEqual(['quiz'])
    choose('')
    expect(visibleTerms()).toEqual(['quiz'])
    byText('local edits').click()
    expect(visibleTerms()).toHaveLength(5)
  })

  it('keeps the list that is in use, and the choice in it when its last row is gone', async () => {
    await mountEditor(root, fakeHost())
    const list = posFilter()
    choose('verb')
    list.focus()
    const [option] = [...list.options]
    edit(5, 'translation', 'yayınla')
    expect([posFilter(), list.options[0]]).toEqual([list, option])
    cell(5, 'term').focus()
    byText('Delete row').click()
    expect(list.value).toBe('verb')
    choose('')
    expect([...list.options].map((o) => o.value)).toEqual(['', 'noun'])
  })

  it('lists added, changed and deleted rows in Changes', async () => {
    await mountEditor(root, fakeHost())
    edit(1, 'translation', 'eğitim')
    cell(3, 'term').focus()
    byText('Delete').click()
    expect(root.querySelector('tr[data-id="3"]')!.classList.contains('ge-deleted')).toBe(true)
    byText('Add row').click()
    expect(count()).toBe('1 changed · 1 added · 1 deleted')
    byText('Changes').click()
    const dialog = root.querySelector('[role="dialog"]')!
    const text = norm(dialog.textContent)
    expect(text).toContain('kurs → eğitim')
    expect(text).toContain('lesson')
    expect(text).toMatch(/Added/)
    key(dialog, 'Escape')
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  // The server refuses the old stamp, so nothing is written twice.
  it('sends the old stamp again when the glossary could not be read after a save, and says that it is saved', async () => {
    const host = fakeHost()
    await mountEditor(root, host)
    edit(1, 'translation', 'eğitim')
    host.load = async () => { throw new Error('No answer.') }
    byText('Save').click()
    await flush()
    const status = root.querySelector('.ge-status')!
    expect(norm(status.textContent)).toBe('Saved. But the glossary could not be loaded again: No answer. Load it again')
    byText('Save').click()
    await flush()
    expect(host.saves.map(({ stamp }) => stamp)).toEqual(['s1', 's1'])
    host.load = async () => ({ mode: 'db', locale: 'tr', rows: ROWS, stamp: 's2' })
    status.querySelector<HTMLElement>('[data-action="reload"]')!.click()
    await flush()
    expect(count()).toBe('0 changed · 0 added')
  })

  it('takes the text of an open cell with it when the page goes away', async () => {
    const kept: string[] = []
    await mountEditor(root, fakeHost({}, { persist: (m) => void kept.push(m.rows[0]!.translation) }))
    const td = cell(1, 'translation')
    td.focus()
    key(td, 'Enter')
    td.querySelector('input')!.value = 'yarım'
    window.dispatchEvent(new Event('pagehide'))
    expect(kept).toEqual(['yarım'])
  })

  it('saves through the host with the stamp it loaded', async () => {
    const host = fakeHost()
    await mountEditor(root, host)
    edit(1, 'translation', 'eğitim')
    byText('Save').click()
    await flush()
    expect(host.saves).toHaveLength(1)
    expect(host.saves[0]!.stamp).toBe('s1')
    expect(diffOf(host.saves[0]!.m).changed[0]!.to.translation).toBe('eğitim')
  })

  it('refuses edits, row operations and discard while a save is in flight, so none is lost', async () => {
    for (const mode of ['csv', 'db'] as const) {
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
      let finish!: (r: SaveResult) => void
      const host = fakeHost(mode === 'csv' ? { mode, rows: ROWS.map(({ origin: _o, ...r }) => r), stamp: undefined } : {}, {
        save: () => new Promise<SaveResult>((r) => { finish = r }),
      })
      await mountEditor(root, host)
      edit(1, 'translation', 'eğitim')
      byText('Save').click()
      const td = cell(3, 'translation')
      td.focus()
      key(td, 'Enter')
      expect(td.querySelector('input')).toBeNull()
      key(td, 'x')
      expect(td.querySelector('input')).toBeNull()
      byText('Add row').click()
      byText('Delete row').click()
      expect(count()).toBe('1 changed · 0 added')
      if (mode === 'db') {
        byText('Discard all local edits').click()
        expect(root.querySelector('[role="alertdialog"]')).toBeNull()
        expect(host.discards).toEqual([])
      }
      finish({ ok: true })
      await flush()
      await flush()
      const after = cell(3, 'translation')
      after.focus()
      key(after, 'Enter')
      expect(after.querySelector('input')).not.toBeNull()
    }
  })

  it('keeps a toolbar control in place when focusing it ends an edit, so the click lands', async () => {
    await mountEditor(root, fakeHost())
    const td = cell(1, 'translation')
    td.focus()
    key(td, 'Enter')
    td.querySelector('input')!.value = 'eğitim'
    const local = byText('local edits')
    local.focus()
    expect(count()).toBe('1 changed · 0 added')
    expect(local.isConnected).toBe(true)
    local.click()
    expect(visibleTerms()).toEqual(['course', 'quiz'])

    local.click()
    const again = cell(2, 'translation')
    again.focus()
    key(again, 'Enter')
    again.querySelector('input')!.value = ''
    const discard = byText('Discard all local edits')
    discard.focus()
    expect(discard.isConnected).toBe(true)
    discard.click()
    expect(root.querySelector('[role="alertdialog"]')).not.toBeNull()
  })

  describe('Export CSV', () => {
    const ODD = [
      eff('Hello, world', 'Merhaba, dünya', '', 'wporg', 'A "quoted" note, with a comma'), eff('"quote"', 'tırnak “içinde”'), eff('=SUM(A1)', '-1+2', '', 'added', '@home'), eff('İçerik', '内容', 'noun', 'changed'),
    ]
    let files: Array<{ name: string; text: string }>
    const host = (loaded: Partial<LoadedGlossary> = {}, over: Partial<EditorHost> = {}) => {
      files = []
      return fakeHost(loaded, { download: (name, text) => void files.push({ name, text }), ...over })
    }
    const status = () => norm(root.querySelector('.ge-status')?.textContent)

    it('gives a file that changes nothing when it is imported again, whatever is in a cell', async () => {
      const { model } = await mountEditor(root, host({ rows: ODD, locale: 'nl/formal' }, { openFile: async () => importedFrom(files[0]!, 'nl/formal') }))
      edit(4, 'notes', 'one\r\nline\t only')
      byText('Export CSV').click()
      const { name, text } = files[0]!
      const now = new Date()
      expect(name).toBe(`glossary-nl-formal-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.csv`)
      expect(text.split('\n')).toHaveLength(ODD.length + 2)
      expect(text).toMatch(/^en,nl,pos,description\n/)
      const before = JSON.stringify(model())
      byText('Import CSV').click()
      await flush()
      expect(JSON.stringify(model())).toBe(before)
      expect(root.querySelector<HTMLElement>('.ge-notice')!.hidden).toBe(true)
    })

    it('is what the table holds, unsaved changes included, which it says', async () => {
      await mountEditor(root, host())
      byText('Export CSV').click()
      expect(status()).toMatch(/^Exported 5 rows to glossary-tr-[\d-]+\.csv\.$/)
      const td = cell(1, 'translation')
      td.focus()
      key(td, 'Enter')
      td.querySelector('input')!.value = 'eğitim'
      byText('Export CSV').click()
      expect(status()).toMatch(/^Exported 5 rows to \S+\.csv\. 1 unsaved change is in the file, but not in your glossary until you save\.$/)
      expect(files[1]!.text).toContain('course,eğitim,noun,')
      cell(3, 'term').focus()
      byText('Delete row').click()
      byText('Export CSV').click()
      expect(files[2]!.text).not.toContain('lesson')
      expect(count()).toBe('1 changed · 0 added · 1 deleted')
    })

    it('gives no file that an import would refuse', async () => {
      await mountEditor(root, host())
      edit(1, 'translation', '')
      // Not disabled, or nobody could ask it why.
      expect(byText('Export CSV').getAttribute('aria-disabled')).toBe('true')
      byText('Export CSV').click()
      expect(files).toEqual([])
      expect(status()).toBe('Not exported. Fix the marked rows first.')
    })

    // There the file is what is edited, and Save writes it.
    it('is offered for the glossary of polyglots alone', async () => {
      await mountEditor(root, host({ mode: 'csv' }))
      expect(byText('Export CSV')).toBeUndefined()
    })
  })

  describe('the toolbar', () => {
    const tip = () => root.querySelector<HTMLElement>('[role="tooltip"]')!
    const full = () => fakeHost({}, { download: () => {}, openFile: async () => undefined, close: () => {} })
    const tools = () => [...root.querySelectorAll<HTMLButtonElement>('.ge-tools button')].filter((b) => !b.hidden)

    it('has an icon and a name for each action, and the word itself on the main one', async () => {
      await mountEditor(root, full())
      expect(tools().map((b) => [b.getAttribute('aria-label') ?? '', norm(b.textContent)])).toEqual([
        ['Add row', ''], ['Duplicate row', ''], ['Delete row', ''], ['Import CSV', ''], ['Export CSV', ''], ['Discard all local edits', ''],
        ['Settings', ''], ['Changes', ''], ['', 'Save'], ['Close', ''],
      ])
      for (const button of tools()) {
        const svg = button.querySelector('svg')!
        expect(['width', 'height', 'stroke', 'aria-hidden', 'focusable'].map((name) => svg.getAttribute(name))).toEqual(['18', '18', 'currentColor', 'true', 'false'])
        expect(button.tabIndex).toBe(0)
      }
    })

    it('says what a button does, and its key, on hover and on focus', async () => {
      await mountEditor(root, full())
      expect(tip().hidden).toBe(true)
      const [add, duplicate] = tools() as [HTMLButtonElement, HTMLButtonElement]
      add.querySelector('svg')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      expect([tip().hidden, norm(tip().textContent)]).toEqual([false, 'Add row below the focused one Ctrl+Enter'])
      expect(add.getAttribute('aria-describedby')).toBe(tip().id)
      add.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
      expect([tip().hidden, add.hasAttribute('aria-describedby')]).toEqual([true, false])
      duplicate.focus()
      expect([tip().hidden, tip().querySelector('kbd')!.textContent]).toEqual([false, 'Ctrl+D'])
      key(duplicate, 'Escape')
      expect(tip().hidden).toBe(true)
      duplicate.blur()
      duplicate.focus()
      duplicate.click()
      expect(tip().hidden).toBe(true)
    })

    it('shows the discard only while there is something to discard, and asks first', async () => {
      await mountEditor(root, fakeHost({ localEdits: 0 }))
      expect(byText('Discard all local edits')).toBeUndefined()
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
      const host = fakeHost({ localEdits: 2 })
      await mountEditor(root, host)
      expect(byText('Discard all local edits').className).toContain('ge-danger-text')
      byText('Discard all local edits').click()
      expect(root.querySelector('[role="alertdialog"]')!.textContent).toContain('Discard 2 local edits')
      expect(host.discards).toEqual([])
    })
  })

  it('stops warning on leaving once the editor is closed', async () => {
    const host = fakeHost({}, { close: vi.fn() })
    await mountEditor(root, host)
    edit(1, 'translation', 'eğitim')
    byText('Close').click()
    byText('Close without saving').click()
    expect(host.close).toHaveBeenCalled()
    const ev = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  it('shows the reload message when the save is stale', async () => {
    const host = fakeHost({}, {
      save: async (): Promise<SaveResult> => ({ ok: false, reason: 'stale', message: 'The glossary changed on disk.' }),
    })
    await mountEditor(root, host)
    edit(1, 'translation', 'eğitim')
    byText('Save').click()
    await flush()
    const status = norm(root.querySelector('.ge-status')?.textContent)
    expect(status).toContain('The glossary changed on disk.')
    expect(status).toMatch(/Reload/)
    expect(count()).toBe('1 changed · 0 added')
  })

  // The glossary changed elsewhere: the way on must not cost what was typed.
  describe('after a refusal because the glossary has changed', () => {
    const stale: SaveResult = { ok: false, reason: 'stale', message: 'The glossary changed on disk.' }
    const status = () => norm(root.querySelector('.ge-status')?.textContent)
    const notice = () => norm(root.querySelector('.ge-notice')?.textContent)
    const isAdded = (term: string, translation: string) => ({ term, pos: '', translation, notes: '' })
    let now: LoadedGlossary
    let answers: SaveResult[]
    let host: FakeHost
    beforeEach(() => {
      now = { mode: 'db', locale: 'tr', rows: ROWS, stamp: 's1' }
      answers = [stale]
      host = fakeHost({}, { load: async () => now, persist: vi.fn() })
      const save = host.save
      host.save = async (m, stamp) => (await save(m, stamp), answers.shift() ?? { ok: true })
    })
    /** Changes one row, deletes another, adds a third, and is refused. */
    async function refused(): Promise<() => EditorModel> {
      const { model } = await mountEditor(root, host)
      edit(1, 'translation', 'eğitim')
      cell(3, 'term').focus()
      byText('Delete row').click()
      byText('Add row').click()
      const { id } = model().rows.find(({ origin }) => origin === 'new')!
      edit(id, 'term', 'page')
      edit(id, 'translation', 'sayfa')
      byText('Save').click()
      await flush()
      return model
    }
    const press = async (text: string) => {
      byText(text).click()
      await flush()
    }

    it('puts the changes back on the glossary as it is now, to be saved with its stamp', async () => {
      const model = await refused()
      expect(status()).toBe('The glossary changed on disk. Reload to see the current glossary; your edits on this page are not saved. Reload and put 3 unsaved changes back Reload, dropping 3 unsaved changes')
      now = { ...now, stamp: 's9', rows: [eff('new', 'yeni'), ...ROWS] }
      await press('Reload and put')
      expect(diffOf(model())).toEqual({
        added: [isAdded('page', 'sayfa')],
        changed: [{ from: eff('course', 'kurs'), to: { term: 'course', pos: 'noun', translation: 'eğitim', notes: '' } }],
        deleted: [eff('lesson', 'ders')],
      })
      expect(status()).toBe('The glossary is loaded again, with 3 unsaved changes put back.')
      expect(notice()).toBe('')
      // A host that keeps unsaved work has it again too.
      expect(host.persist).toHaveBeenLastCalledWith(model())
      await press('Save')
      expect(host.saves.at(-1)!.stamp).toBe('s9')
      expect(status()).toBe('Saved.')
    })

    it('names what does not fit any more, with what was typed', async () => {
      const model = await refused()
      now = { ...now, rows: [eff('course', 'ders'), eff('lesson', 'konu')] }
      await press('Reload and put')
      expect(diffOf(model())).toEqual({ added: [isAdded('page', 'sayfa')], changed: [], deleted: [] })
      expect(status()).toBe('The glossary is loaded again, with 1 unsaved change put back.')
      expect(notice()).toBe('2 of your changes are left out, because their terms have changed since: course → eğitim; lesson → deleted.')
    })

    it('takes a change that was made elsewhere as well for done', async () => {
      const model = await mountEditor(root, host).then((mounted) => mounted.model)
      edit(1, 'translation', 'eğitim')
      await press('Save')
      now = { ...now, rows: [eff('course', 'eğitim', 'noun', 'changed')] }
      await press('Reload and put')
      expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
      expect([status(), notice()]).toEqual(['The glossary is loaded again. Your changes are in it already.', ''])
    })

    // Put in once more, it would be a duplicate of its own, and hold up every save.
    it('takes a term that somebody else has added as well, and a row that is gone already, for done', async () => {
      const model = await refused()
      now = { ...now, stamp: 's9', rows: [eff('course', 'kurs'), { ...eff('page', 'sayfa', '', 'added') }] }
      await press('Reload and put')
      expect(diffOf(model())).toMatchObject({ added: [], changed: [{ to: { term: 'course', translation: 'eğitim' } }], deleted: [] })
      expect([status(), notice()]).toEqual(['The glossary is loaded again, with 1 unsaved change put back.', ''])
      await press('Save')
      expect(status()).toBe('Saved.')
    })

    // wp.org has taken it over, or a local edit was made of it: the row is the same to a person.
    it('finds a row again that says the same and comes from elsewhere now', async () => {
      const model = await mountEditor(root, host).then((mounted) => mounted.model)
      edit(1, 'translation', 'eğitim')
      await press('Save')
      now = { ...now, rows: [eff('course', 'kurs', 'noun', 'added')] }
      await press('Reload and put')
      expect(diffOf(model()).changed).toMatchObject([{ from: { origin: 'added' }, to: { translation: 'eğitim' } }])
    })

    it('drops them where that is what the person wants', async () => {
      const model = await refused()
      await press('Reload, dropping')
      expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
    })

    it('keeps them on the page, with both ways on, when the glossary cannot be loaded', async () => {
      const model = await refused()
      const { load } = host
      host.load = async () => Promise.reject(new Error('Not answering.'))
      await press('Reload and put')
      expect(status()).toBe('Not answering. Reload and put 3 unsaved changes back Reload, dropping 3 unsaved changes')
      host.load = load
      await press('Reload and put')
      expect(diffOf(model()).added).toHaveLength(1)
      expect(status()).toContain('3 unsaved changes put back')
    })

    it('does so for a CSV too', async () => {
      now = { mode: 'csv', locale: 'tr', stamp: 'a', rows: [{ term: 'post', pos: 'noun', translation: 'yazı', notes: '' }] }
      const { model } = await mountEditor(root, host)
      edit(1, 'translation', 'gönderi')
      await press('Save')
      now = { ...now, stamp: 'b', rows: [{ term: 'new', pos: '', translation: 'yeni', notes: '' }, ...now.rows] }
      await press('Reload and put')
      expect(model().mode).toBe('csv')
      expect(currentRows(model()).map(({ translation }) => translation)).toEqual(['yeni', 'gönderi'])
      await press('Save')
      expect([host.saves.at(-1)!.stamp, status(), count()]).toEqual(['b', 'Saved.', '0 changed · 0 added'])
    })

    it('puts nothing into the glossary of another locale, and names it all', async () => {
      const model = await refused()
      now = { ...now, locale: 'de', rows: [eff('course', 'kurs')] }
      await press('Reload and put')
      expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
      expect(status()).toBe('The glossary is loaded again.')
      expect(notice()).toBe('This is the glossary for de now. Your changes were for tr and are not in it: course → eğitim; lesson → deleted; page → sayfa.')
    })

    // The page still counts what was written among its changes, and put back
    // each added term would be there twice.
    it('offers no way back for changes that were saved and only not loaded again', async () => {
      answers = [{ ok: true }, stale]
      const { load } = host
      const { model } = await mountEditor(root, host)
      edit(1, 'translation', 'eğitim')
      host.load = async () => Promise.reject(new Error('Not answering.'))
      await press('Save')
      host.load = load
      await press('Save')
      expect(status()).toBe('The glossary changed on disk. Your last save or discard went through. Load the glossary again to go on; what you changed after that is dropped. Load it again')
      now = { ...now, rows: [eff('course', 'eğitim')] }
      await press('Load it again')
      expect(diffOf(model()).changed).toEqual([])
      expect(status()).toBe('')
    })

    it('has the way on after a discard as well', async () => {
      host.discard = async () => stale
      await mountEditor(root, host)
      await press('Discard all local edits')
      await press('Discard 1')
      expect(status()).toBe('The glossary changed on disk. Reload to see the current glossary. Reload')
      edit(1, 'translation', 'eğitim')
      await press('Discard all local edits')
      await press('Discard 1')
      expect(status()).toContain('Reload and put 1 unsaved change back')
    })
  })

  it('asks before discarding the local edits, naming the count, then calls the host', async () => {
    const host = fakeHost()
    await mountEditor(root, host)
    byText('Discard all local edits').click()
    expect(host.discards).toEqual([])
    const dialog = root.querySelector('[role="alertdialog"]')!
    expect(norm(dialog.textContent)).toContain('1 local edit')
    byText('Discard 1').click()
    await flush()
    expect(host.discards).toEqual(['s1'])
  })

  // A local delete of a wp.org row is an edit too, but leaves no row on the
  // page to count: the server's count is the one Discard removes.
  it('names the count the server gives, which includes deletes the rows cannot show', async () => {
    const host = fakeHost({ rows: ROWS.map((r) => ({ ...r, origin: 'wporg' as const })), localEdits: 3 })
    await mountEditor(root, host)
    byText('Discard all local edits').click()
    const dialog = root.querySelector('[role="alertdialog"]')!
    expect(norm(dialog.textContent)).toContain('3 local edits')
  })

  // Editing makes no requests, and the server stops after its idle time with
  // none; the ping is what keeps a long edit's Save from finding it gone.
  it('pings the host every five minutes while open, and stops once closed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const ping = vi.fn()
      const host = fakeHost({}, { ping, close: () => {} })
      await mountEditor(root, host)
      vi.advanceTimersByTime(5 * 60_000 - 1)
      expect(ping).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(ping).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(5 * 60_000)
      expect(ping).toHaveBeenCalledTimes(2)
      byText('Close').click()
      vi.advanceTimersByTime(15 * 60_000)
      expect(ping).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers no discard or local edits chip for a CSV', async () => {
    await mountEditor(root, fakeHost({ mode: 'csv', rows: ROWS.map(({ origin: _o, ...r }) => r), stamp: undefined }))
    expect(byText('Discard all local edits')).toBeUndefined()
    expect(byText('local edits')).toBeUndefined()
  })

  it('warns before leaving while changes are unsaved', async () => {
    await mountEditor(root, fakeHost())
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    edit(1, 'translation', 'eğitim')
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
  })

  // The analysis is the maintainer's own tool, so nothing on the page offers
  // it: it arrives only as a polyglots:analysis event on the root, which the
  // console snippet in ~/Downloads dispatches.
  const ANALYSIS = {
    version: 1,
    rows: [{ en: 'quiz', pos: 'noun', proposed: 'sınav', confidence: 'contested', occurrences: { 'a.po': 3 },
      currentRenderings: [{ text: 'test', count: 80 }], glossary: [], otherPlugins: [{ project: 'tutor', tr: 'sınav' }],
      tm: [], examples: ['Start Quiz'], reason: '' }],
  }
  const sendAnalysis = (detail: unknown) => root.dispatchEvent(new CustomEvent('polyglots:analysis', { detail }))

  describe('the line of the focused row', () => {
    const line = () => root.querySelector<HTMLElement>('.ge-line')!
    const text = () => norm(line().querySelector('.ge-line-text')!.textContent)
    const more = () => line().querySelector<HTMLButtonElement>('button')!
    /** happy-dom lays nothing out, so what is cut has to be said. */
    const cutAt = (width: number) => {
      const el = line().querySelector('.ge-line-text')!
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
      Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => el.textContent!.length })
    }

    it('says where the row comes from and what is wrong with it, in place of the panel', async () => {
      await mountEditor(root, fakeHost())
      expect([root.querySelector<HTMLElement>('.ge-panel')!.hidden, line().hidden]).toEqual([true, false])
      cell(1, 'term').focus()
      expect(text()).toMatch(/^course · noun/)
      edit(1, 'translation', '')
      cell(1, 'term').focus()
      expect(text()).toContain('empty translation')
      cell(2, 'term').focus()
      expect(text()).toMatch(/^quiz.*local edit/i)
    })

    it('gives way to the panel when an analysis can fill that', async () => {
      await mountEditor(root, fakeHost())
      sendAnalysis(ANALYSIS)
      expect([root.querySelector<HTMLElement>('.ge-panel')!.hidden, line().hidden]).toEqual([false, true])
    })

    it('is told to a screen reader once for a row, and not for a cell or a key in it', async () => {
      await mountEditor(root, fakeHost())
      const said = line().querySelector('.ge-line-text')!
      expect([said.getAttribute('aria-live'), said.getAttribute('aria-atomic')]).toEqual(['polite', 'true'])
      cell(1, 'term').focus()
      const first = said.firstChild
      cell(1, 'translation').focus()
      key(cell(1, 'translation'), 'Enter')
      const input = cell(1, 'translation').querySelector('input')!
      input.value = 'x'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      key(input, 'Escape')
      expect(said.firstChild).toBe(first)
      cell(2, 'translation').focus()
      expect(said.firstChild).not.toBe(first)
    })

    it('opens to all of a text that is cut, until another row has the focus', async () => {
      await mountEditor(root, fakeHost())
      cutAt(10_000)
      cell(1, 'term').focus()
      expect(more().hidden).toBe(true)
      cutAt(5)
      cell(2, 'term').focus()
      expect([more().hidden, more().textContent, more().getAttribute('aria-expanded')]).toEqual([false, 'Show all', 'false'])
      more().click()
      expect([line().classList.contains('ge-open'), more().textContent, more().getAttribute('aria-expanded')]).toEqual([true, 'Show less', 'true'])
      cell(3, 'term').focus()
      expect([line().classList.contains('ge-open'), more().getAttribute('aria-expanded')]).toEqual([false, 'false'])
    })
  })

  it('takes one Escape for one thing: the open cell, and then the open line', async () => {
    await mountEditor(root, fakeHost())
    const line = root.querySelector<HTMLElement>('.ge-line')!
    const isOpen = () => line.classList.contains('ge-open')
    cell(1, 'translation').focus()
    line.querySelector('button')!.click()
    key(cell(1, 'translation'), 'Enter')
    cell(1, 'translation').querySelector('input')!.value = 'x'
    key(document.activeElement!, 'Escape')
    expect([cell(1, 'translation').textContent, isOpen()]).toEqual(['kurs', true])
    expect(key(document.activeElement!, 'Escape')).toBe(false)
    expect(isOpen()).toBe(false)
    expect(key(document.activeElement!, 'Escape')).toBe(true)
  })

  it('keeps a cell that is reached upwards from under the head of the table', () => {
    // The head stays in place over the rows; only a browser can show the rest.
    expect(EDITOR_CSS).toMatch(/\.ge-scroll \{[^}]*scroll-padding-top: \d+px/)
  })

  it('offers no analysis control of its own', async () => {
    await mountEditor(root, fakeHost({ mode: 'csv' }))
    expect(root.querySelector('[data-action="sidecar"]')).toBeNull()
    expect(root.textContent).not.toContain('Open analysis')
  })

  it('shows an analysis sent as an event in the evidence panel, with a contested chip', async () => {
    await mountEditor(root, fakeHost())
    sendAnalysis(ANALYSIS)
    cell(2, 'translation').focus()
    const panel = norm(root.querySelector('.ge-panel')?.textContent)
    expect(panel).toContain('contested')
    expect(panel).toContain('test ×80')
    expect(panel).toContain('tutor: sınav')
    expect(panel).toMatch(/local edit/i)
    byText('contested 1').click()
    expect(visibleTerms()).toEqual(['quiz'])
  })

  it('keeps the analysis across the reload a save makes, and words a bad one as a notice', async () => {
    await mountEditor(root, fakeHost())
    sendAnalysis(ANALYSIS)
    edit(1, 'translation', 'eğitim')
    byText('Save').click()
    await flush()
    await flush()
    expect(byText('contested 1')).toBeDefined()
    sendAnalysis({ version: 2, rows: [] })
    expect(norm(root.querySelector('.ge-notice')?.textContent)).toContain('The analysis file was not loaded')
  })

  it('shows an imported CSV as unsaved edits', async () => {
    const host = fakeHost({}, {
      openFile: async () => ({ mode: 'csv', locale: 'tr', rows: [{ term: 'lesson', pos: 'noun', translation: 'konu', notes: '' }] }),
    })
    await mountEditor(root, host)
    byText('Import CSV').click()
    await flush()
    expect(count()).toBe('0 changed · 1 added · 1 deleted')
  })

  it('offers Import CSV on the local server\'s page in db mode, and an import marks the rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ mode: 'db', locale: 'tr', rows: ROWS, stamp: 's1' }), { status: 200 })))
    const host = localHost('http://127.0.0.1:4100/tok/', async () => ({
      name: 'terms.csv',
      text: 'en,tr,pos,description\nlesson,konu,noun,\n',
    }))
    try {
      await mountEditor(root, host)
      byText('Import CSV').click()
      await new Promise((r) => setTimeout(r, 10))
      expect(count()).toBe('0 changed · 1 added · 1 deleted')
      expect(root.querySelector('tbody tr.ge-deleted td[data-field="translation"]')?.textContent).toBe('ders')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // wp.org's own glossary has case-only twins. Saving an unrelated edit must
  // not wait on rows the person never touched.
  it('shows untouched wp.org duplicates in db mode without holding back a save', async () => {
    const host = fakeHost({ rows: [eff('Post', 'yazı'), eff('post', 'yazı'), eff('course', 'kurs')] })
    await mountEditor(root, host)
    edit(3, 'translation', 'eğitim')
    expect(byText('problems 2')).toBeDefined()
    expect(byText('Save').disabled).toBe(false)
    expect(root.querySelector<HTMLElement>('.ge-reason')!.hidden).toBe(true)
    edit(2, 'notes', 'a note')
    expect(byText('Save').disabled).toBe(true)
    expect(norm(root.querySelector('.ge-reason')?.textContent)).toContain('Fix 2 rows first')
  })

  it('marks a cell with a hint, says what it is, and saves all the same', async () => {
    const host = fakeHost({ rows: [eff('term', 'група (таксономії)'), eff('post', 'запис')] })
    await mountEditor(root, host)
    expect(norm(cell(1, 'translation').textContent)).toBe('група (таксономії) hint')
    expect(cell(1, 'translation').title).toContain('a note in brackets')
    expect(norm(cell(2, 'translation').textContent)).toBe('запис')
    cell(1, 'term').focus()
    expect(norm(root.querySelector('.ge-line')!.textContent)).toContain('Hint: a note in brackets')
    byText('hints 1').click()
    expect(visibleTerms()).toEqual(['term'])
    edit(1, 'translation', 'група (таксономій)')
    expect((byText('Save') as HTMLButtonElement).disabled).toBe(false)
    byText('Save').click()
    await flush()
    expect(host.saves).toHaveLength(1)
  })

  // Nobody can delete by hand what is not on the screen.
  it('takes invisible characters and HTML code out of a row at a press', async () => {
    const { model } = await mountEditor(root, fakeHost({ rows: [eff('Drag &amp; drop', 'sü\u200Brükle')] }))
    cell(1, 'term').focus()
    byText('Clean the row').click()
    expect(currentRows(model())).toEqual([{ term: 'Drag & drop', pos: 'noun', translation: 'sürükle', notes: '' }])
    expect(byText('Clean the row')).toBeUndefined()
    expect(byText('hints')).toBeUndefined()
    expect(count()).toBe('1 changed · 0 added')
  })

  it('holds back an export over duplicates in a CSV, touched or not', async () => {
    const host = fakeHost({ mode: 'csv', rows: [eff('Post', 'yazı'), eff('post', 'yazı')] }, { saveLabel: 'Export' })
    delete host.discard
    await mountEditor(root, host)
    expect(byText('Export').disabled).toBe(true)
  })

  describe('settings', () => {
    /** A host that keeps settings, starting from `initial`, and records each save. */
    function withSettings(initial: Partial<EditorSettings> | undefined, loaded: Partial<LoadedGlossary> = {}) {
      const saved: EditorSettings[] = []
      const host = fakeHost(loaded, {
        settings: {
          load: async () => (initial === undefined ? undefined : { ...DEFAULT_SETTINGS, ...initial }),
          save: async (s) => {
            saved.push(s)
          },
        },
      })
      return { host, saved }
    }
    const header = (text: string) =>
      [...root.querySelectorAll<HTMLElement>('thead th')].find((th) => norm(th.textContent).startsWith(text))!
    const openSettings = () => {
      byText('Settings').click()
      return root.querySelector<HTMLElement>('.ge-dialog')!
    }
    const choose = (dialog: HTMLElement, name: string, value: string | boolean) => {
      const el = dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-setting="${name}"]`)!
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = value as boolean
      else el.value = String(value)
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }

    it('opens with the defaults when the host keeps no settings, or loading them fails', async () => {
      await mountEditor(root, fakeHost({}, { settings: { load: async () => Promise.reject(new Error('gone')), save: async () => {} } }))
      expect(visibleTerms()).toEqual(['course', 'quiz', 'lesson', 'post', 'post'])
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
      await mountEditor(root, fakeHost())
      expect(visibleTerms()).toEqual(['course', 'quiz', 'lesson', 'post', 'post'])
      expect(byText('Settings')).toBeDefined()
    })

    it('sorts on a click of the Term header, ascending, descending, then the file order, saving each choice', async () => {
      const { host, saved } = withSettings({})
      const ed = await mountEditor(root, host)
      header('Term').querySelector('button')!.click()
      expect(visibleTerms()).toEqual(['course', 'lesson', 'post', 'post', 'quiz'])
      expect(header('Term').getAttribute('aria-sort')).toBe('ascending')
      header('Term').querySelector('button')!.click()
      expect(visibleTerms()).toEqual(['quiz', 'post', 'post', 'lesson', 'course'])
      expect(header('Term').getAttribute('aria-sort')).toBe('descending')
      header('Term').querySelector('button')!.click()
      expect(visibleTerms()).toEqual(['course', 'quiz', 'lesson', 'post', 'post'])
      expect(header('Term').hasAttribute('aria-sort')).toBe(false)
      expect(saved.map((s) => s.sort)).toEqual(['term-asc', 'term-desc', 'file'])
      // Display only: the model, and so the export, keeps the file order.
      header('Translation').querySelector('button')!.click()
      expect(ed.model().rows.map((r) => r.term)).toEqual(['course', 'quiz', 'lesson', 'post', 'post'])
    })

    it('keeps an edited row in place under a sort until the next sort', async () => {
      await mountEditor(root, withSettings({ sort: 'term-asc' }).host)
      expect(visibleTerms()).toEqual(['course', 'lesson', 'post', 'post', 'quiz'])
      edit(1, 'term', 'zebra')
      expect(visibleTerms()).toEqual(['zebra', 'lesson', 'post', 'post', 'quiz'])
    })

    it('opens with the saved start filter, density, wrap and hidden columns', async () => {
      const { host } = withSettings({ startFilter: 'edits', density: 'compact', wrap: false, columns: { pos: false, notes: true } })
      await mountEditor(root, host)
      expect(visibleTerms()).toEqual(['quiz'])
      const ge = root.querySelector('.ge')!
      expect(ge.classList.contains('ge-compact')).toBe(true)
      expect(ge.classList.contains('ge-nowrap')).toBe(true)
      expect(ge.classList.contains('ge-hide-pos')).toBe(true)
      expect(ge.classList.contains('ge-hide-notes')).toBe(false)
    })

    it('opens on the problems when the start filter says so', async () => {
      await mountEditor(root, withSettings({ startFilter: 'problems' }, { rows: [eff('a', ''), eff('b', 'x')] }).host)
      expect(visibleTerms()).toEqual(['a'])
    })

    it('offers a changed chip for a CSV, which the edits start filter turns on', async () => {
      const rows = [eff('a', 'x'), eff('b', 'y')].map(({ origin: _o, ...r }) => r)
      await mountEditor(root, withSettings({ startFilter: 'edits' }, { mode: 'csv', rows }).host)
      expect(visibleTerms()).toEqual([])
      byText('changed').click()
      expect(visibleTerms()).toEqual(['a', 'b'])
    })

    it('changes a setting in the dialog, saves it and redraws at once', async () => {
      const { host, saved } = withSettings({})
      await mountEditor(root, host)
      const dialog = openSettings()
      expect(dialog.getAttribute('role')).toBe('dialog')
      expect(norm(dialog.textContent)).toContain('Save keeps the glossary\'s own order.')
      choose(dialog, 'sort', 'translation-asc')
      expect(visibleTerms()).toEqual(['lesson', 'course', 'quiz', 'post', 'post'])
      choose(dialog, 'density', 'compact')
      expect(root.querySelector('.ge')!.classList.contains('ge-compact')).toBe(true)
      choose(dialog, 'columns.notes', false)
      expect(root.querySelector('.ge')!.classList.contains('ge-hide-notes')).toBe(true)
      expect(saved.at(-1)).toMatchObject({ sort: 'translation-asc', density: 'compact', columns: { pos: true, notes: false } })
      key(dialog, 'Escape')
      expect(root.querySelector('.ge-dialog')).toBeNull()
    })

    it('names the host\'s own save button in the dialog, Save for the CLI\'s CSV page', async () => {
      const rows = [eff('a', 'x')].map(({ origin: _o, ...r }) => r)
      await mountEditor(root, withSettings({}, { mode: 'csv', rows }).host)
      expect(norm(openSettings().textContent)).toContain('Save keeps the glossary\'s own order.')
    })

    it('searches the term alone, by whole word, when set', async () => {
      await mountEditor(root, withSettings({ searchIn: 'term', wholeWord: true }, { rows: [eff('post', 'yazı'), eff('repost', 'x', 'verb', 'wporg', 'a post')] }).host)
      const search = root.querySelector<HTMLInputElement>('.ge-search')!
      search.value = 'post'
      search.dispatchEvent(new Event('input'))
      expect(visibleTerms()).toEqual(['post'])
      expect(search.placeholder).toBe('Search term')
    })

    it('skips a hidden column when moving with the arrow keys and Tab', async () => {
      await mountEditor(root, withSettings({ columns: { pos: false, notes: false } }).host)
      const td = cell(1, 'term')
      td.focus()
      key(td, 'ArrowRight')
      expect(document.activeElement).toBe(cell(1, 'translation'))
      key(document.activeElement!, 'Tab')
      expect(document.activeElement).toBe(cell(2, 'term'))
      key(document.activeElement!, 'End')
      expect(document.activeElement).toBe(cell(2, 'translation'))
    })

    it('stays on the cell after Enter commits when set', async () => {
      await mountEditor(root, withSettings({ enterMoves: 'stay' }).host)
      edit(1, 'translation', 'eğitim')
      expect(document.activeElement).toBe(cell(1, 'translation'))
    })

    it('adds a row on Tab out of the last cell of the table when set, and opens its term', async () => {
      const { host } = withSettings({ tabAddsRow: true })
      const ed = await mountEditor(root, host)
      const last = cell(5, 'notes')
      last.focus()
      key(last, 'Enter')
      key(last.querySelector('input')!, 'Tab')
      expect(ed.model().rows).toHaveLength(6)
      const added = ed.model().rows[5]!
      expect(document.activeElement).toBe(cell(added.id, 'term').querySelector('input'))
    })

    it('leaves the table on Tab out of the last cell when not set', async () => {
      const ed = await mountEditor(root, withSettings({}).host)
      const last = cell(5, 'notes')
      last.focus()
      key(last, 'Enter')
      key(last.querySelector('input')!, 'Tab')
      expect(ed.model().rows).toHaveLength(5)
    })

    it('tints each changed cell when set, and only the row edge when not', async () => {
      await mountEditor(root, withSettings({}).host)
      edit(1, 'translation', 'eğitim')
      expect(cell(1, 'translation').classList.contains('ge-cell-changed')).toBe(true)
      expect(cell(1, 'notes').classList.contains('ge-cell-changed')).toBe(false)
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
      await mountEditor(root, withSettings({ markCells: false }).host)
      edit(1, 'translation', 'eğitim')
      expect(cell(1, 'translation').classList.contains('ge-cell-changed')).toBe(false)
      expect(cell(1, 'term').classList.contains('ge-changed')).toBe(true)
    })

    it('says so when the host cannot keep a setting', async () => {
      await mountEditor(root, fakeHost({}, { settings: { load: async () => undefined, save: async () => 'Settings are not kept.' } }))
      header('Term').querySelector('button')!.click()
      await flush()
      expect(norm(root.querySelector('.ge-status')?.textContent)).toBe('Settings are not kept.')
    })
  })
})
