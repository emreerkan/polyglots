// Types for web-build.mjs, for src/serve/assets.ts and the tests. The script
// stays plain ESM because the build runs it with bare node, no tsx.
export function buildWeb(outDir: string): Promise<void>
