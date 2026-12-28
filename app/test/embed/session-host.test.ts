// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { diffOf, type EditorModel } from '../../src/glossary/editor/model.js'
import { mountEditor } from '../../src/glossary/editor/page/editor.js'
import { sessionHost, type SessionApi } from '../../src/glossary/editor/page/session-host.js'
import { DEFAULT_SETTINGS } from '../../src/glossary/editor/settings.js'
import type { EffectiveRow } from '../../src/glossary/types.js'

// The glossary editor as a part of the web interface: what it asks of the
// server, what it says when that refuses, and what becomes of changes that were
// not saved when the person goes to another screen and comes back.

const row = (term: string, translation: string, origin: EffectiveRow['origin'] = 'wporg'): EffectiveRow => ({ term, pos: 'noun', translation, notes: '', origin })
const refusal = (status: number, message: string) => Object.assign(new Error(message), { status })

let root: HTMLElement
let glossary: { locale: string; stamp: string; rows: EffectiveRow[]; localEdits: number }
let asked: Array<[method: string, path: string, body?: unknown]>
let refuses: Error | undefined
let api: SessionApi

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  sessionStorage.clear()
  glossary = { locale: 'tr', stamp: 's1', rows: [row('course', 'kurs'), row('post', 'yazı'), row('user', 'üye', 'added')], localEdits: 1 }
  asked = []
  refuses = undefined
  api = {
    get: async <T>(path: string) => (asked.push(['GET', path]), (path === '/api/glossary/settings' ? DEFAULT_SETTINGS : { mode: 'db', ...glossary }) as T),
    post: async <T>(path: string, body?: unknown) => {
      asked.push(['POST', path, body])
      if (refuses) throw refuses
      return { stamp: 's2' } as T
    },
    put: async <T>(path: string, body?: unknown) => {
      asked.push(['PUT', path, body])
      if (refuses) throw refuses
      return body as T
    },
  }
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const open = async (over: Partial<Parameters<typeof sessionHost>[0]> = {}): Promise<() => EditorModel> => (await mountEditor(root, sessionHost({ api, storage: sessionStorage, ...over }))).model
/** The frame is gone, and another one comes. */
const reopen = () => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
  return open()
}
const text = (selector: string) => root.querySelector(selector)!.textContent!.replace(/\s+/g, ' ').trim()
const press = async (action: string) => {
  root.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click()
  await settle()
}
const cell = (id: number, field: string) => root.querySelector<HTMLElement>(`tr[data-id="${id}"] td[data-field="${field}"]`)!
function edit(id: number, field: string, value: string): void {
  cell(id, field).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const input = cell(id, field).querySelector('input')!
  input.value = value
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
}
const posts = () => asked.filter(([method]) => method === 'POST')

describe('the editor in the web interface', () => {
  it('sends what has changed, with the locale and the stamp that it shows', async () => {
    await open()
    edit(1, 'translation', 'ders')
    await press('save')
    expect(posts()).toEqual([['POST', '/api/glossary/save', {
      locale: 'tr', stamp: 's1',
      diff: { added: [], changed: [{ from: row('course', 'kurs'), to: { term: 'course', pos: 'noun', translation: 'ders', notes: '' } }], deleted: [] },
    }]])
    expect(text('.ge-status')).toBe('Saved.')
  })

  // W-08.
  it('says that something else is at work, keeps the changes, and tries again by a button', async () => {
    const model = await open()
    edit(1, 'translation', 'ders')
    refuses = refusal(409, 'A file is being added just now. Wait for it to end, and try again.')
    await press('save')
    expect(text('.ge-status')).toBe('A file is being added just now. Wait for it to end, and try again. Your changes stay on this page. Try again')
    expect(diffOf(model()).changed).toHaveLength(1)
    refuses = undefined
    root.querySelector<HTMLElement>('.ge-status [data-action="save"]')!.click()
    await settle()
    expect(posts()).toHaveLength(2)
    expect(text('.ge-status')).toBe('Saved.')
  })

  // The way through a file ends at the same save.
  it('gets no import past a refusal, and keeps its rows for the next try', async () => {
    const model = await open({ pick: async () => ({ name: 'tr.csv', text: 'en,tr,pos,description\npage,sayfa,noun,\n' }) })
    refuses = refusal(409, 'A review of <i>a.po</i> is going. Wait for it to end, or stop it, and try again.')
    await press('import')
    await press('save')
    expect(text('.ge-status')).toBe('A review of <i>a.po</i> is going. Wait for it to end, or stop it, and try again. Your changes stay on this page. Try again')
    expect(diffOf(model()).added).toHaveLength(1)
    expect(posts()).toHaveLength(1)
  })

  it('does the same for a database that another program holds', async () => {
    await open()
    edit(1, 'translation', 'ders')
    refuses = refusal(503, 'Another polyglots is writing.')
    await press('save')
    expect(root.querySelector('.ge-status [data-action="save"]')).not.toBeNull()
  })

  it('tries to discard again too, without asking twice', async () => {
    await open()
    await press('discard')
    refuses = refusal(409, 'A file is being added just now.')
    await press('confirm-discard')
    refuses = undefined
    root.querySelector<HTMLElement>('.ge-status [data-action="confirm-discard"]')!.click()
    await settle()
    expect(posts()).toEqual([1, 2].map(() => ['POST', '/api/glossary/discard', { locale: 'tr', stamp: 's1' }]))
    expect(text('.ge-status')).toBe('Local edits discarded.')
  })

  it('offers to load a glossary again that has changed since: 412', async () => {
    const model = await open()
    edit(1, 'translation', 'ders')
    refuses = refusal(412, 'The glossary has changed since you opened it.')
    await press('save')
    expect(text('.ge-status')).toContain('The glossary has changed since you opened it. Reload to see')
    glossary.rows = [row('course', 'kurs'), row('new', 'yeni')]
    await press('reload')
    expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
    expect(cell(2, 'term').textContent).toBe('new')
    // Dropped, as the button said.
    await reopen()
    expect(text('.ge-notice')).toBe('')
  })

  it('puts the changes back on it by the other button, and keeps them as before', async () => {
    const model = await open()
    edit(1, 'translation', 'ders')
    refuses = refusal(412, 'The glossary has changed since you opened it.')
    await press('save')
    refuses = undefined
    glossary = { ...glossary, stamp: 's9', rows: [row('new', 'yeni'), row('course', 'kurs')] }
    await press('reload-keep')
    expect(diffOf(model()).changed).toMatchObject([{ to: { translation: 'ders' } }])
    // They are not saved yet, so another screen must not cost them either.
    const back = await reopen()
    expect(diffOf(back()).changed).toMatchObject([{ to: { translation: 'ders' } }])
    await press('save')
    expect(posts().at(-1)![2]).toMatchObject({ stamp: 's9' })
  })

  it('says other refusals in the server’s words, and one that is too large in its own', async () => {
    await open()
    edit(1, 'translation', 'ders')
    refuses = refusal(400, 'The glossary was not saved: fix these rows first. Added row 1: no term')
    await press('save')
    expect(text('.ge-status')).toBe('The glossary was not saved: fix these rows first. Added row 1: no term')
    refuses = refusal(413, 'The request is larger than the page ever sends.')
    await press('save')
    expect(text('.ge-status')).toBe('These are too many changes for one save. If they come from a file, load the glossary again and import a smaller file, or add the whole file in the settings, under Locale. Reload, dropping 1 unsaved change')
    expect(root.querySelector('.ge-status [data-action="reload"]')).not.toBeNull()
    refuses = refusal(0, 'polyglots does not answer.')
    await press('save')
    expect(text('.ge-status')).toBe('polyglots does not answer.')
  })

  it('names no command, and has no button that closes it', async () => {
    await open()
    expect(root.querySelector('[data-action="close"]')).toBeNull()
    expect(root.textContent).not.toMatch(/polyglots [a-z]+ [a-z]+|this tab/)
  })

  it('takes a CSV of the person’s into the table, and says when it is for another locale', async () => {
    const model = await open({ pick: async () => ({ name: 'de.csv', text: 'en,de,pos,description\npost,Beitrag,noun,\n' }) })
    await press('import')
    expect(diffOf(model())).toMatchObject({ added: [{ term: 'post', translation: 'Beitrag' }], deleted: [{ term: 'post' }] })
    expect(text('.ge-notice')).toContain('de.csv')
    expect(posts()).toEqual([])
  })

  it('keeps how the table is shown at the server', async () => {
    await open()
    await press('sort')
    expect(asked.at(-1)).toMatchObject(['PUT', '/api/glossary/settings', { sort: 'term-asc' }])
  })
})

// The screen is taken away with a press on a letter, and the browser asks
// nobody then, as it does when a window is closed.
describe('changes that were not saved', () => {
  async function change(): Promise<void> {
    const model = await open()
    edit(1, 'translation', 'ders')
    cell(2, 'term').focus()
    await press('delete')
    await press('add')
    const added = model().rows.find(({ origin }) => origin === 'new')!.id
    edit(added, 'term', 'page')
    edit(added, 'translation', 'sayfa')
  }

  it('are there again when the person comes back, and can be saved', async () => {
    await change()
    const model = await reopen()
    expect(diffOf(model())).toEqual({
      added: [{ term: 'page', pos: '', translation: 'sayfa', notes: '' }],
      changed: [{ from: row('course', 'kurs'), to: { term: 'course', pos: 'noun', translation: 'ders', notes: '' } }],
      deleted: [row('post', 'yazı')],
    })
    expect(text('.ge-notice')).toBe('Your changes from before are here again. They are not saved yet.')
    await press('save')
    expect(text('.ge-status')).toBe('Saved.')
    await reopen()
    expect(text('.ge-notice')).toBe('')
    expect(text('.ge-count')).toBe('0 changed · 0 added')
  })

  it('are put on the glossary as it is by then, but for those whose term has changed since, which it says', async () => {
    await change()
    glossary = { ...glossary, stamp: 's9', rows: [row('course', 'eğitim'), row('post', 'yazı')] }
    const model = await reopen()
    expect(diffOf(model())).toMatchObject({ changed: [], deleted: [{ term: 'post' }], added: [{ term: 'page' }] })
    expect(text('.ge-notice')).toBe('Your changes from before are here again. They are not saved yet. 1 of them is left out, because its term has changed since: course → ders.')
    await press('save')
    expect(posts().at(-1)![2]).toMatchObject({ stamp: 's9' })
  })

  it('are named with all that was typed, and as deleted, when they are left out', async () => {
    await open()
    edit(1, 'translation', 'ders')
    edit(1, 'notes', 'LMS')
    cell(2, 'term').focus()
    await press('delete')
    glossary.rows = [row('post', 'gönderi')]
    await reopen()
    expect(text('.ge-notice')).toContain('2 of them are left out, because their terms have changed since: course → ders, LMS; post → deleted.')
  })

  it('are not there twice when they were made elsewhere as well', async () => {
    await change()
    glossary.rows = [row('course', 'ders'), { ...row('page', 'sayfa', 'added'), pos: '' }]
    const model = await reopen()
    expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
    expect(text('.ge-notice')).not.toContain('left out')
  })

  it('belong to their locale', async () => {
    await change()
    const turkish = glossary
    glossary = { ...glossary, locale: 'de', rows: [row('course', 'kurs')] }
    expect(diffOf((await reopen())()).changed).toEqual([])
    glossary = turkish
    expect(diffOf((await reopen())()).changed).toHaveLength(1)
  })

  it('are forgotten once they are taken back', async () => {
    await open()
    edit(1, 'translation', 'ders')
    await press('row-revert')
    expect(sessionStorage).toHaveLength(0)
  })

  it('are not lost with what was kept being unreadable, and the editor opens', async () => {
    await change()
    const [key] = Object.keys(sessionStorage) as [string]
    for (const kept of ['{', 'null', '{"changed":7}', '{"added":[{}],"changed":[{}],"deleted":[1]}']) {
      sessionStorage.setItem(key, kept)
      const model = await reopen()
      expect(diffOf(model())).toEqual({ added: [], changed: [], deleted: [] })
    }
  })

  // What was written must not be offered once more, though the page could not
  // read it back.
  it.each(['save', 'discard'])('are forgotten with a %s after which the glossary cannot be loaded', async (what) => {
    await change()
    const get = api.get
    api.get = async () => Promise.reject(refusal(0, 'polyglots does not answer.'))
    await press(what)
    if (what === 'discard') await press('confirm-discard')
    expect(text('.ge-status')).toBe(`${what === 'save' ? 'Saved.' : 'Local edits discarded.'} But the glossary could not be loaded again: polyglots does not answer. Load it again`)
    expect(sessionStorage).toHaveLength(0)
    // The page still counts what was written among its changes.
    edit(1, 'notes', 'LMS')
    expect(sessionStorage).toHaveLength(0)
    expect(text('.ge-notice')).toBe('Load the glossary again before you change more. What you change now is not kept.')
    api.get = get
    root.querySelector<HTMLElement>('.ge-status [data-action="reload"]')!.click()
    await settle()
    expect(text('.ge-notice')).toBe('')
    expect(diffOf((await reopen())())).toEqual({ added: [], changed: [], deleted: [] })
  })

  it('are said to be lost with the screen where the browser keeps nothing', async () => {
    const full = { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full') } }
    for (const storage of [undefined, full]) {
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
      await open({ storage })
      edit(1, 'translation', 'ders')
      expect(text('.ge-notice')).toBe('This browser does not keep your changes. Save them before you go to another screen.')
    }
    vi.restoreAllMocks()
  })
})
