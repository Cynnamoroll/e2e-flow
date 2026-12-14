import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, relative, sep } from 'node:path'

const demo = import.meta.dirname
const out = join(demo, 'out')
const next = join(dirname(createRequire(import.meta.url).resolve('next/package.json')), 'dist/bin/next')

function run(args, env) {
  const result = spawnSync(process.execPath, args, { cwd: dirname(demo), env, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function fail(message) {
  console.error(`Demo build refused: ${message}`)
  process.exit(1)
}

run([join(demo, 'verify-fixture.mjs')], process.env)
const publicEntries = readdirSync(join(demo, 'public'), { withFileTypes: true })
if (publicEntries.length !== 1 || publicEntries[0].name !== 'demo-assets' || !publicEntries[0].isDirectory()) {
  fail('demo/public may only contain the demo-assets folder')
}
// The root public folder belongs to the private app; only this brand mark is published.
const mark = join(dirname(demo), 'public', 'flow-mark.svg')
if (!existsSync(mark) || !lstatSync(mark).isFile()) fail('public/flow-mark.svg must be a regular file')
rmSync(out, { recursive: true, force: true })
rmSync(join(demo, '.next'), { recursive: true, force: true })

// The guest build runs beside private deployments, so it gets no project secrets or service settings.
const env = { NEXT_TELEMETRY_DISABLED: '1' }
for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TERM', 'CI']) {
  if (process.env[key] !== undefined) env[key] = process.env[key]
}
run([next, 'build', '--webpack', demo], env)
cpSync(mark, join(out, 'flow-mark.svg'), { force: false, errorOnExist: true })

const files = []
const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (entry.isFile()) files.push(path)
    else fail(`unexpected link or special file ${relative(out, path)}`)
  }
}
if (!existsSync(join(out, 'index.html'))) fail('missing index.html')
walk(out)

const allowed = new Set(['.html', '.txt', '.js', '.css', '.png', '.svg', '.ico', '.woff', '.woff2'])
const { runs } = JSON.parse(readFileSync(join(demo, 'fixture/history.json'), 'utf8'))
const hashes = new Set(runs.flatMap(run => JSON.stringify(run).match(/[0-9a-f]{64}/g) ?? []))
const copied = files.filter(path => relative(out, path).startsWith(`demo-assets${sep}`))
if (copied.length !== readdirSync(join(demo, 'public/demo-assets')).length) fail('demo assets were not all copied')

// Server-only names prove a private module reached the bundle, even when no secret is set.
const markers = ['E2E_FLOW_STORE_DIR', 'E2E_FLOW_BOARD_DIR', 'E2E_FLOW_UPLOAD', 'E2E_FLOW_PROTECTED',
  'BLOB_READ_WRITE_TOKEN', 'BOARD_MEMBERS', 'PRIVATE KEY']
const secrets = Object.entries(process.env)
  .filter(([key, value]) => /TOKEN|SECRET|KEY|PASSWORD|BLOB|BOARD|BYPASS|OIDC|PROTECT|AUTH|COOKIE/i.test(key) &&
    value && value.length >= 12)
for (const path of files) {
  const name = relative(out, path)
  if (!allowed.has(extname(path))) fail(`unexpected file type ${name}`)
  if (name.split(sep).includes('api')) fail(`API path in static output ${name}`)
  if (name.startsWith(`demo-assets${sep}`) && !hashes.has(name.slice(12, -4))) fail(`unlisted asset ${name}`)
  if (extname(path) === '.png' && !name.startsWith(`demo-assets${sep}`)) fail(`unexpected PNG ${name}`)
  if (extname(path) === '.png') continue
  const text = readFileSync(path, 'utf8')
  for (const marker of markers) if (text.includes(marker)) fail(`server marker ${marker} in ${name}`)
  for (const [key, value] of secrets) if (text.includes(value)) fail(`value of ${key} in ${name}`)
}
const html = readFileSync(join(out, 'index.html'), 'utf8')
if (!html.includes(runs[0].id) || !html.includes('Paper Shop')) fail('index.html does not contain the guest history')
console.log(`Static guest build ready: ${files.length} files in ${relative(process.cwd(), out) || out}`)
