import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from '@vercel/node'
import { glob } from '@vercel/build-utils'

// Build a source-only snapshot without Vercel CLI, project linking or an install step.
const tmp = await mkdtemp(join(tmpdir(), 'flow-functions-'))
const workPath = join(tmp, 'source')
try {
  await mkdir(workPath)
  for (const path of ['package.json', 'tsconfig.json', 'server', 'api', 'shared', 'node_modules']) {
    await cp(path, join(workPath, path), { recursive: true, filter: file => !file.includes('/.vite') })
  }
  await mkdir(join(workPath, '.e2e-flow'))
  await writeFile(join(workPath, '.e2e-flow', 'sentinel.json'), '{}')
  await writeFile(join(workPath, '.env.local'), 'SENTINEL=1')
  process.env.VERCEL = '1'
  delete process.env.E2E_FLOW_PROTECTED
  delete process.env.BLOB_STORE_ID
  delete process.env.BLOB_READ_WRITE_TOKEN
  const files = await glob('{api,server,shared}/**/*.ts', workPath)
  const routes = (await readdir('api')).filter(name => name.endsWith('.ts')).sort()
  assert.deepEqual(routes, ['asset.ts', 'baseline.ts', 'board.ts', 'export.ts', 'runs.ts'])
  for (const name of routes) {
    const entrypoint = `api/${name}`
    const { output } = await build({
      files, workPath, entrypoint,
      config: {
        zeroConfig: true,
        projectSettings: { nodeVersion: '24.x' },
        functions: { [entrypoint]: { installCommand: '' } },
      },
    })
    assert.equal(output.runtime, 'nodejs24.x')
    assert.equal(output.handler, entrypoint.replace(/\.ts$/, '.js'))
    if (['runs.ts', 'export.ts'].includes(name)) assert.equal(output.supportsResponseStreaming, true)
    const out = join(tmp, name)
    for (const [file, source] of Object.entries(output.files)) {
      assert(!file.match(/(^|\/)(\.env|\.e2e|server\/dev\.|server\/sync\.test\.)/), file)
      const target = join(out, file)
      await mkdir(dirname(target), { recursive: true })
      if (source.type === 'FileBlob') await writeFile(target, source.data)
      else await cp(source.fsPath, target)
    }
    const handler = (await import(pathToFileURL(join(out, output.handler)))).default
    assert.equal(typeof handler, 'function')
    const server = createServer((req, res) => {
      // The Vercel runtime adds these response helpers after the builder emits the handler.
      if (output.shouldAddHelpers) {
        res.status = code => { res.statusCode = code; return res }
        res.json = body => res.end(JSON.stringify(body))
      }
      handler(req, res).catch(() => res.writeHead(500).end())
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const path = `/${entrypoint.slice(0, -3)}`
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method: name === 'baseline.ts' ? 'POST' : 'GET',
      })
      assert.equal(response.status, 503)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      console.log(`${path}: ${output.runtime}, ${output.handler} imported, unconfigured 503, no local data or dev middleware`)
    } finally {
      server.close()
    }
  }
} finally {
  await rm(tmp, { recursive: true, force: true })
}
