// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createModel, setCell, type EditorRow } from '../../src/glossary/editor/model.js'
import { mountEditor } from '../../src/glossary/editor/page/editor.js'
import type { EditorHost, LoadedGlossary } from '../../src/glossary/editor/page/host.js'
import { changesHtml, chipsHtml, confirmHtml, esc as escGlossary, lineHtml, panelHtml, posOptionsHtml, reasonHtml, rowHtml } from '../../src/glossary/editor/page/render.js'
import { DEFAULT_SETTINGS } from '../../src/glossary/editor/settings.js'
import type { EffectiveRow } from '../../src/glossary/types.js'
import { demoPayloads } from '../../src/stats/demo.js'
import { ENGLISH } from '../../src/stats/i18n.js'
import { esc as escStats } from '../../src/stats/page/html.js'
import type { StatsPayload } from '../../src/stats/page/model.js'
import { shareCard } from '../../src/stats/page/share-card.js'
import { renderRoot } from '../../src/stats/page/views.js'

// Both documents share the origin of the page and can read its token, and the
// policy of the server stops a script but no markup that was let in. So every
// value that somebody else has written is given markup here, one that ends a
// text and one that ends an attribute in either kind of quotes.

const evil = (name: string): string => `${name}"'><img src=x data-evil="${name}"><b data-evil='${name}'>&amp;`
const draw = (html: string): HTMLElement => {
  const box = document.createElement('div')
  box.innerHTML = html
  return box
}
const planted = (box: ParentNode) => [...box.querySelectorAll('[data-evil], img, b[data-evil]')].map((el) => el.outerHTML)

describe.each([['the statistics', escStats], ['the glossary', escGlossary]])('esc of %s', (_, esc) => {
  it('leaves nothing that ends a text or an attribute, in either kind of quotes', () => {
    expect(esc(`<a b="c" d='e'>&`)).not.toMatch(/[<>"']|&(?!(amp|lt|gt|quot|#39);)/)
    for (const quote of [`"`, `'`]) {
      const el = draw(`<i title=${quote}${esc(evil('x'))}${quote}></i>`)
      expect(planted(el)).toEqual([])
      expect(el.querySelector('i')!.getAttribute('title')).toBe(evil('x'))
    }
  })
})

describe('markup in the numbers of the statistics', () => {
  const demo = demoPayloads().all
  const row = (name: string) => ({ runs: 3, entries: 30, flagged: 3, name: evil(name) })
  const project = (name: string) => { const { name: project, ...rest } = row(name); return { ...rest, project } }
  const engine = (name: string) => { const { name: engine, ...rest } = row(name); return { ...rest, engine, medianTurnaroundMs: 1000 } }
  // More than the table shows at first, so that the whole list is there too.
  const projects = Array.from({ length: 12 }, (_, i) => project(`project${i}`))
  const engines = [engine('engineA'), engine('engineB')]
  const week = { week: evil('week'), runs: 1, entries: 3, flagged: 1 }
  const payload: StatsPayload = {
    ...demo,
    review: { ...demo.review, byProject: projects, byEngine: engines, byWeek: [week], byCategory: { [evil('rule')]: 4 } },
    translate: { ...demo.translate, byProject: projects, byEngine: engines, byWeek: [week] },
    activity: [{ day: evil('day'), runs: 1, entries: 3 }],
  }

  it.each([false, true])('is text on the page, as a part of the web interface: %s', (isPart) => {
    const box = draw(renderRoot({ payload, lang: ENGLISH, languages: [ENGLISH], isPart }))
    expect(planted(box)).toEqual([])
    for (const name of ['project0', 'project11', 'engineA', 'rule']) expect(box.textContent).toContain(evil(name))
  })

  it('is text in the share image, which stays well-formed', () => {
    const svg = shareCard({ ...payload, review: { ...payload.review, byProject: [{ ...project('p'), project: `<b>'"&` }] } }, ENGLISH)
    expect(svg).toContain('&lt;b&gt;&#39;&quot;&amp;')
    expect(svg).not.toContain('<b>')
  })

  it('is text in the share image when the locale has it, in its name and in its code', () => {
    const svg = shareCard({ ...payload, locale: { name: `<b>'"&`, code: `<i>"'&` } }, ENGLISH)
    expect(svg).toContain('&lt;b&gt;&#39;&quot;&amp;, &lt;i&gt;&quot;&#39;&amp;')
    expect(svg).not.toMatch(/<[bi]>/)
    expect(planted(draw(shareCard({ ...payload, locale: { name: evil('n'), code: evil('c') } }, ENGLISH)))).toEqual([])
  })
})

describe('markup in a glossary', () => {
  const loaded = (name: string, origin: EffectiveRow['origin'] = 'changed'): EffectiveRow => ({
    term: evil(`${name}-term`), pos: evil(`${name}-pos`), translation: evil(`${name}-translation`), notes: evil(`${name}-notes`), origin,
    ...(origin === 'changed' ? { base: { term: evil('base-term'), pos: evil('base-pos'), translation: evil('base-translation'), notes: evil('base-notes') } } : {}),
  })
  const state = { changed: true, added: false, local: true, canRevert: true, changedFields: [] }
  const problems = ['bad-pos' as const, 'duplicate' as const]
  const hints = [{ kind: 'note' as const, field: 'translation' as const }, { kind: 'html-code' as const, field: 'term' as const }]

  it('is text in every piece that is drawn of a row', () => {
    const m = createModel([loaded('row')], 'db')
    const [row] = m.rows as [EditorRow]
    const record = {
      proposed: evil('proposed'), confidence: 'contested', reason: evil('reason'), occurrences: { [evil('file')]: 2 }, currentRenderings: [{ text: evil('rendering'), count: 1 }],
      glossary: [{ tr: evil('tr'), pos: evil('pos'), description: evil('description') }], otherPlugins: [{ project: evil('project'), tr: evil('tr') }], tm: [{ en: evil('en'), tr: evil('tr') }], examples: [evil('example')],
    } as unknown as Parameters<typeof panelHtml>[4]
    for (const html of [
      `<table><tbody>${rowHtml(row, state, problems, 'term', hints)}</tbody></table>`,
      panelHtml(row, 'db', state, problems, record, true, hints),
      lineHtml(row, 'db', state, problems, hints),
      reasonHtml(m, new Map([[row.id, problems]])),
      changesHtml({ added: [loaded('added')], changed: [{ from: loaded('from'), to: loaded('to') }], deleted: [loaded('deleted')] }),
      confirmHtml(evil('title'), evil('text'), evil('yes'), 'confirm-discard'),
      `<select>${posOptionsHtml([evil('pos')])}</select>`,
      chipsHtml({ problems: 1, problemsOn: false, hints: 1, hintsOn: false, local: false, localLabel: evil('label'), contested: 1, contestedOn: false }),
    ]) {
      const box = draw(html)
      expect(planted(box)).toEqual([])
      expect(box.textContent).toMatch(/<img src=x/)
    }
  })

  describe('in the editor itself', () => {
    let root: HTMLElement
    const host = (over: Partial<LoadedGlossary> = {}, more: Partial<EditorHost> = {}): EditorHost => ({
      saveLabel: 'Save',
      load: async () => ({ mode: 'db', locale: evil('locale'), notice: evil('notice'), file: evil('file'), rows: [loaded('row'), loaded('two', 'wporg')], stamp: 's', localEdits: 1, ...over }),
      save: async () => ({ ok: false, reason: 'busy', message: evil('refusal') }),
      discard: async () => ({ ok: false, reason: 'stale', message: evil('refusal') }),
      settings: { load: async () => DEFAULT_SETTINGS, save: async () => evil('warning') },
      ...more,
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    const press = (action: string) => root.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click()

    beforeEach(() => {
      document.body.innerHTML = '<div id="root"></div>'
      root = document.getElementById('root')!
    })

    it('is text in the table, a cell that is edited, the dialogs and what a refusal says', async () => {
      const { model } = await mountEditor(root, host())
      const check = () => expect(planted(root)).toEqual([])
      check()
      expect(root.textContent).toContain(evil('row-term'))
      expect(root.textContent).toContain(evil('notice'))
      // The part of speech is a list, with the value of the row in it.
      root.querySelector('td[data-field="pos"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect([...root.querySelectorAll('option')].map((one) => one.value)).toContain(evil('row-pos'))
      check()
      press('changes')
      check()
      press('close-dialog')
      press('discard')
      expect(root.querySelector('.ge-dialog')!.textContent).toContain(evil('locale'))
      check()
      press('confirm-discard')
      await settle()
      expect(root.querySelector('.ge-status')!.textContent).toContain(evil('refusal'))
      check()
      setCell(model(), 1, 'notes', evil('new'))
      press('sort')
      await settle()
      expect(root.textContent).toContain(evil('new'))
      check()
    })

    it('is text in what a failed load says', async () => {
      await expect(mountEditor(root, host({}, { load: async () => { throw new Error(evil('failure')) } }))).rejects.toThrow()
      expect(planted(root)).toEqual([])
      expect(root.textContent).toContain(evil('failure'))
    })
  })
})
