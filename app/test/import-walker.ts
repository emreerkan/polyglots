import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

/**
 * Everything a module pulls in when a bundler starts from it: the files it
 * reaches, relative to `root`, and the imports that leave the source tree for
 * something not named in `packages`. Walked statically, as the bundler does.
 */
export function reach(entry: string, opts: { root?: string; packages?: ReadonlySet<string> } = {}): { files: string[]; foreign: string[] } {
  const { root = SRC, packages = new Set<string>() } = opts
  const seen = new Set<string>()
  const foreign: string[] = []
  const name = (file: string) => file.slice(root.length + 1).replaceAll('\\', '/')
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    // Type-only imports and re-exports are erased and pull nothing in. A
    // side-effect import and a dynamic import name no binding, so the from
    // clause alone misses them, and the bundler follows both.
    const specs = [
      ...text.matchAll(/^(?:import|export)(?!\s+type\b)[^'"]*?from\s+'([^']+)'/gm),
      ...text.matchAll(/^import\s+'([^']+)'/gm),
      ...text.matchAll(/import\(\s*'([^']+)'\s*\)/g),
    ]
    for (const spec of specs.map((m) => m[1]!)) {
      if (spec.startsWith('.')) {
        const target = resolve(dirname(file), spec.replace(/\.js$/, '.ts'))
        // A screen is a .tsx behind the same .js specifier.
        visit(existsSync(target) ? target : `${target}x`)
      } else if (!packages.has(spec)) foreign.push(`${name(file)} imports ${spec}`)
    }
  }
  visit(resolve(root, entry))
  return { files: [...seen].map(name), foreign }
}
