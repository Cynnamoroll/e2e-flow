import type { Attempt, Checkpoint, Motion, Run, Status } from '../shared/schema'
import { hasComparisonScope } from '../shared/scope.ts'

type Observation = {
  key: string
  flowIndex: number
  attemptIndex?: number
  attemptKey?: string
  stepIndex?: number
  flow: string
  title: string
  status: string
  passed: boolean
  failure?: string
  assertionIndex?: number
  capture?: Checkpoint
  helperScreenId?: string
  screenshot?: string
  referenceImage?: { hash: string; legacy: boolean }
}

function failure(status: Status, error?: string) {
  return error || (['failed', 'timed-out', 'blocked', 'cancelled', 'interrupted'].includes(status) ? status : undefined)
}

// Native parent IDs restart on each attempt and are not flattened review indices.
// Only unambiguous, empty test.step wrappers defer to a diagnostic in their own subtree.
function linkAssertions(rows: Observation[], start: number, attempt: Attempt) {
  const positions = new Map<number, number>()
  const assertions: number[] = []
  for (let i = start; i < rows.length; i++) {
    const row = rows[i]
    const step = attempt.steps[row.stepIndex!]
    const native = step.native
    if (!native) continue
    if (i === start || row.stepIndex !== rows[i - 1].stepIndex)
      positions.set(native.index, positions.has(native.index) ? -1 : i)
    if (row.failure && (native.kind === 'assertion' || native.api === 'agent.assert') &&
      (row.screenshot || step.error?.trim() && step.error.trim() !== step.status)) assertions.push(i)
  }
  for (const i of assertions) {
    const child = attempt.steps[rows[i].stepIndex!].native!
    if (positions.get(child.index) === -1) continue
    let parent = child.parent
    let limit = i
    while (parent !== undefined) {
      const position = positions.get(parent)
      if (position === undefined || position < 0 || position >= limit) break
      const row = rows[position]
      const step = attempt.steps[row.stepIndex!]
      if (step.native?.kind !== 'step' || row.assertionIndex !== undefined || row.failure !== 'failed' ||
          row.capture || row.screenshot || step.checkpoints.length) break
      row.assertionIndex = i
      limit = position
      parent = step.native.parent
    }
  }
}

// Match repeated names by occurrence within their parent, not by absolute position.
function occurrences<T>(items: T[], identify: (item: T) => string) {
  const counts = new Map<string, number>()
  return items.map(item => {
    const id = identify(item)
    const n = counts.get(id) ?? 0
    counts.set(id, n + 1)
    return { item, id: [id, n] }
  })
}

function observations(run: Run, attempted?: Set<string>) {
  const rows: Observation[] = []
  for (const [flowIndex, { item: flow, id }] of occurrences(run.flows, f => f.id).entries()) {
    if (!flow.attempts.length) rows.push({
      flowIndex,
      key: JSON.stringify([id]), flow: flow.name, title: 'No attempts reported',
      status: flow.status, passed: flow.status === 'passed', failure: failure(flow.status),
    })
    flow.attempts.forEach((attempt, index) => {
      const start = rows.length
      const group = flow.attempts.length > 1 ? `${flow.name} · Attempt ${index + 1}` : flow.name
      const attemptKey = JSON.stringify([id, index])
      if (attempt.status !== 'skipped') attempted?.add(attemptKey)
      let pending: { key: string; screenId?: string } | undefined
      for (const [stepIndex, { item: step, id: name }] of occurrences(attempt.steps, s => s.name).entries()) {
        const captures = occurrences(step.checkpoints, c => c.name)
        // The runner flattens each checkpoint into the parent, browser.evaluate and a screenshot helper.
        const parent = !captures.length && step.name === 'flow-checkpoint' ? pending : undefined
        if (step.name !== 'browser.evaluate') pending = undefined
        const checkpointError = captures.length && step.status === 'failed' ? attempt.error : undefined
        const stepError = failure(step.status, step.error || checkpointError)
        const separate = step.screenshot && !captures.some(c => c.item.screenshot === step.screenshot)
        if (!captures.length || separate) {
          // Older manifests kept a passing matcher's project PNG without recording its source.
          const legacy = !step.screenshotSource && step.status === 'passed' && / vs .+\.png$/.test(step.name)
          const referenceOnly = legacy || step.screenshotSource === 'project-reference'
          rows.push({
            flowIndex, attemptIndex: index, stepIndex,
            key: parent ? JSON.stringify([parent.key, step.name]) : JSON.stringify([id, index, name]),
            helperScreenId: parent?.screenId, flow: group, title: step.name,
            status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
            failure: stepError, screenshot: referenceOnly ? undefined : step.screenshot,
            referenceImage: referenceOnly && step.screenshot ? { hash: step.screenshot, legacy } : undefined,
          })
        }
        captures.forEach(({ item: capture, id: checkpoint }, i) => {
          const key = JSON.stringify([id, index, name, checkpoint])
          pending = { key, screenId: capture.screenId }
          rows.push({
            flowIndex, attemptIndex: index, stepIndex,
            key, attemptKey, flow: group,
            title: step.name === capture.name ? step.name : `${step.name} / ${capture.name}`,
            status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
            failure: !separate && i === captures.length - 1 ? stepError : undefined,
            screenshot: capture.screenshot, capture,
          })
        })
      }
      if (attempted && attempt.status !== 'passed') linkAssertions(rows, start, attempt)
      const missingFailure = failure(attempt.status, attempt.error) && !attempt.steps.some(s => failure(s.status, s.error))
      if (!attempt.steps.length || attempt.screenshot || missingFailure) rows.push({
        flowIndex, attemptIndex: index,
        key: attemptKey, flow: group, title: 'Attempt result',
        status: `${attempt.status} · ${attempt.durationMs} ms`, passed: attempt.status === 'passed',
        failure: missingFailure ? failure(attempt.status, attempt.error) : undefined, screenshot: attempt.screenshot,
      })
    })
  }
  return rows
}

function timing(m?: Motion) {
  return m && { duration: m.durationMs, delay: m.delayMs ?? 0, easing: m.easing, start: m.startMs ?? 0 }
}

function timeline(a?: Motion[], b?: Motion[]) {
  function keyed(rows: Motion[]) {
    return new Map(occurrences(rows, m => JSON.stringify([m.target, m.property])).map(
      ({ item, id }) => [JSON.stringify(id), item]))
  }
  const previous = keyed(a ?? [])
  const current = keyed(b ?? [])
  return Array.from(new Set([...previous.keys(), ...current.keys()]), key => {
    const item = current.get(key) ?? previous.get(key)!
    return { label: `${item.target} · ${item.property}`, before: timing(previous.get(key)), after: timing(current.get(key)) }
  })
}

function incompatible(run: Run, baseline?: Run) {
  if (!baseline) return 'No approved baseline. Showing current observations.'
  if (baseline.id === run.id) return 'Approved reference run. Showing recorded observations.'
  if (run.project !== baseline.project) return 'Different project. Comparison unavailable.'
  if (!hasComparisonScope(run) || !hasComparisonScope(baseline)) return 'Browser or viewport not recorded. Comparison unavailable.'
  if (run.browser !== baseline.browser) return 'Browser mismatch. Comparison unavailable.'
  if (run.viewport?.width !== baseline.viewport?.width || run.viewport?.height !== baseline.viewport?.height)
    return 'Viewport mismatch. Comparison unavailable.'
}

export function reviewRun(run: Run, baseline?: Run) {
  const problem = incompatible(run, baseline)
  const approved = !problem && baseline ? observations(baseline) : []
  const references = new Map(approved.map(row => [row.key, row]))
  const attempted = new Set<string>()
  const entries = observations(run, attempted).map(row => {
    // A test.fail attempt can pass precisely because its assertion failed. Keep the
    // assertion on its original row without treating it as unresolved evidence.
    const attempt = row.attemptIndex === undefined ? undefined : run.flows[row.flowIndex].attempts[row.attemptIndex]
    const expectedPass = attempt?.expectedFailure === true && attempt.status === 'passed'
    const match = references.get(row.key)
    references.delete(row.key)
    const approvedScreen = match?.capture?.screenId ?? match?.helperScreenId
    const currentScreen = row.capture?.screenId ?? row.helperScreenId
    const conflict = approvedScreen && currentScreen && approvedScreen !== currentScreen
    const reference = conflict ? undefined : match
    const a = reference?.capture
    const b = row.capture
    const before = reference?.screenshot ?? reference?.referenceImage?.hash
    const approvedLabel = reference?.referenceImage && (reference.referenceImage.legacy ? 'Source unverified' : 'Project reference')
    const changes: ('Visual' | 'Motion' | 'Brand')[] = []
    const gaps: string[] = []
    if (before && row.screenshot) {
      if (before !== row.screenshot) changes.push('Visual')
    } else if (reference && (before || row.screenshot)) gaps.push('screenshot')
    const motion = timeline(a?.motion, b?.motion)
    if (a?.motion && b?.motion) {
      if (motion.some(({ before, after }) => !before || !after || before.duration !== after.duration ||
          before.delay !== after.delay || before.easing !== after.easing)) changes.push('Motion')
    } else if (reference && (a?.motion || b?.motion)) gaps.push('motion')
    const brand = (['colors', 'fonts', 'logos'] as const).flatMap((key, i) => {
      const before = a?.brand?.[key] ?? []
      const after = b?.brand?.[key] ?? []
      return Array.from({ length: Math.max(before.length, after.length) }, (_, j) => ({
        label: `${['Color', 'Font', 'Logo'][i]} ${j + 1}`, before: before[j], after: after[j],
      }))
    })
    if (a?.brand && b?.brand) {
      if (brand.some(pair => pair.before !== pair.after)) changes.push('Brand')
    } else if (reference && (a?.brand || b?.brand)) gaps.push('brand')
    const comparison = problem || (conflict ? 'Screen mismatch. Comparison unavailable.' :
      !reference ? 'No matching step or checkpoint in the baseline.' :
      gaps.length ? `Incomplete evidence: ${gaps.join(', ')}.` : '')
    const currentNote = row.referenceImage && (row.referenceImage.legacy
      ? 'Legacy matcher image may be a project reference. No verified current screenshot.'
      : 'Project reference only. No current screenshot was recorded.')
    const approvedNote = reference?.referenceImage && (reference.referenceImage.legacy
      ? 'Approved image may be a project reference; the older report omitted its source.'
      : 'Approved image is the stored project reference.')
    const note = [comparison, currentNote, approvedNote,
      a?.error && `Approved evidence: ${a.error}`, b?.error && `Current evidence: ${b.error}`]
      .filter(Boolean).join(' ')
    return {
      ...row, before, approvedLabel, after: row.screenshot, motion, brand, compare: !!reference, changes, note,
      expectedPass, expectedError: expectedPass ? row.failure : undefined,
      failure: expectedPass ? undefined : row.failure,
      status: expectedPass ? `Attempt passed (expected failure) · ${row.status}` : row.status,
    }
  })
  // A selected subset of flows or a run with fewer retries has no corresponding attempt to compare.
  const missing = approved.flatMap((row, index) =>
    row.capture && row.attemptKey && attempted.has(row.attemptKey) && references.has(row.key)
      ? [{ index, flow: row.flow, title: row.title }] : [])
  return { entries, missing }
}

export function review(run: Run, baseline?: Run) {
  return reviewRun(run, baseline).entries
}

export type Entry = ReturnType<typeof review>[number]

export function failureIndices(entries: Entry[], indices: Iterable<number> = entries.keys()) {
  const mapped: number[] = []
  const unmapped: number[] = []
  for (const index of indices) {
    const entry = entries[index]
    if (entry.failure) {
      const group = entry.capture?.screenId ? mapped : unmapped
      group.push(index)
    }
  }
  const pending = new Set(unmapped)
  for (const index of unmapped) {
    const assertion = entries[index].assertionIndex
    if (assertion !== undefined && pending.delete(assertion)) mapped.push(assertion)
    if (pending.delete(index)) mapped.push(index)
  }
  return mapped
}

export function precedingCheckpoint(entries: Entry[], index: number) {
  const { flowIndex, attemptIndex } = entries[index]
  for (let i = index - 1; i >= 0; i--) {
    const item = entries[i]
    if (item.flowIndex !== flowIndex || item.attemptIndex !== attemptIndex) break
    if (item.capture) return i
  }
  return -1
}

export function isDistinctChange(entry: Entry, index: number, steps: Entry[]) {
  if (entry.expectedPass || !entry.changes.length) return false
  // The runner reports the checkpoint's screenshot again as a child step.
  if (entry.title === 'flow-checkpoint' && entry.passed && !entry.failure && !entry.capture) {
    const parent = steps[precedingCheckpoint(steps, index)]
    if (parent && parent.before === entry.before && parent.after === entry.after) return false
  }
  return true
}

export function runLabel(run: Run) {
  const time = new Date(run.startedAt).toISOString().slice(0, 19).replace('T', ' ')
  return `${run.project} · ${time} UTC · ${run.status}`
}
