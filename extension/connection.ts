import { createHash, createPrivateKey, createPublicKey, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { z } from 'zod'

export const CONNECTION_FILE = '.e2e-flow/team-connection.json'
export const BINDING_FILE = 'delivery-binding.json'
export const GUIDED_RUN_ID_PREFIX = 'gt-'

const projectSlugPattern = /^[a-z][a-z0-9-]{0,47}$/
const browserPattern = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/
const viewportPattern = /^([1-9]\d{0,5})x([1-9]\d{0,5})$/
const hashPattern = /^[0-9a-f]{64}$/
const guidedRunIdPattern = /^gt-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const disallowedGuidedEnvKeys = [
  'E2E_FLOW_UPLOAD_TOKEN',
  'E2E_FLOW_UPLOAD_PUBLIC_KEY',
  'VERCEL',
  'VERCEL_URL',
  'VERCEL_AUTOMATION_BYPASS_SECRET',
  'E2E_FLOW_PROTECTED',
  'BLOB_STORE_ID',
  'BLOB_READ_WRITE_TOKEN',
] as const

export class ConnectionError extends Error {}

export type TeamTarget = {
  project: string
  origin: string
  host: string
  teamUrl: string
}

export const viewportSchema = z.strictObject({
  width: z.int().positive().max(999_999),
  height: z.int().positive().max(999_999),
})

export const bundleBindingSchema = z.strictObject({
  version: z.literal(1),
  mode: z.literal('team-guided'),
  runId: z.string().regex(guidedRunIdPattern),
  manifestSha256: z.string().regex(hashPattern),
  project: z.string().regex(projectSlugPattern),
  origin: z.string().min(1).max(2048),
  host: z.string().min(1).max(1024),
  teamUrl: z.string().min(1).max(2048),
})

export const teamConnectionSchema = z.strictObject({
  version: z.literal(1),
  mode: z.literal('team-guided'),
  project: z.string().regex(projectSlugPattern),
  origin: z.string().min(1).max(2048),
  host: z.string().min(1).max(1024),
  teamUrl: z.string().min(1).max(2048),
  browser: z.string().regex(browserPattern),
  viewport: viewportSchema,
  privateKeyFile: z.string().min(1).max(4096),
  publicSpkiFile: z.string().min(1).max(4096),
  keyFingerprint: z.string().regex(hashPattern),
})

export type BundleBinding = z.infer<typeof bundleBindingSchema>
export type TeamConnection = z.infer<typeof teamConnectionSchema>

export function createGuidedRunId(): string {
  return `${GUIDED_RUN_ID_PREFIX}${randomUUID()}`
}

export function isGuidedRunId(runId: string): boolean {
  return guidedRunIdPattern.test(runId)
}

function sha256(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function isInside(child: string, parent: string): boolean {
  const normalizedChild = resolve(child)
  const normalizedParent = resolve(parent)
  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}/`)
}

export function isDemoOrHostedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.+$/, '')
  return normalized === 'e2e-flow.vercel.app' ||
    normalized === 'vercel.app' ||
    normalized.endsWith('.vercel.app') ||
    normalized === 'vercel.sh' ||
    normalized.endsWith('.vercel.sh') ||
    normalized === 'now.sh' ||
    normalized.endsWith('.now.sh') ||
    normalized === 'vercel-dns.com' ||
    normalized.endsWith('.vercel-dns.com')
}

export function parseTeamUrl(raw: string): TeamTarget {
  if (typeof raw !== 'string' || !raw || raw !== raw.trim() || /[\s\x00-\x1f\x7f?#@\\]/.test(raw)) {
    throw new ConnectionError('expected a canonical HTTPS Team project URL (https://host[:port]/p/slug)')
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ConnectionError('expected a canonical HTTPS Team project URL (https://host[:port]/p/slug)')
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash || url.port === '0') {
    throw new ConnectionError('expected a canonical HTTPS Team project URL (https://host[:port]/p/slug)')
  }
  if (url.hostname.endsWith('.') || url.hostname.startsWith('.') || url.hostname.includes('..') ||
      url.hostname === '0.0.0.0' || url.hostname === '[::]') {
    throw new ConnectionError('Team URL hostname must be canonical without trailing DNS dots or wildcard addresses')
  }
  if (isDemoOrHostedHost(url.hostname)) {
    throw new ConnectionError('demo and hosted Vercel origins cannot be used as a private Team workspace')
  }
  const match = /^\/p\/([a-z][a-z0-9-]{0,47})$/.exec(url.pathname)
  if (!match) {
    throw new ConnectionError('Team URL must end with /p/<project-slug>')
  }
  const project = match[1]
  const canonical = `${url.origin}/p/${project}`
  if (raw !== canonical) {
    throw new ConnectionError('Team URL must be canonical (lowercase host, no default :443 port, trailing slash, or encoded path)')
  }
  return { project, origin: url.origin, host: url.host, teamUrl: canonical }
}

export function validateBrowser(value: unknown): string {
  if (typeof value !== 'string' || !browserPattern.test(value)) {
    throw new ConnectionError('browser must be a non-empty identifier such as chromium, firefox, or webkit')
  }
  return value
}

export function parseViewport(raw: string): { width: number; height: number } {
  if (typeof raw !== 'string') throw new ConnectionError('viewport must use WIDTHxHEIGHT format (for example 900x600)')
  const match = viewportPattern.exec(raw)
  if (!match) throw new ConnectionError('viewport must use WIDTHxHEIGHT format (for example 900x600)')
  return { width: Number(match[1]), height: Number(match[2]) }
}

export function validateViewport(value: unknown): { width: number; height: number } {
  const parsed = viewportSchema.safeParse(value)
  if (!parsed.success) throw new ConnectionError('viewport must specify positive integer width and height')
  return parsed.data
}

export async function assertRealDirectory(dir: string, ownerOnly = false): Promise<string> {
  if (!isAbsolute(dir)) throw new ConnectionError('expected an absolute directory path')
  const normalized = resolve(dir)
  let info
  try {
    info = await lstat(normalized)
  } catch {
    throw new ConnectionError('directory not found')
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new ConnectionError('expected a real directory without symbolic links')
  }
  const real = await realpath(normalized)
  if (real !== normalized) {
    throw new ConnectionError('directory path cannot traverse symbolic links')
  }
  if (ownerOnly) {
    const uid = process.getuid?.()
    if ((uid !== undefined && info.uid !== uid) || (info.mode & 0o077) !== 0) {
      throw new ConnectionError(`directory must be owner-only (mode 0700): ${normalized}`)
    }
  }
  return real
}

export async function findGitRoot(startDir: string): Promise<string | null> {
  let current = resolve(startDir)
  while (true) {
    const marker = join(current, '.git')
    const stat = await lstat(marker).catch(() => null)
    if (stat) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

export async function readRegularFileStrict(filePath: string, options: {
  maxBytes?: number
  ownerOnly?: boolean
  allowedModes?: readonly number[]
} = {}): Promise<Buffer> {
  const { maxBytes = 65_536, ownerOnly = false, allowedModes } = options
  if (!isAbsolute(filePath)) throw new ConnectionError('expected an absolute file path')
  const normalized = resolve(filePath)
  const file = await open(normalized, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) {
      throw new ConnectionError('expected a regular unlinked file within size limits')
    }
    if (ownerOnly) {
      const uid = process.getuid?.()
      if ((uid !== undefined && info.uid !== uid) || (info.mode & 0o077) !== 0) {
        throw new ConnectionError('file must be private and owner-only')
      }
    }
    if (allowedModes && !allowedModes.includes(info.mode & 0o7777)) {
      throw new ConnectionError('file permissions must be owner-only (0400 or 0600)')
    }
    const real = await realpath(normalized)
    if (real !== normalized) {
      throw new ConnectionError('file path cannot traverse symbolic links')
    }
    const bytes = await file.readFile()
    if (bytes.length !== info.size) throw new ConnectionError('file changed while reading')
    return bytes
  } finally {
    await file.close()
  }
}

export async function writePrivateJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const normalized = resolve(filePath)
  const parent = dirname(normalized)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  await assertRealDirectory(parent)
  const existing = await lstat(normalized).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1)) {
    throw new ConnectionError('refusing to overwrite a symbolic link, hard link, or non-regular file')
  }
  const temp = join(parent, `.tmp-${randomUUID()}.json`)
  try {
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    await rename(temp, normalized)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

export async function verifyPrivateKeyFile(
  keyPath: string,
  forbiddenRoots: readonly string[],
): Promise<{ realPath: string; spki: string; fingerprint: string }> {
  if (!isAbsolute(keyPath)) throw new ConnectionError('expected an absolute signing key path')
  const normalized = resolve(keyPath)
  let bytes: Buffer
  try {
    bytes = await readRegularFileStrict(normalized, {
      maxBytes: 4096,
      ownerOnly: true,
      allowedModes: [0o400, 0o600],
    })
  } catch {
    throw new ConnectionError('signing key must be an existing private owner-only file (mode 0400 or 0600) without links')
  }
  const realPath = await realpath(normalized)
  for (const root of forbiddenRoots) {
    if (isInside(realPath, root)) {
      throw new ConnectionError('signing key must live outside the suite, repository, and dashboard directories')
    }
  }
  let spki: string
  try {
    const key = createPrivateKey(bytes)
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('wrong key type')
    spki = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
  } catch {
    throw new ConnectionError('expected a valid Ed25519 private key PEM file')
  }
  return { realPath, spki, fingerprint: sha256(spki) }
}

export async function writeBundleBinding(
  bundleDir: string,
  runId: string,
  manifestBytes: Buffer,
  target: TeamTarget,
): Promise<BundleBinding> {
  if (!isGuidedRunId(runId)) {
    throw new ConnectionError('guided bundle run ID must use the guided format')
  }
  const parsed = parseTeamUrl(target.teamUrl)
  if (parsed.project !== target.project || parsed.origin !== target.origin || parsed.host !== target.host) {
    throw new ConnectionError('inconsistent guided Team binding')
  }
  const binding: BundleBinding = bundleBindingSchema.parse({
    version: 1,
    mode: 'team-guided',
    runId,
    manifestSha256: sha256(manifestBytes),
    project: parsed.project,
    origin: parsed.origin,
    host: parsed.host,
    teamUrl: parsed.teamUrl,
  })
  await writePrivateJsonAtomic(join(resolve(bundleDir), BINDING_FILE), binding)
  return binding
}

export async function readBundleBinding(bundleDir: string): Promise<BundleBinding> {
  const file = join(resolve(bundleDir), BINDING_FILE)
  let bytes: Buffer
  try {
    bytes = await readRegularFileStrict(file, { maxBytes: 16_384, ownerOnly: true })
  } catch {
    throw new ConnectionError('guided delivery binding is missing or unreadable')
  }
  let raw: unknown
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ConnectionError('guided delivery binding is invalid')
  }
  const parsed = bundleBindingSchema.safeParse(raw)
  if (!parsed.success) throw new ConnectionError('guided delivery binding is invalid')
  const target = parseTeamUrl(parsed.data.teamUrl)
  if (target.project !== parsed.data.project || target.origin !== parsed.data.origin || target.host !== parsed.data.host) {
    throw new ConnectionError('guided delivery binding has mismatched destination fields')
  }
  return parsed.data
}

export async function readTeamConnection(projectRoot: string): Promise<TeamConnection> {
  const rootReal = await assertRealDirectory(resolve(projectRoot))
  const flowDir = join(rootReal, '.e2e-flow')
  await assertRealDirectory(flowDir)
  const file = join(rootReal, CONNECTION_FILE)
  let bytes: Buffer
  try {
    bytes = await readRegularFileStrict(file, { maxBytes: 16_384, ownerOnly: true })
  } catch {
    throw new ConnectionError('guided Team connection file is missing or unreadable')
  }
  let raw: unknown
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ConnectionError('guided Team connection file is invalid')
  }
  const parsed = teamConnectionSchema.safeParse(raw)
  if (!parsed.success) throw new ConnectionError('guided Team connection file is invalid')
  const target = parseTeamUrl(parsed.data.teamUrl)
  if (target.project !== parsed.data.project || target.origin !== parsed.data.origin || target.host !== parsed.data.host) {
    throw new ConnectionError('guided Team connection file has mismatched destination fields')
  }
  if (!isAbsolute(parsed.data.privateKeyFile) || !isAbsolute(parsed.data.publicSpkiFile)) {
    throw new ConnectionError('guided Team connection file must use absolute key paths')
  }
  return parsed.data
}

export async function readDotEnvStrict(projectRoot: string): Promise<Record<string, string | undefined>> {
  const file = join(resolve(projectRoot), '.env.local')
  const stat = await lstat(file).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new ConnectionError('cannot inspect .env.local')
  })
  if (!stat) return {}
  let bytes: Buffer
  try {
    bytes = await readRegularFileStrict(file, { maxBytes: 65_536 })
  } catch {
    throw new ConnectionError('invalid .env.local file')
  }
  return parseEnv(bytes.toString('utf8'))
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    return true
  }
}

// Determine guided mode from the individual bundle itself, never solely from a suite connection file.
export async function isGuidedBundle(runId: string, bundleDir: string): Promise<boolean> {
  if (isGuidedRunId(runId)) return true
  const bundle = resolve(bundleDir)
  if (await pathExists(join(bundle, BINDING_FILE))) return true
  const manifestPath = join(bundle, 'run.json')
  if (await pathExists(manifestPath)) {
    try {
      const parsed = JSON.parse(await readFile(manifestPath, 'utf8')) as { id?: unknown }
      if (typeof parsed?.id === 'string' && isGuidedRunId(parsed.id)) return true
    } catch {
      // Let upload validate malformed manifests cleanly.
    }
  }
  const receiptPath = join(bundle, 'delivery.json')
  if (await pathExists(receiptPath)) {
    try {
      const parsed = JSON.parse(await readFile(receiptPath, 'utf8')) as { mode?: unknown; runId?: unknown }
      if (parsed?.mode === 'team-guided') return true
      if (typeof parsed?.runId === 'string' && isGuidedRunId(parsed.runId)) return true
    } catch {
      // Do not convert an unrelated legacy bundle with an unreadable receipt into guided mode.
    }
  }
  return false
}

async function checkEnvConflicts(
  source: Record<string, string | undefined>,
  sourceLabel: string,
  binding: BundleBinding,
  expectedKeyRealPath: string,
): Promise<void> {
  for (const key of disallowedGuidedEnvKeys) {
    if (source[key] !== undefined) {
      throw new ConnectionError(`conflicting ${key} setting in ${sourceLabel} is not allowed in guided Team mode`)
    }
  }
  if (source.E2E_FLOW_PROJECT !== undefined && source.E2E_FLOW_PROJECT !== binding.project) {
    throw new ConnectionError(`conflicting E2E_FLOW_PROJECT in ${sourceLabel}`)
  }
  if (source.E2E_FLOW_URL !== undefined && source.E2E_FLOW_URL !== binding.origin) {
    throw new ConnectionError(`conflicting E2E_FLOW_URL in ${sourceLabel}`)
  }
  if (source.E2E_FLOW_TRUSTED_HOST !== undefined && source.E2E_FLOW_TRUSTED_HOST !== binding.host) {
    throw new ConnectionError(`conflicting E2E_FLOW_TRUSTED_HOST in ${sourceLabel}`)
  }
  if (source.E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE !== undefined) {
    const candidate = source.E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE
    if (!isAbsolute(candidate)) {
      throw new ConnectionError(`conflicting E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE in ${sourceLabel}`)
    }
    const candidateNormalized = resolve(candidate)
    const candidateReal = await realpath(candidateNormalized).catch(() => null)
    if (!candidateReal || candidateNormalized !== expectedKeyRealPath || candidateReal !== expectedKeyRealPath) {
      throw new ConnectionError(`conflicting E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE in ${sourceLabel}`)
    }
  }
}

export async function resolveGuidedUpload(
  projectRoot: string,
  bundleDir: string,
  runId: string,
  manifestBytes: Buffer,
  expectedTarget?: TeamTarget,
  processEnv: Record<string, string | undefined> = process.env,
): Promise<{
  binding: BundleBinding
  connection: TeamConnection
  env: Record<string, string>
}> {
  if (!isGuidedRunId(runId)) {
    throw new ConnectionError('guided delivery sidecar cannot be used with a non-guided bundle run ID')
  }
  const rootReal = await assertRealDirectory(resolve(projectRoot))
  const binding = await readBundleBinding(bundleDir)
  if (binding.runId !== runId) {
    throw new ConnectionError('delivery binding run ID does not match bundle')
  }
  if (binding.manifestSha256 !== sha256(manifestBytes)) {
    throw new ConnectionError('delivery binding manifest digest does not match run.json')
  }
  if (expectedTarget) {
    const expected = parseTeamUrl(expectedTarget.teamUrl)
    if (binding.project !== expected.project || binding.origin !== expected.origin ||
        binding.host !== expected.host || binding.teamUrl !== expected.teamUrl) {
      throw new ConnectionError('bundle binding does not match configured guided Team target')
    }
  }
  const connection = await readTeamConnection(rootReal)
  if (connection.project !== binding.project || connection.origin !== binding.origin ||
      connection.host !== binding.host || connection.teamUrl !== binding.teamUrl) {
    throw new ConnectionError('guided Team connection does not match bundle binding')
  }
  const gitRoot = await findGitRoot(rootReal)
  const forbiddenRoots = gitRoot ? [rootReal, gitRoot] : [rootReal]
  const verifiedKey = await verifyPrivateKeyFile(connection.privateKeyFile, forbiddenRoots)
  if (verifiedKey.fingerprint !== connection.keyFingerprint) {
    throw new ConnectionError('signing key fingerprint does not match guided Team connection')
  }
  const dotEnv = await readDotEnvStrict(rootReal)
  await checkEnvConflicts(dotEnv, '.env.local', binding, verifiedKey.realPath)
  await checkEnvConflicts(processEnv, 'environment', binding, verifiedKey.realPath)
  return {
    binding,
    connection,
    env: {
      E2E_FLOW_PROJECT: binding.project,
      E2E_FLOW_URL: binding.origin,
      E2E_FLOW_TRUSTED_HOST: binding.host,
      E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: verifiedKey.realPath,
    },
  }
}
