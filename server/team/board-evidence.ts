import { createHash } from 'node:crypto'
import { computeVerdict } from '../../shared/analyze.ts'
import type { Attempt, Run, Step } from '../../shared/schema.ts'
import type { TeamOccurrence } from '../../shared/team-board.ts'
import { hasComparisonScope } from '../../shared/team-history.ts'
import { formatPlatform, review } from '../../src/review.ts'

type Evidence = { occurrence: TeamOccurrence; fingerprint?: string; title?: string }

function digest(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

function duplicates<T>(values: T[]) {
  const seen = new Set<T>()
  const repeated = new Set<T>()
  for (const value of values) {
    if (seen.has(value)) repeated.add(value)
    seen.add(value)
  }
  return repeated
}

function legacyParent(attempt: Attempt, index: number) {
  const step = attempt.steps[index]
  if (step.native || !step.error || step.status !== 'failed' || step.checkpoints.length) return
  // Older reports have no parent IDs. Recognize only the immediate checkpoint
  // and its known capture helpers, not unrelated identical diagnostics.
  let i = index - 1
  for (const helper of ['flow-checkpoint', 'browser.evaluate']) {
    const prev = attempt.steps[i]
    if (prev?.name === helper && prev.status === 'passed' && !prev.checkpoints.length) i--
  }
  const parent = attempt.steps[i]
  if (parent?.status === 'failed' && parent.checkpoints.length > 0 &&
    (!parent.error || i < index - 1) && (parent.error || attempt.error) === step.error) return parent
}

function identify(run: Run) {
  const paths = new Map<Step, string>()
  const ancestry = new Map<string, string>()
  const ambiguous = new Set<string>()
  const repeatedFlows = duplicates(run.flows.map(flow => flow.id))
  const propagated = new Set<Step>()
  const soleParent = new Map<Step, Step>()
  const comparable = hasComparisonScope(run)
  for (const flow of run.flows) {
    // e2e result IDs cover the test, target, agent and repeat. Native step IDs
    // include an attempt ID and position, neither stable across executions.
    const flowTarget = flow.target ?? run.target
    const nonWeb = flowTarget?.platform && flowTarget.platform.toLowerCase() !== 'web'
    const scopeParts = nonWeb
      ? [flowTarget.platform, flowTarget.engine ?? null, flowTarget.device ?? null, flowTarget.os ?? null, run.viewport?.width ?? null, run.viewport?.height ?? null]
      : (run.viewport && run.browser && run.browser.trim().toLowerCase() !== 'unknown'
        ? [run.browser, run.viewport.width, run.viewport.height]
        : null)
    const root = comparable && scopeParts && !repeatedFlows.has(flow.id) &&
      flow.id.trim() && flow.testId?.trim() && flow.targetId?.trim()
      ? digest([run.project, ...scopeParts, flow.id, flow.testId, flow.targetId])
      : undefined
    for (const attempt of flow.attempts) {
      const uniqueDiagnostic = attempt.error && attempt.steps.filter(step =>
        step.status === 'failed' && step.error === attempt.error).length === 1
      const repeated = duplicates(attempt.steps.map(step => step.native?.index))
      const shared = duplicates(attempt.steps.filter(step => step.status !== 'passed' && step.status !== 'skipped')
        .map(step => step.native?.parent))
      const parents = new Map<number, Step>()
      const seen = new Set<string>()
      for (const [index, step] of attempt.steps.entries()) {
        const native = step.native
        const checkpoint = legacyParent(attempt, index)
        if (checkpoint) {
          // Without parent IDs only a unique attempt error can link the assertion back to its checkpoint.
          if (uniqueDiagnostic && !checkpoint.native && !checkpoint.error) {
            propagated.add(checkpoint)
            soleParent.set(step, checkpoint)
          } else propagated.add(step)
        }
        if (!native || repeated.has(native.index)) continue
        const parent = native.parent === undefined ? undefined : parents.get(native.parent)
        if (native.kind === 'step') parents.set(native.index, step)
        if (parent?.status === 'failed' && !parent.error && step.status === 'failed') {
          propagated.add(parent)
          if (!shared.has(native.parent)) soleParent.set(step, parent)
        }
        const base = native.parent === undefined ? root : parent && paths.get(parent)
        if (!base || !native.api || !native.contextHash || !step.name.trim() || step.name.length === 1024) continue
        if (attempt.status === 'passed' && native.kind === 'step' && (step.status !== 'passed' || step.error)) continue
        const key = digest([base, native.contextHash, native.kind, native.api, step.name, native.site,
          step.checkpoints.map(c => [c.name, c.screenId])])
        paths.set(step, key)
        if (parent) ancestry.set(key, base)
        if (seen.has(key)) ambiguous.add(key)
        seen.add(key)
      }
    }
  }
  // Parents precede their children, but a later sibling can make an earlier parent ambiguous.
  for (const [key, base] of ancestry) if (ambiguous.has(base)) ambiguous.add(key)
  return { paths, ambiguous, propagated, soleParent }
}

export function boardEvidence(run: Run): Evidence[] {
  const { paths, ambiguous, propagated, soleParent } = identify(run)
  const result: Evidence[] = []
  const used = new Set<Step>()
  const wrapperIndices = new Map<Step, number>()
  function occurrence(view: 'runs' | 'issues', step?: number, attempt?: number): TeamOccurrence {
    const params = new URLSearchParams({ run: run.id })
    if (step !== undefined) params.set('step', String(step))
    return { run: run.id, step, attempt, startedAt: run.startedAt, url: `/p/${run.project}#${view}?${params}` }
  }
  for (const [index, entry] of review(run).entries()) {
    const { flowIndex, attemptIndex, stepIndex } = entry
    const flow = run.flows[flowIndex]
    const attempt = attemptIndex === undefined ? undefined : flow.attempts[attemptIndex]
    if (attempt?.expectedFailure && attempt.status === 'passed') continue
    const step = stepIndex === undefined ? undefined : attempt?.steps[stepIndex]
    if (step && entry.failure && propagated.has(step)) wrapperIndices.set(step, index)
    if (step && (used.has(step) || propagated.has(step))) continue
    const key = step && step.native?.kind !== 'step' && paths.get(step)
    const fingerprint = key && !ambiguous.has(key) ? key : undefined
    const platform = formatPlatform(flow.target?.platform ?? run.target?.platform)
    const hasBlocker = entry.findings.some(f => f.severity === 'blocker')
    if (entry.failure && !entry.passed && step?.status !== 'skipped' && attempt?.status !== 'skipped' && flow.status !== 'skipped') {
      // Only traverse chains of single failing children. A shared wrapper
      // cannot identify a particular failure, even when messages match.
      const indices = [index]
      let position = index
      for (let parent = step && soleParent.get(step); parent; parent = soleParent.get(parent)) {
        const wrapper = wrapperIndices.get(parent)
        if (wrapper === undefined) break
        indices.push(wrapper)
        if (position === index && parent.checkpoints.length && step?.error && step.error === attempt?.error) {
          position = wrapper
        }
      }
      const item = occurrence('issues', position, attemptIndex)
      if (indices.length > 1) item.aliases = indices.reverse().filter(i => i !== position)
      if (step) used.add(step)
      const retry = attemptIndex === undefined ? '' : ` · Attempt ${attemptIndex + 1}`
      result.push({
        occurrence: item, fingerprint,
        title: `${platform} failure · Flow ${flowIndex + 1}${retry} · Step ${position + 1}`,
      })
    } else if (hasBlocker && step?.status !== 'skipped' && attempt?.status !== 'skipped' && flow.status !== 'skipped') {
      const item = occurrence('issues', index, attemptIndex)
      if (step) used.add(step)
      const retry = attemptIndex === undefined ? '' : ` · Attempt ${attemptIndex + 1}`
      result.push({
        occurrence: item, fingerprint,
        title: `${platform} visual blocker · Flow ${flowIndex + 1}${retry} · Step ${index + 1}`,
      })
    } else if (step && fingerprint && entry.passed && !step.error && !entry.failure && flow.status === 'passed' &&
      attempt?.status === 'passed' && flow.attempts.length === 1) {
      used.add(step)
      result.push({ occurrence: occurrence('runs', index, attemptIndex), fingerprint })
    }
  }
  const runPlatform = formatPlatform(run.target?.platform)
  const runBlocker = (run.findings ?? []).find(f => f.severity === 'blocker')
  const verdict = run.verdict ?? computeVerdict(run)
  if (!result.some(row => row.title)) {
    if (runBlocker && verdict === 'failed') {
      result.push({ occurrence: occurrence('runs'), title: `${runPlatform} visual blocker · ${runBlocker.category}` })
    } else if (['failed', 'timed-out', 'interrupted'].includes(run.status)) {
      result.push({ occurrence: occurrence('runs'), title: `${runPlatform} run failed` })
    }
  }
  return result
}
