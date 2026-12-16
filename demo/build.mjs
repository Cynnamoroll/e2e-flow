import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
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
const hashes = new Set()
const { runs } = JSON.parse(readFileSync(join(demo, 'fixture', 'history.json'), 'utf8'), (key, value) => {
  if (key === 'screenshot') hashes.add(value)
  return value
})
const copied = files.filter(path => relative(out, path).startsWith(`demo-assets${sep}`))
if (copied.length !== hashes.size) fail('demo assets were not all copied')

// Server-only names prove a private module reached the bundle, even when no secret is set.
const markers = ['E2E_FLOW_STORE_DIR', 'E2E_FLOW_BOARD_DIR', 'E2E_FLOW_UPLOAD', 'E2E_FLOW_PROTECTED',
  'BLOB_READ_WRITE_TOKEN', 'BOARD_MEMBERS', 'PRIVATE KEY', 'E2E_FLOW_TEAM_', 'Sync with Factory', '/api/session', '/api/p/']
const secrets = Object.entries(process.env)
  .filter(([key, value]) => /TOKEN|SECRET|KEY|PASSWORD|BLOB|BOARD|BYPASS|OIDC|PROTECT|AUTH|COOKIE/i.test(key) &&
    value && value.length >= 12)
for (const path of files) {
  const name = relative(out, path)
  if (!allowed.has(extname(path))) fail(`unexpected file type ${name}`)
  if (name.split(sep).includes('api')) fail(`API path in static output ${name}`)
  if (name.startsWith(`demo-assets${sep}`)) {
    const hash = digest(path)
    if (name !== `demo-assets${sep}${hash}.png` || !hashes.has(hash)) fail(`unlisted or altered asset ${name}`)
    continue
  }
  if (extname(path) === '.png') fail(`unexpected PNG ${name}`)
  const text = readFileSync(path, 'utf8')
  for (const marker of markers) if (text.includes(marker)) fail(`server marker ${marker} in ${name}`)
  for (const [key, value] of secrets) if (text.includes(value)) fail(`value of ${key} in ${name}`)
}
const html = readFileSync(join(out, 'index.html'), 'utf8')
const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, '')
const { baselineId } = JSON.parse(readFileSync(join(demo, 'fixture', 'history.json'), 'utf8'))
const candidateRun = runs[0]
const baselineRun = runs.find(run => run.id === baselineId)
const findCheckpoint = (run, screenId, predicate) => {
  for (const flow of run?.flows ?? []) {
    for (const [attemptIndex, attempt] of (flow.attempts ?? []).entries()) {
      for (const [stepIndex, step] of (attempt.steps ?? []).entries()) {
        for (const [checkpointIndex, cp] of (step.checkpoints ?? []).entries()) {
          if (cp.screenId !== screenId) continue
          if (predicate(flow, attemptIndex, step, stepIndex, cp, checkpointIndex)) {
            return {
              flowId: flow.id,
              attemptIndex,
              stepName: step.name,
              stepIndex,
              checkpointName: cp.name,
              checkpointIndex,
              screenshot: cp.screenshot,
            }
          }
        }
      }
    }
  }
}
const currentBranding = findCheckpoint(candidateRun, 'workspace/branding', (_flow, _ai, step) => step.status === 'failed')
const approvedBranding = currentBranding && findCheckpoint(
  baselineRun,
  'workspace/branding',
  (flow, attemptIndex, step, stepIndex, cp, checkpointIndex) =>
    flow.id === currentBranding.flowId &&
    attemptIndex === currentBranding.attemptIndex &&
    step.name === currentBranding.stepName &&
    stepIndex === currentBranding.stepIndex &&
    cp.name === currentBranding.checkpointName &&
    checkpointIndex === currentBranding.checkpointIndex,
)
if (!approvedBranding?.screenshot || !currentBranding?.screenshot || approvedBranding.screenshot === currentBranding.screenshot) {
  fail('missing verified workspace/branding comparison in fixture history')
}
const showcaseImages = {
  approved: approvedBranding.screenshot,
  current: currentBranding.screenshot,
}
const images = html.match(/<img\b[^>]*>/gi) ?? []
for (const [role, hash] of Object.entries(showcaseImages)) {
  const matches = images.filter(tag => tag.includes(`data-showcase-frame="${role}"`))
  if (!hashes.has(hash) || matches.length !== 1 || matches[0].match(/\ssrc="([^"]+)"/i)?.[1] !== `/demo-assets/${hash}.png`) {
    fail(`landing page must show the verified ${role} workspace/branding screenshot`)
  }
}
if (!/<a\b[^>]*href="\/#map"[^>]*>\s*Explore the 108-screen map\b/.test(htmlNoComments)) {
  fail('index.html is missing the primary Explore the 108-screen map CTA')
}
for (const phrase of [
  'Map real user flows.',
  'Catch UI, brand, and app regressions.',
  'Brand token mismatch',
  'Inspect on map',
  'Explore all 108 screens',
  'Self-host e2e flow',
]) {
  if (!htmlNoComments.includes(phrase)) fail(`index.html is missing landing copy: ${phrase}`)
}
if (!runs.every(run => html.includes(run.id) && html.includes(run.project))) fail('index.html is missing a guest run')
console.log(`Static guest build ready: ${files.length} files in ${relative(process.cwd(), out) || out}`)
