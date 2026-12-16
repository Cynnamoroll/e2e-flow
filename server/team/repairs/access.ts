import type { DatabaseSync } from 'node:sqlite'
import type { RepairAction, RepairReference, RepairSetup } from '../../../shared/repair.ts'
import type { Role } from '../../../shared/team.ts'
import { HttpError } from '../../http.ts'
import { withHistory } from '../history-store.ts'
import type { Workspace } from '../identity.ts'
import type { LoadRepairs } from './config.ts'
import { binding, save, type RecordData } from './store.ts'

export type Access = {
  workspace: Workspace
  project: string
  dir: string
  handle: string
  session: string
  load: LoadRepairs
}

export function authorize(access: Access, reviewer = false): Role {
  const { workspace, session, handle, project } = access
  const role = workspace.activeRole(session, handle, project)
  if (!role || role === 'viewer' || (reviewer && role !== 'reviewer')) throw new HttpError(403, 'Access denied.')
  return role
}

export function baseline(dir: string, scope: string): RepairReference {
  const row = withHistory(dir, db => db.prepare('SELECT run_id, version FROM baselines WHERE scope_key=?').get(scope))
  return { runId: row ? String(row.run_id) : null, version: Number(row?.version ?? 0) }
}

export function current(data: RecordData, setup: RepairSetup) {
  return setup.enabled && setup.policy === data.policy && setup.reference?.runId === data.baseline &&
    setup.reference.version === data.baselineVersion
}

export function blocksNewRepair(data: RecordData, setup: RepairSetup) {
  if (data.attempt.mode !== 'repair') return false
  if (!setup.enabled || !setup.reference || data.lease || data.pending ||
    ['queued', 'generating', 'testing', 'publishing', 'published', 'unknown'].includes(data.attempt.state)) return true
  return current(data, setup)
}

export function refresh(db: DatabaseSync, data: RecordData, access: Access, setup: RepairSetup) {
  const { attempt, lease, approved } = data
  const { workspace, project } = access
  if (lease && (lease.expires < Date.now() || lease.instance !== workspace.instance)) {
    save(db, data, data.pending ? 'unknown' : 'blocked', 'system', data.pending
      ? 'Worker interrupted. Recover to check the existing job without starting it again.'
      : 'Worker interrupted before dispatch. Request a new revision to continue.')
  }
  if (!['review', 'approved', 'blocked', 'cancelled'].includes(attempt.state)) return
  if (setup.enabled && !current(data, setup) && !data.pending) {
    save(db, data, 'stale', 'system', 'Configuration or approved reference changed. Review a new request to continue.')
  } else if (approved && (!setup.publish || approved.binding !== binding(data) ||
    workspace.activeRole(approved.session, attempt.approval!.by, project) !== 'reviewer')) {
    save(db, data, 'review', 'system', 'Previous approval no longer authorizes publication. Review again.')
  }
}

export function actions(data: RecordData, setup: RepairSetup, session: string, role: Role): RepairAction[] {
  if (role === 'viewer' || data.superseded) return []
  const { state, mode } = data.attempt
  const result: RepairAction[] = []
  if (['queued', 'testing', 'generating', 'review', 'approved'].includes(state) ||
    (state === 'unknown' && data.pending !== 'publishing')) result.push('cancel')
  if (!setup.enabled) return result
  if (state === 'unknown' && data.policy === setup.policy &&
    (data.pending !== 'publishing' || role === 'reviewer')) result.push('recover')
  if (mode === 'repair' && data.attempt.consent && current(data, setup) &&
    ['blocked', 'review', 'approved', 'cancelled'].includes(state)) {
    result.push('revise')
  }
  if (role === 'reviewer' && setup.publish && mode === 'repair') {
    if (state === 'review') result.push('approve')
    if (state === 'approved' && data.approved?.session === session) result.push('publish')
  }
  return result
}
