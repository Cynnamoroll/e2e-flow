import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { computeVerdict } from '../shared/analyze.ts';
import type { Run } from '../shared/schema.ts';
import { encode, runKey } from './history.ts';
import type { Store } from './storage.ts';

async function deliver(run: Run) {
  const { ensureFailureBugs } = await import('./auto-bugs.ts');
  await ensureFailureBugs(run);
}

export async function publishRun(store: Store, run: Run, ensure = deliver, deadlineMs = 5000) {
  const key = runKey(run.id);
  const bytes = encode(run);
  const failed = run.status === 'failed' || (run.verdict ?? computeVerdict(run)) === 'failed';
  const marker = failed ? `bug-delivery/v1/${createHash('sha256').update(bytes).digest('hex')}` : '';
  // Record eligibility before publication: a lost PUT acknowledgement looks like a retry.
  // Restored and historical reports have no marker and require explicit team backfill.
  if (failed && !(await store.read(key))) await store.create(`${marker}/eligible`, Buffer.from('1'));
  const created = await store.create(key, bytes);
  if (!created && !(await store.read(key))?.equals(bytes)) return;
  const receipt = { runId: run.id, created };
  if (!failed) return receipt;

  async function sync(signal: AbortSignal) {
    if (!created && (!await store.read(`${marker}/eligible`) || await store.read(`${marker}/done`))) return;
    signal.throwIfAborted();
    try {
      await ensure(run);
    } catch {
      await pause(150, undefined, { signal });
      await ensure(run);
    }
    await store.create(`${marker}/done`, Buffer.from('1'));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), deadlineMs);
  try {
    await Promise.race([
      sync(controller.signal),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(), { once: true })),
    ]);
    return receipt;
  } catch {
    return { ...receipt, boardPending: true };
  } finally {
    clearTimeout(timeout);
  }
}
