import { once } from 'node:events'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { markDevRequest } from './local.ts'
import { localRequest } from './request.ts'

export async function startLocal({ port = 0, dev = false } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid local port')
  if (process.env.VERCEL) throw new Error('The loopback launcher cannot run on Vercel')
  const hostname = '127.0.0.1'
  process.env.NODE_ENV = dev ? 'development' : 'production'
  const { default: next } = await import('next')
  const server = createServer()
  server.listen(port, hostname)
  await once(server, 'listening')
  const bound = server.address().port
  const origin = `http://${hostname}:${bound}`
  const app = next({ dev, hostname, port: bound, webpack: true })
  try {
    await app.prepare()
    if (process.env.VERCEL) throw new Error('Remove Vercel runtime settings before starting locally')
    const handle = app.getRequestHandler()
    server.on('request', (req, res) => {
      if (!markDevRequest(req)) {
        res.writeHead(403, { 'Cache-Control': 'private, no-store' }).end()
        return
      }
      localRequest.run(req, () => handle(req, res)).catch(() => {
        if (res.headersSent) return res.destroy()
        res.writeHead(500, { 'Cache-Control': 'private, no-store' }).end()
      })
    })
    server.on('upgrade', (req, socket) => {
      if (!markDevRequest(req) || req.headers.origin !== `http://${req.headers.host}`) socket.destroy()
    })
    return {
      origin,
      async close() {
        const closed = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await app.close()
        await closed
      },
    }
  } catch (error) {
    server.close()
    await app.close()
    throw error
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      dev: { type: 'boolean' },
      port: { type: 'string', short: 'p' },
    },
  })
  const app = await startLocal({ port: Number(values.port ?? process.env.PORT ?? 5173), dev: values.dev })
  console.log(`e2e flow: ${app.origin}`)
  for (const event of ['SIGINT', 'SIGTERM']) {
    process.once(event, async () => {
      await app.close()
      process.exit(0)
    })
  }
}
