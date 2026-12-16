import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { handleAssets, readTeamAsset } from './assets.ts';
import type { TeamContext } from './context.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const hash = digest(png);
const viewer: TeamContext['actor'] = { type: 'user', handle: 'reader', role: 'viewer' };
const runner: TeamContext['actor'] = { type: 'runner', id: 'ci' };
const asset = `/asset?hash=${hash}`;
const batch = (...hashes: string[]) => Buffer.from(JSON.stringify({ hashes }));

async function fixture(t: TestContext, project = 'alpha') {
  const dir = await mkdtemp(join(tmpdir(), 'team-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function request(url: string, body?: Buffer, actor = body ? runner : viewer, method = body ? 'POST' : 'GET') {
    const { pathname, searchParams } = new URL(url, 'https://team.test');
    const headers = new Map<string, string>();
    let response: string | Buffer | undefined;
    const res = {
      setHeader(k: string, v: string) { headers.set(k, v); },
      writeHead(status: number, values: Record<string, string>) {
        assert.equal(status, 200);
        for (const [k, v] of Object.entries(values)) headers.set(k, v);
      },
      end(data: string | Buffer) { response = data; },
    };
    await handleAssets({
      req: { method } as TeamContext['req'], res: res as unknown as TeamContext['res'],
      actor, body, project, projectDir: dir, query: searchParams, path: pathname, members: ['reader'],
    });
    assert.equal(headers.get('Cache-Control'), 'private, no-store');
    assert.ok(response);
    if (typeof response === 'string') {
      assert.equal(headers.get('Content-Type'), 'application/json');
      return JSON.parse(response);
    }
    assert.equal(headers.get('Content-Type'), 'image/png');
    return response;
  }
  return { dir, request };
}

test('a runner delivers one screenshot; the same hash stays missing in another project', async t => {
  const a = await fixture(t);
  const b = await fixture(t, 'beta');
  assert.deepEqual(await a.request('/assets/missing', batch(hash)), { missing: [hash] });
  assert.deepEqual(await a.request(asset, png), { hash, created: true });
  assert.deepEqual(await a.request('/assets/missing', batch(hash)), { missing: [] });
  assert.deepEqual(await a.request(asset), png);
  assert.deepEqual(await readTeamAsset(a.dir, hash), png);
  assert.deepEqual(await b.request('/assets/missing', batch(hash)), { missing: [hash] });
  assert.equal(await readTeamAsset(b.dir, hash), null);
  await assert.rejects(b.request(asset), { status: 404 });
});
