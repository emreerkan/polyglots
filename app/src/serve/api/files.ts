import { constants, realpathSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { basename, dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { MAX_UPLOAD_BYTES, type FileCheck, type FileInfo, type RevealAnswer } from '../api-types.js'
import { checkFile } from '../check-file.js'
import { mediaType } from '../fences.js'
import { reveal } from '../reveal.js'
import { ApiError, type RequestContext, type Route } from '../router.js'
import type { Services } from '../services.js'
import { checkUploadName, moveToFreeName, partialUpload, removeOldPartials } from '../working-folder.js'

const tooLarge = () => new ApiError(413, `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MiB.`)

/** Writes the body to a new file, or throws. */
async function receive(req: IncomingMessage, path: string): Promise<void> {
  // For the person alone, in a folder that others may be able to read.
  const file = await open(path, 'wx', 0o600)
  try {
    let size = 0
    // Not a plain `for await`, which ends the connection when it is left
    // early, and a refusal could not be sent.
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES) throw tooLarge()
      await file.writeFile(chunk)
    }
    if (size === 0) throw new ApiError(400, 'The file is empty.')
  } catch (err) {
    // What still arrives is dropped until the refusal has gone out, which
    // ends the connection.
    req.resume()
    // The page went away. Nobody reads this, and it is no fault to report.
    if (req.destroyed && !req.complete) throw new ApiError(400, 'The request ended early.')
    throw err
  } finally {
    await file.close()
  }
}

// The files that were sent for the setup and not used yet, by their paths.
// Whatever else is in the folder the person still needs, a file that was sent
// for a review included.
const forSetup = new WeakMap<Services, Set<string>>()

/**
 * Takes a file that was sent for the setup, once: gives what removes it, for
 * when it is refused, or the next try would be `name (2)`. That does nothing
 * for any other file, nor for one that was taken before, here or by a run.
 */
export function takeUpload(services: Services, path: string): () => void {
  return forSetup.get(services)?.delete(path) === true ? () => rmSync(path, { force: true }) : () => {}
}

async function upload({ req, query, services }: RequestContext): Promise<FileInfo> {
  if (mediaType(req) !== 'application/octet-stream') throw new ApiError(415, 'Send the file as application/octet-stream.')
  const name = query.get('name') ?? ''
  checkUploadName(name)
  if (Number(req.headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES) throw tooLarge()
  const dir = realpathSync.native(services.workingFolder())
  removeOldPartials(dir)
  // Under another name until it is whole, so half a file is never listed and
  // never reviewed. In the same folder, so the move is only a rename.
  const partial = partialUpload(dir)
  try {
    await receive(req, partial)
    const path = moveToFreeName(partial, dir, name)
    if (query.get('for') === 'setup') forSetup.set(services, (forSetup.get(services) ?? new Set()).add(path))
    return services.files.issue(path)
  } finally {
    rmSync(partial, { force: true })
  }
}

/** The header that has the browser save the file under its name, which need not be ASCII. */
function asAttachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_')
  const exact = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${plain}"; filename*=UTF-8''${exact}`
}

async function download({ params, res, services }: RequestContext): Promise<void> {
  const path = services.files.pathOf(params.id)
  // Not through a link that took the file's place since the check. Windows
  // has no such flag.
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const { size } = await file.stat()
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size, 'content-disposition': asAttachment(basename(path)) })
    if (size === 0) res.end()
    // No more than was promised, should a run write to the file meanwhile.
    else await pipeline(file.createReadStream({ end: size - 1 }), res)
  } catch (err) {
    // The page did not wait for all of it.
    if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err
  } finally {
    await file.close()
  }
}

export const routes: Route[] = [
  { method: 'POST', path: '/api/files', handler: upload },
  { method: 'GET', path: '/api/files', handler: ({ services }): FileInfo[] => services.files.list() },
  { method: 'GET', path: '/api/files/:id', handler: download },
  {
    method: 'GET',
    path: '/api/files/:id/strings',
    handler: ({ params, services }): FileCheck | Promise<FileCheck> => {
      const path = services.files.pathOf(params.id)
      if (!/\.pot?$/i.test(path)) throw new ApiError(400, 'Only a .po file has strings. Choose another.')
      return services.jobs.holderOf(path) === undefined ? checkFile(services, path) : { state: 'held' }
    },
  },
  {
    method: 'POST',
    path: '/api/files/:id/reveal',
    handler: ({ params, services }): Promise<RevealAnswer> => {
      const path = services.files.pathOf(params.id)
      return reveal(services, dirname(path), path)
    },
  },
]
