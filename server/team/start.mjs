import { once } from 'node:events'
import { readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:https'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { teamGateway } from './gate.ts'
import { UpgradeRequired, workspace } from './identity.ts'
import { acquireLease } from './lease.ts'

export async function startTeam() {
  const { E2E_FLOW_TEAM_ORIGIN: origin, E2E_FLOW_TEAM_DIR: root, E2E_FLOW_TLS_CERT: cert,
    E2E_FLOW_TLS_KEY: key, E2E_FLOW_TEAM_BIND: bind = '127.0.0.1' } = process.env
  if (process.env.VERCEL || !origin || !root || !cert || !key || !isIP(bind) ||
    !isAbsolute(cert) || !isAbsolute(key)) throw new Error('Missing or invalid team configuration')
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin || url.port === '0') throw new Error('Invalid team origin')
  if ([cert, key].some(file => realpathSync(file).startsWith(`${realpathSync(root)}/`))) {
    throw new Error('Keep TLS material outside the workspace')
  }
  process.env.NODE_ENV = 'production'
  process.env.NEXT_TELEMETRY_DISABLED = '1'
  const port = Number(url.port || 443)
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert), minVersion: 'TLSv1.2',
    requestTimeout: 60_000, headersTimeout: 15_000 })
  const release = acquireLease(root, 'server')
  let accounts
  let app
  async function close() {
    try {
      if (server.listening) {
        const closed = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await closed
      }
      await app?.close()
    } finally {
      accounts?.close()
      release()
    }
  }
  try {
    accounts = workspace(root)
    const { default: next } = await import('next')
    app = next({ dev: false, hostname: url.hostname, port, webpack: true })
    await app.prepare()
    if (process.env.VERCEL) throw new Error('Team mode is self-hosted only')
    server.on('request', teamGateway(origin, accounts, app.getRequestHandler()))
    server.on('upgrade', (_, socket) => socket.destroy())
    server.listen(port, bind)
    await once(server, 'listening')
    return { origin, close }
  } catch (error) {
    await close()
    throw error
  }
}

if (import.meta.main) {
  process.umask(0o077)
  try {
    const app = await startTeam()
    console.log(`e2e flow team: ${app.origin}`)
    let closing = false
    for (const event of ['SIGINT', 'SIGTERM']) {
      process.once(event, async () => {
        if (closing) return
        closing = true
        await app.close()
        process.exit(0)
      })
    }
  } catch (error) {
    console.error(error instanceof UpgradeRequired
      ? 'Verify an offline backup, then run npm run team:admin -- upgrade before starting Team.'
      : 'Team server could not start. Check the production build, TLS, private workspace and port.')
    process.exitCode = 1
  }
}
