import { isNewer } from '../update/index.js'

// What the home screen tells someone the first time they open a new version.
// Written for a person using the app, not for the changelog's reader: one to
// three short lines a version, naming keys rather than flags, and only for a
// version that changed something they would notice. Most patches have none.
//
// Lines go under `unreleased` when the work is merged, beside its changelog
// line, and the release files them under the version it cuts
// (scripts/release-whats-new.mjs). That way nobody has to guess whether the
// next release is a patch or a minor to write one. Kept apart from
// CHANGELOG.md on purpose: that file is terse for maintainers and names CLI
// flags, and a patch like "the entry table is no longer written" is right
// there and noise here.
export const WHATS_NEW: Readonly<Record<string, readonly string[]>> = {
  unreleased: ['A string that Review repairs is not fuzzy now', 'The browser page can restart after an update'],
  '1.17.0': [
    'Fetch can review approved strings again',
    'Memory import refuses a file in another language',
    'The glossary check skips code and fixed names',
  ],
  '1.16.0': [
    'Work in your browser: polyglots serve --open',
    'The shortcut opens polyglots in your browser',
    'The glossary cannot be changed during a run',
  ],
  '1.15.0': ['Find a project by name in Fetch', 'Locale rules: review old approved strings'],
  '1.14.0': [
    'Setup installs and connects your AI for you',
    'Fetch saves where you start polyglots',
    'App settings: default batch size, fetch folder',
  ],
  '1.13.0': ['Fetch takes WordPress core, meta and apps'],
  '1.12.0': ['One reply for a plugin and its readme'],
  '1.11.0': [
    'Reviews remove invisible marks such as U+200E',
    'A translated “dmy” date order is an error now',
  ],
  '1.9.0': [
    'g on home syncs a glossary changed on wp.org',
    'The header names the locale: l to change',
    "Locale picker: ctrl+d deletes a locale's data",
  ],
  '1.7.0': ['Saved .po files keep long lines unwrapped'],
  '1.6.3': ['Fetch also gets fuzzy strings to review'],
  '1.6.0': ['Glossary editor: sort, and a Settings dialog'],
  '1.5.0': ['Edit the glossary in your browser', 'Glossary edits now survive a sync'],
  '1.4.0': ['Fetch shows each project as it works on it'],
  '1.2.0': [
    'Reviews check PHP date formats such as “F j, Y”',
    'Set date style and name order in Locale rules',
  ],
  '1.1.0': [
    'Change the locale from any screen: press l',
    'Send a problem report when a run has problems',
    'Review with OpenAI codex: pick it in setup',
  ],
  '1.0.0': [
    'Fetch rules and memory from polyglots-data',
    'Build your rules file in the browser',
    'Translate notes drafts a locale rule fixed',
  ],
  '0.33.0': ['Home shows what is new once, after an update.'],
}

export interface WhatsNew {
  version: string
  items: readonly string[]
}

// A pre-release counts as its release, as the update check reads it.
const release = (version: string): string => version.replace(/[-+].*$/, '')

/**
 * The entries to show, newest first: every version after `seen`, up to and
 * including `current`.
 *
 * `seen` is undefined for a tui.json written before this existed. Its owner
 * used the app already, so they are told about the current version, but not
 * about the ones before it, which they used without being told anything.
 * `unreleased` is never shown: a development build carries it, but it is not
 * a version yet.
 */
export function whatsNewFor(
  seen: string | undefined,
  current: string,
  list: Readonly<Record<string, readonly string[]>> = WHATS_NEW,
): WhatsNew[] {
  const now = release(current)
  return Object.keys(list)
    .filter((v) => v !== 'unreleased' && !isNewer(v, now))
    .filter((v) => (seen === undefined ? v === now : isNewer(v, release(seen))))
    .sort((a, b) => (isNewer(a, b) ? -1 : 1))
    .map((version) => ({ version, items: list[version]! }))
}

/** What to record as seen: never lower than before, so a downgrade and back does not repeat it. */
export function laterVersion(seen: string | undefined, current: string): string {
  return seen !== undefined && isNewer(release(seen), release(current)) ? seen : current
}
