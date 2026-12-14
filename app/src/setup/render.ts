import { errorLine, hintLine, nextLine, okLine, warnLine } from '../ui/messages.js'
import type { Painter } from '../ui/paint.js'
import { STEP_LABELS } from '../tui/setup.js'
import type { SetupReport, SetupStepResult } from './run.js'

// The labels the app's header uses, except that the provider step is called
// what it checks, since a person reading CLI output never saw the wizard.
const label = (s: SetupStepResult): string => (s.step === 'provider' ? 'reviewer' : STEP_LABELS[s.step])
const WIDTH = Math.max(...Object.values(STEP_LABELS).map((l) => l.length), 'reviewer'.length) + 2

function stepLine(p: Painter, s: SetupStepResult): string {
  const text = `${label(s).padEnd(WIDTH)}${s.detail}`
  if (s.state === 'done') return okLine(p, text)
  if (s.state === 'missing' && s.required) return errorLine(p, text)
  if (s.state === 'skipped') return hintLine(p, text)
  return warnLine(p, text)
}

export function renderSetupText(report: SetupReport, p: Painter): string[] {
  const lines: string[] = []
  for (const s of report.steps) {
    lines.push(stepLine(p, s))
    if (s.fix !== undefined && s.state !== 'done') lines.push(hintLine(p, `${' '.repeat(WIDTH)}${s.fix}`))
  }
  if (report.defaultLocale !== undefined) {
    lines.push(
      hintLine(p, `defaultLocale is ${report.defaultLocale}: pass --locale ${report.locale}, or polyglots config set defaultLocale ${report.locale}`),
    )
  }
  if (report.ready) {
    const locale = report.defaultLocale === undefined ? '' : ` --locale ${report.locale}`
    lines.push(nextLine(p, `Ready. Next: polyglots review <file.po>${locale}`))
  } else {
    const missing = report.steps.filter((s) => s.required && s.state !== 'done').map(label)
    lines.push(errorLine(p, `Not ready: ${missing.join(', ')} missing.`))
  }
  return lines
}

export function setupJson(report: SetupReport): object {
  return {
    locale: report.locale,
    ...(report.defaultLocale === undefined ? {} : { defaultLocale: report.defaultLocale }),
    ready: report.ready,
    steps: report.steps.map((s) => ({ step: s.step, state: s.state, required: s.required, detail: s.detail, ...(s.fix === undefined ? {} : { fix: s.fix }) })),
  }
}
