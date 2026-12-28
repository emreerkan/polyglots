import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// The examples of web/ui/README.md are what the next screen is copied from, so
// each has to compile against the components as they are. A fenced block of
// tsx is a piece of a screen: statements, and elements that begin a line with
// `<`. What it shows and does not say where it comes from, an answer of the
// server or the function of a button, is in GIVEN with its type. An example
// with a new name fails until it is there, or is declared in the example.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const README = readFileSync(join(ROOT, 'web/ui/README.md'), 'utf8')

const NOTHING = '() => void'
const GIVEN: Record<string, string> = {
  // From the server, or from what is around the example.
  id: 'string', fileId: 'string', reply: 'string', isStale: 'boolean', problem: 'string | undefined', error: 'Error',
  job: 'Api.JobInfo', events: 'ReadonlyArray<Api.JobEvent>', run: 'Api.JobInfo', summary: '{ locale: string }',
  // What a field holds, and how it is changed.
  name: 'string', setName: '(value: string) => void', address: 'string', setAddress: '(value: string) => void', term: 'string', setTerm: '(value: string) => void',
  batchSize: 'number', setBatchSize: '(value: number) => void', isOn: 'boolean', setOn: '(value: boolean) => void', noAi: 'boolean', setNoAi: '(value: boolean) => void',
  locale: 'string | null', setLocale: '(value: string) => void', chosen: 'ReadonlyArray<string>', setChosen: '(value: string[]) => void',
  reviewer: "'claude' | 'none' | null", setReviewer: "(value: 'claude' | 'none') => void", reviewers: "ReadonlyArray<Ui.Option<'claude' | 'none'>>",
  engine: "'deepl' | 'none' | null", setEngine: "(value: 'deepl' | 'none') => void", engines: "ReadonlyArray<Ui.Option<'deepl' | 'none'>>",
  theme: "'light' | 'dark'", setTheme: "(value: 'light' | 'dark') => void", projects: 'ReadonlyArray<Ui.Option>', upload: '(file: File) => void',
  // What a button does.
  pause: NOTHING, add: NOTHING, save: NOTHING, find: NOTHING, stop: NOTHING, close: NOTHING, reload: NOTHING, startReview: NOTHING, goBackTo: '(step: string) => void',
  isStarting: 'boolean', isLooking: 'boolean', isAsking: 'boolean', isAdding: 'boolean',
}

interface Example {
  /** The line of the README it begins at. */
  line: number
  text: string
}

const examplesIn = (text: string): Example[] =>
  [...text.matchAll(/^```tsx\n([\s\S]*?)^```$/gm)].map((m) => ({ line: text.slice(0, m.index).split('\n').length + 1, text: m[1]! }))

/** The names a file of the page gives, so an example needs no import. */
function namesOf(file: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8')
  const lists = [...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1]!.split(','))
  return [...lists.map((name) => name.replace(/\btype\b/, '').trim()), ...[...text.matchAll(/^export (?:async )?(?:const|function|class|interface|type) (\w+)/gm)].map((m) => m[1]!)].filter((name) => name !== '')
}

const lib = readdirSync(join(ROOT, 'web/lib')).filter((f) => f.endsWith('.ts') && f !== 'strings.ts').map((f) => `web/lib/${f}`)
const MODULES = ['web/ui/index.ts', 'web/runs/index.ts', 'web/app/router.tsx', ...lib, 'src/serve/api-types.ts']
// The first that has a name gives it: Loaded is a component, and a type in web/lib.
const HOMES = new Map([...MODULES].reverse().flatMap((file) => namesOf(file).map((name) => [name, file] as const)))

/** A file of the app as an import names it. */
const from = (file: string): string => JSON.stringify(join(ROOT, file).replaceAll('\\', '/').replace(/\.tsx?$/, '.js'))

/** An example as a module: what it uses, and it as the body of a component. */
function moduleOf({ text }: Example): string {
  // Elements among the statements, which no statement can be.
  const body = text.replace(/^<[\s\S]*?(?=^(?![<\s])|(?![\s\S]))/gm, (elements) => `void (<>${elements.trimEnd()}</>);\n`)
  const own = new Set([...text.matchAll(/\b(?:const|let|function) (?:\{([^}]*)\}|(\w+))/g)].flatMap((m) => (m[1] ?? m[2]!).split(',').map((n) => n.split(':').at(-1)!.trim())))
  const used = new Set([...text.matchAll(/(?<![\w.'-])[A-Za-z_]\w*/g)].map((m) => m[0]).filter((name) => !own.has(name)))
  const lines = [...used].flatMap((name) => {
    if (name in GIVEN) return []
    const home = HOMES.get(name)
    if (home !== undefined) return [`import { ${name} } from ${from(home)}`]
    if (name === 'useRef') return ["import { useRef } from 'react'"]
    // An icon, by where it stands.
    if (new RegExp(`(icon=|icon: |of=)\\{?${name}\\b`).test(text)) return [`import ${name} from 'lucide-react/icons/${name.replace(/(?<!^)([A-Z])/g, '-$1').toLowerCase()}'`]
    return []
  })
  return [
    ...lines,
    `import type * as Api from ${from('src/serve/api-types.ts')}`,
    `import type * as Ui from ${from('web/ui/index.ts')}`,
    ...[...used].filter((name) => name in GIVEN).map((name) => `declare const ${name}: ${GIVEN[name]}`),
    'export async function Example() {',
    body,
    '}',
  ].join('\n')
}

/** What the typecheck of the page says of these, each line with the line of the README. */
function problemsOf(examples: Example[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'polyglots-readme-'))
  try {
    // The packages are looked for upwards from a file.
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction')
    mkdirSync(join(dir, 'examples'))
    for (const example of examples) writeFileSync(join(dir, 'examples', `line-${example.line}.tsx`), moduleOf(example))
    writeFileSync(
      join(dir, 'tsconfig.json'),
      // rootDir: the examples and the page have no folder in common.
      JSON.stringify({ extends: join(ROOT, 'tsconfig.web.json'), compilerOptions: { rootDir: '/' }, include: ['examples', join(ROOT, 'web/css.d.ts')], exclude: [] }),
    )
    execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir, '--pretty', 'false'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
    return []
  } catch (err) {
    const { stdout } = err as { stdout?: string }
    if (stdout === undefined || stdout === '') throw err
    return stdout.trim().split('\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

it('every fence of the README is an example that is compiled', () => {
  // Each second one closes the one before it.
  const fences = README.split('\n').filter((line) => /^\s*(`{3,}|~{3,})/.test(line))
  expect([...new Set(fences.filter((_, i) => i % 2 === 0))]).toEqual(['```tsx'])
  expect(examplesIn(README)).toHaveLength(fences.length / 2)
})

it('every example of the README compiles against the components', () => {
  const examples = examplesIn(README)
  expect(examples.length).toBeGreaterThan(25)
  expect(problemsOf(examples)).toEqual([])
})

// What the app itself has around the screens. A screen uses none of it.
const OF_THE_APP = ['AppShell', 'BarePage', 'KeyList', 'LiveRegion', 'NavItem', 'PageLanguage', 'RunNotifications', 'SideLink', 'ToastProvider']

it('every component has an example, and is in the gallery', () => {
  const gallery = readdirSync(join(ROOT, 'web/app/gallery')).map((file) => readFileSync(join(ROOT, 'web/app/gallery', file), 'utf8')).join('\n')
  const examples = examplesIn(README).map(({ text }) => text).join('\n')
  // Of what a run has, too: each is for more than one screen.
  const components = ['web/ui/index.ts', 'web/runs/index.ts'].flatMap((file) => {
    const types = new Set([...readFileSync(join(ROOT, file), 'utf8').matchAll(/\btype (\w+)/g)].map((m) => m[1]))
    return namesOf(file).filter((name) => !types.has(name) && /^[A-Z]/.test(name))
  })
  expect(components).toContain('RunControls')
  expect(components.length).toBeGreaterThan(30)
  const lacking = (where: string) => components.filter((name) => !OF_THE_APP.includes(name) && !new RegExp(`<${name}\\b`).test(where))
  expect({ examples: lacking(examples), gallery: lacking(gallery) }).toEqual({ examples: [], gallery: [] })
  // Named at least, with who has them.
  expect(OF_THE_APP.filter((name) => !README.includes(`\`${name}\``))).toEqual([])
})

it('an example that has fallen behind is found', () => {
  const problems = problemsOf([
    { line: 1, text: '<Tag tone="red">Needs you</Tag>\n' },
    { line: 2, text: "const save = useAction(async () => {})\n<Button isPending={save.isPending} onPress={() => void save.go()}>Save</Button>\n" },
    { line: 3, text: '<Table label="Runs" columns={[]} rows={[{ name: \'x\' }]} />\n' },
    { line: 4, text: '<Tag>{nobodyKnowsThis}</Tag>\n' },
    { line: 5, text: '<Tag tone="warn">Needs you</Tag>\nconst toast = useToast(); toast(\'Saved.\')\n' },
  ])
  expect([...new Set(problems.flatMap((line) => /line-(\d)\.tsx/.exec(line)?.[1] ?? []))].sort()).toEqual(['1', '2', '3', '4'])
})
