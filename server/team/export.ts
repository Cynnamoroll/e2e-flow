import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { Zip, ZipPassThrough } from 'fflate';
import { screenshots } from '../history.ts';
import type { TeamContext } from './context.ts';
import { allRunIds, baselineEvents, baselines, manifestBytes, readTeamRun, revision, withHistory } from './history-store.ts';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// Same runs/ and assets/ layout as the local export, with per-scope baselines and their audit trail added.
export async function handleExport(ctx: TeamContext, readAsset: (projectDir: string, hash: string) => Promise<Buffer | null>) {
  const snapshot = withHistory(ctx.projectDir, db => ({
    revision: revision(db), ids: allRunIds(db), baselines: baselines(db),
    events: baselineEvents(db, Number.MAX_SAFE_INTEGER),
  }));
  const { res } = ctx;
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="e2e-flow-${ctx.project}.zip"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const zip = new Zip((error, bytes, final) => {
    if (error) return res.destroy(error);
    if (final) res.end(bytes);
    else res.write(bytes);
  });
  async function add(name: string, bytes: Buffer) {
    if (res.destroyed) throw new Error('Export aborted');
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(bytes, true);
    if (res.writableNeedDrain) await once(res, 'drain');
  }
  const assets = new Set<string>();
  for (const id of snapshot.ids) {
    const run = await readTeamRun(ctx.projectDir, id);
    if (!run) throw new Error('Run disappeared during export');
    for (const hash of screenshots([run])) assets.add(hash);
    await add(`runs/${id}.json`, manifestBytes(run));
  }
  for (const hash of assets) {
    const bytes = await readAsset(ctx.projectDir, hash);
    // A truncated ZIP is safer than one that silently omits evidence.
    if (!bytes || digest(bytes) !== hash) throw new Error('Screenshot missing from export');
    await add(`assets/${hash}.png`, bytes);
  }
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2));
  await add('team/baselines.json', encode(snapshot.baselines));
  await add('team/baseline-history.json', encode(snapshot.events));
  await add('team/export.json', encode({
    format: 'e2e-flow-team-export', version: 1, project: ctx.project, revision: snapshot.revision,
    runs: snapshot.ids.length, assets: assets.size, exportedAt: new Date().toISOString(),
  }));
  zip.end();
}
