import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import type { ProjectResults, ProjectSearch } from '../../src/commands/project-search.js'
import { saveConfig } from '../../src/config.js'
import { CommandsProvider } from '../../src/tui/commands.js'
import { App } from '../../src/tui/App.js'
import { Fetch } from '../../src/tui/screens/Fetch.js'
import type { FoundProject } from '../../src/wporg/directory-search.js'
import { cleanup, fakeCommands, flat, keys, makeHome, openFromHome, render, tick, waitFor, waitForText, type Home } from './helpers.js'

let home: Home

beforeEach(async () => {
  home = await makeHome()
  saveConfig({ defaultLocale: 'tr' })
})

afterEach(async () => {
  cleanup()
  await home.cleanup()
})

const plugin = (slug: string, name: string, installs?: number): FoundProject => ({
  path: `wp-plugins/${slug}`,
  type: 'wp-plugins',
  slug,
  name,
  ...(installs === undefined ? {} : { installs }),
})
const FORUMS: FoundProject = { path: 'meta/forums', type: 'meta', slug: 'forums', name: 'Forums' }
const none: ProjectResults = { listed: [], plugins: [], themes: [], failed: [] }

const ANSWERS: Record<string, ProjectResults> = {
  forum: { ...none, listed: [FORUMS], plugins: [plugin('bbpress', 'bbPress', 100000), plugin('wpforo', 'wpForo Forum')] },
  yoast: { ...none, plugins: [plugin('wordpress-seo', 'Yoast SEO'), plugin('yoast-duplicate-post', 'Yoast Duplicate Post')] },
  'yoast seo': { ...none, plugins: [plugin('wordpress-seo', 'Yoast SEO')] },
  'wordpress-seo': { ...none, plugins: [plugin('wordpress-seo', 'Yoast SEO'), plugin('seo-other', 'Other SEO')] },
}

// Keeps its answers, as the real one does.
function searching(answers = ANSWERS) {
  const had = new Map<string, ProjectResults>()
  return {
    kept: vi.fn((key: string) => had.get(key)),
    search: vi.fn(async (key: string, signal: AbortSignal) => {
      const answer = answers[key] ?? none
      await tick()
      signal.throwIfAborted()
      if (answer.failed.length === 0) had.set(key, answer)
      return answer
    }),
  } satisfies ProjectSearch
}

function mount(projectSearch: ProjectSearch = searching()) {
  const commands = fakeCommands({ projectSearch })
  const view = render(
    <CommandsProvider value={commands}>
      <Fetch cwd="/work/here" onBack={() => undefined} />
    </CommandsProvider>,
  )
  const press = async (...inputs: string[]) => {
    for (const input of inputs) {
      view.stdin.write(input)
      await tick()
    }
  }
  // What the check is asked for, once the list is done.
  const asked = async () => {
    await press('\u0004')
    await waitForText(view.lastFrame, /What to get/)
    await press(keys.enter)
    const resolve = vi.mocked(commands.resolveProjects)
    await waitFor(() => resolve.mock.calls.length > 0)
    return resolve.mock.calls[0]![0]
  }
  return { ...view, press, asked }
}

const type = async (view: ReturnType<typeof mount>, text: string, shows: string | RegExp) => {
  await waitForText(view.lastFrame, /Projects/)
  await view.press(text)
  await waitForText(view.lastFrame, shows)
}

describe('Fetch search', () => {
  it('finds projects by name and adds the one chosen', async () => {
    const view = mount()
    await type(view, 'forum', 'wpForo')
    const frame = flat(view.lastFrame())
    expect(frame).toMatch(/[›❯→] Forums +meta/)
    expect(frame).toMatch(/bbPress +plugin +bbpress +100,000\+ installs/)
    expect(frame).toContain('Add "forum" as typed')
    await view.press(keys.down, keys.enter)
    expect(await view.asked()).toEqual([{ type: 'wp-plugins', slug: 'bbpress' }])
  })

  it('asks once typing pauses, not for every letter', async () => {
    const search = searching()
    const view = mount(search)
    await waitForText(view.lastFrame, /Projects/)
    await view.press('f', 'o', 'r', 'u', 'm')
    await waitForText(view.lastFrame, 'bbPress')
    expect(search.search.mock.calls.map((c) => c[0])).toEqual(['forum'])
  })

  it('adds the text as typed when enter comes before the results', async () => {
    const view = mount()
    await waitForText(view.lastFrame, /Projects/)
    await view.press('forum', keys.enter)
    expect(await view.asked()).toEqual([{ slug: 'forum' }])
  })

  it('adds the text as typed from the last row', async () => {
    const view = mount()
    await type(view, 'forum', 'wpForo')
    await view.press(keys.up, keys.enter)
    expect(await view.asked()).toEqual([{ slug: 'forum' }])
  })

  // The rows of the search before stay in sight, so the screen does not jump,
  // but enter on text they are not for must not pick one.
  it('does not take a result of the search before', async () => {
    const view = mount()
    await type(view, 'yoast', 'Duplicate')
    await view.press(' seo')
    expect(view.lastFrame()).toContain('Duplicate')
    await view.press(keys.enter)
    expect(await view.asked()).toEqual([{ slug: 'yoast seo' }])
  })

  it('shows an earlier search at once, without asking again', async () => {
    const search = searching()
    const view = mount(search)
    await type(view, 'yoast', 'Duplicate')
    await view.press(' seo')
    await waitFor(() => !view.lastFrame()!.includes('Duplicate'))
    await view.press(...Array.from({ length: 4 }, () => keys.backspace))
    expect(view.lastFrame()).toContain('Duplicate')
    expect(view.lastFrame()).not.toContain('searching')
    expect(search.search).toHaveBeenCalledTimes(2)
  })

  it('leaves out a project on the list until it is taken off', async () => {
    const view = mount()
    await type(view, 'yoast', 'Duplicate')
    await view.press(keys.enter, 'yoast')
    expect(view.lastFrame()).toContain('Duplicate')
    expect(view.lastFrame()).not.toContain('Yoast SEO')
    // Clears the field, takes the line back into it, clears that.
    await view.press(...Array.from({ length: 'yoast'.length + 1 + 'wp-plugins/wordpress-seo'.length }, () => keys.backspace), 'yoast')
    expect(view.lastFrame()).toContain('Yoast SEO')
  })

  it('does not add another project when the slug on the list is typed again', async () => {
    const view = mount()
    await type(view, 'wordpress-seo', 'Other SEO')
    await view.press(keys.enter, 'wordpress-seo')
    expect(flat(view.lastFrame())).toContain('Already on the list')
    await view.press(keys.enter)
    const refs = await view.asked()
    expect(refs.map((r) => r.slug)).not.toContain('seo-other')
  })

  it('names the search that did not answer, and shows the rest', async () => {
    const view = mount(searching({ forum: { ...none, listed: [FORUMS], failed: ['plugins'] } }))
    await type(view, 'forum', 'Forums')
    expect(flat(view.lastFrame())).toContain('Plugin search did not answer')
  })

  it('says when nothing has the name', async () => {
    const view = mount()
    await type(view, 'zzz', 'No project has this name')
    await view.press(keys.enter)
    expect(await view.asked()).toEqual([{ slug: 'zzz' }])
  })

  it('does not search for a path or a pasted list', async () => {
    const search = searching()
    const view = mount(search)
    await waitForText(view.lastFrame, /Projects/)
    await view.press('forum\ryoast\r', 'wp/dev')
    await tick(400)
    expect(search.search).not.toHaveBeenCalled()
  })

  it.each([
    { columns: 80, rows: 24 },
    { columns: 60, rows: 20 },
  ])('fits a $columns×$rows window, with the field, the last row and the hint in view', async (size) => {
    const many = Array.from({ length: 5 }, (_, i) => plugin(`plugin-with-a-long-slug-${i}`, `A plugin with quite a long name, number ${i}`, 5000))
    const themes = Array.from({ length: 3 }, (_, i): FoundProject => ({ path: `wp-themes/t${i}`, type: 'wp-themes', slug: `t${i}`, name: `Theme ${i}` }))
    const projectSearch = searching({ forum: { ...none, listed: [FORUMS], plugins: many, themes } })
    const view = render(<App commands={fakeCommands({ projectSearch })} cwd={home.path} />, size)
    await openFromHome(view.stdin, 'fetch')
    await waitForText(view.lastFrame, /Projects/)
    for (const text of ['wp/dev', keys.enter, 'forum']) {
      view.stdin.write(text)
      await tick()
    }
    await waitForText(view.lastFrame, /Add "forum"/)
    const frame = flat(view.lastFrame())
    expect(view.lastFrame().split('\n').length).toBeLessThanOrEqual(size.rows)
    expect(frame).toContain('❯ forum')
    expect(frame).toContain('esc back to menu')
    expect(frame).not.toMatch(/[↑↓] \d+ more/)
  })
})
