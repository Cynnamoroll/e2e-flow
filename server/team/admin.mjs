import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { roles } from '../../shared/team.ts'
import { identifier, openIdentities, setPassword, UpgradeRequired, validPassword, validateKey } from './identity.ts'
import { acquireLease } from './lease.ts'

const usage = `Usage: node server/team/admin.mjs COMMAND
  init HANDLE                 create workspace and first user; password on stdin
  upgrade                     upgrade stopped workspace after verifying an offline backup
  user HANDLE                 add, re-enable or reset user; password on stdin
  disable HANDLE              disable user and remove memberships
  project SLUG                create a project
  grant SLUG HANDLE ROLE      viewer | contributor | reviewer
  revoke SLUG HANDLE          remove membership
  runner SLUG ID              register a new public Ed25519 SPKI (base64) on stdin
  revoke-runner SLUG ID       retire key permanently
  list                        list users, projects, roles and runner IDs`

async function input() {
  if (process.stdin.isTTY) throw new Error('Pipe input to stdin')
  let data = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    data += chunk
    if (data.length > 1024) throw new Error('Input too long')
  }
  return data.replace(/\r?\n$/, '')
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  const length = { init: 1, upgrade: 0, user: 1, disable: 1, project: 1, grant: 3, revoke: 2, runner: 2, 'revoke-runner': 2, list: 0 }
  if (!Object.hasOwn(length, command) || args.length !== length[command] || !args.every(a => identifier.test(a))) {
    console.error(usage)
    process.exitCode = 1
    return
  }
  const root = process.env.E2E_FLOW_TEAM_DIR
  if (!root || !isAbsolute(root) || process.env.VERCEL) throw new Error('Invalid workspace')
  const [name, id, role] = args
  const create = command === 'init'
  const password = create || command === 'user' ? await input() : undefined
  if (password !== undefined && !validPassword(password)) {
    console.error('Pipe a single password of 12 to 256 characters on stdin.')
    process.exitCode = 1
    return
  }
  const spki = command === 'runner' ? await input() : undefined
  if (spki !== undefined) validateKey(spki)
  if (create) {
    if (!existsSync(root)) mkdirSync(root, { mode: 0o700 })
    if (readdirSync(root).length) throw new Error('Workspace not empty')
  }
  const release = acquireLease(root, create || command === 'upgrade' ? 'offline' : 'admin')
  let db
  try {
    db = openIdentities(root, create, command === 'upgrade' || command === 'list' ? command : 'current')
    if (command === 'upgrade') {
      console.log('Workspace schema v2 ready.')
      return
    }
    if (command === 'list') {
      console.log(JSON.stringify({
        users: db.prepare('SELECT handle,admin,enabled FROM users ORDER BY handle').all(),
        projects: db.prepare('SELECT slug FROM projects ORDER BY slug').all(),
        memberships: db.prepare('SELECT project,handle,role FROM memberships ORDER BY project,handle').all(),
        runners: db.prepare('SELECT project,id,enabled FROM runners ORDER BY project,id').all(),
      }))
      return
    }
    db.exec('BEGIN IMMEDIATE')
    function changed(sql, ...params) {
      if (!db.prepare(sql).run(...params).changes) throw new Error('No change')
    }
    switch (command) {
      case 'init':
      case 'user':
        await setPassword(db, name, password, create)
        break
      case 'disable':
        changed('UPDATE users SET enabled=0, version=version+1 WHERE handle=? AND enabled=1', name)
        db.prepare('DELETE FROM memberships WHERE handle=?').run(name)
        break
      case 'project':
        changed('INSERT INTO projects(slug) VALUES(?)', name)
        mkdirSync(join(root, 'projects', name), { mode: 0o700 })
        break
      case 'grant':
        if (!roles.includes(role)) throw new Error('Invalid role')
        changed(`INSERT INTO memberships(project,handle,role)
          SELECT ?,handle,? FROM users WHERE handle=? AND enabled=1
          ON CONFLICT(project,handle) DO UPDATE SET role=excluded.role`, name, role, id)
        break
      case 'revoke':
        changed('DELETE FROM memberships WHERE project=? AND handle=?', name, id)
        break
      case 'runner':
        changed(`INSERT INTO runners(project,id,spki) SELECT ?,?,?
          WHERE (SELECT COUNT(*) FROM runners WHERE project=? AND enabled=1) < 16`, name, id, spki, name)
        break
      case 'revoke-runner':
        changed('UPDATE runners SET enabled=0 WHERE project=? AND id=? AND enabled=1', name, id)
        break
    }
    db.exec('COMMIT')
    console.log(`Applied ${command}.`)
  } finally {
    db?.close()
    release()
  }
}

process.umask(0o077)
main().catch(error => {
  console.error(error instanceof UpgradeRequired
    ? 'Stop Team, verify an offline backup, then run npm run team:admin -- upgrade.'
    : 'Administration failed. Check the private workspace, command arguments, input and current state.')
  process.exitCode = 1
})
