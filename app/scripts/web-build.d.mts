// Types for web-build.mjs, for src/serve/assets.ts and the tests. The script
// stays plain ESM because the build runs it with bare node, no tsx.

/** Builds the page. Gives esbuild's account of what is in each file. */
export function buildWeb(outDir: string): Promise<{ outputs: Record<string, { inputs: Record<string, unknown> }> }>

/** What esbuild builds of the documents in `embed/` of this folder. */
export function embedEntries(web: string): Array<{ in: string; out: string }>

/** What tells one content of the page that the service worker keeps from another. */
export function offlineVersion(files: Record<string, string>): string
