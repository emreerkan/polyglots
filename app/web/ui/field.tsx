import type { ReactNode } from 'react'
import { FieldError, Text } from 'react-aria-components/TextField'
import './field.css'

// What every field has beside its box. Not exported from the design system:
// a field without its label or its error is not one.

export interface FieldProps {
  /** Always there and always seen: a placeholder is gone once something is typed. */
  label: string
  /** What helps to fill it in. One sentence. */
  description?: ReactNode
  /** What is wrong with the value. Its presence marks the field. */
  error?: string | undefined
}

/** The help and the error, which React Aria ties to the field around them. */
export function Help({ description, error }: Pick<FieldProps, 'description' | 'error'>) {
  return (
    <>
      {description !== undefined && <Text slot="description" className="ui-description">{description}</Text>}
      <FieldError className="ui-error">{error}</FieldError>
    </>
  )
}
