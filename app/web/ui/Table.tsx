import type { ReactNode } from 'react'
import { Cell, Column, Row, Table as AriaTable, TableBody, TableHeader } from 'react-aria-components/Table'
import './Table.css'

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
}

/**
 * Things with several values each, to be compared. The arrow keys move through
 * it. For strings of a catalogue use EntryList; not for layout.
 */
export function Table<T extends { id: string }>({ label, columns, rows, empty }: TableProps<T>) {
  const sideOf = (column: TableColumn<T>) => (column.align === 'end' ? 'ui-table-end' : 'ui-table-start')
  return (
    <div className="ui-table-scroll">
      <AriaTable className="ui-table" aria-label={label}>
        <TableHeader>
          {columns.map((column, i) => (
            <Column key={column.id} id={column.id} isRowHeader={i === 0} className={sideOf(column)}>{column.label}</Column>
          ))}
        </TableHeader>
        <TableBody renderEmptyState={() => empty}>
          {rows.map((row) => (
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
}
