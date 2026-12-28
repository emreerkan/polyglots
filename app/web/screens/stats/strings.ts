export const strings = {
  title: 'Statistics',
  runsFor: (locale: string | undefined) => `Your runs for ${locale ?? 'every locale'}`,
  loading: 'Looking for your runs',
  none: 'No finished runs yet',
  noneWhat: (locale: string | undefined) => `Once a review or a translation${locale === undefined ? '' : ` for ${locale}`} has finished, you see here how many strings it had, what was flagged and how long it took.`,
  review: 'Review a file',
}
