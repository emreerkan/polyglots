// The words of the frame around the screens, and of the pages that are no
// screen of their own. Each screen has its words in its own strings.ts.
export const strings = {
  sections: {
    home: 'Home',
    review: 'Review',
    translate: 'Translate',
    fetch: 'Fetch',
    stats: 'Statistics',
    glossary: 'Glossary',
    settings: 'Settings',
  },
  setup: 'Setup',
  gallery: 'Components',

  noLocale: 'No locale yet',
  theme: 'Theme',
  themes: { light: 'Light', dark: 'Dark', auto: 'As your computer has it' },

  changeLocale: 'Change locale',
  closeNotice: 'Close',
  whatsNew: "What's new",
  whatsNewIn: (version: string) => `What's new in ${version}`,
  newIn: (version: string, line: string) => `${version}: ${line}`,
  moreNews: (n: number) => `And ${n} more.`,
  allReleases: 'Notes of every release',

  allKeys: 'All keys',
  keys: 'Keys',
  keysSections: 'Sections',
  keysHere: 'This page',
  keysEverywhere: 'Everywhere',

  nothingHere: 'There is nothing here',
  nothingHereWhy: 'The address may be from an older version, or mistyped.',
  goHome: 'Go home',

  failed: 'This page has stopped working',
  failedWhat: 'The rest of polyglots goes on. What it said:',
  reload: 'Load it again',

  signingIn: 'Signing in…',
  signingInHow: 'A tab opens to sign this window in.',
  signingInNumber: 'A tab opens in your browser. If it asks, check that it shows this number, and choose Allow.',
  notSignedIn: 'Not signed in',
  signInDenied: 'The sign-in was not allowed.',
  signInExpired: 'The time to allow the sign-in ran out.',
  tryAgain: 'Try again',
  // Around the command, which is set in the font of code.
  noTabBefore: 'If nothing opens, open polyglots from its shortcut, or run ',
  noTabCommand: 'polyglots serve --open',
  noTabAfter: '.',

  asksToSignIn: 'A polyglots window asks to sign in',
  asksWhich: 'Allow only if one of your own polyglots windows shows this number.',
  allow: 'Allow',
  dontAllow: "Don't allow",
}
