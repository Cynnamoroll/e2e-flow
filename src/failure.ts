import type { Issue } from '../shared/board'
import type { Entry } from './review'

export function failureValues(error: string) {
  const message = error.trim()
  if (message.startsWith('expect.toHaveText failed')) {
    const text = /expected:\s*text "([^"\n]+)"\s+observed:\s*text "([^"\n]+)" \(match count 1\)/.exec(message)
    if (text) return { expected: text[1], observed: text[2] }
  }
}

export function failureSummary(error: string) {
  const message = error.trim()
  const values = failureValues(message)
  if (values) return `Expected ${values.expected}, saw ${values.observed}`
  if (message.startsWith('expect.toHaveScreenshot failed')) {
    const pixels = /(\d+) pixels \([^)]+\) differ from /.exec(message)
    if (pixels) return `${Number(pixels[1]).toLocaleString('en-US')} pixels differ`
  }
  const first = message.split('\n', 1)[0].trim()
  return first.length > 140 ? `${first.slice(0, 139)}…` : first
}

export function bugDraft(runId: string, index: number, entry: Entry, view?: string): Issue {
  const params = new URLSearchParams({ run: runId, step: String(index) })
  if (view) params.set('view', view)
  // Board is a separate audience. Only use fixed categories, not names, values or paths from a run.
  const failure = entry.failure
  const category = failure?.startsWith('expect.toHaveScreenshot failed') ? 'Screenshot assertion failed'
    : failure?.startsWith('expect.toHaveText failed') ? 'Text assertion failed'
    : failure ? 'Test failed' : entry.changes.length ? `${entry.changes.join(', ')} changed` : 'Review step'
  return {
    title: `${category} · Step ${index + 1}`,
    description: `Run ${runId}, step ${index + 1}.${entry.attemptIndex === undefined ? '' : ` Attempt ${entry.attemptIndex + 1}.`}`,
    url: `/#runs?${params}`,
  }
}

export function failureTitle(title: string, error?: string) {
  const shot = /^screen vs ([^/\\]+)\.png$/i.exec(title)
  const assertion = error && /^getByTestId\(["']([^"']+)["']\)$/.exec(title)
  const name = shot?.[1] || (assertion && assertion[1])
  if (!name) return title
  return `${name[0].toUpperCase()}${name.slice(1).replace(/[-_]+/g, ' ')} ${shot ? 'screenshot' : 'assertion'}`
}
