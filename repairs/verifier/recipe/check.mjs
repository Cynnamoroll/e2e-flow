import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'

const { project, id, base, source } = JSON.parse(await readFile('request.json', 'utf8'))
if (process.version !== 'v24.24.0' || source.files.length !== 1 || source.files[0].path !== 'src/receipt.json') {
  throw new Error('Unexpected environment or source')
}
const { path, text } = source.files[0]
const tree = createHash('sha256').update(JSON.stringify([[path, text]])).digest('hex')
if (tree !== source.tree) throw new Error('Source mismatch')

// Only data enters the trusted page. The source never supplies HTML, scripts or a filesystem path.
const { total, accent } = JSON.parse(text)
if (typeof total !== 'string' || !/^\$\d{1,5}\.\d\d$/.test(total) ||
    typeof accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(accent) ||
    text.trim() !== JSON.stringify({ total, accent })) throw new Error('Unexpected receipt format')
const page = (await readFile('index.html', 'utf8')).replaceAll('ACCENT', accent).replace('TOTAL', () => total)
const font = await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
const server = createServer((req, res) => {
  if (req.url === '/') res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
  else if (req.url === '/inter.woff2') res.writeHead(200, { 'Content-Type': 'font/woff2' }).end(font)
  else res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const cli = spawn(process.execPath, ['node_modules/e2e/dist/cli/bin.js', 'run', '--workers', '1'], {
    stdio: 'inherit',
    env: {
      HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, CI: '1', LANG: 'C.UTF-8',
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH, NODE_OPTIONS: '--max-old-space-size=1536',
      RECEIPT_APP: `http://127.0.0.1:${server.address().port}`,
      E2E_FLOW_PROJECT: project, E2E_FLOW_COMMIT: base, E2E_FLOW_JOB: `${id}:${tree}`,
    },
  })
  const [exit] = await once(cli, 'close')
  const bundles = await readdir('.e2e-flow/bundles')
  if (bundles.length !== 1 || ![0, 1].includes(exit)) throw new Error('No unique completed e2e job')
  await writeFile('result.json', JSON.stringify({ exit, run: bundles[0] }), { flag: 'wx', mode: 0o600 })
  process.exitCode = exit
} finally {
  server.close()
}
