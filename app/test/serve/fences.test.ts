import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { checkRequest } from '../../src/serve/fences.js'

const PORT = 29118
const check = (method: string, headers: Record<string, string | undefined>) =>
  checkRequest({ method, headers: { host: `127.0.0.1:${PORT}`, ...headers } } as unknown as IncomingMessage, PORT)?.status

const page = { origin: `http://127.0.0.1:${PORT}`, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }

describe('checkRequest', () => {
  it('lets the page through, by either name of this computer', () => {
    expect(check('GET', {})).toBeUndefined()
    expect(check('POST', page)).toBeUndefined()
    expect(check('GET', { host: `localhost:${PORT}` })).toBeUndefined()
    expect(check('PUT', { ...page, host: `localhost:${PORT}`, origin: `http://localhost:${PORT}` })).toBeUndefined()
  })

  it.each([undefined, '', 'evil.example', `evil.example:${PORT}`, '127.0.0.1', '127.0.0.1:80', `127.0.0.1:${PORT}.evil.example`, `[::1]:${PORT}`])(
    'answers 421 to the Host %s',
    (host) => {
      expect(check('GET', { host })).toBe(421)
      expect(check('POST', { ...page, host })).toBe(421)
    },
  )

  it.each([
    undefined,
    'null',
    'http://evil.example',
    `https://127.0.0.1:${PORT}`,
    'http://127.0.0.1:3000',
    // This server too, but not the name the request was sent to.
    `http://localhost:${PORT}`,
  ])('answers 403 to a write whose Origin is %s', (origin) => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']) expect(check(method, { ...page, origin })).toBe(403)
  })

  it.each([undefined, '', 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/octet-streams', 'text/plain; x=application/json', 'application/jsonp'])(
    'answers 415 to a write whose content type is %s',
    (type) => {
      expect(check('POST', { ...page, 'content-type': type })).toBe(415)
    },
  )

  it('takes JSON and the bytes of a file, with parameters and in any case', () => {
    expect(check('POST', { ...page, 'content-type': 'Application/JSON; charset=utf-8' })).toBeUndefined()
    expect(check('POST', { ...page, 'content-type': 'Application/Octet-Stream' })).toBeUndefined()
  })

  it.each(['cross-site', 'same-site', 'none'])('answers 403 to a write with Sec-Fetch-Site: %s, a navigation included', (site) => {
    expect(check('POST', { ...page, 'sec-fetch-site': site })).toBe(403)
    expect(check('POST', { ...page, 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate' })).toBe(403)
  })

  it('takes a write with no Sec-Fetch-Site, which not every browser sends', () => {
    expect(check('POST', { ...page, 'sec-fetch-site': undefined })).toBeUndefined()
  })

  it('answers 403 to a cross-site GET, unless someone followed a link', () => {
    expect(check('GET', { 'sec-fetch-site': 'cross-site' })).toBe(403)
    expect(check('GET', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBe(403)
    expect(check('GET', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })).toBeUndefined()
  })
})
