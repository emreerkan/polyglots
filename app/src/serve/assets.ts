import type { WebAssets } from './server.js'

const NOT_BUILT = '<!doctype html><meta charset="utf-8"><title>polyglots</title><p>The polyglots web interface is not built yet.</p>'

/** The page's files. A stand-in until the page has a build to load them from. */
export function loadAssets(): WebAssets {
  return { index: Buffer.from(NOT_BUILT), get: () => undefined }
}
