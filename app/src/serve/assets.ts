import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WebAssets } from './server.js'

// The page's files, as scripts/web-build.mjs leaves them in dist/web/.
//
// They are read once, when a server starts. An update replaces the folder
// under a server that runs, and read later, the document of one version could
// come with the script of the next.

// The same from src/serve/ and from dist/serve/.
const BUILT = fileURLToPath(new URL('../../dist/web', import.meta.url))

// Nothing else is served: what is in the folder by accident, as a .DS_Store,
// is not part of the page.
const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
])

/**
 * The page's files, in memory. With none in dir, as in a checkout that was
 * never built, they are built from web/ first, into a folder that is then
 * removed: dist/ belongs to `npm run build` and its guard.
 */
export async function loadAssets(dir: string = BUILT, build: (outDir: string) => Promise<void> = buildFromSource): Promise<WebAssets> {
  if (existsSync(join(dir, 'index.html'))) return read(dir)
  const built = mkdtempSync(join(tmpdir(), 'polyglots-web-'))
  try {
    await build(built)
    return read(built)
  } catch (err) {
    // The script or esbuild. A published package has neither, and needs
    // neither unless its own files are gone.
    if ((err as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error("The web interface's files are missing from this copy of polyglots; install polyglots again.", { cause: err })
    }
    throw err
  } finally {
    rmSync(built, { recursive: true, force: true })
  }
}

// Imported here and not above, because the script imports esbuild, a
// development dependency.
async function buildFromSource(outDir: string): Promise<void> {
  const { buildWeb } = await import('../../scripts/web-build.mjs')
  await buildWeb(outDir)
}

function read(dir: string): WebAssets {
  const files = new Map<string, { body: Buffer; type: string }>()
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const type = TYPES.get(extname(entry.name))
    if (type === undefined || !entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    files.set(`/${relative(dir, file).split(sep).join('/')}`, { body: readFileSync(file), type })
  }
  return { index: files.get('/index.html')!.body, get: (path) => files.get(path) }
}
