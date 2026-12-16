import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  assertRealDirectory,
  CONNECTION_FILE,
  ConnectionError,
  findGitRoot,
  isInside,
  parseTeamUrl,
  parseViewport,
  readRegularFileStrict,
  readTeamConnection,
  validateBrowser,
  verifyPrivateKeyFile,
  writePrivateJsonAtomic,
  type TeamConnection,
  type TeamTarget,
} from './connection.ts'

export const REPORTER_SOURCE_VERSION = '0.1.0-rc.3.source.1'
export const REPORTER_TARBALL_NAME = `e2e-flow-reporter-${REPORTER_SOURCE_VERSION}.tgz`
export const REPORTER_SIDECAR_NAME = `${REPORTER_TARBALL_NAME}.sha256`
export const EXPECTED_E2E_VERSION = '0.26.1'
export const EXPECTED_WEB_VERSION = '0.17.2'

const usage = `Usage:
  npm run connect -- --suite "/absolute/path/to/suite" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600 [--key "/absolute/existing.pem"] [--apply]

Preview is the default and makes no writes. Re-run with --apply after reviewing the disclosure.`

export type ConnectOptions = {
  suite: string
  team: string
  browser: string
  viewport: string
  key?: string
  apply?: boolean
}

export type ConnectDeps = {
  dashboardRoot?: string
  homeDir?: string
  pack?: (dashboardRoot: string, stageDir: string) => string
  install?: (suiteRoot: string, tarballRelPath: string) => void
}

export type ConnectResult = {
  applied: boolean
  suiteRoot: string
  target: TeamTarget
  browser: string
  viewport: { width: number; height: number }
  tarballPath: string
  sidecarPath: string
  tarballSha256?: string
  connectionPath: string
  privateKeyFile: string
  publicSpkiFile: string
  keyMode: 'generate' | 'reuse-generated' | 'existing'
  runnerId?: string
  snippet: string
  output: string
}

type SuiteManifest = {
  type?: unknown
  dependencies?: Record<string, unknown>
  devDependencies?: Record<string, unknown>
}

function sha256(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function sha512Integrity(value: Uint8Array): string {
  return `sha512-${createHash('sha512').update(value).digest('base64')}`
}

function runnerIdFromFingerprint(fingerprint: string): string {
  return `suite-${fingerprint.slice(0, 20)}`
}

function parseSha256Line(text: string): { hash: string; target: string } {
  const lines = text.split(/\r?\n/).filter(Boolean)
  if (lines.length !== 1) throw new ConnectionError('expected a single SHA-256 checksum line')
  const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(lines[0])
  if (!match) throw new ConnectionError('invalid SHA-256 checksum format')
  return { hash: match[1], target: match[2] }
}

async function validateOrCreateKeyDirs(resolvedHome: string, keyDir: string, create: boolean): Promise<void> {
  const configDir = join(resolvedHome, '.config')
  const configStat = await lstat(configDir).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (configStat) {
    await assertRealDirectory(configDir)
  } else if (create) {
    await mkdir(configDir, { mode: 0o700 })
    await assertRealDirectory(configDir, true)
  }

  const ownedDirs = [
    join(configDir, 'e2e-flow'),
    join(configDir, 'e2e-flow', 'runners'),
    keyDir,
  ]
  for (const dir of ownedDirs) {
    const stat = await lstat(dir).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    if (stat) {
      // Never silently chmod existing key storage directories; require owner-only permissions up front.
      await assertRealDirectory(dir, true)
    } else if (create) {
      await mkdir(dir, { mode: 0o700 })
      await assertRealDirectory(dir, true)
    }
  }
}

async function assertNotSymlinkIfPresent(filePath: string, expectedType: 'file' | 'dir'): Promise<boolean> {
  const normalized = resolve(filePath)
  const stat = await lstat(normalized).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (!stat) return false
  if (stat.isSymbolicLink()) throw new ConnectionError(`refusing to use symbolic link: ${normalized}`)
  if (expectedType === 'file' && (!stat.isFile() || stat.nlink !== 1)) {
    throw new ConnectionError(`expected a regular unlinked file: ${normalized}`)
  }
  if (expectedType === 'dir' && !stat.isDirectory()) {
    throw new ConnectionError(`expected a directory: ${normalized}`)
  }
  const real = await realpath(normalized)
  if (real !== normalized) {
    throw new ConnectionError(`path traverses a symbolic link: ${normalized}`)
  }
  return true
}

function readDependencySpec(manifest: SuiteManifest, name: string): string | undefined {
  const dep = manifest.dependencies?.[name]
  const dev = manifest.devDependencies?.[name]
  if (dep !== undefined && dev !== undefined && dep !== dev) {
    throw new ConnectionError(`conflicting ${name} entries in dependencies and devDependencies`)
  }
  const value = dep ?? dev
  return typeof value === 'string' ? value : undefined
}

async function readInstalledPackageVersion(suiteRoot: string, packageName: string): Promise<string | null> {
  const file = join(suiteRoot, 'node_modules', ...packageName.split('/'), 'package.json')
  const stat = await lstat(file).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (!stat) return null
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new ConnectionError(`invalid installed package manifest for ${packageName}`)
  }
  const parsed = JSON.parse(await readFile(file, 'utf8')) as { version?: unknown }
  return typeof parsed.version === 'string' ? parsed.version : null
}

async function assertNotNpmWorkspace(suiteRoot: string, manifest: Record<string, unknown>): Promise<void> {
  if (Object.hasOwn(manifest, 'workspaces')) {
    throw new ConnectionError(
      'suite package.json declares npm workspaces; guided setup supports standalone npm suites only to avoid unpreviewed workspace manifest or lockfile changes (isolate the suite outside the workspace or install manually)',
    )
  }
  let current = dirname(suiteRoot)
  while (true) {
    const ancestorPkg = join(current, 'package.json')
    const stat = await lstat(ancestorPkg).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new ConnectionError(`cannot inspect ancestor package.json at ${ancestorPkg} to verify workspace boundaries`)
    })
    if (stat) {
      let parsed: unknown
      try {
        const bytes = await readRegularFileStrict(ancestorPkg, { maxBytes: 1_048_576 })
        parsed = JSON.parse(bytes.toString('utf8'))
      } catch {
        throw new ConnectionError(`cannot safely inspect ancestor package.json at ${ancestorPkg} to verify workspace boundaries`)
      }
      if (parsed && typeof parsed === 'object' && Object.hasOwn(parsed, 'workspaces')) {
        throw new ConnectionError(
          `ancestor ${ancestorPkg} declares npm workspaces; guided setup supports standalone npm suites only to avoid unpreviewed ancestor manifest or lockfile changes (isolate the suite outside the workspace or install manually)`,
        )
      }
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

async function validateSuite(suiteArg: string, dashboardRoot: string): Promise<{
  suiteRoot: string
  gitRoot: string | null
  manifest: SuiteManifest
  expectedSpec: string
}> {
  if (!isAbsolute(suiteArg)) {
    throw new ConnectionError('--suite must be an absolute path to an existing separate ESM npm suite')
  }
  const suiteRoot = await assertRealDirectory(suiteArg)
  if (isInside(suiteRoot, dashboardRoot) || isInside(dashboardRoot, suiteRoot)) {
    throw new ConnectionError('--suite must be a separate directory outside the dashboard checkout')
  }
  const pkgPath = join(suiteRoot, 'package.json')
  let pkgBytes: Buffer
  try {
    pkgBytes = await readRegularFileStrict(pkgPath, { maxBytes: 1_048_576 })
  } catch {
    throw new ConnectionError('suite package.json is missing, linked, or unreadable')
  }
  let manifest: SuiteManifest & Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(pkgBytes.toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    manifest = parsed as SuiteManifest & Record<string, unknown>
  } catch {
    throw new ConnectionError('suite package.json is not valid JSON')
  }
  await assertNotNpmWorkspace(suiteRoot, manifest)
  if (manifest.type !== 'module') {
    throw new ConnectionError('suite package.json must set "type": "module" (trusted ESM project required)')
  }
  const e2eSpec = readDependencySpec(manifest, 'e2e')
  const webSpec = readDependencySpec(manifest, '@e2e-dev/web')
  if (e2eSpec !== EXPECTED_E2E_VERSION || webSpec !== EXPECTED_WEB_VERSION) {
    throw new ConnectionError(`suite package.json must declare e2e@${EXPECTED_E2E_VERSION} and @e2e-dev/web@${EXPECTED_WEB_VERSION}`)
  }
  const installedE2e = await readInstalledPackageVersion(suiteRoot, 'e2e')
  if (installedE2e !== null && installedE2e !== EXPECTED_E2E_VERSION) {
    throw new ConnectionError(`installed e2e version (${installedE2e}) does not match ${EXPECTED_E2E_VERSION}`)
  }
  const installedWeb = await readInstalledPackageVersion(suiteRoot, '@e2e-dev/web')
  if (installedWeb !== null && installedWeb !== EXPECTED_WEB_VERSION) {
    throw new ConnectionError(`installed @e2e-dev/web version (${installedWeb}) does not match ${EXPECTED_WEB_VERSION}`)
  }
  const expectedSpec = `file:vendor/${REPORTER_TARBALL_NAME}`
  if (manifest.dependencies?.['e2e-flow-reporter'] !== undefined) {
    throw new ConnectionError('suite already declares e2e-flow-reporter in dependencies; remove or review it before connecting')
  }
  const existingReporterSpec = manifest.devDependencies?.['e2e-flow-reporter']
  if (existingReporterSpec !== undefined && existingReporterSpec !== expectedSpec) {
    throw new ConnectionError('suite already declares a different e2e-flow-reporter dependency; refusing to clobber it')
  }
  await assertNotSymlinkIfPresent(join(suiteRoot, 'vendor'), 'dir')
  await assertNotSymlinkIfPresent(join(suiteRoot, 'vendor', REPORTER_TARBALL_NAME), 'file')
  await assertNotSymlinkIfPresent(join(suiteRoot, 'vendor', REPORTER_SIDECAR_NAME), 'file')
  await assertNotSymlinkIfPresent(join(suiteRoot, 'package-lock.json'), 'file')
  await assertNotSymlinkIfPresent(join(suiteRoot, '.e2e-flow'), 'dir')
  await assertNotSymlinkIfPresent(join(suiteRoot, CONNECTION_FILE), 'file')
  const gitRoot = await findGitRoot(suiteRoot)
  return { suiteRoot, gitRoot, manifest, expectedSpec }
}

function defaultPack(dashboardRoot: string, stageDir: string): string {
  return execFileSync(process.execPath, [join(dashboardRoot, 'extension/pack.mjs'), stageDir], {
    cwd: dashboardRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}

function defaultInstall(suiteRoot: string, tarballRelPath: string): void {
  execFileSync('npm', ['install', '--save-dev', '--ignore-scripts', tarballRelPath], {
    cwd: suiteRoot,
    stdio: 'inherit',
    env: { ...process.env, npm_config_ignore_scripts: 'true' },
  })
}

type ReporterLockState =
  | { status: 'absent' }
  | { status: 'matched' }
  | { status: 'mismatched'; detail: string }

async function inspectReporterLock(
  suiteRoot: string,
  expectedSpec: string,
  expectedIntegrity: string,
): Promise<ReporterLockState> {
  const lockPath = join(suiteRoot, 'package-lock.json')
  const lockExists = await assertNotSymlinkIfPresent(lockPath, 'file')
  if (!lockExists) return { status: 'absent' }
  let lock: {
    packages?: Record<string, {
      version?: unknown
      resolved?: unknown
      integrity?: unknown
      dependencies?: Record<string, unknown>
      devDependencies?: Record<string, unknown>
    }>
  }
  try {
    const lockBytes = await readRegularFileStrict(lockPath, { maxBytes: 16 * 1024 * 1024 })
    lock = JSON.parse(lockBytes.toString('utf8')) as typeof lock
  } catch {
    return { status: 'mismatched', detail: 'package-lock.json is unreadable or not valid JSON' }
  }
  const rootPkg = lock.packages?.['']
  const rootDep = rootPkg?.dependencies?.['e2e-flow-reporter']
  const rootSpec = rootPkg?.devDependencies?.['e2e-flow-reporter']
  const pkgEntry = lock.packages?.['node_modules/e2e-flow-reporter']
  if (rootDep === undefined && rootSpec === undefined && pkgEntry === undefined) {
    return { status: 'absent' }
  }
  if (rootDep !== undefined) {
    return { status: 'mismatched', detail: 'unexpected dependencies entry for e2e-flow-reporter' }
  }
  if (rootSpec !== expectedSpec) {
    return { status: 'mismatched', detail: `root devDependencies entry does not equal ${expectedSpec}` }
  }
  if (!pkgEntry || pkgEntry.version !== REPORTER_SOURCE_VERSION) {
    return { status: 'mismatched', detail: `node_modules/e2e-flow-reporter version does not equal ${REPORTER_SOURCE_VERSION}` }
  }
  if (pkgEntry.resolved !== expectedSpec) {
    return { status: 'mismatched', detail: `node_modules/e2e-flow-reporter resolved does not equal ${expectedSpec}` }
  }
  if (pkgEntry.integrity !== expectedIntegrity) {
    return { status: 'mismatched', detail: 'node_modules/e2e-flow-reporter integrity does not match verified tarball SHA-512' }
  }
  return { status: 'matched' }
}

async function verifyInstalledState(
  suiteRoot: string,
  expectedSpec: string,
  expectedIntegrity: string,
): Promise<void> {
  const pkgBytes = await readRegularFileStrict(join(suiteRoot, 'package.json'), { maxBytes: 1_048_576 })
  const manifest = JSON.parse(pkgBytes.toString('utf8')) as SuiteManifest
  if (manifest.devDependencies?.['e2e-flow-reporter'] !== expectedSpec) {
    throw new ConnectionError(`package.json did not record ${expectedSpec}`)
  }
  const lockState = await inspectReporterLock(suiteRoot, expectedSpec, expectedIntegrity)
  if (lockState.status === 'absent') {
    throw new ConnectionError('package-lock.json was not updated with the verified relative vendor tarball')
  }
  if (lockState.status === 'mismatched') {
    throw new ConnectionError(`package-lock.json failed reporter verification (${lockState.detail})`)
  }
  const [e2eVersion, webVersion, reporterVersion] = await Promise.all([
    readInstalledPackageVersion(suiteRoot, 'e2e'),
    readInstalledPackageVersion(suiteRoot, '@e2e-dev/web'),
    readInstalledPackageVersion(suiteRoot, 'e2e-flow-reporter'),
  ])
  if (e2eVersion !== EXPECTED_E2E_VERSION || webVersion !== EXPECTED_WEB_VERSION || reporterVersion !== REPORTER_SOURCE_VERSION) {
    throw new ConnectionError('installed peer or reporter versions do not match expected versions')
  }
}

function buildReporterSnippet(target: TeamTarget, browser: string, viewport: { width: number; height: number }): string {
  return [
    `import { flowReporter } from 'e2e-flow-reporter'`,
    '',
    '// Inside your existing defineConfig({ ... }), preserving any existing reporters',
    "// (keep 'list' if you previously relied on e2e's default console output):",
    'reporters: [',
    "  'list',",
    '  flowReporter({',
    `    team: '${target.teamUrl}',`,
    `    browser: '${browser}',`,
    `    viewport: { width: ${viewport.width}, height: ${viewport.height} },`,
    '  }),',
    '],',
  ].join('\n')
}

export async function runConnect(options: ConnectOptions, deps: ConnectDeps = {}): Promise<ConnectResult> {
  const dashboardRoot = await assertRealDirectory(deps.dashboardRoot ?? resolve(import.meta.dirname, '..'))
  if (!(await assertNotSymlinkIfPresent(join(dashboardRoot, 'extension/pack.mjs'), 'file'))) {
    throw new ConnectionError('dashboard checkout is missing extension/pack.mjs')
  }
  if (!deps.pack) {
    const tscExists = await lstat(join(dashboardRoot, 'node_modules/typescript/bin/tsc')).catch(() => null)
    if (!tscExists) {
      throw new ConnectionError('dashboard dependencies are not installed; run npm ci in the dashboard directory first')
    }
  }

  const target = parseTeamUrl(options.team)
  const browser = validateBrowser(options.browser)
  const viewport = parseViewport(options.viewport)
  const { suiteRoot, gitRoot, expectedSpec } = await validateSuite(options.suite, dashboardRoot)

  const forbiddenRoots = [suiteRoot, dashboardRoot, ...(gitRoot ? [gitRoot] : [])]
  const resolvedHome = await assertRealDirectory(deps.homeDir ?? homedir())
  const scopeHash = sha256(JSON.stringify([suiteRoot, target.origin, target.project])).slice(0, 16)
  const keyDir = join(resolvedHome, '.config', 'e2e-flow', 'runners', `${target.project}-${scopeHash}`)
  const generatedPrivateKeyPath = join(keyDir, 'upload.pem')
  const publicSpkiPath = join(keyDir, 'public.spki')

  for (const forbidden of forbiddenRoots) {
    if (isInside(keyDir, forbidden) || isInside(forbidden, keyDir)) {
      throw new ConnectionError('runner key storage under HOME overlaps the suite, repository, or dashboard; set HOME to a private directory outside those paths or move the suite before re-running')
    }
  }
  await validateOrCreateKeyDirs(resolvedHome, keyDir, false)

  let verifiedExistingKey: { realPath: string; spki: string; fingerprint: string } | undefined
  let keyMode: 'generate' | 'reuse-generated' | 'existing' = 'generate'
  if (options.key !== undefined) {
    verifiedExistingKey = await verifyPrivateKeyFile(options.key, forbiddenRoots)
    keyMode = 'existing'
  } else {
    const hasGeneratedKey = await lstat(generatedPrivateKeyPath).then(() => true, error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    })
    if (hasGeneratedKey) {
      verifiedExistingKey = await verifyPrivateKeyFile(generatedPrivateKeyPath, forbiddenRoots)
      keyMode = 'reuse-generated'
    }
  }

  const connectionPath = join(suiteRoot, CONNECTION_FILE)
  const hasExistingConnection = await assertNotSymlinkIfPresent(connectionPath, 'file')
  let existingConnection: TeamConnection | undefined
  if (hasExistingConnection) {
    existingConnection = await readTeamConnection(suiteRoot)
    if (existingConnection.project !== target.project ||
        existingConnection.origin !== target.origin ||
        existingConnection.host !== target.host ||
        existingConnection.teamUrl !== target.teamUrl ||
        existingConnection.browser !== browser ||
        existingConnection.viewport.width !== viewport.width ||
        existingConnection.viewport.height !== viewport.height) {
      throw new ConnectionError('suite already has a different guided Team connection; refusing to clobber existing settings')
    }
    if (verifiedExistingKey) {
      if (existingConnection.privateKeyFile !== verifiedExistingKey.realPath ||
          existingConnection.keyFingerprint !== verifiedExistingKey.fingerprint) {
        throw new ConnectionError('existing guided Team connection uses a different signing key; refusing to clobber it')
      }
    } else {
      throw new ConnectionError('existing guided Team connection references a signing key that was not found')
    }
  }

  const tarballPath = join(suiteRoot, 'vendor', REPORTER_TARBALL_NAME)
  const sidecarPath = join(suiteRoot, 'vendor', REPORTER_SIDECAR_NAME)
  const privateKeyFile = verifiedExistingKey ? verifiedExistingKey.realPath : generatedPrivateKeyPath
  const snippet = buildReporterSnippet(target, browser, viewport)

  if (!options.apply) {
    const previewRunnerId = verifiedExistingKey ? runnerIdFromFingerprint(verifiedExistingKey.fingerprint) : undefined
    const runnerIdLine = previewRunnerId
      ? `  Runner ID:           ${previewRunnerId} (derived from Ed25519 public key fingerprint)`
      : '  Runner ID:           assigned after key generation on --apply (derived from Ed25519 public key fingerprint)'
    const keySummary = keyMode === 'existing'
      ? `Verify existing Ed25519 private key: ${privateKeyFile} (write public SPKI copy to ${publicSpkiPath})`
      : keyMode === 'reuse-generated'
        ? `Reuse existing generated Ed25519 private key: ${privateKeyFile} (public SPKI: ${publicSpkiPath})`
        : `Generate new owner-only Ed25519 private key after install: ${privateKeyFile} (public SPKI: ${publicSpkiPath})`
    const output = [
      'Guided Team setup preview (no files modified; suite config was not evaluated).',
      '',
      'Trusted destination and target:',
      `  Suite root:          ${suiteRoot}`,
      `  Team project URL:    ${target.teamUrl}`,
      `  Team origin / host:  ${target.origin} (${target.host})`,
      `  Project slug:        ${target.project}`,
      `  Target environment:  ${browser} ${viewport.width}x${viewport.height}`,
      '',
      'Planned paths and changes with --apply:',
      `  Reporter tarball:    ${tarballPath}`,
      `  Checksum sidecar:    ${sidecarPath}`,
      `  Dependencies/lock:   ${join(suiteRoot, 'package.json')} ("e2e-flow-reporter": "${expectedSpec}") and ${join(suiteRoot, 'package-lock.json')} via npm install --save-dev --ignore-scripts`,
      `  Signing key:         ${keySummary}`,
      runnerIdLine,
      `  Connection file:     ${connectionPath} (private, nonsecret, mode 0600)`,
      '  Unchanged files:     .env.local, test files, and e2e.config.ts are NOT modified automatically.',
      '',
      'Evidence saved locally and delivered to the trusted Team project on ordinary test runs:',
      '  Included:            test/flow/step labels, status, durations, source locations, error messages, run/CI metadata, named checkpoint() data (if called), and native e2e screenshots (an existing project reference PNG may also be uploaded when a passing screenshot matcher has no attached actual image).',
      '  Optional observations: OFF by default (observeWeb is not enabled).',
      '  Not collected:       video files, trace files, private key files, and .env.local files are not collected as evidence; however, sensitive values embedded in test output, errors, or screenshots are not redacted (use synthetic data and mask sensitive content before capture).',
      '',
      'Reporter snippet to add manually to e2e.config.ts after --apply:',
      '',
      snippet,
      '',
      'Re-run with --apply to pack, verify checksums, install the reporter, prepare the key, and write the connection file.',
    ].join('\n')
    return {
      applied: false,
      suiteRoot,
      target,
      browser,
      viewport,
      tarballPath,
      sidecarPath,
      connectionPath,
      privateKeyFile,
      publicSpkiFile: publicSpkiPath,
      keyMode,
      runnerId: previewRunnerId,
      snippet,
      output,
    }
  }

  // --apply: 1. Stage pack via extension/pack.mjs and triple-check SHA-256 against bytes and sidecar.
  const stageDir = await mkdtemp(join(tmpdir(), 'e2e-flow-stage-'))
  let verifiedHash: string
  let verifiedIntegrity: string
  let stagedTarballBytes: Buffer
  let stagedSidecarText: string
  try {
    await assertRealDirectory(stageDir, true)
    const packRunner = deps.pack ?? defaultPack
    const packStdout = packRunner(dashboardRoot, stageDir)
    const printed = parseSha256Line(packStdout)
    const stagedTarball = join(stageDir, REPORTER_TARBALL_NAME)
    const stagedSidecar = join(stageDir, REPORTER_SIDECAR_NAME)
    if (resolve(printed.target) !== resolve(stagedTarball)) {
      throw new ConnectionError('pack:reporter produced an unexpected tarball path')
    }
    stagedTarballBytes = await readRegularFileStrict(stagedTarball, { maxBytes: 16 * 1024 * 1024 })
    const actualHash = sha256(stagedTarballBytes)
    const sidecarBytes = await readRegularFileStrict(stagedSidecar, { maxBytes: 4096 })
    stagedSidecarText = sidecarBytes.toString('utf8')
    const sidecar = parseSha256Line(stagedSidecarText)
    if (printed.hash !== actualHash || sidecar.hash !== actualHash || sidecar.target !== REPORTER_TARBALL_NAME) {
      throw new ConnectionError('staged reporter tarball failed SHA-256 verification before installation')
    }
    verifiedHash = actualHash
    verifiedIntegrity = sha512Integrity(stagedTarballBytes)
  } finally {
    await rm(stageDir, { recursive: true, force: true })
  }

  // 2. Detect preexisting stale/mismatched vendor, lockfile, or node_modules state BEFORE any writes or install.
  const preLockState = await inspectReporterLock(suiteRoot, expectedSpec, verifiedIntegrity)
  if (preLockState.status === 'mismatched') {
    throw new ConnectionError(`existing package-lock.json has a stale or mismatched e2e-flow-reporter record (${preLockState.detail}); refusing to clobber existing lockfile data`)
  }
  const existingTarball = await assertNotSymlinkIfPresent(tarballPath, 'file')
  if (existingTarball) {
    const existingBytes = await readRegularFileStrict(tarballPath, { maxBytes: 16 * 1024 * 1024 })
    if (sha256(existingBytes) !== verifiedHash) {
      throw new ConnectionError(`existing ${tarballPath} differs from verified build; refusing to clobber it`)
    }
  }
  const existingSidecar = await assertNotSymlinkIfPresent(sidecarPath, 'file')
  if (existingSidecar) {
    const existingSidecarBytes = await readRegularFileStrict(sidecarPath, { maxBytes: 4096 })
    const parsedExisting = parseSha256Line(existingSidecarBytes.toString('utf8'))
    if (parsedExisting.hash !== verifiedHash || parsedExisting.target !== REPORTER_TARBALL_NAME) {
      throw new ConnectionError(`existing ${sidecarPath} differs from verified build; refusing to clobber it`)
    }
  }
  const preInstalledReporter = await readInstalledPackageVersion(suiteRoot, 'e2e-flow-reporter')
  if (preInstalledReporter !== null && preInstalledReporter !== REPORTER_SOURCE_VERSION) {
    throw new ConnectionError(`existing node_modules/e2e-flow-reporter version (${preInstalledReporter}) differs from ${REPORTER_SOURCE_VERSION}; refusing to clobber it`)
  }
  if (preInstalledReporter === REPORTER_SOURCE_VERSION && preLockState.status === 'absent' && !existingTarball) {
    throw new ConnectionError('existing node_modules/e2e-flow-reporter has no matching vendor tarball or lockfile record; refusing to clobber stale installation')
  }

  // Copy verified tarball and sidecar into suite vendor/.
  const vendorDir = join(suiteRoot, 'vendor')
  await mkdir(vendorDir, { recursive: true })
  await assertRealDirectory(vendorDir)
  if (!existingTarball) {
    await writeFile(tarballPath, stagedTarballBytes, { mode: 0o644, flag: 'wx' })
  }
  if (!existingSidecar) {
    await writeFile(sidecarPath, stagedSidecarText, { mode: 0o644, flag: 'wx' })
  }

  // Re-verify vendor tarball bytes before invoking npm install.
  const vendorTarballBytes = await readRegularFileStrict(tarballPath, { maxBytes: 16 * 1024 * 1024 })
  if (sha256(vendorTarballBytes) !== verifiedHash) {
    throw new ConnectionError('vendor tarball checksum changed before install')
  }

  // 3. Install relative file:vendor/ tarball without lifecycle scripts (skip only when package.json, lockfile, and node_modules all match).
  const currentPkgBytes = await readRegularFileStrict(join(suiteRoot, 'package.json'), { maxBytes: 1_048_576 })
  const currentManifest = JSON.parse(currentPkgBytes.toString('utf8')) as SuiteManifest
  const alreadyInstalled = currentManifest.devDependencies?.['e2e-flow-reporter'] === expectedSpec &&
    preLockState.status === 'matched' &&
    preInstalledReporter === REPORTER_SOURCE_VERSION
  if (!alreadyInstalled) {
    const installer = deps.install ?? defaultInstall
    installer(suiteRoot, `./vendor/${REPORTER_TARBALL_NAME}`)
  }
  await verifyInstalledState(suiteRoot, expectedSpec, verifiedIntegrity)

  // 4. Generate or verify Ed25519 private key outside suite/repo/dashboard AFTER installation.
  await validateOrCreateKeyDirs(resolvedHome, keyDir, true)
  for (const forbidden of forbiddenRoots) {
    if (isInside(keyDir, forbidden) || isInside(forbidden, keyDir)) {
      throw new ConnectionError('runner key storage under HOME overlaps the suite, repository, or dashboard')
    }
  }

  let finalKey: { realPath: string; spki: string; fingerprint: string }
  if (verifiedExistingKey) {
    finalKey = verifiedExistingKey
  } else {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    await writeFile(generatedPrivateKeyPath, pem, { mode: 0o600, flag: 'wx' })
    finalKey = await verifyPrivateKeyFile(generatedPrivateKeyPath, forbiddenRoots)
    if (finalKey.spki !== spki) throw new ConnectionError('generated signing key verification failed')
  }

  const spkiExists = await assertNotSymlinkIfPresent(publicSpkiPath, 'file')
  if (spkiExists) {
    const existingSpki = (await readRegularFileStrict(publicSpkiPath, { maxBytes: 4096, ownerOnly: true }))
      .toString('utf8').trim()
    if (existingSpki !== finalKey.spki) {
      throw new ConnectionError(`existing ${publicSpkiPath} does not match signing key; refusing to clobber it`)
    }
  } else {
    await writeFile(publicSpkiPath, `${finalKey.spki}\n`, { mode: 0o600, flag: 'wx' })
  }

  // 5. Persist private scoped nonsecret connection file without modifying .env.local, tests, or config.
  const connection: TeamConnection = {
    version: 1,
    mode: 'team-guided',
    project: target.project,
    origin: target.origin,
    host: target.host,
    teamUrl: target.teamUrl,
    browser,
    viewport,
    privateKeyFile: finalKey.realPath,
    publicSpkiFile: publicSpkiPath,
    keyFingerprint: finalKey.fingerprint,
  }
  const flowDir = join(suiteRoot, '.e2e-flow')
  await mkdir(flowDir, { recursive: true, mode: 0o700 })
  await assertRealDirectory(flowDir)
  if (existingConnection) {
    if (JSON.stringify(existingConnection) !== JSON.stringify(connection)) {
      throw new ConnectionError('existing guided Team connection differs; refusing to overwrite it')
    }
  } else {
    await writePrivateJsonAtomic(connectionPath, connection)
  }

  const runnerId = runnerIdFromFingerprint(finalKey.fingerprint)

  const keyNote = keyMode === 'existing'
    ? `Verified existing Ed25519 private key: ${finalKey.realPath}`
    : keyMode === 'reuse-generated'
      ? `Reused existing generated Ed25519 private key: ${finalKey.realPath}`
      : `Generated dedicated Ed25519 private key: ${finalKey.realPath}`

  const registerNote = keyMode === 'existing'
    ? '1. If this key is not already registered on the Team server, transfer only the public SPKI file above to your Team operator (never transfer the private key). On the Team server, the operator registers it from a server-side path:'
    : '1. Transfer only the public SPKI file above to your Team operator (never transfer the private key). On the Team server, the operator registers it from a server-side path:'

  const output = [
    'Guided Team connection ready.',
    '',
    `Verified tarball SHA-256: ${verifiedHash}`,
    `Reporter tarball:         ${tarballPath}`,
    `Checksum sidecar:         ${sidecarPath}`,
    `Connection file:          ${connectionPath}`,
    keyNote,
    `Public SPKI file:         ${publicSpkiPath}`,
    `Runner ID:                ${runnerId}`,
    '',
    'Next steps:',
    registerNote,
    `   npm run team:admin -- runner ${target.project} ${runnerId} < /absolute/server/path/to/public.spki`,
    '',
    '2. Add this import and reporter entry manually to e2e.config.ts (never written automatically):',
    '',
    snippet,
    '',
    '3. Keep .e2e/ and .e2e-flow/ private and untracked in Git. If your Team server uses a private CA, set NODE_EXTRA_CA_CERTS before running your ordinary suite test command.',
  ].join('\n')

  return {
    applied: true,
    suiteRoot,
    target,
    browser,
    viewport,
    tarballPath,
    sidecarPath,
    tarballSha256: verifiedHash,
    connectionPath,
    privateKeyFile: finalKey.realPath,
    publicSpkiFile: publicSpkiPath,
    keyMode,
    runnerId,
    snippet,
    output,
  }
}

async function main(argv: string[]): Promise<void> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        suite: { type: 'string' },
        team: { type: 'string' },
        browser: { type: 'string' },
        viewport: { type: 'string' },
        key: { type: 'string' },
        apply: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
  } catch {
    throw new ConnectionError(usage)
  }
  if (parsed.values.help) {
    console.log(usage)
    return
  }
  const { suite, team, browser, viewport, key, apply } = parsed.values
  if (!suite || !team || !browser || !viewport) {
    throw new ConnectionError(usage)
  }
  const result = await runConnect({ suite, team, browser, viewport, key, apply })
  console.log(result.output)
}

if (import.meta.main) {
  process.umask(0o077)
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof ConnectionError ? error.message : 'Guided Team setup failed. Check paths, versions, and permissions.')
    process.exitCode = 1
  })
}
