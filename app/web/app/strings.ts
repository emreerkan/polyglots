// The words of the frame around the screens, and of the pages that are no
// screen of their own. Each screen has its words in its own strings.ts.
const SAVE_FIRST = 'Save what you have typed, then restart. It takes a few seconds, and a tab may open to sign this window in again.'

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
  themes: { light: 'Light', dark: 'Dark', auto: 'Automatic' },

  changeLocale: 'Change locale',
  closeNotice: 'Close',
  whatsNewIn: (version: string) => `Updated to ${version}: what's new`,
  newIn: (version: string, line: string) => `${version}: ${line}`,
  moreNews: (n: number) => `And ${n} more.`,
  allReleases: 'Notes of every release',

  stopping: 'polyglots is stopping',
  stoppingWhat: 'Nothing new can be started here until it is open again.',
  notRunning: 'polyglots is not running',
  notRunningWhat: 'Open it from the shortcut that its installer made, or the way you started it before. This window then goes on by itself.',

  updated: (version: string) => `polyglots was updated to ${version}`,
  updatedWhat: 'This window still has the page of the version before.',
  installed: (version: string) => `polyglots ${version} is installed`,
  installedWaits: {
    runs: 'The update takes effect when the runs end and you start polyglots again.',
    work: 'The update takes effect when polyglots has finished what it is doing and you start it again.',
  },
  // Not "from its shortcut": whoever has installed the page as an app takes
  // that one's icon for it, and it starts nothing.
  installedReady: 'Start polyglots again, the way you started it before, to use it.',
  restart: 'Restart',
  restartWaits: {
    runs: 'You can restart polyglots when the runs have ended.',
    work: 'You can restart polyglots when it has finished what it is doing.',
  },
  rebuilt: (version: string) => `A newer build of polyglots ${version} is there`,
  restartRebuilt: `The build before it is still running. ${SAVE_FIRST}`,
  restartReady: (running: string) => `polyglots ${running} is still running. ${SAVE_FIRST}`,
  starting: (version: string) => `polyglots ${version} is starting`,
  startingWhat: 'This window goes on by itself.',
  restartFailed: (running: string) => `It has not started, so polyglots ${running} goes on. Try again, or install it again.`,
  // The words for W-19. The page names no command, so the line to run is on the
  // install page, for the system that the person has.
  update: (version: string) => `polyglots ${version} is out`,
  updateWhat: (version: string) => `You have ${version}. An update takes a few minutes and keeps your settings and your files.`,
  updateHow: 'How to update',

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
