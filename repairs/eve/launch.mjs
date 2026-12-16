import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { Client } from 'eve/client';
import { jobs, ledger } from './jobs.mjs';
import { policy, token } from './protocol.mjs';
import { service } from './service.mjs';

process.umask(0o077);
const [action, mode] = process.argv.slice(2);
if (!['build', 'start'].includes(action) || !['fixture', 'gateway'].includes(mode)) throw new Error('Invalid command');
const home = process.env.FLOW_EVE_HOME;
const root = import.meta.dirname;
if (!home || !isAbsolute(home) || home !== realpathSync(home) || statSync(home).uid !== process.getuid() ||
    statSync(home).mode & 0o077 || home.startsWith(dirname(dirname(root)) + sep)) {
  throw new Error('Set FLOW_EVE_HOME to a dedicated private directory outside the workspace');
}
const cwd = join(home, mode);
mkdirSync(cwd, { recursive: true });
const env = {
  PATH: dirname(process.execPath) + ':/usr/bin', HOME: home, TMPDIR: cwd,
  EVE_TELEMETRY_DISABLED: '1', WORKFLOW_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1',
  DOCKER_HOST: `unix://${cwd}/disabled.sock`,
  NODE_OPTIONS: `--max-old-space-size=1536 --require ${JSON.stringify(join(root, 'private.cjs'))}`,
};
const cli = join(root, 'node_modules/eve/bin/eve.js');
const loopback = '127.0.0.1';
const fixture = mode === 'fixture';

if (action === 'build') {
  mkdirSync(join(cwd, 'agent/channels'), { recursive: true });
  for (const file of ['package.json', 'agent/channels/eve.ts', 'agent/instructions.md', 'agent/transport.mjs']) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  copyFileSync(join(root, mode + '.ts'), join(cwd, 'agent/agent.ts'));
  const modules = join(cwd, 'node_modules');
  if (!existsSync(modules)) symlinkSync(join(root, 'node_modules'), modules);
  if (realpathSync(modules) !== realpathSync(join(root, 'node_modules'))) throw new Error('Dependency path changed');
  const child = spawn(process.execPath, [cli, 'build'], { cwd, env, stdio: 'inherit' });
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 1;
} else {
  await start();
}

async function start() {
  const { FLOW_EVE_PORT, FLOW_EVE_TOKEN, FLOW_EVE_FIXTURE, FLOW_EVE_MODEL, AI_GATEWAY_API_KEY } = process.env;
  const port = Number(FLOW_EVE_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !token.safeParse(FLOW_EVE_TOKEN).success) {
    throw new Error('Set FLOW_EVE_PORT and FLOW_EVE_TOKEN');
  }
  if (fixture) {
    if (AI_GATEWAY_API_KEY || !['clean', 'drift'].includes(FLOW_EVE_FIXTURE)) {
      throw new Error('Specify clean or drift and remove the Gateway credential');
    }
    env.FLOW_EVE_FIXTURE = FLOW_EVE_FIXTURE;
  } else {
    if (process.env.FLOW_EVE_LIVE !== 'enabled' || FLOW_EVE_FIXTURE || !AI_GATEWAY_API_KEY?.trim() ||
        AI_GATEWAY_API_KEY === FLOW_EVE_TOKEN || !FLOW_EVE_MODEL || FLOW_EVE_MODEL.startsWith('fixture/')) {
      throw new Error('Gateway not enabled or credentials/model unavailable');
    }
    Object.assign(env, { EVE_GATEWAY_ENABLED: 'yes', EVE_PRIVATE_GATEWAY_KEY: AI_GATEWAY_API_KEY, FLOW_EVE_MODEL });
  }
  const limits = policy.parse({
    model: fixture ? 'fixture/receipt-v1' : FLOW_EVE_MODEL,
    inputTokens: Number(process.env.FLOW_EVE_INPUT_TOKENS ?? 8192),
    outputTokens: Number(process.env.FLOW_EVE_OUTPUT_TOKENS ?? 1024),
    seconds: Number(process.env.FLOW_EVE_SECONDS ?? 120),
    jobsPerDay: Number(process.env.FLOW_EVE_JOBS_PER_DAY ?? 4),
  });
  const socket = createServer().listen(0, loopback);
  await once(socket, 'listening');
  const internal = String(socket.address().port);
  socket.close();
  env.WORKFLOW_LOCAL_BASE_URL = `http://${loopback}:${internal}`;
  env.EVE_INTERNAL_AUTH = randomBytes(32).toString('hex');
  env.EVE_LEDGER = join(cwd, 'jobs.sqlite');
  const client = new Client({
    baseUrl: env.WORKFLOW_LOCAL_BASE_URL, auth: { basic: { username: 'repair', password: env.EVE_INTERNAL_AUTH } },
  });
  const db = ledger(env.EVE_LEDGER);
  const server = service(FLOW_EVE_TOKEN, jobs(db, client, limits));
  const child = spawn(process.execPath, [cli, 'start', '--host', loopback, '--port', internal, '--no-schedules'],
    { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  let stopping = false;
  function stop() {
    stopping = true;
    server.close();
    child.kill();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.on('error', () => { process.exitCode = 1; stop(); });
  const timer = setTimeout(() => { process.exitCode = 1; stop(); }, 20_000);
  let ready = false;
  child.stdout.on('data', chunk => {
    if (ready || stopping || !chunk.toString().includes('[START] server listening')) return;
    ready = true;
    clearTimeout(timer);
    server.listen(port, loopback, () => console.log(`Eve ${mode} listening on http://${loopback}:${port}`));
  });
  await once(child, 'exit');
  clearTimeout(timer);
  server.close();
  if (!stopping) throw new Error('Eve did not stay running. Check the build and private home.');
}
