import { plainCell } from '../../cell.js'
import { hintsOf, type Hint } from '../hints.js'
import { formatGlossaryCsv, GLOSSARY_POS, normaliseGlossaryValue } from '../../csv.js'
import type { GlossaryRow } from '../../types.js'
import {
  FIELDS, addRow, applyImport, checkProblems, createModel, currentRows, diffOf, duplicateRow, revertRow, rowChanged,
  setCell, toggleDelete, visibleRows, type EditorModel, type EditorRow, type Field, type Filter, type Problem,
} from '../model.js'
import {
  DEFAULT_SETTINGS, collatorFor, nextHeaderSort, readSettings, sortRows, type EditorSettings,
} from '../settings.js'
import { readSidecar, sidecarKey, type SidecarRecord } from '../sidecar.js'
import type { EditorHost, LoadedGlossary, SaveResult } from './host.js'
import { iconHtml } from './icons.js'
import { leftOut, namesOf, putBack } from './put-back.js'
import {
  FIELD_LABEL, changesHtml, chipsHtml, confirmHtml, countText, esc, headHtml, lineHtml, panelHtml, posOptionsHtml, reasonHtml, rowHtml, settingsHtml,
  toolHtml,
  type RowState,
} from './render.js'

/**
 * The glossary editor: a spreadsheet with no edit state per row. Every cell
 * can be edited at any time and one Save (or Export) sends all of it, which is
 * what the GlotPress page this replaces does not do.
 *
 * The page owns the model and redraws from it, but never redraws the cell
 * being typed in: an edit is an input placed in the cell, and the model hears
 * of it only on commit. Everything else is drawn as strings and wired through
 * delegated listeners on the root, so a redraw of a few thousand rows attaches
 * nothing and leaks nothing.
 */
export async function mountEditor(root: HTMLElement, host: EditorHost): Promise<{ model(): EditorModel }> {
  const doc = root.ownerDocument
  const win = doc.defaultView
  root.innerHTML = '<div class="ge"><p class="ge-loading">Loading the glossary…</p></div>'

  // Asked beside the glossary, not after it. A host that cannot answer costs
  // the person their preferences for this visit, never the page: the defaults
  // are a working editor.
  const settingsLoad = (host.settings?.load() ?? Promise.resolve(undefined)).then(readSettings, () => DEFAULT_SETTINGS)
  let data: LoadedGlossary
  try {
    data = await host.load()
  } catch (e) {
    root.innerHTML = `<div class="ge"><p class="ge-status ge-error" role="alert">${esc(message(e))}</p></div>`
    throw e
  }

  let m = createModel([], 'csv')
  let stamp: string | undefined
  let sidecar: Map<string, SidecarRecord> | undefined
  let notice = ''
  let keepWarning = ''
  let settings: EditorSettings = await settingsLoad
  let collator = collatorFor(data.locale)
  // The start filter applies once, on opening: a save's reload keeps whatever
  // filter the person has moved to since.
  let filter: Filter = {
    query: '',
    ...(settings.startFilter === 'problems' ? { problems: true } : {}),
    ...(settings.startFilter === 'edits' ? { local: true } : {}),
  }
  // Ids in display order. Recomputed when the filter changes, not on every
  // edit: a row that stops matching the search while it is being fixed stays
  // put instead of vanishing under the person's cursor.
  let visible: number[] = []
  let lineSays: string | undefined
  let cursor: { id: number; field: Field } | undefined
  let editing: { id: number; field: Field; control: HTMLInputElement | HTMLSelectElement } | undefined
  let problems = new Map<number, Problem[]>()
  // The subset that holds back a save; see blockingProblems.
  let blocking = new Map<number, Problem[]>()
  let hints = new Map<number, Hint[]>()
  let busy = false
  // From a write until the glossary is loaded again. The page still has what
  // was written among its changes, and put back, it would be made once more.
  let isWritten = false
  let closed = false
  let dialogReturn: HTMLElement | undefined

  root.innerHTML = `<div class="ge">
  <header class="ge-head"><h1 class="ge-title"></h1><span class="ge-file"></span></header>
  <div class="ge-bar">
    <div class="ge-filters">
    <input type="search" class="ge-search">
    <select class="ge-pos-filter" aria-label="Filter by part of speech"></select>
    <div class="ge-chips" role="group" aria-label="Filter rows"></div>
    <span class="ge-count" aria-live="polite"></span>
    </div>
    <div class="ge-tools" role="group" aria-label="Actions">
    <span class="ge-group">
      ${toolHtml({ action: 'add', label: 'Add row', tip: 'Add row below the focused one', key: 'Ctrl+Enter' })}
      ${toolHtml({ action: 'duplicate', label: 'Duplicate row', key: 'Ctrl+D' })}
      ${toolHtml({ action: 'delete', label: 'Delete row', tip: 'Delete row, or restore it. In an open cell, Escape first', key: 'Ctrl+Backspace' })}
    </span>
    <span class="ge-group">
      ${toolHtml({ action: 'import', label: 'Import CSV' })}
      ${toolHtml({ action: 'export', label: 'Export CSV' })}
      ${toolHtml({ action: 'discard', label: 'Discard all local edits', isDanger: true })}
    </span>
    <span class="ge-group">
      ${toolHtml({ action: 'settings', label: 'Settings', tip: 'Settings of this table' })}
      ${toolHtml({ action: 'changes', label: 'Changes', tip: 'Changes that are not saved yet' })}
      <button type="button" class="ge-btn ge-primary" data-action="save">${iconHtml(host.saveLabel === 'Save' ? 'save' : 'export')}<span>${esc(host.saveLabel)}</span></button>
      ${host.close ? toolHtml({ action: 'close', label: 'Close', tip: 'Close the editor' }) : ''}
    </span>
    </div>
  </div>
  <p class="ge-reason"></p>
  <p class="ge-notice" hidden></p>
  <div class="ge-status" role="status"></div>
  <div class="ge-body">
    <div class="ge-scroll">
      <table class="ge-grid" role="grid" aria-label="Glossary">
        <thead></thead>
        <tbody></tbody>
      </table>
      <p class="ge-empty" hidden></p>
    </div>
    <aside class="ge-panel" aria-label="Evidence for the focused row"></aside>
  </div>
  <div class="ge-line">
    <span class="ge-line-text" aria-live="polite" aria-atomic="true"></span>
    <button type="button" class="ge-link" data-action="line" aria-expanded="false" hidden>Show all</button>
  </div>
  <p class="ge-legend">Left edge of the term: <span class="ge-key ge-key-changed"></span>changed <span class="ge-key ge-key-added"></span>added <span class="ge-key-local"><span class="ge-key"></span>saved local edit</span>. Struck through: deleted when saved.</p>
  <div class="ge-layer" hidden></div>
  <div class="ge-tip" id="ge-tip" role="tooltip" hidden></div>
</div>`

  const $ = <T extends Element>(sel: string): T => root.querySelector<T>(sel)!
  const tbody = $<HTMLTableSectionElement>('tbody')
  const search = $<HTMLInputElement>('.ge-search')
  const posFilter = $<HTMLSelectElement>('.ge-pos-filter')
  const layer = $<HTMLDivElement>('.ge-layer')
  const panel = $<HTMLElement>('.ge-panel')
  const line = $<HTMLElement>('.ge-line')
  const lineText = $<HTMLElement>('.ge-line-text')
  const lineMore = $<HTMLButtonElement>('.ge-line button')
  const thead = $<HTMLTableSectionElement>('thead')

  /**
   * Replace a toolbar part only when its markup changed. An edit ends on the
   * mousedown that focuses a toolbar control, and the commit redraws the
   * toolbar before the mouseup: a control rebuilt in between is not the one
   * pressed, and the browser drops the click. Compared against the string last
   * written, not innerHTML, which the parser normalises.
   */
  const written = new Map<Element, string>()
  const setHtml = (el: Element, html: string): void => {
    if (written.get(el) === html) return
    written.set(el, html)
    const had = doc.activeElement
    const key = had !== el && el.contains(had) ? had?.getAttributeNames().find((name) => name === 'data-chip' || name === 'data-column') : undefined
    const value = key === undefined ? '' : had!.getAttribute(key)!
    el.innerHTML = html
    // Pressed with the keyboard, a toggle is to be there for the next press.
    // One that is gone, with its last problem, leaves the focus to the others.
    if (key !== undefined) {
      const same = [...el.querySelectorAll<HTMLElement>(`[${key}]`)]
      ;(same.find((one) => one.getAttribute(key) === value) ?? same[0])?.focus()
    }
  }

  const tool = (action: string): HTMLButtonElement => $(`.ge-tools [data-action="${action}"]`)

  // ---- tooltips -------------------------------------------------------------

  // An element of the page and not the title of the button, which a browser
  // shows to a pointer only, and late.
  const tip = $<HTMLElement>('.ge-tip')
  let tipOf: HTMLElement | undefined
  function hideTip(): void {
    tip.hidden = true
    tipOf?.removeAttribute('aria-describedby')
    tipOf = undefined
  }
  function showTip(el: HTMLElement): void {
    hideTip()
    tipOf = el
    tip.innerHTML = `${esc(el.dataset.tip!)}${el.dataset.key === undefined ? '' : ` <kbd>${esc(el.dataset.key)}</kbd>`}`
    tip.hidden = false
    el.setAttribute('aria-describedby', tip.id)
    // Under the button, and inside the window at either side.
    const at = el.getBoundingClientRect()
    const width = tip.offsetWidth
    const room = doc.documentElement.clientWidth
    tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - width / 2, room - width - 8))}px`
    tip.style.top = `${at.bottom + 6}px`
  }
  const tipped = (ev: Event): HTMLElement | null => (ev.target as Element).closest<HTMLElement>('[data-tip]')
  root.addEventListener('mouseover', (ev) => {
    const el = tipped(ev)
    if (el && el !== tipOf) showTip(el)
  })
  root.addEventListener('mouseout', (ev) => {
    const el = tipped(ev)
    // From the button to its own icon is not out of it.
    if (el && !el.contains((ev as MouseEvent).relatedTarget as Node | null)) hideTip()
  })
  root.addEventListener('focusin', (ev) => {
    const el = tipped(ev)
    // Not for a press of the mouse, after which it would stay.
    if (el?.matches(':focus-visible')) showTip(el)
  })
  root.addEventListener('focusout', hideTip)
  root.addEventListener('click', hideTip)
  root.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') hideTip()
  })

  const row = (id: number): EditorRow | undefined => m.rows.find((r) => r.id === id)
  const tr = (id: number): HTMLTableRowElement | null => tbody.querySelector(`tr[data-id="${id}"]`)
  const cellEl = (id: number, field: Field): HTMLTableCellElement | null =>
    tbody.querySelector(`tr[data-id="${id}"] td[data-field="${field}"]`)
  const unsavedCount = (): number => {
    const d = diffOf(m)
    return d.added.length + d.changed.length + d.deleted.length
  }
  const dirty = (): boolean => unsavedCount() > 0
  // What Discard removes. The server's count when it sends one, since a local
  // delete is an edit with no row on the page; otherwise the loaded rows that
  // are local edits, which misses those deletes.
  const localCount = (): number =>
    data.localEdits ?? m.rows.filter((r) => r.loaded && r.loaded.origin !== 'wporg').length

  function stateOf(r: EditorRow): RowState {
    const changed = rowChanged(r)
    const target = r.loaded?.origin === 'changed' && r.loaded.base ? r.loaded.base : r.loaded
    const canRevert = !target || r.deleted || FIELDS.some((f) => r[f] !== target[f])
    // Against the row as opened, not the wp.org row under a local edit: the
    // tint answers "what did I change here", which a reload starts again.
    const changedFields = settings.markCells && r.loaded && !r.deleted ? FIELDS.filter((f) => r[f] !== r.loaded![f]) : []
    return {
      changed: changed && r.origin !== 'new',
      added: r.origin === 'new',
      local: m.mode === 'db' && r.origin !== 'wporg' && r.origin !== 'new',
      canRevert,
      changedFields,
    }
  }

  function apply(next: LoadedGlossary): void {
    data = next
    isWritten = false
    m = next.model ?? createModel(next.rows, next.mode)
    stamp = next.stamp
    notice = next.notice ?? ''
    // It was of changes that are gone now.
    keepWarning = ''
    // The analysis stays across the reload a save makes: it describes the
    // terms, not this copy of them, and only the console sends it again.
    $<HTMLElement>('.ge-title').textContent =
      next.mode === 'db' ? `${next.locale} glossary, with your local edits` : `${next.locale} glossary`
    $<HTMLElement>('.ge-file').textContent = next.file ?? ''
    $<HTMLElement>('.ge-key-local').hidden = next.mode !== 'db'
    collator = collatorFor(next.locale)
    // Ids are per model, so a reload keeps the place by position instead: after
    // a save the person carries on from the row they were on.
    const at = cursor ? visible.indexOf(cursor.id) : 0
    const field = cursor?.field ?? 'term'
    visible = visibleIds()
    const id = visible[Math.max(0, Math.min(at, visible.length - 1))]
    cursor = id === undefined ? undefined : { id, field }
    drawRows()
  }

  function loadSidecar(json: unknown): void {
    const read = readSidecar(json)
    if ('error' in read) {
      sidecar = undefined
      notice = [notice, `The analysis file was not loaded: ${read.error}`].filter(Boolean).join(' ')
    } else {
      sidecar = read.records
    }
  }

  // ---- drawing --------------------------------------------------------------

  // The order is fixed here and nowhere else, so a row whose sorted value is
  // being edited stays under the cursor until the filter or the sort moves.
  function visibleIds(): number[] {
    const shown = visibleRows(m, { ...filter, searchIn: settings.searchIn, wholeWord: settings.wholeWord }, sidecar)
    return sortRows(shown, settings.sort, collator).map((r) => r.id)
  }

  function refilter(): void {
    visible = visibleIds()
    drawRows()
  }

  /** The columns the keys move through: the hidden ones are skipped, not merely not shown. */
  const columns = (): Field[] =>
    FIELDS.filter((f) => (f === 'pos' ? settings.columns.pos : f === 'notes' ? settings.columns.notes : true))

  /** Everything the settings change that is not a row: the table's classes, the header and the search's words. */
  function drawSettings(): void {
    const ge = $<HTMLElement>('.ge')
    ge.classList.toggle('ge-compact', settings.density === 'compact')
    ge.classList.toggle('ge-nowrap', !settings.wrap)
    ge.classList.toggle('ge-hide-pos', !settings.columns.pos)
    ge.classList.toggle('ge-hide-notes', !settings.columns.notes)
    setHtml(thead, headHtml(settings.sort))
    const words = settings.searchIn === 'term' ? 'Search term' : 'Search term, translation or comment'
    search.placeholder = words
    search.setAttribute('aria-label', words)
    if (cursor && !columns().includes(cursor.field)) cursor = { id: cursor.id, field: 'term' }
  }

  function changeSettings(next: EditorSettings): void {
    settings = next
    drawSettings()
    refilter()
    host.settings?.save(settings).then(
      (warning) => {
        if (typeof warning === 'string') setStatus(warning, 'error')
      },
      (e) => setStatus(`The settings were not kept: ${message(e)}`, 'error'),
    )
  }

  function drawRows(): void {
    const hadFocus = tbody.contains(doc.activeElement)
    editing = undefined
    ;({ shown: problems, blocking } = checkProblems(m))
    hints = hintsOf(m)
    if (!cursor || !visible.includes(cursor.id)) {
      const first = visible[0]
      cursor = first === undefined ? undefined : { id: first, field: cursor?.field ?? 'term' }
    }
    const byId = new Map(m.rows.map((r) => [r.id, r]))
    tbody.innerHTML = visible
      .map((id) => {
        const r = byId.get(id)!
        return rowHtml(r, stateOf(r), problems.get(id), cursor?.id === id ? cursor.field : undefined, hints.get(id))
      })
      .join('')
    const empty = $<HTMLElement>('.ge-empty')
    empty.hidden = visible.length > 0
    empty.innerHTML =
      m.rows.length === 0 ? 'No terms yet. <button type="button" class="ge-link" data-action="add">Add row</button> begins the first one.' : 'No rows match.'
    if (hadFocus && cursor) cellEl(cursor.id, cursor.field)?.focus()
    drawChrome()
  }

  /**
   * Redraw some rows, keeping their elements. The cells are updated in place
   * rather than the row replaced, because an edit ends on a focusout that is
   * often a click on another cell of the same row: a replaced row would leave
   * that click landing on a cell no longer in the document, and focus on the
   * body. Only a cell whose markup changed has its content reparsed.
   */
  function patchRows(ids: Iterable<number>, refocus = true): void {
    const hadFocus = refocus && tbody.contains(doc.activeElement)
    // A <tr> parsed anywhere but inside a tbody is dropped by the HTML parser.
    const holder = doc.createElement('tbody')
    for (const id of ids) {
      const el = tr(id)
      const r = row(id)
      if (!el || !r) continue
      holder.innerHTML = rowHtml(r, stateOf(r), problems.get(id), cursor?.id === id ? cursor.field : undefined, hints.get(id))
      const fresh = holder.firstElementChild as HTMLTableRowElement
      el.className = fresh.className
      for (let i = 0; i < fresh.cells.length; i++) {
        const from = fresh.cells[i]!
        const to = el.cells[i]!
        to.className = from.className
        for (const name of ['title', 'tabindex']) {
          const v = from.getAttribute(name)
          if (v === null) to.removeAttribute(name)
          else to.setAttribute(name, v)
        }
        if (to.innerHTML !== from.innerHTML) to.innerHTML = from.innerHTML
      }
    }
    if (hadFocus && cursor) cellEl(cursor.id, cursor.field)?.focus()
  }

  /**
   * After any change to the model: the problems are recomputed over the whole
   * table, because a duplicate is a property of two rows, and every row whose
   * problems moved is redrawn along with the ones that changed.
   */
  function changed(ids: number[], refocus = true): void {
    const before = problems
    const hinted = hints
    ;({ shown: problems, blocking } = checkProblems(m))
    hints = hintsOf(m)
    const touched = new Set(ids)
    for (const id of new Set([...before.keys(), ...problems.keys()])) {
      if ((before.get(id) ?? []).join() !== (problems.get(id) ?? []).join()) touched.add(id)
    }
    // A twin is a property of two rows as well.
    const kindsOf = (list: Hint[] = []): string => list.map((h) => h.kind + h.field).join()
    for (const id of new Set([...hinted.keys(), ...hints.keys()])) if (kindsOf(hinted.get(id)) !== kindsOf(hints.get(id))) touched.add(id)
    patchRows(touched, refocus)
    drawChrome()
    keep()
  }

  function drawChrome(): void {
    const diff = diffOf(m)
    $<HTMLElement>('.ge-count').textContent = countText(diff)
    const live = m.rows.filter((r) => !r.deleted)
    // The one in use stays in the list with its last row gone, or the table
    // would be filtered by something that nothing on the page names.
    setHtml(posFilter, posOptionsHtml(GLOSSARY_POS.filter((p) => p === filter.pos || live.some((r) => r.pos === p))))
    posFilter.value = filter.pos ?? ''
    setHtml($<HTMLElement>('.ge-chips'), chipsHtml({
      problems: problems.size,
      problemsOn: filter.problems ?? false,
      hints: hints.size,
      hintsOn: filter.hints ?? false,
      local: filter.local ?? false,
      localLabel: m.mode === 'db' ? 'local edits' : 'changed',
      contested: sidecar
        ? live.filter((r) => sidecar!.get(sidecarKey(r.term, r.pos))?.confidence === 'contested').length
        : undefined,
      contestedOn: filter.contested ?? false,
    }))

    tool('import').hidden = m.mode !== 'db' || !host.openFile
    tool('discard').hidden = m.mode !== 'db' || !host.discard || stamp === undefined || localCount() === 0
    const exporting = tool('export')
    exporting.hidden = m.mode !== 'db' || !host.download
    // Not disabled: a disabled button has no focus and no tooltip, and with an
    // icon alone nobody could find out what it is, nor why it does nothing.
    exporting.setAttribute('aria-disabled', String(busy || blocking.size > 0))
    exporting.dataset.tip = blocking.size > 0 ? 'Export CSV: fix the marked rows first' : 'Export CSV'

    const save = $<HTMLButtonElement>('[data-action="save"]')
    const reason = $<HTMLElement>('.ge-reason')
    // Save with nothing to save is refused quietly; Export is not, since
    // exporting the file as opened is a reasonable thing to want.
    const nothing = host.saveLabel === 'Save' && diff.added.length + diff.changed.length + diff.deleted.length === 0
    save.disabled = busy || blocking.size > 0 || nothing
    save.title = nothing ? 'No changes to save.' : ''
    setHtml(reason, reasonHtml(m, blocking))
    reason.hidden = blocking.size === 0

    drawNotice()
    drawPanel()
  }

  function drawNotice(): void {
    const text = [notice, keepWarning].filter(Boolean).join(' ')
    const n = $<HTMLElement>('.ge-notice')
    n.textContent = text
    n.hidden = text === ''
  }

  // A host that keeps work in progress can fail to (storage full or blocked);
  // its word on that is shown with the other notices, so the person is not left
  // believing a closed tab loses nothing. Cleared when a later keep succeeds.
  function keep(): void {
    const warning = host.persist?.(m)
    const next = typeof warning === 'string' ? warning : ''
    if (next === keepWarning) return
    keepWarning = next
    drawNotice()
  }

  /** All of the line, over the end of the table, which must not move for it. */
  function openLine(isOpen: boolean): void {
    line.classList.toggle('ge-open', isOpen)
    lineMore.textContent = isOpen ? 'Show less' : 'Show all'
    lineMore.setAttribute('aria-expanded', String(isOpen))
    lineMore.hidden = !isOpen && lineText.scrollWidth <= lineText.clientWidth
  }

  /**
   * The panel is for the evidence of an analysis, which is long. Without one it
   * held three short facts and took a fifth of the table for them, so they
   * stand in a line below it. The rule goes by the analysis and not by where
   * the editor runs, so that the page is one and the same everywhere.
   */
  function drawPanel(): void {
    const show = sidecar !== undefined
    panel.hidden = !show
    line.hidden = show
    $<HTMLElement>('.ge-body').classList.toggle('ge-no-panel', !show)
    const r = cursor ? row(cursor.id) : undefined
    if (!show) {
      // Written only when it says something else: a screen reader tells it at
      // each writing, and it is to be heard once for a row.
      const now = lineHtml(r, m.mode, r ? stateOf(r) : undefined, r ? problems.get(r.id) : undefined, r ? hints.get(r.id) : undefined)
      if (now !== lineSays) {
        lineSays = now
        lineText.innerHTML = now
        openLine(false)
      }
      return
    }
    panel.innerHTML = panelHtml(
      r,
      m.mode,
      r ? stateOf(r) : undefined,
      r ? problems.get(r.id) : undefined,
      r ? sidecar?.get(sidecarKey(r.term, r.pos)) : undefined,
      sidecar !== undefined,
      r ? hints.get(r.id) : undefined,
    )
  }

  function setStatus(text: string, kind: 'info' | 'error' = 'info', extra = ''): void {
    const s = $<HTMLElement>('.ge-status')
    s.className = `ge-status${kind === 'error' ? ' ge-error' : ''}`
    s.innerHTML = text ? `${esc(text)}${extra}` : ''
  }

  // ---- focus and editing ----------------------------------------------------

  function focusCell(id: number, field: Field): void {
    const prev = cursor
    if (prev) cellEl(prev.id, prev.field)?.setAttribute('tabindex', '-1')
    cursor = { id, field }
    const td = cellEl(id, field)
    if (!td) return
    td.setAttribute('tabindex', '0')
    td.focus()
    td.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    if (prev?.id !== id) drawPanel()
  }

  /** The cell a move lands on, or undefined at the edge of the table. */
  function step(dRow: number, dField: number, wrap: boolean): { id: number; field: Field } | undefined {
    if (!cursor) return undefined
    const cols = columns()
    let ri = visible.indexOf(cursor.id)
    let fi = cols.indexOf(cursor.field) + dField
    if (wrap && fi >= cols.length) [ri, fi] = [ri + 1, 0]
    if (wrap && fi < 0) [ri, fi] = [ri - 1, cols.length - 1]
    ri += dRow
    if (ri < 0 || ri >= visible.length || fi < 0 || fi >= cols.length) return undefined
    return { id: visible[ri]!, field: cols[fi]! }
  }

  /** `caret`: where it stands in the text. At the end without it, as after a key that begins the text. */
  function startEdit(id: number, field: Field, typed?: string, caret?: number): void {
    const r = row(id)
    const td = cellEl(id, field)
    if (!r || !td || r.deleted || busy) return
    let control: HTMLInputElement | HTMLSelectElement
    if (field === 'pos') {
      const select = doc.createElement('select')
      select.setAttribute('aria-label', FIELD_LABEL.pos)
      // A value outside the list stays selectable, so opening the cell does not
      // silently change it; the problem mark is what asks for a fix.
      const values: string[] = ['', ...GLOSSARY_POS]
      if (!values.includes(r.pos)) values.push(r.pos)
      select.innerHTML = values.map((v) => `<option value="${esc(v)}">${v === '' ? '(none)' : esc(v)}</option>`).join('')
      const match = typed ? values.find((v) => v.startsWith(typed.toLowerCase())) : undefined
      select.value = match ?? r.pos
      control = select
    } else {
      const input = doc.createElement('input')
      input.type = 'text'
      input.setAttribute('aria-label', FIELD_LABEL[field])
      input.value = typed ?? r[field]
      // By what is in it: Arabic from the right, with the caret and the arrow keys.
      input.dir = 'auto'
      control = input
    }
    td.classList.add('ge-editing')
    td.textContent = ''
    td.append(control)
    editing = { id, field, control }
    control.focus()
    if (control instanceof HTMLInputElement) {
      const at = Math.min(caret ?? control.value.length, control.value.length)
      control.setSelectionRange(at, at)
    }
  }

  /**
   * End the edit. Cleared before any DOM work, so the focusout it causes is a
   * no-op. `refocus` is false when the edit ends because focus is already on
   * its way somewhere else (a click on another cell or a button): taking it
   * back mid-transition would fight the browser for where it lands.
   */
  function finishEdit(commit: boolean, then?: { id: number; field: Field }, refocus = true): void {
    const e = editing
    if (!e) return
    editing = undefined
    const r = row(e.id)
    if (commit && r && normaliseGlossaryValue(e.control.value) !== r[e.field]) {
      setCell(m, e.id, e.field, e.control.value)
      changed([e.id], refocus)
    } else {
      patchRows([e.id], refocus)
    }
    if (!refocus) return
    const to = then ?? { id: e.id, field: e.field }
    focusCell(to.id, to.field)
  }

  /** Ends the edit as Tab does and opens the cell that it goes to. One that cannot be opened, in a deleted row, has the focus alone. */
  function moveEdit(to: { id: number; field: Field }, caret?: number): void {
    finishEdit(true, to)
    startEdit(to.id, to.field, undefined, caret)
  }

  /**
   * An arrow key in an open cell, and whether it was for the table. Up and Down
   * always are. Left and Right belong to the text until the caret stands at its
   * end on that side, and with marked words, which a field first lets go of. A
   * list has no caret, and is left at once: it would take Up and Down for a
   * choice, and go through a table of verbs changing each to a noun. Space or
   * Alt+Down opens it, and a letter chooses in it.
   */
  function arrow(ev: KeyboardEvent, control: HTMLInputElement | HTMLSelectElement): boolean {
    if (ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey) return false
    const caret = control instanceof HTMLInputElement ? control.selectionStart! : undefined
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      const to = step(ev.key === 'ArrowUp' ? -1 : 1, 0, false)
      if (to) moveEdit(to, caret)
      return true
    }
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return false
    const isLeft = ev.key === 'ArrowLeft'
    if (control instanceof HTMLInputElement) {
      if (caret !== control.selectionEnd) return false
      const isTurned = win?.getComputedStyle(control).direction === 'rtl'
      if (caret !== (isLeft === isTurned ? control.value.length : 0)) return false
    }
    const to = step(0, isLeft ? -1 : 1, true)
    if (!to) return true
    // On the side that it is entered from, so that the same key goes on through.
    moveEdit(to)
    const entered = editing?.control
    if (entered instanceof HTMLInputElement) {
      const isAtStart = isLeft === (win?.getComputedStyle(entered).direction === 'rtl')
      const place = isAtStart ? 0 : entered.value.length
      entered.setSelectionRange(place, place)
    }
    return true
  }

  // ---- row operations -------------------------------------------------------

  function insertVisible(id: number, after: number | undefined): void {
    const i = after === undefined ? -1 : visible.indexOf(after)
    visible.splice(i === -1 ? visible.length : i + 1, 0, id)
  }

  function addBelow(): void {
    if (busy) return
    const id = addRow(m, cursor?.id)
    insertVisible(id, cursor?.id)
    cursor = { id, field: 'term' }
    drawRows()
    keep()
    focusCell(id, 'term')
  }

  function duplicate(): void {
    if (!cursor || busy) return
    const id = duplicateRow(m, cursor.id)
    insertVisible(id, cursor.id)
    // Same term, another part of speech is why rows get duplicated.
    cursor = { id, field: 'pos' }
    drawRows()
    keep()
    focusCell(id, 'pos')
  }

  function toggle(id: number): void {
    if (busy) return
    toggleDelete(m, id)
    changed([id])
    if (cursor?.id === id) drawPanel()
  }

  function revert(id: number): void {
    const r = row(id)
    if (!r || busy) return
    revertRow(m, id)
    if (!row(id)) {
      const i = visible.indexOf(id)
      visible.splice(i, 1)
      if (cursor?.id === id) {
        const next = visible[Math.min(i, visible.length - 1)]
        cursor = next === undefined ? undefined : { id: next, field: cursor.field }
      }
      drawRows()
      keep()
      if (cursor) focusCell(cursor.id, cursor.field)
      return
    }
    changed([id])
    drawPanel()
  }

  // ---- dialogs --------------------------------------------------------------

  function openDialog(html: string): void {
    dialogReturn = (doc.activeElement as HTMLElement | null) ?? undefined
    layer.innerHTML = `<div class="ge-backdrop" data-action="close-dialog"></div>${html}`
    layer.hidden = false
    layer.querySelector<HTMLElement>('.ge-dialog')?.focus()
  }

  function closeDialog(): void {
    layer.innerHTML = ''
    layer.hidden = true
    dialogReturn?.focus()
    dialogReturn = undefined
  }

  // ---- host calls -----------------------------------------------------------

  // Busy for the load too: apply() replaces the model, so an edit made while
  // the data is on its way would vanish with the old one.
  async function reload(text = ''): Promise<void> {
    setBusy(true)
    try {
      const next = await host.load()
      setBusy(false)
      apply(next)
      setStatus(text)
    } catch (e) {
      setBusy(false)
      // After a write the words of the failure alone would be read as those of
      // the write, which went well.
      setStatus(
        text === '' ? message(e) : `${text} But the glossary could not be loaded again: ${message(e)}`,
        'error',
        text === '' ? '' : LOAD_AGAIN,
      )
    }
  }

  /**
   * Loads the glossary as it is now and makes the unsaved changes on it again.
   * What does not fit any more is named with what was typed, as it is nowhere
   * else by then. Until the glossary is here nothing on the page changes, so a
   * failure costs nothing and both ways on are still there.
   */
  async function reloadKeeping(): Promise<void> {
    if (busy) return
    // First, as it takes in a cell that is still open.
    setBusy(true)
    const diff = diffOf(m)
    let next: LoadedGlossary
    try {
      next = await host.load()
    } catch (e) {
      setBusy(false)
      setStatus(message(e), 'error', waysOn())
      return
    }
    setBusy(false)
    const say = (text: string): string => [next.notice, text].filter(Boolean).join(' ')
    // The settings or the file can have gone to another locale, and terms of
    // one have no place in the other.
    if (next.locale !== data.locale) {
      const names = namesOf(diff)
      apply({
        ...next,
        notice: say(names.length === 0 ? '' : `This is the glossary for ${next.locale} now. Your changes were for ${data.locale} and are not in it: ${names.join('; ')}.`),
      })
      setStatus('The glossary is loaded again.')
      return
    }
    const { model, missed } = putBack(next.rows, next.mode, diff)
    apply({ ...next, model, notice: say(leftOut(missed, 'your changes')) })
    keep()
    const n = unsavedCount()
    const back = n > 0 ? `, with ${unsaved(n)} put back.` : missed.length === 0 ? '. Your changes are in it already.' : '.'
    setStatus(`The glossary is loaded again${back}`)
  }

  /**
   * While a save or a discard is out, the table is read-only. The host builds
   * its request from the model as the call starts, and on return the page
   * either rebases on the model (CSV) or replaces it with a reload (db), so an
   * edit made during the round trip would be counted as saved without being
   * written, or dropped. Blocking is simpler than merging, and the wait is a
   * local round trip.
   */
  function setBusy(on: boolean): void {
    busy = on
    if (on && editing) finishEdit(true, undefined, false)
    $<HTMLElement>('.ge').classList.toggle('ge-busy', on)
    drawChrome()
  }

  async function save(): Promise<void> {
    if (busy || blocking.size > 0) return
    setBusy(true)
    setStatus(host.saveLabel === 'Save' ? 'Saving…' : 'Exporting…')
    try {
      const result = await host.save(m, stamp)
      if (result.ok) {
        if (m.mode === 'db') {
          isWritten = true
          // A save turns rows into local edits and back; only the store knows
          // the new origins, so the page reads them rather than guessing. The
          // new stamp comes with them and is not taken from the answer: when
          // the page cannot be read, it still has the changes that were just
          // written, and under the new stamp a second save would write each
          // added term once more. Under the old one it is refused as stale.
          await reload('Saved.')
        } else {
          if (result.stamp !== undefined) stamp = result.stamp
          setBusy(false)
          rebase()
          setStatus(host.saveLabel === 'Save' ? 'Saved.' : 'Exported.')
        }
      } else {
        setBusy(false)
        refused(result, 'save')
      }
    } catch (e) {
      setBusy(false)
      setStatus(message(e), 'error')
    }
  }

  function dropButton(): string {
    return ` <button type="button" class="ge-link" data-action="reload">Reload, dropping ${unsaved(unsavedCount())}</button>`
  }

  /** From a glossary that has changed elsewhere: with the changes of this page, or without them. */
  function waysOn(): string {
    const n = unsavedCount()
    if (n === 0) return ' <button type="button" class="ge-link" data-action="reload">Reload</button>'
    return ` <button type="button" class="ge-link" data-action="reload-keep">Reload and put ${unsaved(n)} back</button>${dropButton()}`
  }

  /** Says why nothing was written, with the way on where there is one: to send the same again, to load the glossary again, or to begin without these changes. */
  function refused(result: SaveResult & { ok: false }, again: 'save' | 'confirm-discard'): void {
    switch (result.reason) {
      case 'stale':
        if (isWritten) {
          setStatus(`${result.message} Your last save or discard went through. Load the glossary again to go on; what you changed after that is dropped.`, 'error', LOAD_AGAIN)
          return
        }
        setStatus(`${result.message} Reload to see the current glossary${dirty() ? '; your edits on this page are not saved' : ''}.`, 'error', waysOn())
        return
      case 'busy':
        setStatus(result.message, 'error', ` <button type="button" class="ge-link" data-action="${again}">Try again</button>`)
        return
      default:
        setStatus(result.message, 'error', result.reason === 'too-large' ? dropButton() : '')
    }
  }

  /** What was just written becomes what was loaded, so the page is clean again. */
  function rebase(): void {
    // Without the restored model: it describes the table before this save, and
    // reusing it would bring back the edits that were just written.
    const { model: _restored, ...rest } = data
    apply({ ...rest, rows: currentRows(m), ...(stamp === undefined ? {} : { stamp }) })
    keep()
  }

  async function discard(): Promise<void> {
    closeDialog()
    if (!host.discard || stamp === undefined || busy) return
    setBusy(true)
    setStatus('Discarding…')
    try {
      const result = await host.discard(stamp)
      if (result.ok) {
        isWritten = true
        await reload('Local edits discarded.')
      } else {
        setBusy(false)
        refused(result, 'confirm-discard')
      }
    } catch (e) {
      setBusy(false)
      setStatus(message(e), 'error')
    }
  }

  async function importCsv(): Promise<void> {
    if (!host.openFile || busy) return
    try {
      const file = await host.openFile()
      // The picker is open for as long as the person likes; a save may have
      // started meanwhile, and the import would land in a model being replaced.
      if (!file || busy) return
      const rows: GlossaryRow[] = file.rows.map((r) => ({ term: r.term, pos: r.pos, translation: r.translation, notes: r.notes }))
      applyImport(m, rows)
      if (file.notice) notice = file.notice
      refilter()
      keep()
      setStatus(`Imported ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} as unsaved changes. Check Changes before saving.`)
    } catch (e) {
      setStatus(message(e), 'error')
    }
  }

  /**
   * What the table holds, with what is not saved yet: it is what the person
   * looks at, and a file that lacks a change they see would be found out only
   * where it is used. So the status says when there is such a change.
   *
   * Every cell is written as it is, one that begins with = or @ too, which a
   * spreadsheet takes for a formula. A mark before it would be a part of the
   * term when the file is imported again, here or by GlotPress, whose own
   * export has none either.
   */
  function exportCsv(): void {
    if (!host.download || busy) return
    finishEdit(true, undefined, false)
    if (blocking.size > 0) {
      // In place of what an export before it said, which would seem to be of this one.
      setStatus('Not exported. Fix the marked rows first.', 'error')
      return
    }
    const rows = currentRows(m)
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
    const name = `glossary-${data.locale.replaceAll('/', '-')}-${day}.csv`
    host.download(name, formatGlossaryCsv(rows, data.locale.split('/')[0]!))
    const n = unsavedCount()
    setStatus(
      `Exported ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} to ${name}.` +
        (n === 0 ? '' : ` ${n === 1 ? '1 unsaved change is' : `${n} unsaved changes are`} in the file, but not in your glossary until you save.`),
    )
  }

  /**
   * The analysis a terminology pass writes (see sidecar.ts) is the
   * maintainer's own tool, not part of the released editor: nobody else has a
   * way to produce one. So no control offers it, and no host reads it. It
   * arrives only as a polyglots:analysis event on the root, carrying the
   * parsed JSON, which a snippet run in the browser console dispatches. The
   * panel, the contested filter and the notice for a bad file are the same as
   * when it was a button.
   */
  root.addEventListener('polyglots:analysis', (ev) => {
    if (closed) return
    notice = data.notice ?? ''
    loadSidecar((ev as CustomEvent<unknown>).detail)
    refilter()
  })

  function close(): void {
    closeDialog()
    closed = true
    if (pinger !== undefined) win?.clearInterval(pinger)
    win?.removeEventListener('beforeunload', onLeave)
    win?.removeEventListener('pagehide', onGone)
    host.close?.()
    root.innerHTML = '<div class="ge"><p class="ge-loading">The editor is closed. You can close this tab.</p></div>'
  }

  // ---- listeners ------------------------------------------------------------

  root.addEventListener('click', (ev) => {
    const target = ev.target as Element
    const el = target.closest<HTMLElement>('[data-action]')
    if (!el || !root.contains(el)) return
    const rowId = Number(el.closest('tr')?.dataset.id)
    switch (el.dataset.action) {
      case 'chip': {
        const chip = el.dataset.chip ?? ''
        if (chip === 'problems') filter = { ...filter, problems: !filter.problems }
        else if (chip === 'hints') filter = { ...filter, hints: !filter.hints }
        else if (chip === 'local') filter = { ...filter, local: !filter.local }
        else if (chip === 'contested') filter = { ...filter, contested: !filter.contested }
        refilter()
        break
      }
      case 'show-problems':
        filter = { ...filter, problems: true }
        refilter()
        break
      case 'clean': {
        const r = cursor ? row(cursor.id) : undefined
        if (!r) break
        for (const field of ['term', 'translation'] as const) setCell(m, r.id, field, plainCell(r[field]))
        changed([r.id])
        // The button is gone, and the focus would go with it.
        cellEl(r.id, cursor!.field)?.focus()
        break
      }
      case 'add':
        addBelow()
        break
      case 'duplicate':
        duplicate()
        break
      case 'delete':
        if (cursor) toggle(cursor.id)
        break
      case 'row-restore':
        toggle(rowId)
        break
      case 'row-revert':
        revert(rowId)
        break
      case 'changes':
        openDialog(changesHtml(diffOf(m)))
        break
      case 'settings':
        openDialog(settingsHtml(settings, m.mode, host.saveLabel))
        break
      case 'sort': {
        const column = el.dataset.column === 'translation' ? 'translation' : 'term'
        changeSettings({ ...settings, sort: nextHeaderSort(settings.sort, column) })
        break
      }
      case 'close-dialog':
        closeDialog()
        break
      case 'save':
        void save()
        break
      case 'reload':
        void reload()
        break
      case 'reload-keep':
        void reloadKeeping()
        break
      case 'import':
        void importCsv()
        break
      case 'line':
        openLine(!line.classList.contains('ge-open'))
        break
      case 'export':
        exportCsv()
        break
      case 'discard': {
        if (busy) break
        const n = localCount()
        const edits = `${n} local ${n === 1 ? 'edit' : 'edits'}`
        const left = unsavedCount()
        openDialog(
          confirmHtml(
            `Discard ${edits}?`,
            `This removes ${edits} from polyglots' glossary for ${data.locale} and reloads the wp.org rows.` +
              (left > 0 ? ` The ${unsaved(left)} on this page go too.` : ''),
            `Discard ${edits}`,
            'confirm-discard',
          ),
        )
        break
      }
      case 'confirm-discard':
        void discard()
        break
      case 'close':
        if (dirty()) {
          const n = unsavedCount()
          openDialog(
            confirmHtml('Close without saving?', `${n} unsaved ${n === 1 ? 'change is' : 'changes are'} lost.`, 'Close without saving', 'confirm-close'),
          )
        } else close()
        break
      case 'confirm-close':
        close()
        break
    }
  })

  // A control in the settings dialog: its data-setting names the key, with a
  // dot for a nested one, and readSettings has the last word on the value.
  root.addEventListener('change', (ev) => {
    const el = (ev.target as Element).closest<HTMLInputElement | HTMLSelectElement>('[data-setting]')
    if (!el || !layer.contains(el)) return
    const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value
    const [key, sub] = el.dataset.setting!.split('.') as [string, string | undefined]
    const raw: Record<string, unknown> = { ...settings, columns: { ...settings.columns } }
    if (sub) (raw[key] as Record<string, unknown>)[sub] = value
    else raw[key] = value
    changeSettings(readSettings(raw))
  })

  let pressedAt: { x: number; y: number } | undefined
  root.addEventListener('mousedown', ({ clientX: x, clientY: y }) => {
    pressedAt = { x, y }
  })

  // One click opens a cell, as the person came here to type. The press of the
  // mouse has moved the focus before, which has ended the edit of another cell.
  root.addEventListener('click', (ev) => {
    const { target, clientX, clientY } = ev as MouseEvent
    const td = (target as Element).closest<HTMLElement>('td[data-field]')
    if (!td || (target as Element).closest('[data-action]')) return
    const id = Number(td.closest('tr')?.dataset.id)
    const field = td.dataset.field as Field
    if (editing?.id === id && editing.field === field) return
    // The end of a drag over words, to copy them: a field would take them away.
    // Not by the words alone, which are still marked at the click after it.
    const isDrag = pressedAt !== undefined && Math.hypot(clientX - pressedAt.x, clientY - pressedAt.y) > 3
    const marked = doc.getSelection()
    if (isDrag && marked && !marked.isCollapsed && td.contains(marked.focusNode)) return
    finishEdit(true, undefined, false)
    const caret = caretAt(td, clientX, clientY)
    focusCell(id, field)
    startEdit(id, field, undefined, caret)
    // One click and not two for the list as well. Where a browser has no way
    // to, or does not take this for a click, the cell is open all the same.
    if (editing?.control instanceof HTMLSelectElement) {
      try {
        editing.control.showPicker()
      } catch {
        // ignored: see above
      }
    }
  })

  /** How far into the text of a cell the click was. Undefined beside the text, and where the browser cannot say. */
  function caretAt(td: HTMLElement, x: number, y: number): number | undefined {
    const from = doc as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null }
    const text = td.firstChild
    if (text?.nodeType !== Node.TEXT_NODE) return undefined
    if (from.caretPositionFromPoint) {
      const at = from.caretPositionFromPoint(x, y)
      return at?.offsetNode === text ? at.offset : undefined
    }
    // Safari before 26 has the older one alone.
    const range = doc.caretRangeFromPoint?.(x, y)
    return range?.startContainer === text ? range.startOffset : undefined
  }

  root.addEventListener('focusin', (ev) => {
    const td = ev.target as HTMLElement
    if (td.tagName !== 'TD' || !td.dataset.field) return
    const id = Number(td.closest('tr')?.dataset.id)
    const field = td.dataset.field as Field
    if (cursor?.id === id && cursor.field === field) return
    const prev = cursor
    if (prev) cellEl(prev.id, prev.field)?.setAttribute('tabindex', '-1')
    td.setAttribute('tabindex', '0')
    cursor = { id, field }
    if (prev?.id !== id) drawPanel()
  })

  // Leaving a cell any other way than a key, such as clicking elsewhere,
  // keeps what was typed: losing it would be the surprise. Focus is already
  // on its way to whatever was clicked, so the commit leaves it alone.
  root.addEventListener('focusout', (ev) => {
    if (editing && ev.target === editing.control) finishEdit(true, undefined, false)
  })

  posFilter.addEventListener('change', () => {
    const { pos: _before, ...rest } = filter
    filter = posFilter.value === '' ? rest : { ...rest, pos: posFilter.value }
    refilter()
  })

  win?.addEventListener('resize', () => openLine(line.classList.contains('ge-open')))

  search.addEventListener('input', () => {
    filter = { ...filter, query: search.value }
    refilter()
  })

  root.addEventListener('keydown', (ev) => {
    if (!layer.hidden) {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        closeDialog()
      }
      return
    }
    const target = ev.target as HTMLElement
    // One Escape for one thing, and the open cell is the first.
    if (ev.key === 'Escape' && !editing && line.classList.contains('ge-open')) {
      ev.preventDefault()
      openLine(false)
      return
    }
    if (target === search) {
      if ((ev.key === 'ArrowDown' || ev.key === 'Enter') && cursor) {
        ev.preventDefault()
        focusCell(cursor.id, cursor.field)
      }
      return
    }
    if (editing && target === editing.control) {
      if (ev.isComposing) return
      // The keys of the toolbar, as in a cell that is not open. Ctrl+Backspace
      // is not among them: it takes a word away in every text field.
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'Enter' || ev.key.toLowerCase() === 'd')) {
        ev.preventDefault()
        finishEdit(true)
        if (ev.key === 'Enter') addBelow()
        else duplicate()
        return
      }
      if (ev.key === 'Enter') {
        ev.preventDefault()
        finishEdit(true, settings.enterMoves === 'down' ? step(1, 0, false) : undefined)
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        finishEdit(false)
      } else if (arrow(ev, editing.control)) {
        ev.preventDefault()
      } else if (ev.key === 'Tab') {
        // The next cell opens too, so a row is filled in one pass. At either
        // end of the table the edit closes and focus stays, as Enter on the
        // last row does. A deleted row or one the commit filtered away does
        // not open, and leaves the cell in focus only.
        ev.preventDefault()
        const to = step(0, ev.shiftKey ? -1 : 1, true)
        finishEdit(true, to)
        if (to) startEdit(to.id, to.field)
        // Past the last cell of the table, a new row, opened, when the
        // settings ask: typing a list of terms in without reaching for Ctrl+Enter.
        else if (!ev.shiftKey && settings.tabAddsRow && cursor && cursor.id === visible.at(-1)) {
          addBelow()
          if (cursor) startEdit(cursor.id, 'term')
        }
      }
      return
    }
    if (target.tagName !== 'TD' || !target.dataset.field || !cursor) return
    const mod = ev.ctrlKey || ev.metaKey
    let to: { id: number; field: Field } | undefined
    switch (ev.key) {
      case 'ArrowUp': to = step(-1, 0, false); break
      case 'ArrowDown': to = step(1, 0, false); break
      case 'ArrowLeft': to = step(0, -1, true); break
      case 'ArrowRight': to = step(0, 1, true); break
      case 'Home': to = { id: cursor.id, field: columns()[0]! }; break
      case 'End': to = { id: cursor.id, field: columns().at(-1)! }; break
      case 'Tab':
        to = step(0, ev.shiftKey ? -1 : 1, true)
        // At either end of the table Tab leaves it, so the grid is no trap.
        if (!to) return
        break
      case 'Enter':
      case 'F2':
        ev.preventDefault()
        if (mod) addBelow()
        else startEdit(cursor.id, cursor.field)
        return
      case 'Backspace':
      case 'Delete':
        ev.preventDefault()
        if (mod) toggle(cursor.id)
        else if (cursor.field !== 'pos') startEdit(cursor.id, cursor.field, '')
        return
      default:
        if (mod && ev.key.toLowerCase() === 'd') {
          ev.preventDefault()
          duplicate()
          return
        }
        // A printable key replaces the cell's value with itself, as a
        // spreadsheet does; Enter is the way to edit what is there.
        if (ev.key.length === 1 && !mod && !ev.altKey) {
          ev.preventDefault()
          startEdit(cursor.id, cursor.field, ev.key)
        }
        return
    }
    ev.preventDefault()
    if (to) focusCell(to.id, to.field)
  })

  // Unsaved changes warn on leaving. The check for a detached root lets a host
  // that unmounts the editor, or a test that replaces the document, leave no
  // listener behind that would keep warning about a page no longer shown.
  const onLeave = (ev: Event): void => {
    if (!root.isConnected || closed) {
      win?.removeEventListener('beforeunload', onLeave)
      return
    }
    if (dirty()) {
      ev.preventDefault()
      // Older Chromium shows the prompt only when returnValue is set.
      ;(ev as BeforeUnloadEvent).returnValue = ''
    }
  }
  win?.addEventListener('beforeunload', onLeave)

  // The browser's way back takes the page, or its frame, away with a cell still
  // open: no focus leaves it, and what was typed would not even be among the
  // changes that a host keeps. Without the focus, as nothing is left to have it.
  const onGone = (): void => {
    if (root.isConnected && !closed) finishEdit(true, undefined, false)
    else win?.removeEventListener('pagehide', onGone)
  }
  win?.addEventListener('pagehide', onGone)

  // The local server stops after a while with no request, and editing makes
  // none: an hour in the grid would end in a Save with nothing to answer it.
  // Five minutes is far inside the server's thirty. A detached root stops it,
  // as it does the leave warning.
  const pinger = host.ping
    ? win?.setInterval(() => {
        if (!root.isConnected || closed) {
          if (pinger !== undefined) win?.clearInterval(pinger)
          return
        }
        host.ping?.()
      }, PING_MS)
    : undefined

  drawSettings()
  apply(data)
  return { model: () => m }
}

const PING_MS = 5 * 60 * 1000

const LOAD_AGAIN = ' <button type="button" class="ge-link" data-action="reload">Load it again</button>'

const unsaved = (n: number): string => `${n} unsaved ${n === 1 ? 'change' : 'changes'}`

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))
