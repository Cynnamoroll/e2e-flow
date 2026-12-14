import { z } from 'zod';
import { runIdSchema, runSchema, type Run } from '../shared/schema.ts';
import { baselineKey, type Store } from './storage.ts';
import { HttpError } from './http.ts';

export const baselineSchema = z.strictObject({ runId: runIdSchema });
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

export async function history(store: Store) {
  const baseline = await store.read(baselineKey);
  const baselineId = baseline ? baselineSchema.parse(JSON.parse(baseline.toString())).runId : null;
  const runs: Run[] = [];
  for (const key of await store.runKeys()) runs.push(await readRun(store, key));
  if (baselineId && !runs.some(run => run.id === baselineId)) throw new Error('Baseline not found');
  runs.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return { runs, baselineId };
}
