import { describe, expect, it } from 'vitest'
import { usageLimitIn } from '../../src/agent/usage-limit.js'
import { gaveUpReason } from '../../src/logs/excerpt.js'

// The reasons are as spawnAgent and the providers' readers write them.
const claude = (said: string) => [
  `claude exited with exit code 1; stdout: ${said}`,
  `claude exited with exit code 1; stderr: a warning; stdout: ${said}`,
  `claude reported an error: ${said}`,
  `claude exited with exit code 1; stdout: ${JSON.stringify({ type: 'result', is_error: true, result: said, session_id: 'x' })}`,
]
const codex = (said: string) => [
  `codex failed: ${said}`,
  `codex exited with exit code 1; stdout: {"type":"turn.started"}\n${JSON.stringify({ type: 'error', message: said })}`,
]

describe('a usage limit of the AI account', () => {
  it.each([
    // The stand-in of the tests, recorded from an older Claude Code.
    ['Claude usage limit reached. Your limit will reset at 3:00pm.', '3:00pm'],
    // From https://code.claude.com/docs/en/errors.
    ["You've hit your session limit · resets 3:45pm", '3:45pm'],
    ["You've hit your weekly limit · resets Mon 12:00am", 'Mon 12:00am'],
    ["You've hit your Opus limit · resets 3:45pm", '3:45pm'],
    ["You've hit your Sonnet limit · resets 3:45pm", '3:45pm'],
    ["You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage", undefined],
    ["You've hit your org's monthly spend limit · visit https://claude.ai/admin-settings/usage to raise it", undefined],
    ["You've hit your team's shared budget · ask your admin", undefined],
  ])('is known by the words of Claude: %s', (said, until) => {
    for (const reason of claude(said)) expect(usageLimitIn(reason), reason).toEqual({ service: 'Claude', ...(until === undefined ? {} : { until }) })
  })

  it.each([
    // From codex-rs/protocol/src/error.rs.
    ['You’ve hit your usage limit. Try again at 4:05 PM.', '4:05 PM'],
    ['You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at Oct 3rd, 2026 4:05 PM.', 'Oct 3rd, 2026 4:05 PM'],
    ['You’ve hit your usage limit. Try again later.', undefined],
    ["You've hit your usage limit for gpt-x. Switch to another model now, or try again later.", undefined],
    ['Your workspace is out of credits. Add credits to continue.', undefined],
    ['You hit your spend cap set in your workspace. Increase your spend cap to continue.', undefined],
    ['Quota exceeded. Check your plan and billing details.', undefined],
  ])('is known by the words of Codex: %s', (said, until) => {
    for (const reason of codex(said)) expect(usageLimitIn(reason), reason).toEqual({ service: 'Codex', ...(until === undefined ? {} : { until }) })
  })

  it.each([
    'claude exited with exit code 1; stderr: something went wrong',
    'claude exited with exit code 1; no output',
    'claude reported an error: API Error: Request rejected (429)',
    'claude reported an error: Prompt is too long',
    'claude timed out after 300000ms; stderr: ',
    // The words of a catalogue or of an answer, and not of the agent.
    'claude result field is not JSON: You\'ve hit your session limit · resets 3pm',
    'claude exited with exit code 1; stdout: {"result":"The string \\"You\'ve hit your weekly limit\\" is fine"}',
    'codex failed: Rate limit reached for requests',
    'codex failed: unexpected status 429 Too Many Requests',
    'codex failed: stream disconnected before completion',
    'codex answer was not JSON: You’ve hit your usage limit.',
    'antigravity reported ERROR: quota',
    'quota exhausted',
  ])('is not seen in: %s', (reason) => {
    expect(usageLimitIn(reason)).toBeUndefined()
  })

  it('is the reason why a run gave up, with the time where one is named', () => {
    expect(gaveUpReason(3, claude("You've hit your session limit · resets 3:45pm")[0]!)).toBe('The usage limit of Claude is reached, until 3:45pm')
    expect(gaveUpReason(3, codex('You’ve hit your usage limit. Try again later.')[0]!)).toBe('The usage limit of Codex is reached')
    expect(gaveUpReason(3, 'claude exited with exit code 1; no output')).toBe('3 batches failed in a row: claude exited with exit code 1; no output')
    // A time that a cut went through is none.
    expect(gaveUpReason(3, "claude reported an error: You've hit your weekly limit · resets Mon 1…")).toBe('The usage limit of Claude is reached')
  })
})

// What a tool was asked or has answered can quote a catalogue.
it('takes the words of Codex only from an event that says it failed', () => {
  const line = (event: object) => `codex exited with exit code 1; stdout: {"type":"turn.started"}\n${JSON.stringify(event)}`
  const message = 'You’ve hit your usage limit.'
  expect(usageLimitIn(line({ type: 'item.completed', item: { type: 'mcp_tool_call', arguments: { message } } }))).toBeUndefined()
  expect(usageLimitIn(line({ type: 'turn.failed', error: { message } }))).toEqual({ service: 'Codex' })
})
