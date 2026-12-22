import { z } from 'zod';
import { runIdSchema, runSchema, type Run } from '../shared/schema.ts';
import { distinctFlowScopes, flowScope, hasComparisonScope, isMixedTargetRun, sameComparisonScope } from '../shared/scope.ts';
import { runScope, runScopes, scopeKey } from '../shared/team-history.ts';
import { baselineKey, type Store } from './storage.ts';
import { HttpError } from './http.ts';

export const baselineSchema = z.strictObject({ runId: runIdSchema });
export const storedBaselineSchema = z.strictObject({
  runId: runIdSchema,
  byScope: z.record(z.string(), runIdSchema).optional(),
});
export const runKey = (id: string) => `runs/${runIdSchema.parse(id)}.json`;
export const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

export function screenshots(runs: Run[]) {
  const hashes = new Set<string>();
  for (const run of runs) {
    for (const flow of run.flows) {
      for (const attempt of flow.attempts) {
        if (attempt.screenshot) hashes.add(attempt.screenshot);
        for (const item of attempt.observations ?? []) if (item.screenshot) hashes.add(item.screenshot);
        for (const step of attempt.steps) {
          if (step.screenshot) hashes.add(step.screenshot);
          for (const checkpoint of step.checkpoints) {
            if (checkpoint.screenshot) hashes.add(checkpoint.screenshot);
          }
        }
      }
    }
  }
  return hashes;
}

export async function readRun(store: Store, key: string) {
  if (!/^runs\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.json$/.test(key)) {
    throw new Error('Invalid manifest path');
  }
  const bytes = await store.read(key);
  if (!bytes) throw new HttpError(404, 'Run not found');
  const run = runSchema.parse(JSON.parse(bytes.toString()));
  if (runKey(run.id) !== key) throw new Error('Unexpected manifest ID');
  return run;
}

export async function readBaselineRecord(store: Store) {
  const raw = await store.read(baselineKey);
  if (!raw) return null;
  return storedBaselineSchema.parse(JSON.parse(raw.toString()));
}

export async function saveScopedBaseline(store: Store, run: Run) {
  const byScope: Record<string, string> = {};
  const existing = await readBaselineRecord(store).catch(() => null);
  if (existing?.byScope) {
    Object.assign(byScope, existing.byScope);
  } else if (existing?.runId) {
    const legacyRun = await readRun(store, runKey(existing.runId)).catch(() => null);
    if (legacyRun) {
      for (const scope of runScopes(legacyRun)) byScope[scopeKey(scope)] = legacyRun.id;
    }
  }
  // Mixed-target runs register each distinct flow scope so they never clobber an unrelated legacy web approval.
  if (isMixedTargetRun(run)) {
    for (const fs of distinctFlowScopes(run)) {
      if (hasComparisonScope(fs)) byScope[scopeKey(runScope(fs))] = run.id;
    }
  } else {
    byScope[scopeKey(runScope(run))] = run.id;
  }
  await store.setBaseline(encode({ runId: run.id, byScope }));
  return { runId: run.id, byScope };
}

export async function baselineForRun(store: Store, run: Run): Promise<string | null> {
  const record = await readBaselineRecord(store);
  if (!record) return null;
  if (record.byScope) {
    const direct = record.byScope[scopeKey(runScope(run))];
    if (direct) return direct;
    if (isMixedTargetRun(run)) {
      for (const fs of distinctFlowScopes(run)) {
        const match = record.byScope[scopeKey(runScope(fs))];
        if (match) return match;
      }
    }
  }
  const legacyRun = await readRun(store, runKey(record.runId)).catch(() => null);
  if (!legacyRun) return null;
  if (sameComparisonScope(run, legacyRun)) return legacyRun.id;
  if (isMixedTargetRun(run) || isMixedTargetRun(legacyRun)) {
    const runFlowScopes = distinctFlowScopes(run);
    const legacyFlowScopes = distinctFlowScopes(legacyRun);
    if (runFlowScopes.some(rs => legacyFlowScopes.some(ls => sameComparisonScope(rs, ls)))) {
      return legacyRun.id;
    }
  }
  return null;
}

export function baselineForFlow(
  record: { runId: string; byScope?: Record<string, string> } | null,
  run: Run,
  flow: Run['flows'][number],
): string | null {
  if (!record) return null;
  const fs = flowScope(run, flow);
  const key = scopeKey(runScope(fs));
  if (record.byScope && record.byScope[key]) return record.byScope[key];
  return null;
}

export async function history(store: Store) {
  const baseline = await readBaselineRecord(store);
  const baselineId = baseline ? baseline.runId : null;
  const runs: Run[] = [];
  for (const key of await store.runKeys()) runs.push(await readRun(store, key));
  if (baselineId && !runs.some(run => run.id === baselineId)) throw new Error('Baseline not found');
  runs.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const runIds = new Set(runs.map(run => run.id));
  const validByScope: Record<string, string> = {};
  if (baseline?.byScope) {
    for (const [key, id] of Object.entries(baseline.byScope)) {
      if (runIds.has(id)) validByScope[key] = id;
    }
  }
  const hasMultiScope = Object.keys(validByScope).length > 1;
  return hasMultiScope ? { runs, baselineId, baselinesByScope: validByScope } : { runs, baselineId };
}
