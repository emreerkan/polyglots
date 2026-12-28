import { describe, expect, it } from 'vitest'
import { clockOf, elapsedMs } from '../../src/progress/clock.js'

// How long a run has worked, by the times on its own events: the same for a
// page that has watched it and for one that was opened a moment ago.
const T = 1_798_000_000_000
const at = (type: string, seconds: number, more: object = {}) => ({ type, t: T + seconds * 1000, at: T + seconds * 1000, ...more })
const seconds = (events: Array<ReturnType<typeof at>>, now: number, startedAt = T) => elapsedMs(clockOf(events, startedAt), T + now * 1000) / 1000

describe('the time of a run', () => {
  it('goes on from its start, before it has said anything', () => {
    expect(seconds([], 5)).toBe(5)
    expect(seconds([at('start', 2), at('batch-start', 4)], 100)).toBe(100)
  })

  it('stands still from the end of the batch in which it was paused', () => {
    const paused = [at('batch-start', 10), at('paused', 20)]
    // The batch is still paid for.
    expect(seconds(paused, 50)).toBe(50)
    const parked = [...paused, at('batch-done', 60)]
    expect(clockOf(parked, T).stoppedAt).toBe(T + 60_000)
    expect([seconds(parked, 60), seconds(parked, 500)]).toEqual([60, 60])
  })

  it('goes on after it, without the time in between', () => {
    const resumed = [at('batch-start', 10), at('paused', 20), at('batch-done', 60), at('resumed', 160), at('batch-start', 161)]
    expect(clockOf(resumed, T)).toEqual({ startedAt: T, pausedMs: 100_000 })
    expect(seconds(resumed, 170)).toBe(70)
    expect(seconds([...resumed, at('paused', 170), at('batch-failed', 180), at('resumed', 200)], 210)).toBe(90)
  })

  it('stands still at once when it was paused between two batches, and never stood when that was taken back in one', () => {
    expect(seconds([at('paused', 5)], 50)).toBe(5)
    expect(seconds([at('batch-start', 1), at('paused', 5), at('resumed', 8), at('batch-done', 20)], 50)).toBe(50)
  })

  it('goes on when a run that stands still is stopped, since it writes its result then', () => {
    expect(seconds([at('paused', 5), at('stopping', 25)], 30)).toBe(10)
  })

  it('stands still only when no file of several has a batch open', () => {
    const a = { item: { input: 'a', file: 'a' } }
    const b = { item: { input: 'b', file: 'b' } }
    const held = [at('batch-start', 1, a), at('batch-start', 2, b), at('paused', 5), at('batch-done', 10, a)]
    expect(seconds(held, 50)).toBe(50)
    // One that gives up is no word of the person's.
    expect(seconds([...held, at('stopping', 11, { ...a, cause: 'failed' }), at('batch-skipped', 30, b)], 50)).toBe(30)
  })

  // A fetch lets them end, which can take minutes, and is held only then.
  it('goes on while a project is looked up or downloaded, whatever becomes of it', () => {
    const of = (type: string, input: string, state: string) => ({ type, t: 0, input, state })
    const when = (seconds: number, e: object) => ({ ...e, t: T + seconds * 1000 }) as ReturnType<typeof at>
    const looking = [when(1, of('check', 'a', 'checking')), at('paused', 5)]
    expect(seconds(looking, 90)).toBe(90)
    expect(seconds([...looking, when(60, of('check', 'a', 'checked'))], 90)).toBe(60)
    const loading = [when(1, of('download', 'a', 'downloading')), when(2, of('download', 'b', 'downloading')), at('paused', 5), when(20, of('download', 'a', 'downloaded'))]
    expect(seconds(loading, 90)).toBe(90)
    expect(seconds([...loading, when(70, of('download', 'b', 'downloaded'))], 90)).toBe(70)
  })

  it('is never less than none, for a clock that was put back', () => {
    expect(seconds([], -5)).toBe(0)
  })
})
