import { describe, expect, it } from 'vitest'
import { renderSetupText, setupJson } from '../../src/setup/render.js'
import type { SetupReport } from '../../src/setup/run.js'
import { plainPainter } from '../../src/ui/paint.js'

const report = (): SetupReport => ({
  locale: 'tr',
  ready: false,
  steps: [
    { step: 'locale', state: 'done', required: true, detail: 'tr' },
    {
      step: 'provider',
      state: 'missing',
      required: true,
      detail: 'antigravity: not set up',
      fix: 'polyglots doctor',
      fixSteps: [
        { title: 'Register the polyglots tools with agy:', command: 'agy mcp add --env POLYGLOTS_LOCALE=tr polyglots "/opt/node" "/opt/server.js"' },
        { title: 'Allow the three polyglots tools:', file: '/h/settings.json', json: '{\n  "permissions": {}\n}' },
      ],
    },
  ],
})

describe('setup output with fix steps', () => {
  it('prints each step, its command, its file and its JSON, instead of the bare fix', () => {
    const text = renderSetupText(report(), plainPainter).join('\n')
    expect(text).toContain('1. Register the polyglots tools with agy:')
    expect(text).toContain('agy mcp add --env POLYGLOTS_LOCALE=tr polyglots "/opt/node" "/opt/server.js"')
    expect(text).toContain('2. Allow the three polyglots tools:')
    expect(text).toContain('/h/settings.json')
    expect(text).toMatch(/^\s+"permissions": \{\}$/m)
    expect(text).not.toContain('polyglots doctor')
  })

  it('emits fixSteps in --json beside fix', () => {
    const json = setupJson(report()) as { steps: Array<{ fix?: string; fixSteps?: unknown[] }> }
    expect(json.steps[1]!.fix).toBe('polyglots doctor')
    expect(json.steps[1]!.fixSteps).toHaveLength(2)
    expect('fixSteps' in json.steps[0]!).toBe(false)
  })

  it('prints the steps of a done step too, since a stale locale still has one', () => {
    const r = report()
    r.steps[1] = { ...r.steps[1]!, state: 'done', detail: 'antigravity' }
    expect(renderSetupText(r, plainPainter).join('\n')).toContain('agy mcp add')
  })
})
