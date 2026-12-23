/**
 * What to tell someone whose Node is older than package.json's engines allow,
 * or undefined when it is new enough. npm only warns about engines on install,
 * so an older Node does reach the CLI.
 */
export function nodeVersionProblem(running: string, engines: string): string | undefined {
  const needed = Number(/\d+/.exec(engines)?.[0])
  if (!(Number.parseInt(running, 10) < needed)) return undefined
  return `polyglots needs Node.js ${needed} or newer. This is Node.js ${running}.`
}
