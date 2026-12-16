import { setTimeout as pause } from 'node:timers/promises';
import { runSchema, type Run } from '../../shared/schema.ts';
import { historyLimits, type RunReceipt, type RunsResponse } from '../../shared/team-history.ts';
import { screenshots } from '../history.ts';
import { HttpError, json } from '../http.ts';
import { handleBaseline } from './baseline.ts';
import type { TeamContext } from './context.ts';
import { handleExport } from './export.ts';
import { queryInt, teamUser } from './history-request.ts';
import {
  acceptRun, baselines, listRuns, markFiled, readTeamRun, revision, runSummary, withHistory,
} from './history-store.ts';

export { readTeamRun };

export type HistoryDeps = {
  readAsset(projectDir: string, hash: string): Promise<Buffer | null>;
  recordRun(ctx: TeamContext, run: Run): Promise<void>;
  deliveryDeadlineMs: number;
};

// Lazy imports keep the history, asset and Board modules free of import cycles.
const defaults: HistoryDeps = {
  readAsset: async (projectDir, hash) => (await import('./assets.ts')).readTeamAsset(projectDir, hash),
  recordRun: async (ctx, run) => (await import('./board.ts')).recordTeamRun(ctx, run),
  deliveryDeadlineMs: 5000,
};

const manifestLimit = 4_000_000;
const screenshotLimit = 5000;

function readRuns(ctx: TeamContext) {
  teamUser(ctx);
  const limit = queryInt(ctx.query, 'limit', 1, historyLimits.pageMax) ?? historyLimits.page;
  const known = queryInt(ctx.query, 'revision', 0, Number.MAX_SAFE_INTEGER);
  const cursors = ctx.query.getAll('before');
  if (cursors.length > 1 || (cursors.length && !/^\d{1,15}\.\d{1,15}$/.test(cursors[0]))) throw new HttpError(400, 'Invalid before');
  const before = cursors.length ? { startedMs: Number(cursors[0].split('.')[0]), seq: Number(cursors[0].split('.')[1]) } : undefined;
  const result: RunsResponse = withHistory(ctx.projectDir, db => {
    const current = revision(db);
    if (known === current && !before) return { revision: current, unchanged: true };
    return { revision: current, ...listRuns(db, limit, before), baselines: baselines(db) };
  });
  json(ctx.res, result);
}

async function readRun(ctx: TeamContext, id: string) {
  teamUser(ctx);
  const run = await readTeamRun(ctx.projectDir, id);
  const summary = run && withHistory(ctx.projectDir, db => runSummary(db, id));
  if (!run || !summary) throw new HttpError(404, 'Run not found');
  json(ctx.res, { run, summary });
}

// Board delivery is idempotent, so a timed-out attempt may still finish and mark the run filed.
async function deliver(ctx: TeamContext, run: Run, deps: HistoryDeps) {
  const attempt = deps.recordRun(ctx, run)
    .catch(async () => {
      await pause(150);
      await deps.recordRun(ctx, run);
    })
    .then(() => markFiled(ctx.projectDir, run.id));
  attempt.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'pending'>(resolve => { timer = setTimeout(resolve, deps.deliveryDeadlineMs, 'pending'); });
  try {
    return await Promise.race([attempt.then(() => 'filed' as const), deadline]);
  } catch {
    return 'pending';
  } finally {
    clearTimeout(timer);
  }
}

async function ingest(ctx: TeamContext, deps: HistoryDeps) {
  if (ctx.actor.type !== 'runner') throw new HttpError(403, 'Access denied');
  const bytes = ctx.body;
  if (!bytes?.length) throw new HttpError(400, 'Expected a run manifest');
  if (bytes.length > manifestLimit) throw new HttpError(413, `Maximum upload size is ${manifestLimit} bytes`);
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  const parsed = runSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'Invalid run manifest');
  const run = parsed.data;
  if (run.project !== ctx.project) throw new HttpError(403, 'Run belongs to another project');
  const hashes = screenshots([run]);
  if (hashes.size > screenshotLimit) throw new HttpError(413, `At most ${screenshotLimit} screenshots per run`);
  const missing: string[] = [];
  for (const hash of hashes) if (!await deps.readAsset(ctx.projectDir, hash)) missing.push(hash);
  if (missing.length) return json(ctx.res, { error: 'Screenshots missing', missing }, 409);
  const accepted = await acceptRun(ctx.projectDir, run, ctx.actor.id);
  if (accepted.status === 'conflict') throw new HttpError(409, 'A different manifest already uses this run ID');
  if (accepted.status === 'damaged') throw new HttpError(500, 'Stored manifest for this run ID is missing or altered');
  if (!('delivery' in accepted)) return;
  const receipt: RunReceipt = { runId: run.id, created: accepted.status === 'created' };
  if (accepted.delivery === 'pending' && await deliver(ctx, run, deps) === 'pending') receipt.boardPending = true;
  json(ctx.res, receipt);
}

export async function routeHistory(ctx: TeamContext, deps: HistoryDeps) {
  ctx.res.setHeader('Cache-Control', 'private, no-store');
  const method = ctx.req.method;
  const allow = (...methods: string[]) => {
    if (!methods.includes(method ?? '')) throw new HttpError(405, 'Method not allowed');
  };
  if (ctx.path === '/runs') {
    allow('GET', 'POST');
    return method === 'GET' ? readRuns(ctx) : ingest(ctx, deps);
  }
  const detail = /^\/runs\/([^/]+)$/.exec(ctx.path);
  if (detail) {
    allow('GET');
    return readRun(ctx, detail[1]);
  }
  if (ctx.path === '/baseline') {
    allow('GET', 'POST');
    return handleBaseline(ctx);
  }
  if (ctx.path === '/export') {
    allow('GET');
    teamUser(ctx);
    return handleExport(ctx, deps.readAsset);
  }
  throw new HttpError(404, 'Not found');
}

export async function handleHistory(ctx: TeamContext): Promise<void> {
  await routeHistory(ctx, defaults);
}
