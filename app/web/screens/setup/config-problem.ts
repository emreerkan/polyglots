import { strings } from './strings.js'

/**
 * What to say of a problem with the settings. The engine names the key and
 * what a parser found there, which is no help to a person who has never seen
 * the file. Its path is, for whoever they ask. What the server has put into
 * words itself stays.
 */
export function configProblem(said: string): string {
  if (said === strings.keysUnreadable) return said
  const path = /^(?:Invalid JSON in config file|Invalid config in|Config file) (.+?\.json)(?=:| must )/.exec(said)?.[1]
  return path === undefined ? strings.configUnreadable : strings.configMistake(path)
}
