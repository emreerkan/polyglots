import type { IncomingMessage } from 'node:http'

// What a request must look like before anything acts on it. Localhost is not
// private from the browser: any page the person has open can send requests to
// 127.0.0.1, and this server starts agents and writes files. The statistics
// page and the glossary editor hide behind a random token in the path; this
// server's address is fixed, because an installed web app and its storage
// belong to one address, so the fences are all a page elsewhere meets before
// the session check.
//
//   - Host must name this server. A page that points its own hostname at
//     127.0.0.1 (DNS rebinding) is same-origin to the browser, and its Host
//     is what gives it away.
//   - Anything but a GET must carry this server's Origin. A browser sends
//     Origin on every such request, and a page cannot forge it.
//   - It must also be JSON, or the plain bytes of an upload as
//     application/octet-stream. Neither can be sent to another origin without
//     a preflight, which this server never answers. A form can send
//     multipart without one, so an upload does not come as that.
//   - A cross-site GET is let through only as a navigation: someone following
//     a link here. What it opens is the page, which holds no data by itself.
//
// HEAD counts as a write here. Nothing in the page or the command sends one,
// and a GET that is almost a GET is not worth a rule of its own.

export interface Refused {
  status: number
  message: string
}

/** The media type of the request's body, without its parameters. */
export function mediaType(req: IncomingMessage): string {
  return (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
}

/** Why this request is refused, or undefined when it may go on. Reads the headers only. */
export function checkRequest(req: IncomingMessage, port: number): Refused | undefined {
  const host = req.headers.host
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return { status: 421, message: 'Refused: the request names another server.' }
  }
  const site = req.headers['sec-fetch-site']
  if (req.method === 'GET') {
    return site === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate'
      ? { status: 403, message: 'Refused: the request came from another site.' }
      : undefined
  }
  // Origin against the Host of this same request, not against either name:
  // to the browser 127.0.0.1 and localhost are two origins.
  if (req.headers.origin !== `http://${host}` || (site !== undefined && site !== 'same-origin')) {
    return { status: 403, message: 'Refused: the request did not come from the polyglots page.' }
  }
  const type = mediaType(req)
  if (type !== 'application/json' && type !== 'application/octet-stream') {
    return { status: 415, message: 'Refused: the body must be JSON or the bytes of a file.' }
  }
  return undefined
}
