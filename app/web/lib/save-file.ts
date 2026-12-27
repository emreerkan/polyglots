// The browser reads the bytes after the click, and some only when the person
// has said where to put the file. Safari has no event for it.
const KEPT_MS = 60_000

/**
 * Saves bytes as a file, where the browser puts its downloads.
 *
 * They come from `api.blob`, with the session's token in the header. A plain
 * link to /api/files/:id would come without it, and the token in the address
 * would stay in the browser's history.
 */
export function saveFile(name: string, bytes: Blob): void {
  const address = URL.createObjectURL(bytes)
  const link = document.createElement('a')
  link.href = address
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), KEPT_MS)
}
