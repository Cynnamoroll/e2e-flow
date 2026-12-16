import type { RepairAttempt, RepairPreview } from '../../../shared/repair.ts'
import type { Run } from '../../../shared/schema.ts'
import { runScope, scopeKey } from '../../../shared/team-history.ts'
import { review } from '../../../src/review.ts'
import { boardEvidence } from '../board-evidence.ts'
import { withBoard } from '../board-store.ts'
import { digest, type Settings } from './config.ts'

type Prior = Pick<RepairAttempt, 'id' | 'check'>

function feedback(prior?: Prior) {
  if (!prior) return ''
  const { check } = prior
  if (!check) return ' Previous attempt: no verified test outcome.'
  if (check.visual === 'changed') return ' Previous attempt: visual evidence changed.'
  if (check.functional === 'failed') return ' Previous attempt: functional checks failed.'
  if (check.functional !== 'passed' || check.visual !== 'passed') return ' Previous attempt: incomplete verification.'
  return ' Previous attempt: functional and visual checks passed; a revision was requested.'
}

export function preview(dir: string, settings: Settings, issue: string, original: Run, step: number,
  prior?: Prior): RepairPreview {
  const failures = boardEvidence(original).filter(row => row.title && row.occurrence.step === step)
  const operation = failures.length === 1 && failures[0].fingerprint
  // Recompute from the pinned run, not a caller-supplied step name or a display-only wrapper.
  if (!operation || !withBoard(dir, db => db.prepare('SELECT 1 FROM cards WHERE id=? AND fingerprint=?')
    .get(issue, operation))) return { problem: 'No unique matching operation. Record an unambiguous native failure.' }
  const { config, setup } = settings
  const entry = review(original)[step]
  const flow = entry && original.flows[entry.flowIndex]
  if (!config || !setup.enabled || !setup.policy || !setup.reference || !entry?.failure ||
    scopeKey(runScope(original)) !== scopeKey(runScope(config.policy))) {
    return { operation, problem: 'Check the project repair configuration and test environment.' }
  }
  if (!original.commit || !/^[a-f0-9]{40}$/.test(original.commit) ||
    (original.branch && original.branch !== config.github.branch)) {
    return { operation, problem: 'A pinned failure on the configured branch is required.' }
  }
  const matches = config.contexts.filter(item => item.operation === operation)
  const item = matches[0]
  if (matches.length !== 1 || item.testId !== flow?.testId || item.targetId !== flow.targetId ||
    !config.policy.tests.some(test => test.testId === item.testId && test.targetId === item.targetId)) {
    return { operation, problem: 'Ask the operator to map this exact test, target and operation to a reviewed context.' }
  }
  const context = item.context + feedback(prior)
  if (Buffer.byteLength(context) > 1024 || /[\x00-\x1f\x7f]/.test(context)) {
    return { operation, problem: 'The reviewed context exceeds the model service limits.' }
  }
  const disclosure = { version: 1 as const, operation, testId: item.testId, targetId: item.targetId,
    context, policy: setup.policy, reference: setup.reference }
  return { operation, consent: { ...disclosure,
    digest: digest([disclosure, issue, digest(original), step, prior?.id, prior?.check?.digest]) } }
}
