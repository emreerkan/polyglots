import type { GlossaryDiff, GlossaryRow } from '../../types.js'
import { FIELDS, type EditorModel, type EditorRow, type Field, type Problem } from '../model.js'
import { hasMess, type Hint } from '../hints.js'
import type { EditorSettings, SortKey } from '../settings.js'
import type { SidecarRecord } from '../sidecar.js'
import { iconHtml, type IconName } from './icons.js'

/**
 * The editor's markup as strings, with no state and no listeners: editor.ts
 * owns both and decides when each piece is redrawn. Strings rather than
 * createElement because a few thousand rows drawn through innerHTML is one
 * parse, where the same rows built node by node is the slow path.
 */

export const FIELD_LABEL: Record<Field, string> = {
  term: 'Term',
  pos: 'Part of speech',
  translation: 'Translation',
  notes: 'Comment',
}

const PROBLEM_LABEL: Record<Problem, string> = {
  'empty-term': 'empty term',
  'empty-translation': 'empty translation',
  'bad-pos': 'not a GlotPress part of speech',
  duplicate: 'duplicate row',
}

const HINT_LABEL: Record<Hint['kind'], (field: 'term' | 'translation') => string> = {
  unseen: (field) => `an invisible character in the ${field}`,
  'mixed-script': (field) => `letters of two alphabets in one word of the ${field}`,
  'html-code': (field) => `HTML code in the ${field}`,
  note: () => 'a note in brackets in the translation, for which there is the comment',
  'end-mark': () => 'a mark at the end of the translation that the term does not have',
  'case-twin': () => 'another row differs only in capitals',
}
const hintText = (hints: Hint[]): string => hints.map(({ kind, field }) => HINT_LABEL[kind](field)).join(', ')
/** What the hints of a row are, and a way out where nobody could type one. */
const hintsHtml = (hints: Hint[]): string =>
  `Hint: ${hintText(hints)}${hasMess(hints) ? ' <button type="button" class="ge-link" data-action="clean">Clean the row</button>' : ''}`

// Both kinds of quotes, though every attribute here is written with the double
// one: in the web interface this markup shares its origin with a page that
// holds a token, and an attribute that somebody writes with the other kind
// must not become the way in.
export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** How a row stands against what was loaded: drives its marks and its row action. */
export interface RowState {
  changed: boolean
  added: boolean
  /** A local edit already saved in polyglots.db (db mode only). */
  local: boolean
  canRevert: boolean
  /** The cells to tint as changed; empty unless the settings ask for it. */
  changedFields: Field[]
}

export function rowHtml(row: EditorRow, state: RowState, problems: Problem[] | undefined, cursor: Field | undefined, hints: Hint[] = []): string {
  const has = (p: Problem): boolean => problems?.includes(p) ?? false
  const termMark = state.added ? ' ge-added' : state.changed ? ' ge-changed' : state.local ? ' ge-local' : ''
  const td = (field: Field, cls: string, inner: string, title = ''): string =>
    `<td data-field="${field}" tabindex="${cursor === field ? 0 : -1}" class="ge-cell ge-${field}${cls}${state.changedFields.includes(field) ? ' ge-cell-changed' : ''}"` +
    `${title ? ` title="${esc(title)}"` : ''}>${inner}</td>`
  const warn = (text: string): string => `<span class="ge-warn">${text}</span>`

  const term = (row.term ? esc(row.term) : has('empty-term') ? warn('empty term') : '') +
    (has('duplicate') ? ' <span class="ge-tag">duplicate</span>' : '')
  const pos = has('bad-pos') ? warn(esc(row.pos)) : esc(row.pos)
  const translation = row.translation ? esc(row.translation) : has('empty-translation') ? warn('empty translation') : ''

  const hintsIn = (field: Field): Hint[] => hints.filter((h) => h.field === field)
  const tagged = (field: Field, inner: string): string => (hintsIn(field).length > 0 ? `${inner} <span class="ge-tag ge-hint">hint</span>` : inner)
  const said = (field: Field, first = ''): string => [first, hintText(hintsIn(field))].filter(Boolean).join(', ')

  // The row's own undo, beside it: a struck-through row is restored where it
  // is, which is why a delete stays visible until the save.
  const action = row.deleted
    ? '<button type="button" tabindex="-1" class="ge-link" data-action="row-restore">Restore</button>'
    : state.canRevert
      ? '<button type="button" tabindex="-1" class="ge-link" data-action="row-revert">Revert</button>'
      : ''

  return (
    `<tr data-id="${row.id}"${row.deleted ? ' class="ge-deleted"' : ''}>` +
    td('term', termMark, tagged('term', term), said('term', problems ? problems.map((p) => PROBLEM_LABEL[p]).join(', ') : '')) +
    td('pos', '', pos, has('bad-pos') ? PROBLEM_LABEL['bad-pos'] : '') +
    td('translation', '', tagged('translation', translation), said('translation')) +
    td('notes', '', esc(row.notes)) +
    `<td class="ge-acts">${action}</td></tr>`
  )
}

export function countText(diff: GlossaryDiff): string {
  const parts = [`${diff.changed.length} changed`, `${diff.added.length} added`]
  if (diff.deleted.length > 0) parts.push(`${diff.deleted.length} deleted`)
  return parts.join(' · ')
}

export interface Tool {
  action: IconName
  label: string
  /** What the tooltip says, when the name alone does not say it all. */
  tip?: string
  /** As a person reads it, "Ctrl+D". The Mac's command key does the same. */
  key?: string
  isDanger?: boolean
}

/** A button with an icon alone. Its name is for a screen reader, and for the eye in the tooltip that editor.ts shows. */
export function toolHtml({ action, label, tip = label, key, isDanger = false }: Tool): string {
  return (
    `<button type="button" class="ge-btn ge-ghost ge-tool${isDanger ? ' ge-danger-text' : ''}" data-action="${action}" aria-label="${label}" data-tip="${tip}"` +
    `${key === undefined ? '' : ` data-key="${key}" aria-keyshortcuts="${key.replace('Ctrl', 'Control')}"`}>${iconHtml(action)}</button>`
  )
}

/** The parts of speech to filter by, in a list: a glossary can have ten of them. */
export function posOptionsHtml(pos: string[]): string {
  return ['', ...pos].map((p) => `<option value="${esc(p)}">${p === '' ? 'All parts of speech' : esc(p)}</option>`).join('')
}

/** The filters that are on or off, each by itself. */
export interface ChipState {
  problems: number
  problemsOn: boolean
  hints: number
  hintsOn: boolean
  local: boolean | undefined
  /** What the local filter's chip says: local edits in polyglots mode, changed for a CSV. */
  localLabel: string
  contested: number | undefined
  contestedOn: boolean
}

export function chipsHtml(c: ChipState): string {
  const chip = (id: string, label: string, on: boolean): string =>
    `<button type="button" class="ge-chip${on ? ' on' : ''}" aria-pressed="${on}" data-action="chip" data-chip="${esc(id)}">${esc(label)}</button>`
  const out: string[] = []
  if (c.local !== undefined) out.push(chip('local', c.localLabel, c.local))
  // The problems chip stays while it is on, so filtering down to the last
  // problem and fixing it does not take away the control that undoes the filter.
  if (c.problems > 0 || c.problemsOn) out.push(chip('problems', `problems ${c.problems}`, c.problemsOn))
  if (c.hints > 0 || c.hintsOn) out.push(chip('hints', `hints ${c.hints}`, c.hintsOn))
  if (c.contested !== undefined) out.push(chip('contested', `contested ${c.contested}`, c.contestedOn))
  return out.join('')
}

/** Why Save or Export is refused, naming the rows, the way the spec asks. */
export function reasonHtml(m: EditorModel, problems: Map<number, Problem[]>): string {
  if (problems.size === 0) return ''
  const named = [...problems].slice(0, 3).map(([id, ps]) => {
    const row = m.rows.find((r) => r.id === id)
    const name = row?.term ? `“${esc(row.term)}”` : `row ${m.rows.findIndex((r) => r.id === id) + 1}`
    return `${name} (${ps.map((p) => PROBLEM_LABEL[p]).join(', ')})`
  })
  const more = problems.size > 3 ? `, and ${problems.size - 3} more` : ''
  return `<button type="button" class="ge-link ge-warn" data-action="show-problems">Fix ${plural(problems.size, 'row')} first</button>: ${named.join(', ')}${more}`
}

const shown = (v: string): string => (v === '' ? '<span class="ge-muted">(empty)</span>' : esc(v))
const rowLine = (r: GlossaryRow): string =>
  `<b>${shown(r.term)}</b>${r.pos ? ` · ${esc(r.pos)}` : ''}: ${shown(r.translation)}${r.notes ? ` <span class="ge-muted">— ${esc(r.notes)}</span>` : ''}`

export function changesHtml(diff: GlossaryDiff): string {
  const section = (title: string, items: string[]): string =>
    items.length === 0 ? '' : `<section><h3>${title} (${items.length})</h3><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></section>`
  const changed = diff.changed.map(({ from, to }) => {
    const fields = FIELDS.filter((f) => from[f] !== to[f])
      .map((f) => `<li>${FIELD_LABEL[f]}: ${shown(from[f])} → ${shown(to[f])}</li>`)
      .join('')
    return `<b>${esc(from.term)}</b>${from.pos ? ` · ${esc(from.pos)}` : ''}<ul class="ge-fields">${fields}</ul>`
  })
  const body =
    section('Added', diff.added.map(rowLine)) + section('Changed', changed) + section('Deleted', diff.deleted.map(rowLine))
  return (
    `<div class="ge-dialog" role="dialog" aria-modal="true" aria-labelledby="ge-changes-title" tabindex="-1">` +
    `<h2 id="ge-changes-title">Changes</h2>${body || '<p class="ge-muted">No changes.</p>'}` +
    `<div class="ge-dialog-actions"><button type="button" class="ge-btn" data-action="close-dialog">Close</button></div></div>`
  )
}

export function confirmHtml(title: string, text: string, yes: string, yesAction: string): string {
  return (
    `<div class="ge-dialog ge-small" role="alertdialog" aria-modal="true" aria-labelledby="ge-confirm-title" aria-describedby="ge-confirm-text" tabindex="-1">` +
    `<h2 id="ge-confirm-title">${esc(title)}</h2><p id="ge-confirm-text">${esc(text)}</p>` +
    `<div class="ge-dialog-actions"><button type="button" class="ge-btn ge-ghost" data-action="close-dialog">Keep editing</button>` +
    `<button type="button" class="ge-btn ge-danger" data-action="${yesAction}">${esc(yes)}</button></div></div>`
  )
}

/**
 * The evidence for the focused row: where it came from in polyglots mode, its
 * problems, and the analysis sidecar's record when one is loaded. Read-only.
 */
/** What the panel says of a row when there is no analysis, in one line below the table. The problems come first, as the end can be cut. */
export function lineHtml(row: EditorRow | undefined, mode: 'db' | 'csv', state: RowState | undefined, problems: Problem[] | undefined, hints: Hint[] = []): string {
  if (!row) return '<span class="ge-muted">No row in focus.</span>'
  const out = [`<b>${shown(row.term)}${row.pos ? ` · ${esc(row.pos)}` : ''}</b>`]
  if (problems) out.push(`<span class="ge-warn">${problems.map((p) => PROBLEM_LABEL[p]).join(', ')}</span>`)
  if (hints.length > 0) out.push(hintsHtml(hints))
  if (mode === 'db' || row.origin === 'new') out.push(originText(row, state))
  return out.join(' <span aria-hidden="true">|</span> ')
}

export function panelHtml(
  row: EditorRow | undefined,
  mode: 'db' | 'csv',
  state: RowState | undefined,
  problems: Problem[] | undefined,
  record: SidecarRecord | undefined,
  hasSidecar: boolean,
  hints: Hint[] = [],
): string {
  if (!row) return '<p class="ge-muted">No row in focus.</p>'
  const out: string[] = []
  const tag = record?.confidence === 'contested' ? ' <span class="ge-tag">contested</span>' : ''
  out.push(`<h4>${shown(row.term)}${row.pos ? ` · ${esc(row.pos)}` : ''}${tag}</h4>`)
  if (mode === 'db') out.push(`<p>${originText(row, state)}</p>`)
  else if (row.origin === 'new') out.push('<p>New on this page, not saved yet.</p>')
  if (problems) out.push(`<p class="ge-warn">${problems.map((p) => PROBLEM_LABEL[p]).join(', ')}</p>`)
  if (hints.length > 0) out.push(`<p>${hintsHtml(hints)}</p>`)

  if (record) {
    const list = (title: string, items: string[]): void => {
      if (items.length > 0) out.push(`<h4>${title}</h4><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`)
    }
    if (record.proposed) out.push(`<h4>Proposed</h4><p>${esc(record.proposed)}</p>`)
    const files = Object.entries(record.occurrences)
    const total = files.reduce((n, [, c]) => n + c, 0)
    if (files.length > 0) {
      out.push(`<h4>Occurrences</h4><p>${plural(total, 'time')}</p>`)
      list('By file', files.map(([f, c]) => `${esc(f)}: ${c}`))
    }
    list('Now in the approved strings', record.currentRenderings.map((r) => `${esc(r.text)} ×${r.count}`))
    list('Glossary', record.glossary.map((g) => `${esc(g.tr)}${g.pos ? ` (${esc(g.pos)})` : ''}${g.description ? ` — ${esc(g.description)}` : ''}`))
    list('Other plugins', record.otherPlugins.map((p) => `${esc(p.project)}: ${esc(p.tr)}`))
    list('Translation memory', record.tm.map((t) => `${esc(t.en)} → ${esc(t.tr)}`))
    list('Examples', record.examples.map(esc))
    if (record.reason) out.push(`<h4>Reason</h4><p>${esc(record.reason)}</p>`)
  } else if (hasSidecar) {
    out.push('<p class="ge-muted">No analysis for this row.</p>')
  }
  return out.join('')
}

function originText(row: EditorRow, state: RowState | undefined): string {
  const unsaved = state?.changed && !row.deleted ? ' Changed on this page, not saved yet.' : ''
  if (row.origin === 'new') return 'New on this page, not saved yet.'
  if (row.deleted) return 'Deleted on this page; saving removes it.'
  if (row.origin === 'added') return `A local addition, not in the wp.org glossary.${unsaved}`
  if (row.origin === 'changed') {
    const base = row.loaded?.base
    const was = base ? ` The wp.org row: ${shown(base.translation)}${base.pos ? ` (${esc(base.pos)})` : ''}.` : ''
    return `A local edit of a wp.org row.${was}${unsaved}`
  }
  return `A wp.org row.${unsaved}`
}

/**
 * The header cells. Term and Translation sort on a click, through a button so
 * the keyboard reaches it; aria-sort says which way the table runs, and is
 * absent in the file order, which is no sort at all.
 */
export function headHtml(sort: SortKey): string {
  const cells = FIELDS.map((f) => {
    if (f !== 'term' && f !== 'translation') return `<th scope="col" class="ge-${f}">${FIELD_LABEL[f]}</th>`
    const dir = sort === `${f}-asc` ? 'ascending' : sort === `${f}-desc` ? 'descending' : undefined
    return (
      `<th scope="col" class="ge-${f}"${dir ? ` aria-sort="${dir}"` : ''}>` +
      `<button type="button" class="ge-sort" data-action="sort" data-column="${f}" title="Sort by ${FIELD_LABEL[f].toLowerCase()}">${FIELD_LABEL[f]}</button></th>`
    )
  })
  return `<tr>${cells.join('')}<th class="ge-acts"><span class="ge-sr">Row actions</span></th></tr>`
}

const SORT_LABEL: Record<SortKey, string> = {
  file: 'File order',
  'term-asc': 'Term, A to Z',
  'term-desc': 'Term, Z to A',
  'translation-asc': 'Translation, A to Z',
  'translation-desc': 'Translation, Z to A',
  pos: 'Part of speech',
  changed: 'Changed rows first',
}

/**
 * The settings dialog. Every control carries data-setting with the key it
 * sets (a dot for a nested one), and a change applies at once: there is no
 * Apply, so what the person sees is what is kept. A div, not a form, so Enter
 * in a field cannot submit and reload the page under unsaved work.
 */
export function settingsHtml(s: EditorSettings, mode: 'db' | 'csv', saveLabel: 'Save' | 'Export'): string {
  const select = (key: string, label: string, value: string, options: Array<[string, string]>): string =>
    `<label class="ge-field"><span>${label}</span><select data-setting="${key}">` +
    options.map(([v, l]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('') +
    '</select></label>'
  const check = (key: string, label: string, on: boolean): string =>
    `<label class="ge-check"><input type="checkbox" data-setting="${key}"${on ? ' checked' : ''}> ${label}</label>`
  const group = (legend: string, body: string): string => `<fieldset><legend>${legend}</legend>${body}</fieldset>`
  return (
    `<div class="ge-dialog ge-small ge-settings" role="dialog" aria-modal="true" aria-labelledby="ge-settings-title" tabindex="-1">` +
    `<h2 id="ge-settings-title">Settings</h2>` +
    group(
      'Rows',
      select('sort', 'Sort', s.sort, Object.entries(SORT_LABEL) as Array<[string, string]>) +
        select('startFilter', 'Show when opened', s.startFilter, [
          ['none', 'All rows'],
          ['problems', 'Rows with problems'],
          ['edits', mode === 'db' ? 'Local edits and changes' : 'Changed rows'],
        ]),
    ) +
    group(
      'Display',
      check('wrap', 'Wrap long text', s.wrap) +
        select('density', 'Row height', s.density, [['comfortable', 'Comfortable'], ['compact', 'Compact']]) +
        check('columns.pos', `Show ${FIELD_LABEL.pos}`, s.columns.pos) +
        check('columns.notes', `Show ${FIELD_LABEL.notes}`, s.columns.notes) +
        check('markCells', 'Tint each changed cell', s.markCells),
    ) +
    group(
      'Search',
      select('searchIn', 'Search in', s.searchIn, [['all', 'Term, translation and comment'], ['term', 'Term only']]) +
        check('wholeWord', 'Whole words only', s.wholeWord),
    ) +
    group(
      'Keys',
      select('enterMoves', 'After Enter saves a cell', s.enterMoves, [['down', 'Move down'], ['stay', 'Stay on the cell']]) +
        check('tabAddsRow', 'Tab on the last cell adds a row', s.tabAddsRow),
    ) +
    `<p class="ge-muted">Sorting changes only what you see. ${saveLabel} keeps the glossary's own order.</p>` +
    `<div class="ge-dialog-actions"><button type="button" class="ge-btn" data-action="close-dialog">Done</button></div></div>`
  )
}
