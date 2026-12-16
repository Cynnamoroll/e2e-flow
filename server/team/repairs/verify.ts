import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import type { Attempt, Run } from '../../../shared/schema.ts'
import { reviewRun } from '../../../src/review.ts'
import { boardEvidence } from '../board-evidence.ts'
import type { TestRequest, TestResult, Verify } from './contracts.ts'
import { parseRequest, testResult } from './sandbox.ts'

function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid retest provenance or evidence')
}

export function screenshotHashes(run: Run) {
  const hashes = new Set<string>()
  for (const flow of run.flows) for (const attempt of flow.attempts) {
    if (attempt.screenshot) hashes.add(attempt.screenshot)
    for (const shot of attempt.observations ?? []) if (shot.screenshot) hashes.add(shot.screenshot)
    for (const step of attempt.steps) {
      if (step.screenshot) hashes.add(step.screenshot)
      for (const point of step.checkpoints) if (point.screenshot) hashes.add(point.screenshot)
    }
  }
  requireEvidence(hashes.size <= 128)
  return hashes
}

function sameScope(run: Run, { project, policy }: TestRequest) {
  return run.project === project && run.browser === policy.browser && same(run.viewport, policy.viewport)
}

function inventory(run: Run) {
  return run.flows.map(({ testId, targetId }) => ({ testId, targetId }))
}

export function validateResult(input: TestRequest, value: TestResult) {
  const request = parseRequest(input)
  const { id, tree, base, policy, run, assets } = testResult.parse(value)
  requireEvidence(id === request.id && tree === request.source.tree && base === request.base &&
    same(policy, request.policy) && sameScope(run, request) && run.commit === base && run.job === `${id}:${tree}` &&
    run.sourceRunId && same(inventory(run), policy.tests) && new Set(run.flows.map(f => f.id)).size === run.flows.length)
  const hashes = screenshotHashes(run)
  requireEvidence(hashes.size === Object.keys(assets).length)
  for (const hash of hashes) {
    requireEvidence(Object.hasOwn(assets, hash))
    const png = Buffer.from(assets[hash], 'base64')
    requireEvidence(png.length <= 4_000_000 && png.toString('base64') === assets[hash])
    requireEvidence(png.length >= 45 && createHash('sha256').update(png).digest('hex') === hash &&
      png.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
      png.readUInt32BE(16) === policy.viewport.width && png.readUInt32BE(20) === policy.viewport.height &&
      png.subarray(-12).toString('hex') === '0000000049454e44ae426082')
  }
}

function operations(attempt: Attempt) {
  return attempt.steps.map(({ name, native, checkpoints }) => [
    name, native?.index, native?.parent, native?.contextHash, native?.kind, native?.api, native?.site,
    checkpoints.map(point => [point.name, point.screenId, point.action]),
  ])
}

function complete(run: Run) {
  const ids = new Set<string>()
  return run.status === 'passed' && run.flows.every(flow => {
    const attempt = flow.attempts[0]
    if (flow.status !== 'passed' || flow.attempts.length !== 1 || attempt.status !== 'passed' ||
        attempt.expectedFailure || attempt.error || !attempt.sourceAttemptId || ids.has(attempt.sourceAttemptId)) return false
    ids.add(attempt.sourceAttemptId)
    return attempt.steps.some(step => step.native?.kind === 'assertion') &&
      attempt.steps.every(({ status, error, native }, index) => status === 'passed' && !error &&
        native?.index === index && native.contextHash && native.api && native.id === `${attempt.sourceAttemptId}:${index}` &&
        (native.parent === undefined || attempt.steps[native.parent]?.native?.kind === 'step'))
  })
}

function captured(run: Run) {
  return run.flows.every(flow => {
    const attempt = flow.attempts[0]
    return !attempt.observations && !attempt.screenshot && attempt.steps.some(step => step.checkpoints.length) &&
      attempt.steps.every(step =>
        (!step.screenshot || step.screenshotSource === 'actual') &&
        step.checkpoints.every(point => !!point.screenshot && point.screenshot === step.screenshot &&
          !point.error && point.brand && point.motion))
  })
}

export const verify: Verify = ({ request, result, original, step, baseline }) => {
  validateResult(request, result)
  const { run } = result
  requireEvidence(sameScope(original, request) && Date.parse(run.startedAt) > Date.parse(original.startedAt) &&
    Date.parse(run.startedAt) <= Date.now() + 60_000 && original.id !== run.id &&
    original.sourceRunId !== run.sourceRunId && run.id !== baseline?.id && run.sourceRunId !== baseline?.sourceRunId)
  const failures = run.flows.filter(flow => ['failed', 'timed-out'].includes(flow.status)).length
  const incomplete = { functional: 'incomplete', visual: 'incomplete', failures } as const
  if (failures || run.status === 'failed') return { ...incomplete, functional: 'failed' }
  if (!complete(run)) return incomplete
  const issue = boardEvidence(original).find(row => row.title &&
    (row.occurrence.step === step || row.occurrence.aliases?.includes(step)))
  if (!issue?.fingerprint || boardEvidence(run).filter(row =>
    !row.title && row.fingerprint === issue.fingerprint).length !== 1) return incomplete

  // Failure can cut the original test short. The approved passing run supplies the full inventory.
  if (!baseline) return { ...incomplete, functional: 'passed' }
  if (!sameScope(baseline, request) || !same(inventory(baseline), request.policy.tests) || !complete(baseline) ||
      baseline.flows.some((flow, i) => flow.id !== run.flows[i].id || flow.name !== run.flows[i].name ||
        !same(operations(flow.attempts[0]), operations(run.flows[i].attempts[0])))) return incomplete
  if (!captured(baseline) || !captured(run)) return { ...incomplete, functional: 'passed' }
  const { entries, missing } = reviewRun(run, baseline)
  if (missing.length || entries.some(row => !row.compare || row.note)) return { ...incomplete, functional: 'passed' }
  return { functional: 'passed', visual: entries.some(row => row.changes.length) ? 'changed' : 'passed', failures }
}
