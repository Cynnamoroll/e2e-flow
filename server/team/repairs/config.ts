import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, sep } from 'node:path'
import { z } from 'zod'
import type { RepairSetup } from '../../../shared/repair.ts'
import { hashSchema } from '../../../shared/schema.ts'
import { identifier } from '../identity.ts'
import type { Adapters } from './contracts.ts'
import { eve } from './eve.ts'
import { github } from './github.ts'
import { applyPatch, checkPaths, checkText } from './patch.ts'
import { sandbox, testPolicy } from './sandbox.ts'
import { verify } from './verify.ts'

const name = z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f]+$/)
const files = z.array(name).min(1).max(16).refine(values => new Set(values).size === values.length)
const positive = z.int().positive()
const service = z.strictObject({
  url: z.url().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/),
  token: z.string().min(32).max(512).regex(/^[!-~]+$/),
})
const configuration = z.strictObject({
  github: z.strictObject({
    repository: name.regex(/^[\w.-]+\/[\w.-]+$/), branch: name, files, editable: files,
    repositoryId: positive, installationId: positive, appId: positive,
    privateKey: z.string().min(1).max(16_384), publish: z.boolean(),
  }),
  eve: service, sandbox: service,
  model: name.max(128), inputTokens: positive.max(32_768), outputTokens: positive.max(8192), jobsPerDay: positive.max(100),
  contexts: z.array(z.strictObject({
    testId: name, targetId: name, operation: hashSchema,
    context: z.string().min(1).refine(value => value.trim() === value &&
      Buffer.byteLength(value) <= 896 && !/[\x00-\x1f\x7f]/.test(value)),
  })).max(64),
  policy: testPolicy,
}).refine(({ github, eve, sandbox, contexts, policy }) =>
  github.editable.length <= 4 && github.editable.every(path => github.files.includes(path)) &&
  eve.token !== sandbox.token && new URL(eve.url).origin !== new URL(sandbox.url).origin &&
  new Set(contexts.map(item => item.operation)).size === contexts.length &&
  new Set(contexts.map(item => item.context.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' '))).size === contexts.length &&
  contexts.every(item => policy.tests.some(test => test.testId === item.testId && test.targetId === item.targetId) &&
    ![eve.token, sandbox.token, github.privateKey].some(secret => item.context.includes(secret))))

export type RepairConfig = z.infer<typeof configuration>
export type Settings = { setup: RepairSetup; config?: RepairConfig; adapters?: Adapters }
export type LoadRepairs = (project: string, projectDir: string) => Settings

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function describe(config: RepairConfig): RepairSetup {
  const { github, model, jobsPerDay, inputTokens, outputTokens, contexts, policy } = config
  const { repository, branch, files, editable, publish, appId, repositoryId, installationId } = github
  return {
    enabled: true, repository, branch, files, editable, model, publish,
    tests: policy.tests.map(({ testId, targetId }) => `${testId} (${targetId})`),
    limits: { jobsPerDay, inputTokens, outputTokens, seconds: policy.seconds },
    policy: digest([repository, branch, files, editable, appId, repositoryId, installationId,
      contexts, policy, model, jobsPerDay, inputTokens, outputTokens, config.eve.url, config.sandbox.url]),
  }
}

export const loadRepairs: LoadRepairs = (project, projectDir) => {
  const disabled = (problem: string) => ({ setup: { enabled: false, publish: false, problem } })
  const file = process.env.FLOW_REPAIRS_FILE
  if (!file) return disabled('Ask an operator to configure FLOW_REPAIRS_FILE for private repairs.')
  try {
    const stat = lstatSync(file)
    if (!isAbsolute(file) || realpathSync(file) !== file || file.startsWith(dirname(dirname(projectDir)) + sep) ||
      !stat.isFile() || stat.nlink !== 1 || stat.size > 1_048_576 || stat.uid !== process.getuid?.() ||
      stat.mode & 0o077) return disabled('Keep the repair configuration private and outside the workspace.')
    const projects = z.record(z.string().regex(identifier), configuration).parse(JSON.parse(readFileSync(file, 'utf8')))
    if (!Object.hasOwn(projects, project)) return disabled('Ask an operator to connect this project.')
    const config = projects[project]
    checkPaths(config.github)
    for (const item of config.contexts) checkText(item.context)
    if (Object.values(projects).filter(other => other.github.repositoryId === config.github.repositoryId).length !== 1) {
      return disabled('A repository can only be connected to one project.')
    }
    return {
      setup: describe(config), config,
      adapters: {
        github: github(config.github), sandbox: sandbox(config.sandbox), eve: eve(config.eve), verify, applyPatch,
      },
    }
  } catch {
    return disabled('Check the private repair file, provider settings, file allowlist and usage limits.')
  }
}
