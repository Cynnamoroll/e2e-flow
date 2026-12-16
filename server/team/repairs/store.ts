import { closeSync, lstatSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { RepairAttempt, RepairState } from '../../../shared/repair.ts'
import type { Run } from '../../../shared/schema.ts'
import { HttpError } from '../../http.ts'
import { transaction } from '../history-store.ts'
import { privateDirectory } from '../lease.ts'
import { digest } from './config.ts'
import type { Patch, TestResult } from './contracts.ts'

type Lease = { token: string; instance: string; expires: number }
export type RecordData = {
  attempt: Omit<RepairAttempt, 'actions' | 'blocksNewRepair'>
  policy: string
  scope: string
  baseline: string | null
  baselineVersion: number
  original: string
  manifest?: string
  edits?: Patch
  approved?: { session: string; binding: string }
  lease?: Lease
  pending?: 'generating' | 'testing' | 'publishing'
  superseded?: boolean
}

const schema = `
  CREATE TABLE attempts (
    id TEXT PRIMARY KEY, issue TEXT NOT NULL, created INTEGER NOT NULL, record TEXT NOT NULL
  ) STRICT;
  CREATE INDEX attempts_by_issue ON attempts(issue);
  CREATE TABLE requests (id TEXT PRIMARY KEY, digest TEXT NOT NULL) STRICT;
  CREATE TABLE evidence (id TEXT PRIMARY KEY REFERENCES attempts(id), result TEXT NOT NULL) STRICT;
  PRAGMA user_version=1;
`

export function withRepairs<T>(dir: string, work: (db: DatabaseSync) => T) {
  const path = join(privateDirectory(dir), 'repairs.sqlite')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) closeSync(openSync(path, 'wx', 0o600))
  else if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw new Error('Invalid repairs database')
  }
  const db = new DatabaseSync(path, { timeout: 2000 })
  try {
    return transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get()?.user_version
      if (version === 0) db.exec(schema)
      else if (version !== 1) throw new Error('Unsupported repair database')
      return work(db)
    })
  } finally {
    db.close()
  }
}

export function records(db: DatabaseSync, issue: string) {
  return db.prepare('SELECT record FROM attempts WHERE issue=? ORDER BY rowid DESC').all(issue)
    .map(row => JSON.parse(String(row.record)) as RecordData)
}

export function record(db: DatabaseSync, id: string): RecordData {
  const row = db.prepare('SELECT record FROM attempts WHERE id=?').get(id)
  if (!row) throw new HttpError(404, 'Repair not found.')
  return JSON.parse(String(row.record))
}

export function save(db: DatabaseSync, data: RecordData, state: RepairState, by: string, message: string) {
  const { attempt } = data
  attempt.state = state
  attempt.events.push({ by, message, at: new Date().toISOString() })
  attempt.revision++
  if (state !== 'approved' && state !== 'publishing') delete data.approved
  if (!['queued', 'generating', 'testing', 'publishing'].includes(state)) delete data.lease
  db.prepare(`INSERT INTO attempts VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET record=excluded.record`).run(
    attempt.id, attempt.issue, Date.now(), JSON.stringify(data))
}

export function binding(data: RecordData) {
  const { attempt, policy, manifest, original, baseline, baselineVersion } = data
  return digest([attempt.id, attempt.issue, attempt.run, attempt.step, attempt.base, attempt.tree, attempt.patch,
    attempt.check, attempt.consent, policy, manifest, original, baseline, baselineVersion])
}

export function checkedEvidence(db: DatabaseSync, data: RecordData): { run: Run; assets: Record<string, string> } {
  const row = db.prepare('SELECT result FROM evidence WHERE id=?').get(data.attempt.id)
  if (!row || !data.attempt.check) throw new HttpError(404, 'No retest evidence.')
  const result: TestResult = JSON.parse(String(row.result))
  if (digest(result) !== data.attempt.check.digest) throw new HttpError(409, 'Retest evidence changed.')
  return result
}
