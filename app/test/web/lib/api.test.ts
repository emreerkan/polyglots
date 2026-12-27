// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApi, type Api } from '../../../web/lib/api.js'
import { createSession, TOKEN_KEY, type Session } from '../../../web/lib/session.js'
import { json, serve } from '../helpers.js'

let session: Session
let api: Api

beforeEach(async () => {
  localStorage.setItem(TOKEN_KEY, 'T1')
  history.replaceState(null, '', '/')
  session = createSession()
  await session.start()
  api = createApi(session)
})

afterEach(() => {
  session.end()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('a request', () => {
  it('can be answered with nothing', async () => {
    serve(() => new Response(null, { status: 204 }))
    expect(await api.post('/api/x')).toBeUndefined()
  })

  it('sends the token as a header and nowhere else, and gives the parsed answer', async () => {
    const asked = serve(() => json({ version: '1.16.0' }))
    expect(await api.get('/api/system/info')).toEqual({ version: '1.16.0' })
    expect(asked[0]).toMatchObject({ method: 'GET', path: '/api/system/info', body: undefined })
    expect(asked[0]!.headers.get('x-polyglots-session')).toBe('T1')
  })

  it('puts what to ask for into the address, escaped, and leaves out what is not given', async () => {
    const asked = serve(() => json(null))
    await api.get('/api/runs/7/reply', { query: { template: 'a&b', requester: undefined, after: 0 } })
    expect(asked[0]!.path).toBe('/api/runs/7/reply?template=a%26b&after=0')
  })

  // The server refuses a write without the type, an empty one included.
  it('sends JSON with every write', async () => {
    const asked = serve(() => json(null))
    await api.post('/api/runs', { kind: 'review' })
    await api.post('/api/files/1/reveal')
    await api.put('/api/settings', { a: 1 })
    await api.delete('/api/x')
    expect(asked.map((a) => [a.method, a.body, a.headers.get('content-type')])).toEqual([
      ['POST', '{"kind":"review"}', 'application/json'],
      ['POST', undefined, 'application/json'],
      ['PUT', '{"a":1}', 'application/json'],
      ['DELETE', undefined, 'application/json'],
    ])
  })

  it('sends a file as its bytes, and gets one back', async () => {
    const file = new File(['msgid ""'], 'çeviri.po')
    const asked = serve(({ method }) => (method === 'POST' ? json({ id: 'f1' }) : new Response('msgid ""')))
    expect(await api.upload('/api/files', file, { query: { name: file.name } })).toEqual({ id: 'f1' })
    expect(asked[0]!.path).toBe('/api/files?name=%C3%A7eviri.po')
    expect(asked[0]!.headers.get('content-type')).toBe('application/octet-stream')
    expect(asked[0]!.body).toBe(file)
    expect(await (await api.blob('/api/files/f1')).text()).toBe('msgid ""')
  })
})

describe('a refusal', () => {
  it('is an error with the status and the words of the server', async () => {
    serve(() => json({ message: 'That file is in use.' }, 409))
    const error = await api.post('/api/runs', {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, message: 'That file is in use.' })
  })

  it('has words of its own when the answer has none', async () => {
    serve(() => new Response('<html>', { status: 502 }))
    await expect(api.get('/api/x')).rejects.toMatchObject({ status: 502, message: expect.stringContaining('502') })
  })

  it('says in words that nothing answers', async () => {
    serve(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(api.get('/api/x')).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/polyglots/) })
  })

  it('says so when an answer that should be JSON is not', async () => {
    serve(() => new Response('<!doctype html>'))
    await expect(api.get('/api/x')).rejects.toBeInstanceOf(ApiError)
  })

  it('of the token ends the session, and the error does not hold the token', async () => {
    const asked = serve(({ path }) => (path === '/api/x' ? json({ message: 'Open polyglots from its shortcut.' }, 401) : json({ opened: true })))
    const error = (await api.get('/api/x').catch((e: unknown) => e)) as ApiError
    expect(error.status).toBe(401)
    expect(`${error.message}${error.stack}${JSON.stringify(error)}`).not.toContain('T1')
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(session.state().status).toBe('signing-in')
    expect(asked.map((a) => a.path)).toEqual(['/api/x', '/api/session/request'])
  })
})

it('passes an abort on as an abort, for a screen that was left', async () => {
  serve(() => new Promise(() => {}))
  const leaving = new AbortController()
  const asked = api.get('/api/x', { signal: leaving.signal })
  leaving.abort()
  await expect(asked).rejects.toMatchObject({ name: 'AbortError' })
})
