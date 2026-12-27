import './Digits.css'

export interface DigitsProps {
  /** Digits only: "482913". */
  value: string
}

/**
 * A number that a person compares with the same one elsewhere, large and in
 * groups of three. It counts nothing: that is a StatTile, and in a sentence
 * numberText.
 */
export function Digits({ value }: DigitsProps) {
  // From the left, since a code has no thousands, and a zero in front counts.
  return <div className="ui-digits">{value.replace(/\d{3}(?=\d)/g, '$& ')}</div>
}
