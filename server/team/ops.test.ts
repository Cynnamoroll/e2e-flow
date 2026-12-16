import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { openIdentities } from './identity.ts';
import { acquireLease } from './lease.ts';
import { OpsError, backup, diskUsage, restore, scan, verify } from './ops-files.ts';

process.umask(0o077);
const here = import.meta.dirname;
const bases: string[] = [];
after(() => { for (const base of bases) rmSync(base, { recursive: true, force: true }); });

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// A database whose newest rows live only in its WAL file, as after an unclean server stop.
function walDatabase(path: string, sql: string) {
  const code = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(${JSON.stringify(path)});
    db.exec(${JSON.stringify(`PRAGMA journal_mode=WAL; ${sql}`)}); process.exit(0)`;
  assert.equal(spawnSync(process.execPath, ['-e', code]).status, 0);
}

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'e2e-flow-ops-test-'));
  bases.push(base);
  const root = join(base, 'team');
  mkdirSync(root, { mode: 0o700 });
  const db = openIdentities(root, true);
  const user = db.prepare('INSERT INTO users(handle,salt,digest,admin) VALUES(?,?,?,?)');
  user.run('ada', randomBytes(16), randomBytes(32), 1);
  user.run('lin', randomBytes(16), randomBytes(32), 0);
  const spki = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  db.exec("INSERT INTO projects(slug) VALUES('alpha'),('beta')");
  db.prepare('INSERT INTO memberships(project,handle,role) VALUES(?,?,?)').run('alpha', 'lin', 'reviewer');
  db.prepare('INSERT INTO runners(project,id,spki) VALUES(?,?,?)').run('alpha', 'ci', spki);
  db.close();
  const assets: Record<string, string[]> = {};
  for (const slug of ['alpha', 'beta']) {
    const dir = join(root, 'projects', slug);
    for (const sub of ['', 'assets', 'runs', 'bug-delivery']) mkdirSync(join(dir, sub), { mode: 0o700 });
    // Both projects deliberately share a run ID, an image and file names.
    const shared = Buffer.from('synthetic shared screen');
    const own = Buffer.from(`synthetic ${slug} screen`);
    const orphan = Buffer.from(`synthetic ${slug} unreferenced`);
    const blob = Buffer.from(`synthetic ${slug} board attachment`);
    assets[slug] = [shared, own, orphan, blob].map(digest);
    for (const bytes of [shared, own, orphan, blob]) writeFileSync(join(dir, 'assets', `${digest(bytes)}.png`), bytes);
    writeFileSync(join(dir, 'runs', 'run-1.json'), JSON.stringify({ id: 'run-1', project: slug, screenshot: digest(shared) }));
    walDatabase(join(dir, 'history.sqlite'),
      `CREATE TABLE runs(id TEXT, hash TEXT); INSERT INTO runs VALUES('run-1','${digest(own)}');`);
    const board = new DatabaseSync(join(dir, 'board.sqlite'));
    board.exec('CREATE TABLE evidence(hash BLOB)');
    board.prepare('INSERT INTO evidence VALUES(?)').run(Buffer.from(digest(blob), 'hex'));
    board.close();
  }
  return { base, root, assets };
}

function tree(root: string, skip = /^\.lease\.sqlite/) {
  const out: Record<string, string> = {};
  const visit = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (!prefix && skip.test(name)) continue;
      const path = join(dir, name);
      const key = prefix ? `${prefix}/${name}` : name;
      if (lstatSync(path).isDirectory()) {
        out[`${key}/`] = (lstatSync(path).mode & 0o777).toString(8);
        visit(path, key);
      } else {
        out[key] = digest(readFileSync(path));
      }
    }
  };
  visit(root, '');
  return out;
}

function cli(env: Record<string, string>, ...args: string[]) {
  const result = spawnSync(process.execPath, [join(here, 'ops.mjs'), ...args],
    { env: { NODE_ENV: 'test', PATH: process.env.PATH!, ...env }, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('backup, verify and restore preserve every file and sidecar except the lease', () => {
  const { base, root } = fixture();
  assert.ok(lstatSync(join(root, 'projects/alpha/history.sqlite-wal')).size > 0, 'fixture keeps rows in the WAL');
  acquireLease(root)(); // leave a lease file behind, as a stopped server would
  const before = tree(root);
  const dest = join(base, 'backup');
  const made = cli({ E2E_FLOW_TEAM_DIR: root }, 'backup', dest);
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(JSON.parse(made.stdout).projects, ['alpha', 'beta']);
  assert.deepEqual(tree(root), before, 'backup leaves the workspace untouched');
  assert.deepEqual(readdirSync(dest).sort(), ['SHA256SUMS', 'data', 'manifest.json']);
  assert.ok(!readdirSync(join(dest, 'data')).some(name => name.startsWith('.lease')));
  const manifest = JSON.parse(readFileSync(join(dest, 'manifest.json'), 'utf8'));
  assert.ok(manifest.files.some((file: { path: string }) => file.path === 'projects/beta/history.sqlite-wal'));
  assert.equal(cli({}, 'verify', dest).status, 0);
  const backed = tree(dest);

  const target = join(base, 'restored');
  const restored = cli({ E2E_FLOW_TEAM_DIR: root }, 'restore', dest, target);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(tree(target), before);
  assert.deepEqual(tree(dest), backed, 'restore leaves the backup untouched');
  assert.equal(lstatSync(target).mode & 0o777, 0o700);
  assert.equal(lstatSync(join(target, 'workspace.sqlite')).mode & 0o777, 0o600);
  const identities = openIdentities(target);
  assert.deepEqual(identities.prepare('SELECT project,handle,role FROM memberships').all().map(row => ({ ...row })),
    [{ project: 'alpha', handle: 'lin', role: 'reviewer' }]);
  assert.equal(identities.prepare('SELECT COUNT(*) AS n FROM runners WHERE project=?').get('alpha')?.n, 1);
  identities.close();
  const history = new DatabaseSync(join(target, 'projects/alpha/history.sqlite'));
  assert.equal(history.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n, 1, 'rows from the WAL survive');
  history.close();
});

test('a running server blocks backup and restore checks only touch new roots', async () => {
  const { base, root } = fixture();
  const holder = spawn(process.execPath, ['--input-type=module', '-e',
    `import { acquireLease } from ${JSON.stringify(join(here, 'lease.ts'))}
     acquireLease(${JSON.stringify(root)}, 'server'); console.log('ready'); process.stdin.resume()`],
  { stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    await new Promise<void>((resolve, reject) => {
      holder.stdout!.once('data', () => resolve());
      holder.once('exit', () => reject(new Error('lease holder exited')));
    });
    const denied = cli({ E2E_FLOW_TEAM_DIR: root }, 'backup', join(base, 'busy'));
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /Workspace in use or unavailable/);
    assert.equal(lstatSync(join(base, 'busy'), { throwIfNoEntry: false }), undefined);
    const usage = cli({ E2E_FLOW_TEAM_DIR: root }, 'disk');
    assert.equal(usage.status, 0, 'disk preview coexists with a running server');
  } finally {
    const exited = new Promise(resolve => holder.once('exit', resolve));
    holder.kill();
    await exited;
  }
  const dest = join(base, 'backup');
  backup(root, dest);
  assert.throws(() => backup(root, dest), /already exists/);
  assert.throws(() => backup(root, join(root, 'projects', 'nested')), /outside the workspace/);
  assert.throws(() => backup(join(base, 'team'), base), /already exists/);
  assert.throws(() => restore(dest, root), /already exists/);
  assert.throws(() => restore(dest, join(dest, 'data', 'x')), /outside the backup/);
  assert.throws(() => restore(dest, join(root, 'copy'), root), /outside the current workspace/);
  assert.throws(() => restore(dest, 'relative/path'), /absolute/);
  assert.throws(() => backup(root, join(base, 'missing', 'dest')), /parent must be an existing directory/);
});

test('links, special files, loose permissions and foreign paths are refused', () => {
  for (const [label, damage] of [
    ['symbolic link', (root: string) => symlinkSync('/etc/hostname', join(root, 'projects/alpha/runs/link.json'))],
    ['hard-linked', (root: string) => linkSync(join(root, 'projects/alpha/runs/run-1.json'), join(root, 'projects/alpha/twin.json'))],
    ['special file', (root: string) => spawnSync('mkfifo', [join(root, 'projects/beta/pipe')])],
  ] as const) {
    const { base, root } = fixture();
    damage(root);
    const dest = join(base, 'backup');
    assert.throws(() => backup(root, dest), (error: Error) => error instanceof OpsError && error.message.includes(label));
    assert.equal(lstatSync(dest, { throwIfNoEntry: false }), undefined, `${label}: no partial backup remains`);
  }
  const { base, root } = fixture();
  chmodSync(root, 0o755);
  assert.throws(() => backup(root, join(base, 'backup')), /owner-only/);
});

test('damaged, incomplete or extended backups are rejected before any restore', () => {
  const cases: [string, (dest: string) => void, RegExp][] = [
    ['tampered', dest => writeFileSync(join(dest, 'data/projects/alpha/runs/run-1.json'), '{"id":"run-2"}'), /Checksum mismatch|do not match/],
    ['same-size tamper', dest => {
      const path = join(dest, 'data/projects/beta/runs/run-1.json');
      writeFileSync(path, readFileSync(path, 'utf8').replace('run-1', 'run-9'));
    }, /Checksum mismatch: projects\/beta\/runs\/run-1.json/],
    ['missing file', dest => rmSync(join(dest, 'data/projects/beta/history.sqlite-wal')), /do not match/],
    ['extra file', dest => writeFileSync(join(dest, 'data/projects/beta/extra'), 'x'), /do not match/],
    ['incomplete', dest => rmSync(join(dest, 'manifest.json')), /incomplete/],
    ['lease in backup', dest => writeFileSync(join(dest, 'data/.lease.sqlite'), ''), /do not match/],
    ['unsafe manifest path', dest => {
      const path = join(dest, 'manifest.json');
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      manifest.directories.push('../escape');
      writeFileSync(path, JSON.stringify(manifest));
    }, /unsafe path/],
    ['sums edited', dest => writeFileSync(join(dest, 'SHA256SUMS'), ''), /SHA256SUMS/],
    ['missing project', dest => {
      rmSync(join(dest, 'data/projects/beta'), { recursive: true });
      const path = join(dest, 'manifest.json');
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      manifest.directories = manifest.directories.filter((dir: string) => !dir.startsWith('projects/beta'));
      manifest.files = manifest.files.filter((file: { path: string }) => !file.path.startsWith('projects/beta/'));
      writeFileSync(path, JSON.stringify(manifest));
      const sums = manifest.files.map((file: { sha256: string; path: string }) => `${file.sha256}  data/${file.path}\n`).join('');
      writeFileSync(join(dest, 'SHA256SUMS'), sums);
      manifest.sha256sums = digest(Buffer.from(sums));
      writeFileSync(path, JSON.stringify(manifest));
    }, /missing project directories beta/],
  ];
  for (const [label, damage, expected] of cases) {
    const { base, root } = fixture();
    const dest = join(base, 'backup');
    backup(root, dest);
    damage(dest);
    assert.throws(() => verify(dest), expected, label);
    const target = join(base, 'restored');
    const result = cli({}, 'restore', dest, target);
    assert.equal(result.status, 1, label);
    assert.match(result.stderr, /No existing data was replaced/);
    assert.equal(lstatSync(target, { throwIfNoEntry: false }), undefined, `${label}: no target created`);
  }
});

test('disk preview is read-only, project-scoped and never recommends deletion', () => {
  const { root, assets } = fixture();
  writeFileSync(join(root, 'projects/alpha/assets/not-a-digest.png'), 'synthetic');
  writeFileSync(join(root, 'projects/beta/assets', `${assets.beta[2]}.png`), 'altered bytes');
  acquireLease(root)();
  const before = tree(root, /^$/);
  const result = cli({ E2E_FLOW_TEAM_DIR: root }, 'disk');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(tree(root, /^$/), before, 'preview leaves every file untouched');
  const report = JSON.parse(result.stdout);
  assert.equal(report.dryRun, true);
  assert.equal(report.deleted, 0);
  const [alpha, beta] = report.projects;
  assert.deepEqual([alpha.slug, beta.slug], ['alpha', 'beta']);
  // Hex in runs/ and history.sqlite-wal, and a raw digest in board.sqlite, all count as references.
  assert.equal(alpha.assets.referenced.count, 3);
  assert.equal(alpha.assets.noReferenceFound.count, 1);
  assert.equal(alpha.assets.unrecognizedNames.count, 1);
  assert.deepEqual(beta.assets.digestMismatches, [`assets/${assets.beta[2]}.png`]);
  assert.ok(alpha.categories.history.count >= 2, 'database sidecars are counted with history');
  assert.ok(report.sqliteSidecars.bytes > 0);
  assert.equal(typeof report.leaseBytes, 'number', 'the lease is reported apart from workspace data');
  assert.match(report.note, /nothing was deleted/);
  assert.doesNotMatch(result.stdout, /recommend(ed)? (deleting|removal)|safe to (delete|remove)|prune now/i);
});
