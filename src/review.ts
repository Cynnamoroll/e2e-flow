import { computeVerdict } from '../shared/analyze.ts'
import type { Attempt, Checkpoint, Finding, Flow, Motion, Run, Status, Target, Verdict } from '../shared/schema'
import { distinctFlowScopes, flowScope, hasComparisonScope, isMixedTargetRun, sameComparisonScope } from '../shared/scope.ts'
import { runScope, scopeKey } from '../shared/team-history.ts'

type Observation = {
  key: string
  localKey: string
  flowIndex: number
  attemptIndex?: number
  attemptKey?: string
  localAttemptKey?: string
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
  viewport?: { width: number; height: number }
  referenceImage?: { hash: string; legacy: boolean }
  findings: Finding[]
}

function dedupeFindings(...lists: (readonly Finding[] | undefined)[]): Finding[] {
  const result: Finding[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    if (!list) continue
    for (const item of list) {
      const key = `${item.id}|${item.source}|${item.category}|${item.severity}|${item.title}|${item.screenshot ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(item)
    }
  }
  return result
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

function observations(run: Run, attempted?: Set<string>, attemptedLocal?: Set<string>) {
  const rows: Observation[] = []
  const scopedFlowCounts = new Map<string, number>()
  for (const [flowIndex, { item: flow, id }] of occurrences(run.flows, f => f.id).entries()) {
    const sk = scopeKey(runScope(flowScope(run, flow)))
    const scopedMapKey = `${flow.id}\0${sk}`
    const scopedOcc = scopedFlowCounts.get(scopedMapKey) ?? 0
    scopedFlowCounts.set(scopedMapKey, scopedOcc + 1)
    const localId = [flow.id, scopedOcc]
    if (!flow.attempts.length) rows.push({
      flowIndex,
      key: JSON.stringify([id]), localKey: JSON.stringify([localId]), flow: flow.name, title: 'No attempts reported',
      status: flow.status, passed: flow.status === 'passed', failure: failure(flow.status),
      findings: [],
    })
    flow.attempts.forEach((attempt, index) => {
      const start = rows.length
      const group = flow.attempts.length > 1 ? `${flow.name} · Attempt ${index + 1}` : flow.name
      const attemptKey = JSON.stringify([id, index])
      const localAttemptKey = JSON.stringify([localId, index])
      if (attempt.status !== 'skipped') {
        attempted?.add(attemptKey)
        attemptedLocal?.add(localAttemptKey)
      }
      let pending: { key: string; localKey: string; screenId?: string } | undefined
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
            localKey: parent ? JSON.stringify([parent.localKey, step.name]) : JSON.stringify([localId, index, name]),
            helperScreenId: parent?.screenId, flow: group, title: step.name,
            status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
            failure: stepError, screenshot: referenceOnly ? undefined : step.screenshot,
            viewport: step.viewport ?? run.viewport,
            referenceImage: referenceOnly && step.screenshot ? { hash: step.screenshot, legacy } : undefined,
            findings: dedupeFindings(step.findings),
          })
        }
        captures.forEach(({ item: capture, id: checkpoint }, i) => {
          const key = JSON.stringify([id, index, name, checkpoint])
          const localKey = JSON.stringify([localId, index, name, checkpoint])
          pending = { key, localKey, screenId: capture.screenId }
          rows.push({
            flowIndex, attemptIndex: index, stepIndex,
            key, localKey, attemptKey, localAttemptKey, flow: group,
            title: step.name === capture.name ? step.name : `${step.name} / ${capture.name}`,
            status: `${step.status} · ${step.durationMs} ms`, passed: step.status === 'passed',
            failure: !separate && i === captures.length - 1 ? stepError : undefined,
            screenshot: capture.screenshot, viewport: capture.viewport ?? step.viewport ?? run.viewport, capture,
            findings: dedupeFindings(capture.findings, !separate && i === captures.length - 1 ? step.findings : undefined),
          })
        })
      }
      if (attempted && attempt.status !== 'passed') linkAssertions(rows, start, attempt)
      const missingFailure = failure(attempt.status, attempt.error) && !attempt.steps.some(s => failure(s.status, s.error))
      const attemptFindings = dedupeFindings(attempt.findings)
      const obsByHash = new Map<string, string>()
      const obsViewportByHash = new Map<string, { width: number; height: number }>()
      for (const obs of attempt.observations ?? []) {
        if (obs.screenshot && !obsByHash.has(obs.screenshot)) obsByHash.set(obs.screenshot, obs.action)
        if (obs.screenshot && obs.viewport && !obsViewportByHash.has(obs.screenshot)) {
          obsViewportByHash.set(obs.screenshot, obs.viewport)
        }
      }
      const findingGroups = new Map<string, Finding[]>()
      const unattachedFindings: Finding[] = []
      for (const f of attemptFindings) {
        if (f.screenshot && f.screenshot !== attempt.screenshot) {
          const list = findingGroups.get(f.screenshot) ?? []
          list.push(f)
          findingGroups.set(f.screenshot, list)
        } else {
          unattachedFindings.push(f)
        }
      }
      const needsAttemptRow = !attempt.steps.length || !!attempt.screenshot || !!missingFailure || unattachedFindings.length > 0
      if (needsAttemptRow) {
        // If there is no failure screenshot but exactly one observation finding screenshot and no separate groups, bind directly.
        let screenshot = attempt.screenshot
        let findings = unattachedFindings
        if (!screenshot && !unattachedFindings.length && findingGroups.size === 1) {
          const [[hash, group]] = findingGroups
          screenshot = hash
          findings = group
          findingGroups.clear()
        } else if (!screenshot && unattachedFindings.length && !findingGroups.size) {
          screenshot = (attempt.observations ?? []).find(o => o.screenshot)?.screenshot
        }
        rows.push({
          flowIndex, attemptIndex: index,
          key: attemptKey, localKey: localAttemptKey, flow: group, title: 'Attempt result',
          status: `${attempt.status} · ${attempt.durationMs} ms`, passed: attempt.status === 'passed',
          failure: missingFailure ? failure(attempt.status, attempt.error) : undefined, screenshot,
          viewport: (screenshot ? obsViewportByHash.get(screenshot) : undefined) ?? run.viewport,
          findings,
        })
      }
      for (const [hash, groupFindings] of findingGroups) {
        const obsAction = obsByHash.get(hash)
        rows.push({
          flowIndex, attemptIndex: index,
          key: JSON.stringify([attemptKey, 'obs-finding', hash]),
          localKey: JSON.stringify([localAttemptKey, 'obs-finding', hash]),
          flow: group,
          title: obsAction ? `${obsAction} observation` : 'Attempt observation',
          status: `${attempt.status} · ${attempt.durationMs} ms`, passed: attempt.status === 'passed',
          screenshot: hash,
          viewport: obsViewportByHash.get(hash) ?? run.viewport,
          findings: groupFindings,
        })
      }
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

export type FlowBaselineResolver =
  | ReadonlyMap<string, Run>
  | Record<string, Run>
  | ((flow: Flow, flowIndex: number) => Run | undefined)

export function scopedBaselinesMap(
  runs: readonly Run[],
  baselinesByScope?: Record<string, string>,
): ReadonlyMap<string, Run> | undefined {
  if (!baselinesByScope) return undefined
  const byId = new Map(runs.map(r => [r.id, r]))
  const map = new Map<string, Run>()
  for (const [key, id] of Object.entries(baselinesByScope)) {
    const found = byId.get(id)
    if (found) map.set(key, found)
  }
  return map.size ? map : undefined
}

function isRunMap(value: ReadonlyMap<string, Run> | Record<string, Run>): value is ReadonlyMap<string, Run> {
  return value instanceof Map || typeof (value as ReadonlyMap<string, Run>).get === 'function'
}

function resolveFlowBaseline(
  run: Run,
  flow: Flow,
  flowIndex: number,
  fallback?: Run,
  scoped?: FlowBaselineResolver,
): Run | undefined {
  if (!scoped) return fallback
  if (typeof scoped === 'function') return scoped(flow, flowIndex) ?? fallback
  const key = scopeKey(runScope(flowScope(run, flow)))
  const match = isRunMap(scoped) ? scoped.get(key) : scoped[key]
  return match ?? fallback
}

function incompatibleForFlow(run: Run, flow: Flow, baseline?: Run) {
  if (!baseline) return 'No approved baseline. Showing current observations.'
  if (baseline.id === run.id) return 'Approved reference run. Showing recorded observations.'
  if (run.project !== baseline.project) return 'Different project. Comparison unavailable.'
  const curScope = flowScope(run, flow)
  if (!hasComparisonScope(curScope) || !hasComparisonScope(baseline)) return 'Browser or viewport not recorded. Comparison unavailable.'
  const baseScopes = isMixedTargetRun(baseline) ? distinctFlowScopes(baseline) : [baseline]
  if (baseScopes.some(bs => sameComparisonScope(curScope, bs))) return undefined
  if (!isMixedTargetRun(run) && !isMixedTargetRun(baseline)) {
    if (run.browser !== baseline.browser) return 'Browser mismatch. Comparison unavailable.'
    if (run.viewport?.width !== baseline.viewport?.width || run.viewport?.height !== baseline.viewport?.height)
      return 'Viewport mismatch. Comparison unavailable.'
  }
  return 'Target mismatch. Comparison unavailable.'
}

type BaselineIndex = {
  run: Run
  rows: Observation[]
  byKey: Map<string, Observation>
  byLocalKey: Map<string, Observation[]>
  usedKeys: Set<string>
  matchedFlowScopes: ReturnType<typeof flowScope>[]
}

export function reviewRun(run: Run, baseline?: Run, scopedBaselines?: FlowBaselineResolver) {
  const baselineCache = new Map<string, BaselineIndex>()
  const getBaselineIndex = (target: Run): BaselineIndex => {
    let state = baselineCache.get(target.id)
    if (!state) {
      const rows = observations(target)
      const byKey = new Map<string, Observation>()
      const byLocalKey = new Map<string, Observation[]>()
      for (const row of rows) {
        byKey.set(row.key, row)
        const list = byLocalKey.get(row.localKey)
        if (list) list.push(row)
        else byLocalKey.set(row.localKey, [row])
      }
      state = { run: target, rows, byKey, byLocalKey, usedKeys: new Set(), matchedFlowScopes: [] }
      baselineCache.set(target.id, state)
    }
    return state
  }

  const attempted = new Set<string>()
  const attemptedLocal = new Set<string>()
  const entries = observations(run, attempted, attemptedLocal).map(row => {
    // A test.fail attempt can pass precisely because its assertion failed. Keep the
    // assertion on its original row without treating it as unresolved evidence.
    const flow = run.flows[row.flowIndex]
    const flowBaseline = resolveFlowBaseline(run, flow, row.flowIndex, baseline, scopedBaselines)
    const problem = incompatibleForFlow(run, flow, flowBaseline)
    const curFlowScope = flowScope(run, flow)
    const attempt = row.attemptIndex === undefined ? undefined : flow.attempts[row.attemptIndex]
    const expectedPass = attempt?.expectedFailure === true && attempt.status === 'passed'

    let match: Observation | undefined
    let targetConflict = false
    if (!problem && flowBaseline) {
      const state = getBaselineIndex(flowBaseline)
      state.matchedFlowScopes.push(curFlowScope)
      const direct = state.byKey.get(row.key)
      if (direct && !state.usedKeys.has(direct.key)) {
        const refFlowScope = flowScope(flowBaseline, flowBaseline.flows[direct.flowIndex])
        if (sameComparisonScope(curFlowScope, refFlowScope)) {
          match = direct
        } else {
          targetConflict = true
        }
      }
      if (!match && (isMixedTargetRun(run) || isMixedTargetRun(flowBaseline))) {
        const candidates = state.byLocalKey.get(row.localKey) ?? []
        const scopedMatch = candidates.find(cand =>
          !state.usedKeys.has(cand.key) &&
          sameComparisonScope(curFlowScope, flowScope(flowBaseline, flowBaseline.flows[cand.flowIndex])))
        if (scopedMatch) {
          match = scopedMatch
          targetConflict = false
        }
      }
      if (match) state.usedKeys.add(match.key)
    }

    const approvedScreen = match?.capture?.screenId ?? match?.helperScreenId
    const currentScreen = row.capture?.screenId ?? row.helperScreenId
    const conflict = approvedScreen && currentScreen && approvedScreen !== currentScreen
    const reference = (conflict || targetConflict) ? undefined : match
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
    const comparison = problem || (targetConflict ? 'Target mismatch. Comparison unavailable.' :
      conflict ? 'Screen mismatch. Comparison unavailable.' :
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
      baselineId: !problem && flowBaseline ? flowBaseline.id : undefined,
      expectedPass, expectedError: expectedPass ? row.failure : undefined,
      failure: expectedPass ? undefined : row.failure,
      status: expectedPass ? `Attempt passed (expected failure) · ${row.status}` : row.status,
    }
  })
  // A selected subset of flows or a run with fewer retries has no corresponding attempt to compare.
  const missing: Array<{ index: number; flow: string; title: string; baselineId: string }> = []
  for (const state of baselineCache.values()) {
    state.rows.forEach((row, index) => {
      if (!row.capture || state.usedKeys.has(row.key)) return
      const refScope = flowScope(state.run, state.run.flows[row.flowIndex])
      if (!state.matchedFlowScopes.some(cur => sameComparisonScope(cur, refScope))) return
      const wasAttempted = (row.attemptKey && attempted.has(row.attemptKey)) ||
        ((isMixedTargetRun(run) || isMixedTargetRun(state.run)) && row.localAttemptKey && attemptedLocal.has(row.localAttemptKey))
      if (wasAttempted) {
        missing.push({ index, flow: row.flow, title: row.title, baselineId: state.run.id })
      }
    })
  }
  return { entries, missing }
}

export function review(run: Run, baseline?: Run, scopedBaselines?: FlowBaselineResolver) {
  return reviewRun(run, baseline, scopedBaselines).entries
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

export function formatPlatform(platform?: string): string {
  const raw = platform?.trim()
  if (!raw) return 'Web'
  const lower = raw.toLowerCase()
  if (lower === 'ios') return 'iOS'
  if (lower === 'android') return 'Android'
  if (lower === 'macos') return 'macOS'
  if (lower === 'windows') return 'Windows'
  if (lower === 'electron') return 'Electron'
  if (lower === 'web') return 'Web'
  return raw[0].toUpperCase() + raw.slice(1)
}

export type TargetAwareItem = Pick<Run, 'target' | 'browser'> & {
  flows?: readonly Pick<Flow, 'target'>[] | number
  flowTargets?: readonly Target[]
}

function singlePlatformKey(item: Pick<Run, 'target'>): string {
  return item.target?.platform?.trim().toLowerCase() || 'web'
}

function singleTargetFilterKey(item: Pick<Run, 'target' | 'browser'>): string {
  const platform = singlePlatformKey(item)
  const device = item.target?.device?.trim()
  if (device && device.toLowerCase() !== 'unknown') return `${platform}:${device}`
  const browser = item.browser?.trim()
  if (platform === 'web' && browser && browser.toLowerCase() !== 'unknown') return `${platform}:${browser}`
  return platform
}

function singlePlatformLabel(item: Pick<Run, 'target' | 'browser'>): string {
  const platform = formatPlatform(item.target?.platform)
  const device = item.target?.device?.trim()
  if (device && device.toLowerCase() !== 'unknown') return `${platform} · ${device}`
  const browser = item.browser?.trim()
  if (platform === 'Web' && browser && browser.toLowerCase() !== 'unknown') return `Web · ${browser}`
  return platform
}

export function runTargets(item: TargetAwareItem): Array<Pick<Run, 'target' | 'browser'>> {
  const collected: Array<Pick<Run, 'target' | 'browser'>> = []
  const seen = new Set<string>()
  const add = (target?: Target) => {
    const entry: Pick<Run, 'target' | 'browser'> = { target, browser: target?.platform?.toLowerCase() === 'web' || !target ? item.browser : undefined }
    const key = singleTargetFilterKey(entry)
    if (seen.has(key)) return
    seen.add(key)
    collected.push(entry)
  }
  if (item.target) add(item.target)
  for (const t of item.flowTargets ?? []) add(t)
  if (Array.isArray(item.flows)) {
    for (const flow of item.flows) if (flow.target) add(flow.target)
  }
  if (!collected.length) add(undefined)
  return collected
}

export function runPlatformKey(run: TargetAwareItem): string {
  return singlePlatformKey(runTargets(run)[0])
}

export function runTargetFilterKey(run: TargetAwareItem): string {
  return singleTargetFilterKey(runTargets(run)[0])
}

export function targetFilterOptions(items: readonly TargetAwareItem[]): Array<{ value: string; label: string }> {
  const byPlatform = new Map<string, Map<string, string>>()
  for (const item of items) {
    for (const entry of runTargets(item)) {
      const platform = singlePlatformKey(entry)
      const targetKey = singleTargetFilterKey(entry)
      const label = singlePlatformLabel(entry)
      let group = byPlatform.get(platform)
      if (!group) {
        group = new Map()
        byPlatform.set(platform, group)
      }
      if (!group.has(targetKey)) group.set(targetKey, label)
    }
  }
  const distinctTargets = Array.from(byPlatform.values()).reduce((sum, g) => sum + g.size, 0)
  if (distinctTargets <= 1) return []

  const options: Array<{ value: string; label: string }> = []
  for (const [platform, targets] of byPlatform) {
    if (targets.size > 1) {
      options.push({ value: `platform:${platform}`, label: `All ${formatPlatform(platform)}` })
      for (const [targetKey, label] of targets) {
        options.push({ value: `target:${targetKey}`, label })
      }
    } else {
      const [[targetKey, label]] = targets
      options.push({ value: `target:${targetKey}`, label })
    }
  }
  return options
}

export function matchesTargetFilter(item: TargetAwareItem, filter: string): boolean {
  if (!filter) return true
  const entries = runTargets(item)
  if (filter.startsWith('platform:')) {
    const expected = filter.slice('platform:'.length)
    return entries.some(entry => singlePlatformKey(entry) === expected)
  }
  if (filter.startsWith('target:')) {
    const expected = filter.slice('target:'.length)
    return entries.some(entry => singleTargetFilterKey(entry) === expected)
  }
  const lower = filter.toLowerCase()
  return entries.some(entry => singlePlatformKey(entry) === lower || singleTargetFilterKey(entry) === filter)
}

export const runMatchesTargetFilter = matchesTargetFilter

export function runPlatformLabel(run: TargetAwareItem): string {
  const targets = runTargets(run)
  if (targets.length === 1) return singlePlatformLabel(targets[0])
  const platforms = Array.from(new Set(targets.map(entry => formatPlatform(entry.target?.platform))))
  if (platforms.length > 1) return platforms.join(', ')
  const devices = Array.from(new Set(targets.map(entry => entry.target?.device?.trim()).filter((d): d is string => !!d && d.toLowerCase() !== 'unknown')))
  if (devices.length > 1) return `${platforms[0]} · ${devices.join(', ')}`
  return singlePlatformLabel(targets[0])
}

export function isRunFullyApproved(
  run: Pick<Run, 'id' | 'browser' | 'viewport' | 'target'> & { flows?: readonly Pick<Flow, 'target'>[] },
  baselineId: string | null,
  baselinesByScope?: Record<string, string>,
): boolean {
  if (!hasComparisonScope(run)) return false
  if (baselinesByScope) {
    if (isMixedTargetRun(run)) {
      const scopes = distinctFlowScopes(run).filter(hasComparisonScope)
      return scopes.length > 0 && scopes.every(scope => baselinesByScope[scopeKey(runScope(scope))] === run.id)
    }
    const key = scopeKey(runScope(run))
    if (key in baselinesByScope) return baselinesByScope[key] === run.id
  }
  return baselineId === run.id
}

export function resolveBaselineId(
  run: Pick<Run, 'browser' | 'viewport' | 'target'> & { flows?: readonly Pick<Flow, 'target'>[] },
  baselineId: string | null,
  baselinesByScope?: Record<string, string>,
  targetFilter?: string,
): string | null {
  if (baselinesByScope) {
    if (targetFilter && Array.isArray(run.flows)) {
      for (const flow of run.flows) {
        const flowTarget = flow.target ?? run.target
        if (!matchesTargetFilter({ target: flowTarget, browser: run.browser }, targetFilter)) continue
        const match = baselinesByScope[scopeKey(runScope(flowScope(run, flow)))]
        if (match) return match
      }
    }
    const scoped = baselinesByScope[scopeKey(runScope(run))]
    if (scoped) return scoped
    if (isMixedTargetRun(run)) {
      for (const fs of distinctFlowScopes(run)) {
        const match = baselinesByScope[scopeKey(runScope(fs))]
        if (match) return match
      }
    }
  }
  return baselineId
}

const verdictLabels: Record<Verdict, string> = {
  ready: 'Ready',
  'ready-with-polish': 'Ready with polish',
  'ready-with-issues': 'Ready with issues',
  failed: 'Failed',
  inconclusive: 'Inconclusive',
}

export function runVerdict(run: Pick<Run, 'status' | 'flows' | 'findings' | 'verdict'>): { verdict: Verdict; label: string } {
  const verdict = run.verdict ?? computeVerdict(run)
  return { verdict, label: verdictLabels[verdict] }
}

export function runFindings(run: Pick<Run, 'flows' | 'findings'>): Finding[] {
  const lists: (readonly Finding[] | undefined)[] = [run.findings]
  for (const flow of run.flows) {
    for (const attempt of flow.attempts) {
      lists.push(attempt.findings)
      for (const step of attempt.steps) {
        lists.push(step.findings)
        for (const checkpoint of step.checkpoints) {
          lists.push(checkpoint.findings)
        }
      }
    }
  }
  return dedupeFindings(...lists)
}
