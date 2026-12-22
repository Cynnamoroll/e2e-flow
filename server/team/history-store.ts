import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runIdSchema, runSchema, type Run } from '../../shared/schema.ts';
import {
  hasComparisonScope, runScope, scopeKey, type BaselineEvent, type BaselineRecord, type Delivery, type RunScope, type RunSummary,
} from '../../shared/team-history.ts';

const failing = new Set(['failed', 'timed-out', 'interrupted']);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export const manifestBytes = (run: Run) => Buffer.from(JSON.stringify(run));

const schema = `
CREATE TABLE state (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL);
INSERT INTO state VALUES (1, 0);
CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL,
  started_ms INTEGER NOT NULL,
  summary TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  received_at TEXT NOT NULL,
  received_by TEXT NOT NULL,
  delivery TEXT NOT NULL CHECK (delivery IN ('pending', 'filed'))
);
CREATE INDEX runs_order ON runs (started_ms DESC, seq DESC);
CREATE TABLE baselines (
  scope_key TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs (id),
  version INTEGER NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL
);
CREATE TABLE baseline_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  scope_key TEXT NOT NULL,
  run_id TEXT NOT NULL,
  previous_run_id TEXT,
  version INTEGER NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL
);
CREATE INDEX baseline_events_scope ON baseline_events (scope_key, seq DESC);
`;

export type HistoryDb = DatabaseSync;

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function withHistory<T>(projectDir: string, work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(projectDir, 'history.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
    if (db.prepare('PRAGMA user_version').get()?.user_version === 0) {
      transaction(db, () => {
        // Another process may have migrated while this one waited for the write lock.
        if (db.prepare('PRAGMA user_version').get()?.user_version !== 0) return;
        db.exec(schema);
        db.exec('PRAGMA user_version = 1');
      });
    }
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw new Error('Unsupported history version');
    return work(db);
  } finally {
    db.close();
  }
}

export const revision = (db: DatabaseSync) => Number(db.prepare('SELECT revision FROM state').get()?.revision);
const bump = (db: DatabaseSync) => db.prepare('UPDATE state SET revision = revision + 1').run();

function summarize(run: Run) {
  const seenTargets = new Set<string>();
  const flowTargets = [];
  for (const flow of run.flows) {
    if (!flow.target) continue;
    const key = JSON.stringify([
      flow.target.platform,
      flow.target.engine ?? null,
      flow.target.device ?? null,
      flow.target.os ?? null,
      flow.target.app ?? null,
    ]);
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    flowTargets.push(flow.target);
  }
  // If a mixed run has no web flows, never leak a legacy web browser onto its summary scope.
  const hasWebFlow = run.flows.some(f => !f.target || f.target.platform.toLowerCase() === 'web');
  const includeBrowser = run.browser !== undefined && (!flowTargets.length || hasWebFlow);
  return {
    id: run.id, startedAt: run.startedAt, durationMs: run.durationMs, status: run.status,
    ...(includeBrowser ? { browser: run.browser } : {}),
    ...(run.viewport === undefined ? {} : { viewport: run.viewport }),
    ...(run.target === undefined ? {} : { target: run.target }),
    ...(flowTargets.length ? { flowTargets } : {}),
    ...(run.branch === undefined ? {} : { branch: run.branch }),
    ...(run.commit === undefined ? {} : { commit: run.commit }),
    ...(run.job === undefined ? {} : { job: run.job }),
    flows: run.flows.length,
    failedFlows: run.flows.filter(flow => failing.has(flow.status)).length,
    scopeKey: scopeKey(runScope(run)),
  };
}

type RunRow = { id: string; digest: string; summary: string; received_at: string; delivery: Delivery; seq: number; started_ms: number };

function toSummary(row: RunRow): RunSummary {
  return { ...JSON.parse(row.summary), receivedAt: row.received_at, delivery: row.delivery };
}

function scopeFromKey(key: string): RunScope {
  const [browser = null, width = null, height = null, target = null] = JSON.parse(key);
  return {
    browser,
    viewport: width === null && height === null ? null : { width, height },
    ...(target && typeof target === 'object' ? { target } : {}),
  };
}

function toBaseline(row: Record<string, unknown>): BaselineRecord {
  return {
    scopeKey: String(row.scope_key),
    scope: scopeFromKey(String(row.scope_key)),
    runId: String(row.run_id), version: Number(row.version),
    approvedBy: String(row.approved_by), approvedAt: String(row.approved_at),
  };
}

const manifestPath = (projectDir: string, id: string) => join(projectDir, 'runs', `${runIdSchema.parse(id)}.json`);

async function readFileOrNull(path: string) {
  try {
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// Publish complete manifests atomically and never overwrite one already accepted.
async function writeManifest(projectDir: string, id: string, bytes: Buffer) {
  const file = manifestPath(projectDir, id);
  await mkdir(join(projectDir, 'runs'), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
  try {
    await link(temp, file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return (await readFileOrNull(file))?.equals(bytes) ?? false;
  } finally {
    await unlink(temp);
  }
}

export type Acceptance = { status: 'created' | 'existing'; delivery: Delivery } | { status: 'conflict' | 'damaged' };

type IndexedRow = Pick<RunRow, 'digest' | 'delivery'>;

// A replay is only acknowledged while the stored manifest still matches its index; damaged evidence is left as found.
async function replayOf(projectDir: string, run: Run, hash: string, row: IndexedRow): Promise<Acceptance> {
  if (row.digest !== hash) return { status: 'conflict' };
  const stored = await readFileOrNull(manifestPath(projectDir, run.id));
  if (!stored || digest(stored) !== row.digest) return { status: 'damaged' };
  return { status: 'existing', delivery: row.delivery };
}

export async function acceptRun(projectDir: string, run: Run, receivedBy: string): Promise<Acceptance> {
  const bytes = manifestBytes(run);
  const hash = digest(bytes);
  const indexed = withHistory(projectDir, db =>
    db.prepare('SELECT digest, delivery FROM runs WHERE id = ?').get(run.id) as IndexedRow | undefined);
  if (indexed) return replayOf(projectDir, run, hash, indexed);
  // The manifest lands before its index row, so a crash in between is repaired by the retry.
  if (!await writeManifest(projectDir, run.id, bytes)) return { status: 'conflict' };
  const result = withHistory(projectDir, db => transaction(db, (): Acceptance | IndexedRow => {
    const inserted = db.prepare(`INSERT OR IGNORE INTO runs
      (id, digest, started_ms, summary, scope_key, received_at, received_by, delivery)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`).run(
      run.id, hash, Date.parse(run.startedAt), JSON.stringify(summarize(run)), scopeKey(runScope(run)),
      new Date().toISOString(), receivedBy,
    );
    if (inserted.changes) {
      bump(db);
      return { status: 'created', delivery: 'pending' } as const;
    }
    return db.prepare('SELECT digest, delivery FROM runs WHERE id = ?').get(run.id) as IndexedRow;
  }));
  return 'status' in result ? result : replayOf(projectDir, run, hash, result);
}

export function markFiled(projectDir: string, id: string) {
  withHistory(projectDir, db => transaction(db, () => {
    if (db.prepare(`UPDATE runs SET delivery = 'filed' WHERE id = ? AND delivery = 'pending'`).run(id).changes) bump(db);
  }));
}

export function listRuns(db: DatabaseSync, limit: number, before?: { startedMs: number; seq: number }) {
  const rows = (before
    ? db.prepare(`SELECT * FROM runs WHERE started_ms < ? OR (started_ms = ? AND seq < ?)
        ORDER BY started_ms DESC, seq DESC LIMIT ?`).all(before.startedMs, before.startedMs, before.seq, limit + 1)
    : db.prepare('SELECT * FROM runs ORDER BY started_ms DESC, seq DESC LIMIT ?').all(limit + 1)) as RunRow[];
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    runs: page.map(toSummary),
    next: rows.length > limit && last ? `${last.started_ms}.${last.seq}` : null,
  };
}

export function allRunIds(db: DatabaseSync) {
  return (db.prepare('SELECT id FROM runs ORDER BY started_ms DESC, seq DESC').all() as { id: string }[]).map(row => row.id);
}

export function runSummary(db: DatabaseSync, id: string) {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as RunRow | undefined;
  return row ? toSummary(row) : null;
}

export function baselines(db: DatabaseSync) {
  return db.prepare('SELECT * FROM baselines ORDER BY scope_key').all().map(toBaseline);
}

export function baselineEvents(db: DatabaseSync, limit: number, scope?: string): BaselineEvent[] {
  const rows = scope === undefined
    ? db.prepare('SELECT * FROM baseline_events ORDER BY seq DESC LIMIT ?').all(limit)
    : db.prepare('SELECT * FROM baseline_events WHERE scope_key = ? ORDER BY seq DESC LIMIT ?').all(scope, limit);
  return rows.map(row => ({
    scopeKey: String(row.scope_key), runId: String(row.run_id),
    previousRunId: row.previous_run_id === null ? null : String(row.previous_run_id),
    version: Number(row.version), approvedBy: String(row.approved_by), approvedAt: String(row.approved_at),
  }));
}

export type BaselineChange = { ok: true; baseline: BaselineRecord; revision: number } |
  { ok: false; reason: 'missing' | 'unscoped' } | { ok: false; reason: 'stale'; current: BaselineRecord | null };

export function approveBaseline(projectDir: string, runId: string, expectedVersion: number, actor: string): BaselineChange {
  return withHistory(projectDir, db => transaction(db, () => {
    const run = db.prepare('SELECT scope_key FROM runs WHERE id = ?').get(runId);
    if (!run) return { ok: false, reason: 'missing' } as const;
    const scope = String(run.scope_key);
    if (!hasComparisonScope(scopeFromKey(scope))) return { ok: false, reason: 'unscoped' } as const;
    const row = db.prepare('SELECT * FROM baselines WHERE scope_key = ?').get(scope);
    const current = row ? toBaseline(row) : null;
    if ((current?.version ?? 0) !== expectedVersion) return { ok: false, reason: 'stale', current } as const;
    const at = new Date().toISOString();
    const version = expectedVersion + 1;
    db.prepare(`INSERT INTO baselines (scope_key, run_id, version, approved_by, approved_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (scope_key) DO UPDATE SET run_id = excluded.run_id, version = excluded.version,
      approved_by = excluded.approved_by, approved_at = excluded.approved_at`).run(scope, runId, version, actor, at);
    db.prepare(`INSERT INTO baseline_events (scope_key, run_id, previous_run_id, version, approved_by, approved_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(scope, runId, current?.runId ?? null, version, actor, at);
    bump(db);
    const baseline = toBaseline(db.prepare('SELECT * FROM baselines WHERE scope_key = ?').get(scope)!);
    return { ok: true, baseline, revision: revision(db) } as const;
  }));
}

export async function readTeamRun(projectDir: string, id: string): Promise<Run | null> {
  if (!runIdSchema.safeParse(id).success) return null;
  const expected = withHistory(projectDir, db => db.prepare('SELECT digest FROM runs WHERE id = ?').get(id)?.digest);
  if (typeof expected !== 'string') return null;
  const bytes = await readFileOrNull(manifestPath(projectDir, id));
  if (!bytes || digest(bytes) !== expected) throw new Error('Run manifest missing or altered');
  const run = runSchema.parse(JSON.parse(bytes.toString()));
  if (run.id !== id) throw new Error('Unexpected manifest ID');
  return run;
}
