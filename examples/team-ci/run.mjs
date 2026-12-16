import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const bundles = '.e2e-flow/bundles'
const ids = () => existsSync(bundles)
  ? readdirSync(bundles, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
  : []
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const prior = new Set(ids())

const result = spawnSync('npm', ['run', 'test:web'], {
  stdio: 'inherit', env: { ...process.env, CI: '1' },
})
const testExit = result.status ?? 1
process.exitCode = testExit

// Never attribute an earlier upload to a job that failed before its reporter ran.
const summary = { testExit, delivery: 'unknown' }
try {
  const created = ids().filter(id => !prior.has(id))
  const [id] = created
  if (created.length !== 1 || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id)) throw new Error()
  const run = read(`${bundles}/${id}/run.json`)
  if (run.id !== id || run.project !== process.env.E2E_FLOW_PROJECT) throw new Error()
  summary.runId = id
  const receipt = read(`${bundles}/${id}/delivery.json`)
  if (receipt.runId !== id || !['uploaded', 'pending', 'failed'].includes(receipt.status)) throw new Error()
  summary.delivery = receipt.status
  if (receipt.url) summary.url = receipt.url
} catch {
  console.error('Delivery unconfirmed. Check the current job’s retained report and bundle.')
}
if (summary.runId && summary.delivery !== 'uploaded') {
  summary.retry = `npx --no-install e2e-flow retry ${summary.runId}`
}
console.log(JSON.stringify(summary))
try {
  mkdirSync('.e2e-flow', { recursive: true, mode: 0o700 })
  writeFileSync('.e2e-flow/ci.json', JSON.stringify(summary) + '\n', { mode: 0o600 })
} catch {
  console.error('Could not save the CI summary. Check the private job log.')
}
