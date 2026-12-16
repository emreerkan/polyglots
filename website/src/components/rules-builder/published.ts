import { stateFromRules, type BuilderState } from '../../../../app/src/rules/emit.js';
import { RulesFileError, parseRulesText } from '../../../../app/src/rules/parse.js';

// The locale files on polyglots-data's main branch, not its latest release: a
// draft a locale team is invited to review is on main the moment it is merged,
// and a release would hold it back for nothing. raw.githubusercontent.com
// answers with CORS, so the page reads it directly.
export const PUBLISHED = 'https://raw.githubusercontent.com/emreerkan/polyglots-data/main/locales/';

export type Published =
  | { kind: 'loaded'; state: BuilderState }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

const errorText = (err: unknown) => (err instanceof RulesFileError ? err.message : err instanceof Error ? err.message : String(err));

/**
 * A locale's published rules as builder state. One function for the button
 * and for an invite link, so the two say the same things: a 404 is a locale
 * with no file yet, which is ordinary, and only a failure is a warning.
 */
export async function fetchPublished(fetchFn: typeof fetch, wp: string): Promise<Published> {
  let text: string;
  try {
    const response = await fetchFn(`${PUBLISHED}${encodeURIComponent(wp)}/rules.yaml`, { cache: 'no-cache' });
    if (response.status === 404) return { kind: 'missing' };
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    text = await response.text();
  } catch (err) {
    return { kind: 'error', message: `Could not read polyglots-data: ${errorText(err)}.` };
  }
  try {
    return { kind: 'loaded', state: stateFromRules(parseRulesText(text, `locales/${wp}/rules.yaml`), wp) };
  } catch (err) {
    return { kind: 'error', message: `The published file cannot be read here: ${errorText(err)}` };
  }
}
