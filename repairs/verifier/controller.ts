import { isDeepStrictEqual as same } from 'node:util'
import { Sandbox } from '@vercel/sandbox'
import { z } from 'zod'
import { runSchema } from '../../shared/schema.ts'
import type { TestRequest, TestResult } from '../../server/team/repairs/contracts.ts'
import { parseRequest, projectName, testPolicy } from '../../server/team/repairs/sandbox.ts'
import { screenshotHashes, validateResult } from '../../server/team/repairs/verify.ts'

const workingDir = '/opt/flow'
const secret = z.string().regex(/^[!-~]{32,512}$/)
const cloudId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
export const settings = z.strictObject({
  project: projectName, token: secret, port: z.int().min(1024).max(65535),
  files: z.array(z.string().min(1).max(256)).min(1).max(16),
  policy: testPolicy, jobsPerDay: z.int().min(1).max(100),
  vercel: z.strictObject({ projectId: cloudId, teamId: cloudId, token: secret }),
}).refine(config => config.vercel.token !== config.token && !config.vercel.token.includes('.') &&
  new Set(config.files).size === config.files.length)
export type Settings = z.infer<typeof settings>

export function authorized(config: Settings, value: unknown) {
  const request = parseRequest(value)
  if (request.project !== config.project || !same(request.policy, config.policy) ||
      !same(request.source.files.map(file => file.path).sort(), [...config.files].sort())) {
    throw new Error('Unapproved verifier input')
  }
  return request
}

// The SDK retries some POSTs, including create. A lost response must not create or execute again.
function singleExecution(transport: typeof fetch): typeof fetch {
  const sent = new Set<string>()
  return async (input, options) => {
    const url = new URL(String(input))
    const path = url.pathname
    const read = path.endsWith('/fs/read')
    if (url.origin !== 'https://api.vercel.com' || options?.method !== 'POST' ||
        !(path === '/v3/sandboxes' || /^\/v2\/sandboxes\/sessions\/[\w-]+\/(cmd|fs\/read|fs\/write|stop)$/.test(path)) ||
        (!read && sent.has(path))) throw new DOMException('Unexpected provider request', 'AbortError')
    sent.add(path)
    const res = await transport(input, { ...options, redirect: 'error' })
    if (!res.body) return res
    let remaining = read ? 4_000_000 : 1_000_000
    return new Response(res.body.pipeThrough(new TransformStream({
      transform(bytes, controller) {
        if ((remaining -= bytes.byteLength) < 0) throw new Error('Provider response too large')
        controller.enqueue(bytes)
      },
    })), { status: res.status, headers: res.headers })
  }
}

const receipt = z.strictObject({ exit: z.union([z.literal(0), z.literal(1)]), run: z.uuidv4() })
const decode = (bytes: Buffer) => JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes))

async function collect(vm: Sandbox, request: TestRequest, signal: AbortSignal): Promise<TestResult> {
  const { id, project, base, source, policy } = request
  const staged = Buffer.from(JSON.stringify({ id, project, base, source }))
  const input = `${workingDir}/request.json`
  await vm.writeFiles([{ path: input, mode: 0o600, content: staged }], { signal })
  async function read(path: string) {
    const bytes = await vm.readFileToBuffer({ path }, { signal })
    if (!bytes) throw new Error('Missing staged file')
    return bytes
  }
  if (!(await read(input)).equals(staged)) throw new Error('Staged source mismatch')
  const command = await vm.runCommand({
    cmd: 'node', args: ['check.mjs'], cwd: workingDir, sudo: false, signal, timeoutMs: policy.seconds * 1000,
  })
  const completed = receipt.parse(decode(await read(`${workingDir}/result.json`)))
  const dir = `${workingDir}/.e2e-flow/bundles/${completed.run}`
  const manifest = await read(`${dir}/run.json`)
  if (manifest.length > 2_000_000) throw new Error('Manifest too large')
  const run = runSchema.parse(decode(manifest))
  if (run.id !== completed.run || command.exitCode !== completed.exit ||
      (completed.exit === 0) !== (run.status === 'passed')) throw new Error('Inconsistent runner result')
  const assets: Record<string, string> = {}
  let remaining = 20_000_000
  for (const hash of screenshotHashes(run)) {
    const bytes = await read(`${dir}/${hash}.png`)
    if ((remaining -= bytes.length) < 0) throw new Error('Evidence too large')
    assets[hash] = bytes.toString('base64')
  }
  const result = { id, base, tree: source.tree, policy, run, assets }
  validateResult(request, result)
  return result
}

export class Unconfirmed extends Error {}

export async function execute(config: Settings, value: TestRequest, cancel: AbortSignal, transport = fetch) {
  const request = authorized(config, value)
  const timeout = request.policy.seconds * 1000
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(timeout)])
  const name = `flow-${request.id}`
  signal.throwIfAborted()
  const vm = await Sandbox.create({
    ...config.vercel, fetch: singleExecution(transport), name,
    image: request.policy.image, region: 'iad1', architecture: 'amd64',
    ports: [], networkPolicy: 'deny-all', persistent: false, resources: { vcpus: 2 }, timeout, signal,
  }).catch(() => { throw new Unconfirmed() })
  try {
    if (vm.name !== name || vm.persistent || vm.status !== 'running' || vm.routes.length || vm.networkId ||
        vm.networkPolicy !== 'deny-all' || vm.image !== request.policy.image || vm.region !== 'iad1' ||
        vm.architecture !== 'amd64' || vm.vcpus !== 2 || vm.timeout !== timeout ||
        Object.keys(vm.credentials ?? {}).length || Object.keys(vm.mounts ?? {}).length) {
      throw new Error('Sandbox policy mismatch')
    }
    return await collect(vm, request, signal)
  } finally {
    const stopped = await vm.stop({ signal: AbortSignal.timeout(5000) }).catch(() => { throw new Unconfirmed() })
    if (stopped.status !== 'stopped' || stopped.snapshot) throw new Unconfirmed()
  }
}
