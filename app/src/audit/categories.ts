/**
 * What the model may say is wrong with a translation. In a module of its own,
 * with no import: the names of the findings (src/rules/names.ts) are typed by
 * it, and the page of the web interface reads those.
 */
export const AUDIT_CATEGORIES = [
  'meaning',
  'glossary',
  'title-case',
  'register',
  'fluency',
  'placeholder',
  'other',
] as const

export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]
