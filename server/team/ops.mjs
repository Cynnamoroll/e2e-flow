import { isAbsolute } from 'node:path'
import { OpsError, backup, diskUsage, restore, verify } from './ops-files.ts'

const usage = `Usage: npm run team:ops -- COMMAND
  backup DEST            copy the stopped workspace in E2E_FLOW_TEAM_DIR to a new private DEST
  verify BACKUP          check a backup's manifest, checksums, completeness and databases
  restore BACKUP TARGET  verify BACKUP, then restore it into a new private TARGET directory
  disk                   dry-run disk use for E2E_FLOW_TEAM_DIR; never deletes anything`

const known = new Set([
  'Workspace in use or unavailable',
  'Expected an absolute owner-only workspace directory without links',
  'Invalid workspace lease',
])

function main() {
  const [command, ...args] = process.argv.slice(2)
  const length = { backup: 1, verify: 1, restore: 2, disk: 0 }
  if (!Object.hasOwn(length, command) || args.length !== length[command]) {
    console.error(usage)
    process.exitCode = 1
    return
  }
  if (process.env.VERCEL) throw new OpsError('Workspace operations cannot run on Vercel')
  const root = process.env.E2E_FLOW_TEAM_DIR
  if ((command === 'backup' || command === 'disk') && (!root || !isAbsolute(root))) {
    throw new OpsError('Set E2E_FLOW_TEAM_DIR to the absolute workspace directory')
  }
  const result = command === 'backup' ? backup(root, args[0])
    : command === 'verify' ? verify(args[0]).summary
      : command === 'restore' ? restore(args[0], args[1], root && isAbsolute(root) ? root : undefined)
        : diskUsage(root)
  console.log(JSON.stringify({ command, ok: true, ...result }, null, 2))
}

process.umask(0o077)
try {
  main()
} catch (error) {
  const message = error instanceof OpsError || known.has(error?.message) ? error.message
    : 'Operation failed. Check the paths, permissions and workspace state.'
  console.error(`team:ops: ${message} No existing data was replaced.`)
  process.exitCode = 1
}
