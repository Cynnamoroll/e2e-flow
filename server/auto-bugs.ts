import type { Run } from '../shared/schema.ts'
import { review, type Entry } from '../src/review.ts'
import { openBoard } from './board.ts'

function repeatedAssertion(run: Run, entry: Entry) {
  const { flowIndex, attemptIndex, stepIndex } = entry
  if (attemptIndex === undefined || stepIndex === undefined) return false
  const attempt = run.flows[flowIndex].attempts[attemptIndex]
  const step = attempt.steps[stepIndex]
  if (!step.error || step.checkpoints.length || step.status !== 'failed') return false

  // The runner flattens a failed checkpoint, its successful capture helpers and the
  // nested assertion. Do not group independent failures by message alone.
  let index = stepIndex - 1
  for (const helper of ['flow-checkpoint', 'browser.evaluate']) {
    const previous = attempt.steps[index]
    if (previous?.name === helper && previous.status === 'passed' && !previous.checkpoints.length) index--
  }
  const parent = attempt.steps[index]
  return parent?.status === 'failed' && parent.checkpoints.length > 0 &&
    (!parent.error || index < stepIndex - 1) &&
    (parent.error || attempt.error) === step.error
}

export async function fileFailureBugs(run: Run, connect = openBoard): Promise<number> {
  if (run.status !== 'failed') return 0
  const board = await connect()
  let count = 0
  for (const [index, entry] of review(run).entries()) {
    if (!entry.failure || entry.passed || repeatedAssertion(run, entry)) continue
    const attempt = entry.attemptIndex === undefined ? '' : ` · Attempt ${entry.attemptIndex + 1}`
    const title = `Web failure · Flow ${entry.flowIndex + 1}${attempt} · Step ${index + 1}`
    const params = new URLSearchParams({ run: run.id, step: String(index) })
    await board.ensureBug(title, `/#issues?${params}`)
    count++
  }
  // An infrastructure failure may have no step or attempt to select in Issues.
  if (!count) {
    await board.ensureBug('Web run failed', `/#runs?${new URLSearchParams({ run: run.id })}`)
    return 1
  }
  return count
}

export async function ensureFailureBugs(run: Run): Promise<void> {
  await fileFailureBugs(run)
}
