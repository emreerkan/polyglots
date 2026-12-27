import type { Route } from '../router.js'

// Empty until the "Statistics and Glossary in the shared design" workstream fills it: the statistics inside the page.
// The routes with the data go here, under the session as every other, and are
// registered in index.ts already. The document that shows them is a file with
// no data in it, web/embed/stats/, served at /embed/stats/ for a frame
// (src/serve/server.ts says how it asks for the rest).

export const routes: Route[] = []
