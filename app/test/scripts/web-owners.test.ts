import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// The files of the web interface that one workstream of #110 fills. Several
// work at once, and a line in the file itself is what each of them reads: it
// has to be there still when the file is full, or the next one takes it for
// shared. This goes when the branch `web` is merged into main, with the lines.
const OWNERS: Record<string, string[]> = {
  'Setup': ['src/serve/api/setup.ts', 'src/serve/api/locales.ts', 'web/screens/setup/index.tsx'],
  'Fetch, and Translate': [
    'src/serve/api/projects.ts', 'src/serve/api/run-kinds/fetch.ts', 'src/serve/api/run-kinds/translate.ts',
    'web/screens/fetch/index.tsx', 'web/screens/translate/index.tsx',
  ],
  'Home, the runs list and notifications': ['web/screens/home/index.tsx'],
  'Settings and About': ['src/serve/api/settings.ts', 'web/screens/settings/index.tsx'],
  'Statistics and Glossary in the shared design': [
    'src/serve/api/stats.ts', 'src/serve/api/glossary.ts', 'web/screens/stats/index.tsx', 'web/screens/glossary/index.tsx',
  ],
}

it.each(Object.entries(OWNERS).flatMap(([owner, files]) => files.map((file) => [file, owner])))('%s says whose it is: %s', (file, owner) => {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../..', file!), 'utf8')
  expect(text.split('\n').filter((line) => line.startsWith('// Owner: '))).toEqual([`// Owner: ${owner}.`])
})
