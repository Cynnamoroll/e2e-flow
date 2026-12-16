import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { Run } from '../../shared/schema.ts'
import { deliver, getCard, withBoard } from './board-store.ts'
import { acceptRun, readTeamRun } from './history-store.ts'
import { cookieName, openIdentities, setPassword, UpgradeRequired, workspace } from './identity.ts'
import { acquireLease } from './lease.ts'
import { backup, diskUsage, restore, verify } from './ops-files.ts'

test('v1 workspaces require explicit offline upgrade; both backup formats preserve access, issues and history', async t => {
  const root = mkdtempSync(join(tmpdir(), 'team-upgrade-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'original')
  const password = randomBytes(24).toString('hex')
  mkdirSync(dir, { mode: 0o700 })
  const project = (target: string) => join(target, 'projects', 'alpha')
  const db = openIdentities(dir, true)
  db.exec(`DROP TRIGGER membership_created; DROP TRIGGER membership_regranted; DROP TABLE membership_grants;
    PRAGMA user_version=1; INSERT INTO projects VALUES ('alpha')`)
  await setPassword(db, 'member', password)
  db.prepare('INSERT INTO memberships VALUES (?,?,?)').run('alpha', 'member', 'reviewer')
  db.close()
  mkdirSync(project(dir), { mode: 0o700 })
  const run: Run = {
    id: 'failed', version: 1, project: 'alpha', status: 'failed', flows: [],
    durationMs: 100, startedAt: '2026-01-01T00:00:00Z',
  }
  await acceptRun(project(dir), run, 'ci')
  deliver(project(dir), run)
  const issue = withBoard(project(dir), board => String(board.prepare('SELECT id FROM cards').get()!.id))
  function admin(target: string, args: string, status = 0, input = '') {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'admin.mjs'), ...args.split(' ')], {
      env: { E2E_FLOW_TEAM_DIR: target, TMPDIR: tmpdir(), NODE_ENV: 'test',
        NODE_OPTIONS: '--max-old-space-size=1536' }, encoding: 'utf8', input,
    })
    assert.equal(result.status, status, `${args}: ${result.stderr}`)
    return result.stdout
  }
  const bytes = (target: string) => readFileSync(join(target, 'workspace.sqlite'))
  const before = bytes(dir)
  const originalList = admin(dir, 'list')
  assert.throws(() => workspace(dir), UpgradeRequired)
  admin(dir, 'grant alpha member viewer', 1)
  const oldBackup = join(root, 'backup-v1')
  const restored = join(root, 'legacy-copy')
  diskUsage(dir)
  backup(dir, oldBackup)
  assert.equal(verify(oldBackup).manifest.sqlite.find(item => item.path === 'workspace.sqlite')?.userVersion, 1)
  restore(oldBackup, restored, dir)
  assert.deepEqual(bytes(restored), before)
  assert.deepEqual(bytes(dir), before)
  const release = acquireLease(restored, 'server')
  try { admin(restored, 'upgrade', 1) } finally { release() }
  assert.deepEqual(bytes(restored), before)
  admin(restored, 'upgrade')
  assert.equal(admin(restored, 'list'), originalList)
  const upgraded = bytes(restored)
  admin(restored, 'upgrade')
  assert.deepEqual(bytes(restored), upgraded)
  const newBackup = join(root, 'backup-v2')
  const live = join(root, 'upgraded-copy')
  backup(restored, newBackup)
  assert.equal(verify(newBackup).manifest.sqlite.find(item => item.path === 'workspace.sqlite')?.userVersion, 2)
  restore(newBackup, live, restored)
  assert.deepEqual(bytes(live), upgraded)
  assert.deepEqual(await readTeamRun(project(live), run.id), run)
  assert.equal(withBoard(project(live), board => getCard(board, issue))?.issue?.occurrences[0].run, run.id)
  const accounts = workspace(live)
  try {
    const login = async () => `${cookieName}=${await accounts.login('member', password, '127.0.0.1')}`
    const cookie = await login()
    assert.deepEqual(accounts.session(cookie)?.projects, [{ slug: 'alpha', role: 'reviewer' }])
    const old = accounts.sessionRef(cookie, 'alpha')!
    assert.equal(accounts.activeRole(old, 'member', 'alpha'), 'reviewer')
    admin(live, 'revoke alpha member')
    admin(live, 'grant alpha member reviewer')
    assert.equal(accounts.activeRole(old, 'member', 'alpha'), undefined)
    const next = accounts.sessionRef(cookie, 'alpha')!
    assert.equal(accounts.activeRole(next, 'member', 'alpha'), 'reviewer')
    admin(live, 'disable member')
    admin(live, 'user member', 0, password)
    admin(live, 'grant alpha member reviewer')
    assert.equal(accounts.activeRole(next, 'member', 'alpha'), undefined)
    assert.equal(accounts.session(cookie), null)
    assert.equal(accounts.session(await login())?.projects[0].role, 'reviewer')
  } finally {
    accounts.close()
  }

  // A failed second DDL statement must not leave a partial migration.
  const conflict = new DatabaseSync(join(dir, 'workspace.sqlite'))
  conflict.exec('CREATE TRIGGER membership_created AFTER INSERT ON memberships BEGIN SELECT 1; END')
  conflict.close()
  admin(dir, 'upgrade', 1)
  const unchanged = openIdentities(dir, false, 'list')
  try {
    assert.equal(unchanged.prepare('PRAGMA user_version').get()?.user_version, 1)
    assert.equal(unchanged.prepare("SELECT 1 FROM sqlite_schema WHERE name='membership_grants'").get(), undefined)
  } finally {
    unchanged.close()
  }
})
