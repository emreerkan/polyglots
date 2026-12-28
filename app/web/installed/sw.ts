import { serveWhenGone, type WorkerScope } from './worker.js'

// The build puts a hash of the page that is kept in the place of the words
// (scripts/web-build.mjs). A browser takes a worker for a new one when its
// bytes are others, so a change of that page has to be one of this file.
serveWhenGone(globalThis as unknown as WorkerScope, '__OFFLINE_VERSION__')
