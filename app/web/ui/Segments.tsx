import type { ComponentProps } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components/ToggleButtonGroup'
import { Icon, type IconType } from './Icon.js'
import './Segments.css'

export interface Segment<T extends string> {
  id: T
  /** For a screen reader, and under the pointer: only the icon is seen, so take it for things whose icon everybody knows. */
  label: string
  icon: IconType
}

export interface SegmentsProps<T extends string> {
  label: string
  segments: ReadonlyArray<Segment<T>>
  value: T
  onChange: (value: T) => void
}

/** One of two to four values as icons in a row, where there is little room: the theme. Where there is room, use RadioGroup. */
export function Segments<T extends string>({ label, segments, value, onChange }: SegmentsProps<T>) {
  return (
    <ToggleButtonGroup
      className="ui-segments"
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const [key] = keys
        if (key !== undefined) onChange(key as T)
      }}
    >
      {segments.map((segment) => (
        <ToggleButton
          key={segment.id}
          id={segment.id}
          className="ui-segment"
          aria-label={segment.label}
          // As in Button.tsx: React Aria has no prop for a title.
          render={(props: ComponentProps<'button'>) => <button {...props} title={segment.label} />}
        >
          <Icon of={segment.icon} />
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
