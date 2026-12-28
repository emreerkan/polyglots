import { probeServer, serve } from '../../src/commands/serve.js'
import { startServe } from '../../src/serve/server.js'

// The web interface as `polyglots serve` starts it, in a process of its own,
// for page.test.tsx. Not the command itself for two reasons: that refuses port
// 0, and a port that was looked for and is hoped to be free still is a test
// that fails now and then; and no test may open a tab in the browser of whoever
// runs it. The runs that it starts are the real command line.

process.exitCode = await serve(
  { port: 0 },
  {
    // Nobody can be on port 0, and a look at it finds an error.
    probe: async (port) => (port === 0 ? 'free' : probeServer(port)),
    // An open page asks for a newer version, which would go to npm.
    start: (opts) => startServe({ ...opts, services: { ...opts.services, newerVersion: async () => undefined } }),
    openBrowser: async () => false,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  },
)
