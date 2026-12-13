import type { Checkpoint, Motion, Run, Status } from '../shared/schema'

type Observation = {
  key: string
  flowIndex: number
  attemptIndex?: number
  stepIndex?: number
  flow: string
  title: string
  status: string
  passed: boolean
  failure?: string
  capture?: Checkpoint
  screenshot?: string
}

function failure(status: Status, error?: string) {
  return error || (['failed', 'timed-out', 'blocked', 'cancelled', 'interrupted'].includes(status) ? status : undefined)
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

function observations(run: Run) {
  const rows: Observation[] = []
  for (const [flowIndex, { item: flow, id }] of occurrences(run.flows, f => f.id).entries()) {
    if (!flow.attempts.length) rows.push({
      flowIndex,
      key: JSON.stringify([id]), flow: flow.name, title: 'No attempts reported',
      status: flow.status, passed: flow.status === 'passed', failure: failure(flow.status),
    })
    flow.attempts.forEach((attempt, index) => {
      const group = flow.attempts.length > 1 ? `${flow.name} · Attempt ${index + 1}` : flow.name
      for (const [stepIndex, { item: step, id: name }] of occurrences(attempt.steps, s => s.name).entries()) {
        const captures = occurrences(step.checkpoints, c => c.name)
        const checkpointError = captures.length && step.status === 'failed' ? attempt.error : undefined
        const stepError = failure(step.status, step.error || checkpointError)
        const separate = step.screenshot && !captures.some(c => c.item.screenshot === step.screenshot)
        if (!captures.length || separate) rows.push({
          flowIndex, attemptIndex: index, stepIndex,
          key: JSON.stringify([id, index, name]), flow: group, title: step.name,
          status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
          failure: stepError, screenshot: step.screenshot,
        })
        captures.forEach(({ item: capture, id: checkpoint }, i) => {
          rows.push({
            flowIndex, attemptIndex: index, stepIndex,
            key: JSON.stringify([id, index, name, checkpoint]), flow: group,
            title: step.name === capture.name ? step.name : `${step.name} / ${capture.name}`,
            status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
            failure: capture.error || (!separate && i === captures.length - 1 ? stepError : undefined),
            screenshot: capture.screenshot, capture,
          })
        })
      }
      const missingFailure = failure(attempt.status, attempt.error) && !attempt.steps.some(s => failure(s.status, s.error))
      if (!attempt.steps.length || attempt.screenshot || missingFailure) rows.push({
        flowIndex, attemptIndex: index,
        key: JSON.stringify([id, index]), flow: group, title: 'Attempt result',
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
  if (run.browser !== baseline.browser) return 'Browser mismatch. Comparison unavailable.'
  if (run.viewport?.width !== baseline.viewport?.width || run.viewport?.height !== baseline.viewport?.height)
    return 'Viewport mismatch. Comparison unavailable.'
}

export function review(run: Run, baseline?: Run) {
  const problem = incompatible(run, baseline)
  const references = new Map((!problem && baseline ? observations(baseline) : []).map(row => [row.key, row]))
  return observations(run).map(row => {
    const reference = references.get(row.key)
    const a = reference?.capture
    const b = row.capture
    const changes: ('Visual' | 'Motion' | 'Brand')[] = []
    const gaps: string[] = []
    if (reference?.screenshot && row.screenshot) {
      if (reference.screenshot !== row.screenshot) changes.push('Visual')
    } else if (reference && (reference.screenshot || row.screenshot)) gaps.push('screenshot')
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
    const note = problem || (!reference ? 'No matching step or checkpoint in the baseline.' :
      gaps.length ? `Incomplete evidence: ${gaps.join(', ')}.` : '')
    return { ...row, before: reference?.screenshot, after: row.screenshot, motion, brand, compare: !!reference, changes, note }
  })
}

export type Entry = ReturnType<typeof review>[number]

export function runLabel(run: Run) {
  return `${run.project} · ${new Date(run.startedAt).toLocaleString()} · ${run.status}`
}
