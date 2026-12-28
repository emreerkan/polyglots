import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAgentModels, MODELS_TTL_MS, parseCodexModels, recommendedModel } from '../../src/agent/models.js'
import { parseAgyModels } from '../../src/agent/model-names.js'
import type { ProbeExec, ProbeResult } from '../../src/agent/providers.js'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '../fixtures/agent-models', name), 'utf8')
const AGY = fixture('agy-1.6.4.tsv')
const CODEX = fixture('codex-0.155.1.json')
const ok = (stdout: string): ProbeResult => ({ code: 0, stdout, stderr: '', timedOut: false })
const SIGNED_OUT: ProbeResult = { code: 1, stdout: '', stderr: 'Error: Please sign in to view available models.', timedOut: false }

/** The agents, answering by the name of their program. */
function agents(answers: Record<string, () => ProbeResult | Promise<ProbeResult>>) {
  const exec = vi.fn<ProbeExec>(async (cmd) => (await answers[/(\w+)[^/\\]*$/.exec(cmd)![1]!]?.()) ?? { code: null, stdout: '', stderr: 'ENOENT', timedOut: false })
  const clock = { now: 1000 }
  return { exec, clock, models: createAgentModels({ exec, now: () => clock.now, env: {} }) }
}

describe('what codex debug models prints', () => {
  // Of the five in the catalogue three are hidden: codex's own menu does not
  // offer them either.
  it('has the models that codex itself offers, in its order', () => {
    expect(parseCodexModels(CODEX)).toEqual([
      { id: 'gpt-6-luna', name: 'GPT-6-Luna', description: 'Fast and affordable model for easier tasks.' },
      { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna', description: 'Legacy fast model for simpler tasks.' },
    ])
  })

  it.each(['', 'not json', '[]', '{"models":{}}', '{"models":[null,1,{"slug":5},{"slug":"--evil","visibility":"list"},{"slug":"x","visibility":"hide"}]}'])('gives none for %j', (text) => {
    expect(parseCodexModels(text)).toEqual([])
  })
})

describe('the recommended model', () => {
  const ids = (text: string) => parseAgyModels(text)
  it('is Hydrogen low where the list has it', () => {
    expect(recommendedModel('antigravity', ids(AGY))).toBe('gemini-4-hydrogen-low')
  })
  it('is Flash low where Hydrogen is gone, whatever its number', () => {
    expect(recommendedModel('antigravity', ids('gemini-5-neon-low\tN\ngemini-6-flash-high\tF\ngemini-6-flash-low\tF\n'))).toBe('gemini-6-flash-low')
  })
  it('is none where nothing fits, and none for the others', () => {
    expect(recommendedModel('antigravity', ids('gemini-4-neon-low\tN\n'))).toBeUndefined()
    expect(recommendedModel('codex', parseCodexModels(CODEX))).toBeUndefined()
    expect(recommendedModel('claude', [{ id: 'haiku', name: 'Haiku' }])).toBeUndefined()
  })
})

describe('the models of the agents', () => {
  // `codex debug models` prints the list it was built with to anybody.
  it('say that codex is signed out, which its list does not', async () => {
    const { exec, models } = agents({ codex: () => (exec.mock.calls.at(-1)![1][0] === 'login' ? { code: 1, stdout: '', stderr: 'Not logged in\n', timedOut: false } : ok(CODEX)) })
    expect(await models.list('codex')).toEqual({ models: [], missing: 'signed-out' })
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('come from each agent by the command that costs nothing', async () => {
    const { exec, models } = agents({ agy: () => ok(AGY), codex: () => ok(CODEX) })
    expect((await models.list('antigravity')).models).toHaveLength(23)
    expect((await models.list('codex')).models).toHaveLength(2)
    expect((await models.list('claude')).models.map(({ id }) => id)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
    expect(exec.mock.calls.map(([, args, { timeoutMs }]) => [args, timeoutMs])).toEqual([[['models'], 15_000], [['login', 'status'], 15_000], [['debug', 'models'], 15_000]])
  })

  it('are asked for once an hour, and once by two who ask together', async () => {
    const { exec, clock, models } = agents({ agy: () => ok(AGY) })
    await Promise.all([models.list('antigravity'), models.list('antigravity')])
    clock.now += MODELS_TTL_MS - 1
    await models.list('antigravity')
    expect(exec).toHaveBeenCalledTimes(1)
    clock.now += 1
    await models.list('antigravity')
    expect(exec).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['signed-out', SIGNED_OUT],
    ['no-answer', { code: null, stdout: '', stderr: '', timedOut: true }],
    ['no-answer', ok('something else')],
  ] as const)('say %s, and are asked for again the next time', async (missing, answer) => {
    let now: ProbeResult = answer
    const { models } = agents({ agy: () => now })
    expect(await models.list('antigravity')).toEqual({ models: [], missing })
    now = ok(AGY)
    expect((await models.list('antigravity')).models).toHaveLength(23)
  })

  it('stay the last ones when the agent does not answer later', async () => {
    let now: ProbeResult = ok(AGY)
    const { clock, models } = agents({ agy: () => now })
    await models.list('antigravity')
    clock.now += MODELS_TTL_MS
    now = SIGNED_OUT
    const later = await models.list('antigravity')
    expect(later.models).toHaveLength(23)
    expect(later.missing).toBeUndefined()
  })

  it('are forgotten when the account can be another, with what is on its way', async () => {
    let answer!: (result: ProbeResult) => void
    const { exec, models } = agents({ agy: () => (exec.mock.calls.length === 1 ? new Promise<ProbeResult>((resolve) => (answer = resolve)) : ok('gemini-new-low\tNew (Low)\n')) })
    const first = models.list('antigravity')
    await vi.waitFor(() => expect(exec).toHaveBeenCalled())
    models.forget()
    const second = models.list('antigravity')
    answer(ok(AGY))
    await first
    expect((await second).models).toEqual([{ id: 'gemini-new-low', name: 'New (Low)' }])
    expect((await models.list('antigravity')).models).toHaveLength(1)
  })

  it('never reject', async () => {
    const models = createAgentModels({ exec: (() => { throw new Error('no') }) as never, env: {} })
    expect(await models.list('codex')).toEqual({ models: [], missing: 'no-answer' })
  })
})
