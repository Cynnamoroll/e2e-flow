import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import dispatch from '../../pages/api/p/[project]/[...path].ts';
import session from '../../pages/api/session.ts';
import { isTeamMode } from './context.ts';
import { teamGateway } from './gate.ts';
import { workspace } from './identity.ts';
import { acquireLease } from './lease.ts';

const origin = 'https://workspace.test';
const password = randomBytes(24).toString('hex');
const adminPath = fileURLToPath(new URL('admin.mjs', import.meta.url));
const sessionPath = '/api/session';
const api = '/api/p/alpha';
const other = '/api/p/bravo';

async function fixture(t: TestContext, trusted = true) {
  const root = mkdtempSync(join(tmpdir(), 'team-gateway-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function admin(args: string, input = '', expected = 0) {
    const result = spawnSync(process.execPath, [adminPath, ...args.split(' ')], {
      input, encoding: 'utf8', env: { E2E_FLOW_TEAM_DIR: root, NODE_ENV: 'test' },
    });
    assert.equal(result.status, expected, args);
    if (input) assert.ok(!`${result.stdout}${result.stderr}`.includes(input));
    return result.stdout;
  }
  admin('init owner', password);
  admin('project alpha');
  admin('project bravo');
  const release = acquireLease(root, 'server');
  const accounts = workspace(root);
  t.after(() => { accounts.close(); release(); });
  async function routes(req: IncomingMessage, res: ServerResponse) {
    if (req.url?.startsWith(sessionPath)) return session(req, res);
    if (req.url?.startsWith('/api/')) return dispatch(req, res);
    res.end(isTeamMode() ? 'team' : 'static');
  }
  // Keep this transport on loopback. The gateway sees the production HTTPS origin and raw Host.
  const server = createServer(trusted ? teamGateway(origin, accounts, routes) : routes);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const { port } = address;
  async function send(path: string, headers: Record<string, string> = {}, body?: Buffer | string) {
    const req = request({ hostname: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST',
      headers: { host: 'workspace.test', ...headers }, signal: AbortSignal.timeout(5000) });
    const received = once(req, 'response');
    req.end(body);
    const [res] = await received as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const part of res) chunks.push(part);
    const bytes = Buffer.concat(chunks);
    if (path.startsWith('/api/')) assert.match(res.headers['cache-control'] ?? '', /no-store/);
    return { status: res.statusCode, headers: res.headers, bytes, json: () => JSON.parse(bytes.toString()) };
  }
  const post = (path: string, value: unknown, headers: Record<string, string> = {}) =>
    send(path, { origin, 'content-type': 'application/json', ...headers }, JSON.stringify(value));
  async function login(handle: string) {
    const response = await post(sessionPath, { action: 'login', handle, password });
    assert.equal(response.status, 200);
    const cookie = response.headers['set-cookie']?.[0] ?? '';
    assert.ok(/^__Host-e2e-flow=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800$/.test(cookie));
    return { cookie: cookie.split(';')[0] };
  }
  return { root, admin, send, post, login };
}

test('Pages API wrappers deny GET and POST without the team launcher', async t => {
  const { send, post } = await fixture(t, false);
  for (const path of [sessionPath, `${api}/runs`, `${api}/board`]) {
    assert.equal((await send(path)).status, 404);
    assert.equal((await post(path, {})).status, 404);
  }
});

test('gateway guards raw targets, host, channel, project pages and RSC before routing', async t => {
  const { root, admin, send, post, login } = await fixture(t);
  assert.throws(() => acquireLease(root));
  assert.throws(() => acquireLease(root, 'server'));
  assert.equal((await send('/')).bytes.toString(), 'team');
  assert.equal((await send('/icon.svg?brand')).bytes.toString(), 'static');
  assert.equal((await send('/_next/static/chunks/app/p/%5Bproject%5D/page-f00.js')).bytes.toString(), 'static');
  for (const path of ['/api/runs', '/api/export', '/api/p/%61lpha/runs', '/p/alpha/../bravo', '/p/alpha/']) {
    assert.equal((await send(path)).status, 404);
  }
  for (const header of ['host', 'forwarded', 'x-forwarded-host', 'x-real-ip', 'x-middleware-rewrite', 'next-action']) {
    assert.equal((await send('/', { [header]: 'other.test' })).status, 403);
  }
  assert.equal((await post('/', {})).status, 403);
  const redirect = await send('/p/alpha');
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.location, '/?project=alpha');
  const owner = await login('owner');
  assert.equal((await send('/p/alpha?_rsc=one', { ...owner, rsc: '1' })).status, 403);
  assert.equal((await send(`${api}/runs`, owner)).status, 403);
  admin('grant alpha owner viewer');
  assert.equal((await send('/p/alpha?_rsc=two', { ...owner, rsc: '1' })).status, 200);
  assert.equal((await send('/p/bravo', owner)).status, 403);
  assert.equal((await send(`${api}/runs`, { ...owner, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await send(`${api}/runs`, { ...owner, origin: 'https://other.test' })).status, 403);
});

test('sign-in validates origin, password and shape; sessions revoke, rotate and expire', async t => {
  const { admin, send, post, login } = await fixture(t);
  admin('user member', password);
  const valid = { action: 'login', handle: 'member', password };
  assert.deepEqual((await send(sessionPath)).json(), { session: null });
  assert.equal((await send(sessionPath, { 'content-type': 'application/json' }, JSON.stringify(valid))).status, 403);
  assert.equal((await post(sessionPath, valid, { origin: 'https://other.test' })).status, 403);
  assert.equal((await post(sessionPath, valid, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(sessionPath, { ...valid, admin: true })).status, 400);
  assert.equal((await post(sessionPath, { ...valid, password: `${password}a` })).status, 401);
  assert.equal((await post(sessionPath, { ...valid, password: 'x'.repeat(4097) })).status, 413);
  const member = await login('member');
  const duplicate = { cookie: `${member.cookie}; ${member.cookie}` };
  assert.deepEqual((await send(sessionPath, duplicate)).json(), { session: null });
  assert.equal((await post(sessionPath, { action: 'logout' }, { ...member, origin: 'null' })).status, 403);
  assert.equal((await send(sessionPath, member)).json().session.handle, 'member');
  assert.equal((await post(sessionPath, valid, member)).status, 200);
  assert.deepEqual((await send(sessionPath, member)).json(), { session: null });
  const logout = await login('member');
  assert.match((await post(sessionPath, { action: 'logout' }, logout)).headers['set-cookie']?.[0] ?? '', /Max-Age=0/);
  assert.deepEqual((await send(sessionPath, logout)).json(), { session: null });
  const reset = await login('member');
  admin('user member', password);
  assert.deepEqual((await send(sessionPath, reset)).json(), { session: null });
  const disabled = await login('member');
  admin('disable member');
  assert.deepEqual((await send(sessionPath, disabled)).json(), { session: null });
  assert.equal((await post(sessionPath, valid)).status, 401);
  const owner = await login('owner');
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 28_800_001);
  assert.deepEqual((await send(sessionPath, owner)).json(), { session: null });
});

test('role changes and revocation apply across data routes without reading an unauthorized project', async t => {
  const { root, send, post, admin, login } = await fixture(t);
  admin('user member', password);
  admin('grant alpha member viewer');
  const member = await login('member');
  assert.deepEqual((await send(sessionPath, member)).json().session.projects, [{ slug: 'alpha', role: 'viewer' }]);
  for (const suffix of ['/runs', '/runs/same', `/asset?hash=${'0'.repeat(64)}`, '/board', '/baseline', '/export']) {
    assert.equal((await send(api + suffix)).status, 401);
    assert.equal((await send(other + suffix, { ...member, 'x-user': 'owner' })).status, 403);
  }
  const card = { title: 'Private', kind: 'Task', status: 'To do', assignee: 'member' };
  const change = { runId: 'same', expectedVersion: 0 };
  assert.equal((await post(`${api}/board`, card, member)).status, 403);
  admin('grant alpha member contributor');
  assert.equal((await post(`${api}/board`, card, member)).status, 200);
  assert.equal((await post(`${api}/baseline`, change, member)).status, 403);
  assert.equal((await post(`${other}/board`, card, member)).status, 403);
  assert.deepEqual(readdirSync(join(root, 'projects/bravo')), []);
  admin('grant bravo member viewer');
  const [alpha, bravo] = await Promise.all([send(`${api}/board`, member), send(`${other}/board`, member)]);
  assert.equal(alpha.json().cards[0].title, card.title);
  assert.deepEqual(bravo.json().cards, []);
  admin('revoke alpha member');
  assert.equal((await send(`${api}/board`, member)).status, 403);
  assert.equal((await send(`${other}/board`, member)).status, 200);
});

test('project Ed25519 checks bind bytes, origin, path, query and expiry and separate runner from reviewer', async t => {
  const { send, post, admin, login } = await fixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  admin('runner alpha ci', spki);
  admin('runner bravo ci', spki, 1);
  admin('grant alpha owner reviewer');
  const owner = await login('owner');
  const bytes = Buffer.from(JSON.stringify({ hashes: [] }));
  const path = `${api}/assets/missing`;
  const now = Math.floor(Date.now() / 1000);
  const digest = (body: Buffer) => createHash('sha256').update(body).digest('hex');
  function signed(target: string, body: Buffer, host = origin, expiry = now + 60) {
    const message = JSON.stringify(['e2e-flow-upload-v1', spki, host, 'POST', target, digest(body), expiry]);
    const signature = sign(null, Buffer.from(message), privateKey).toString('base64url');
    return { 'content-type': 'application/octet-stream', authorization: `Flow-v1 ${expiry}.${signature}` };
  }
  const headers = signed(path, bytes);
  assert.deepEqual((await send(path, headers, bytes)).json(), { missing: [] });
  assert.equal((await send(path, { ...headers, ...owner }, bytes)).status, 401);
  assert.equal((await send(path, { ...headers, authorization: 'Bearer fake' }, bytes)).status, 401);
  assert.equal((await send(path, headers, `${bytes} `)).status, 401);
  assert.equal((await send(path, signed(path, bytes, 'https://other.test'), bytes)).status, 401);
  assert.equal((await send(path, signed(path, bytes, origin, now), bytes)).status, 401);
  assert.equal((await send(path, signed(path, bytes, origin, now + 120), bytes)).status, 401);
  assert.equal((await send(`${other}/assets/missing`, headers, bytes)).status, 401);
  assert.equal((await send(`${other}/assets/missing`, signed(`${other}/assets/missing`, bytes), bytes)).status, 401);
  assert.equal((await send(`${api}/runs`, headers)).status, 403);
  assert.equal((await send(`${api}/board`, headers, bytes)).status, 403);
  assert.equal((await post(`${api}/runs`, {}, owner)).status, 401);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const asset = `${api}/asset?hash=${digest(png)}`;
  assert.equal((await send(`${api}/asset?hash=${'a'.repeat(64)}`, signed(asset, png), png)).status, 401);
  assert.equal((await send(asset, signed(asset, png), png)).status, 200);
  assert.deepEqual((await send(asset, owner)).bytes, png);
  const runPath = `${api}/runs`;
  for (const project of ['bravo', 'alpha']) {
    const manifest = Buffer.from(JSON.stringify({ version: 1, project, id: 'same', flows: [],
      browser: 'chromium', viewport: { width: 900, height: 600 },
      startedAt: '2026-01-01T00:00:00Z', durationMs: 1, status: 'passed' }));
    assert.equal((await send(runPath, signed(runPath, manifest), manifest)).status, project === 'alpha' ? 200 : 403);
  }
  assert.equal((await post(`${api}/baseline`, { runId: 'same', expectedVersion: 0 }, owner)).status, 200);
  admin('revoke-runner alpha ci');
  assert.equal((await send(path, headers, bytes)).status, 401);
  admin('runner bravo second', spki, 1);
});
