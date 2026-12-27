import { useRef, useState, type ReactNode } from 'react'
import { Cell, Column, Row, Table as AriaTable, TableBody, TableHeader } from 'react-aria-components/Table'
import { Button } from './Button.js'
import { numberText } from './language.js'
import { strings } from './strings.js'
import './Table.css'

const LIMIT = 50
// Each cell takes part in the moving by the arrow keys, which makes thousands
// of them slow. Who has more than this to show needs a filter and not a longer
// table.
const MOST_ROWS = 500

export interface TableColumn<T> {
  id: string
  label: string
  /** end: for numbers. */
  align?: 'start' | 'end'
  /** What stands in the cell: text, a Tag, an `<a href>`. */
  render: (row: T) => ReactNode
}

export interface TableProps<T extends { id: string }> {
  /** What the rows are, for a screen reader. */
  label: string
  /** The first one names the row. */
  columns: ReadonlyArray<TableColumn<T>>
  rows: ReadonlyArray<T>
  /** Stands there while there are no rows. */
  empty?: string
  /** How many rows it has at first, and how many more each press on its button gives. 50 when it is left out, and 500 in all at most. */
  limit?: number
}

/**
 * Things with several values each, to be compared. The arrow keys move through
 * it. Of many rows it shows the first, with a button for more, up to 500 in
 * all: beyond that give it a filter. For strings of a catalogue use EntryList;
 * not for layout.
 */
export function Table<T extends { id: string }>({ label, columns, rows, empty, limit = LIMIT }: TableProps<T>) {
  const [more, setMore] = useState(0)
  const count = useRef<HTMLSpanElement>(null)
  const most = Math.min(rows.length, MOST_ROWS)
  const shown = Math.min(limit + more, most)
  const next = Math.min(limit, most - shown)
  const sideOf = (column: TableColumn<T>) => (column.align === 'end' ? 'ui-table-end' : 'ui-table-start')
  const table = (
    <div className="ui-table-scroll">
      <AriaTable className="ui-table" aria-label={label}>
        <TableHeader>
          {columns.map((column, i) => (
            <Column key={column.id} id={column.id} isRowHeader={i === 0} className={sideOf(column)}>{column.label}</Column>
          ))}
        </TableHeader>
        <TableBody renderEmptyState={() => empty}>
          {rows.slice(0, shown).map((row) => (
            <Row key={row.id} id={row.id}>
              {columns.map((column) => (
                <Cell key={column.id} className={sideOf(column)}>{column.render(row)}</Cell>
              ))}
            </Row>
          ))}
        </TableBody>
      </AriaTable>
    </div>
  )
  // Not only while there are more: whoever has asked for the last ones reads
  // here that these are all.
  if (rows.length <= limit) return table
  const all = strings.rowsOf(numberText(shown), numberText(rows.length))
  return (
    <div className="ui-table-part">
      {table}
      <div className="ui-table-more">
        <span ref={count} tabIndex={-1}>{shown === MOST_ROWS && rows.length > MOST_ROWS ? `${all}. ${strings.mostRows(numberText(MOST_ROWS))}` : all}</span>
        {next > 0 && (
          <Button
            onPress={() => {
              setMore(more + next)
              // The button is about to go, and the focus would go with it.
              if (shown + next === most) count.current?.focus()
            }}
          >
            {strings.moreRows(next)}
          </Button>
        )}
      </div>
    </div>
  )
}
