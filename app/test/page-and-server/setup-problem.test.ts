import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { configFile } from '../../src/paths.js'
import { configProblem } from '../../web/screens/setup/config-problem.js'

// The words of the engine come from the engine, so new ones fail here.
it.each(['{', '[]', '{"batchSize": "many"}'])('shows of a config that is %s only where it is', (text) => {
  mkdirSync(dirname(configFile()), { recursive: true })
  writeFileSync(configFile(), text)
  let said = ''
  try {
    loadConfig()
  } catch (err) {
    said = (err as Error).message
  }
  expect(said).not.toBe('')
  expect(configProblem(said)).toBe(`The file with your settings has a mistake in it: ${configFile()}`)
})

it("keeps the server's own sentence, and nothing else that it has not made", () => {
  expect(configProblem('The file with your API keys cannot be read.')).toBe('The file with your API keys cannot be read.')
  expect(configProblem("EACCES: permission denied, open 'x' (reviewProvider)")).toBe('The file with your settings cannot be read.')
})
