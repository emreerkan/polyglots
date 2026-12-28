// What a problem report has in it, in the words that a person reads before they
// agree to it: in the terminal app, at the command line and on the page of the
// web interface. One text for the three, since a consent that says less in one
// place than in another is worth nothing there. It imports nothing, for the
// page, which is checked with the browser's types.

export interface ReportHolds {
  // More than one file, as after a fetch.
  files: boolean
  // Debug mode kept the texts of a run.
  debug: boolean
}

/** What is in the report. Checked against real ones by test/serve/report-e2e.test.ts. */
export function reportHolds({ files, debug }: ReportHolds): string {
  const [run, place, quoted] = files
    ? ['The report has the logs of the runs with a problem', 'the names and places of their files', 'your files']
    : ['The report has the log of this run', 'the name and place of your file', 'your file']
  const always = `${run}, ${place}, and what the AI or the translation service answered when it failed, which can quote ${quoted}.`
  return debug ? `${always} Debug mode was on, so it also has strings of ${quoted} with their translations, what was sent to the AI, and its answers.` : always
}
