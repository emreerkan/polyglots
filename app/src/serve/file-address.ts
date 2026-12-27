import { pathToFileURL } from 'node:url'

/**
 * A file or a folder as an address, for the program that opens a browser.
 * Windows opens through its shell, where a space or an & in a path would end
 * the path. The first is escaped in any address, the second only here.
 */
export const fileAddress = (path: string): string => pathToFileURL(path).href.replaceAll('&', '%26')
