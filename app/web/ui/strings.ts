// The words the components bring themselves. Everything else is a prop.
export const strings = {
  close: 'Close',
  copied: 'Copied',
  copyFailed: 'The browser could not copy it',
  skip: 'Skip to the page',
  sections: 'Sections',
  notices: 'Notices',
  wrongKind: (accept: string) => `This is not a file of the right kind. Choose one that ends in ${accept}.`,
  tooLarge: (limit: string) => `The file is larger than ${limit}.`,
  oneFile: 'Choose one file at a time.',
  notAFile: 'Drop a file here, not a folder or a text.',
  stepDone: 'done',
  embedding: (title: string) => `Loading: ${title}`,
  notEmbedded: (title: string) => `${title} could not be loaded. Try again, or open polyglots again from its shortcut.`,
  newTab: 'opens in a new tab',
  tryAgain: 'Try again',
  nothingFits: 'Nothing fits.',
  working: 'Working',
  was: 'was',
  showAll: 'Show all',
  showLess: 'Show less',
  moreToasts: (n: number) => `Show ${n} more`,
  fewerToasts: 'Show fewer',
  moreRows: (n: number) => `Show ${n} more`,
  rowsOf: (shown: string, all: string) => `${shown} of ${all}`,
  mostRows: (most: string) => `A table shows no more than ${most} rows.`,
}

/** 52428800 as "50 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Math.round(bytes / 1024 / 1024)} MB`
}
