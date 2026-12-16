import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const [directory, variant] = process.argv.slice(2)
if (!directory || !['reference', 'control', 'drift', 'clean'].includes(variant)) {
  throw new Error('Use pilot.mjs ABSOLUTE_SCRATCH_PATH reference|control|drift|clean')
}
const root = resolve(directory)
const dir = join(root, variant)
const recipe = join(import.meta.dirname, 'recipe')
await mkdir(dir, { mode: 0o700 })
for (const name of ['package.json', 'receipt.e2e.ts', 'e2e.config.ts', 'index.html', 'check.mjs']) {
  await copyFile(join(recipe, name), join(dir, name))
}
await symlink(join(root, 'recipe/node_modules'), join(dir, 'node_modules'))
const path = 'src/receipt.json'
const original = await readFile(join(import.meta.dirname, 'fixture', path), 'utf8')
const text = variant === 'control' ? original : original.replace('$42.00', '$24.00')
  .replace('#2563eb', variant === 'drift' ? '#dc2626' : '#2563eb')
const tree = createHash('sha256').update(JSON.stringify([[path, text]])).digest('hex')
const request = {
  id: randomUUID(), project: 'alpha', base: (variant === 'reference' ? 'a' : 'b').repeat(40),
  source: { files: [{ path, text }], tree },
}
await writeFile(join(dir, 'request.json'), JSON.stringify(request), { mode: 0o600 })
const proc = spawnSync(process.execPath, ['check.mjs'], { cwd: dir, stdio: 'inherit' })
const read = async file => JSON.parse(await readFile(join(dir, file), 'utf8'))
const receipt = await read('result.json')
const run = await read(`.e2e-flow/bundles/${receipt.run}/run.json`)
const expected = variant === 'control' ? 1 : 0
if (proc.status !== expected || receipt.exit !== expected || run.status !== (expected ? 'failed' : 'passed')) {
  throw new Error('Unexpected test outcome')
}
console.log(JSON.stringify({ variant, tree, exit: proc.status, run: run.id, tests: run.flows.map(flow => ({
  testId: flow.testId, targetId: flow.targetId, status: flow.status,
  captures: flow.attempts[0].steps.flatMap(step => step.checkpoints),
})) }))
