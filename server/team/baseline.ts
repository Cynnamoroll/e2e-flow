import { runIdSchema } from '../../shared/schema.ts';
import { historyLimits, type BaselineConflict, type BaselineResponse } from '../../shared/team-history.ts';
import { z } from 'zod';
import { HttpError, json } from '../http.ts';
import type { TeamContext } from './context.ts';
import { queryInt, teamUser } from './history-request.ts';
import { approveBaseline, baselineEvents, baselines, revision, withHistory } from './history-store.ts';

const requestSchema = z.strictObject({ runId: runIdSchema, expectedVersion: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const bodyLimit = 4096;

export async function handleBaseline(ctx: TeamContext) {
  if (ctx.req.method === 'GET') {
    teamUser(ctx);
    const limit = queryInt(ctx.query, 'limit', 1, historyLimits.eventsMax) ?? historyLimits.events;
    const scopes = ctx.query.getAll('scope');
    if (scopes.length > 1 || (scopes[0]?.length ?? 0) > 2048) throw new HttpError(400, 'Invalid scope');
    const result: BaselineResponse = withHistory(ctx.projectDir, db => ({
      revision: revision(db), baselines: baselines(db), events: baselineEvents(db, limit, scopes[0]),
    }));
    return json(ctx.res, result);
  }
  const actor = teamUser(ctx, 'reviewer');
  if (!/^application\/json(?:;|$)/i.test(ctx.req.headers['content-type'] ?? '')) throw new HttpError(415, 'Expected application/json');
  const bytes = ctx.body ?? Buffer.alloc(0);
  if (bytes.length > bodyLimit) throw new HttpError(413, `Maximum request size is ${bodyLimit} bytes`);
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'Expected runId and expectedVersion');
  const change = approveBaseline(ctx.projectDir, parsed.data.runId, parsed.data.expectedVersion, actor.handle);
  if (change.ok) return json(ctx.res, { baseline: change.baseline, revision: change.revision });
  if (change.reason === 'missing') throw new HttpError(404, 'Run not found');
  if (change.reason === 'unscoped') throw new HttpError(422, 'Run has no recorded browser and viewport, so it cannot be a baseline');
  if (change.reason !== 'stale') return;
  const conflict: BaselineConflict = { error: 'Another reviewer changed this baseline', current: change.current };
  json(ctx.res, conflict, 409);
}
