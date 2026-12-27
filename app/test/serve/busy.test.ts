import { describe, expect, it } from 'vitest'
import { createBusy } from '../../src/serve/busy.js'

describe('the count of what is under way in the server', () => {
  it('goes up with each, and down when it ends, also by a failure', async () => {
    const busy = createBusy()
    expect(busy.count()).toBe(0)
    let end!: (value: string) => void
    let fail!: (err: Error) => void
    const one = busy.while(() => new Promise<string>((resolve) => (end = resolve)))
    const two = busy.while(() => new Promise<never>((_, reject) => (fail = reject)))
    expect(busy.count()).toBe(2)
    end('imported')
    expect(await one).toBe('imported')
    expect(busy.count()).toBe(1)
    fail(new Error('no'))
    await expect(two).rejects.toThrow('no')
    expect(busy.count()).toBe(0)
  })

  it('is not left up by work that throws before it has begun', async () => {
    const busy = createBusy()
    await expect(
      busy.while(() => {
        throw new Error('at once')
      }),
    ).rejects.toThrow('at once')
    expect(busy.count()).toBe(0)
  })
})
