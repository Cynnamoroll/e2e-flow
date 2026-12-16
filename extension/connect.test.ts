import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto'
import { once } from 'node:events'
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Report } from 'e2e'
import { runSchema } from '../shared/schema.ts'
import { uploadMessage } from '../shared/upload-signature.ts'
import {
  EXPECTED_E2E_VERSION,
  EXPECTED_WEB_VERSION,
  REPORTER_SIDECAR_NAME,
  REPORTER_SOURCE_VERSION,
  REPORTER_TARBALL_NAME,
  runConnect,
} from './connect.ts'
import {
  BINDING_FILE,
  CONNECTION_FILE,
  createGuidedRunId,
  isGuidedBundle,
  isGuidedRunId,
  parseTeamUrl,
  writeBundleBinding,
  type TeamTarget,
} from './connection.ts'
import { flowReporter, record } from './reporter.ts'
import { retry } from './retry.ts'
import { digest, root as bundleRoot, uploadGuided } from './upload.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const pngHash = digest(png)

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function sha512Integrity(bytes: Uint8Array): string {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`
}

function makeReport(status: 'passed' | 'failed' = 'passed'): Report {
  return {
    run: {
      id: 'source-run-1',
      startedAt: '2026-12-15T19:00:00Z',
      durationMs: 25,
      status,
      project: { id: 'paper-receipts' },
      serialGroups: [],
      results: [{
        id: 'receipt-total',
        selected: true,
        platform: 'web',
        status,
        titlePath: ['Receipt total'],
        file: 'tests/order.e2e.ts',
        testId: 'tests/order.e2e.ts::Receipt total',
        targetId: 'chromium',
        attempts: [{
          id: 'attempt-1',
          durationMs: 25,
          status,
          artifacts: [{
            id: 'shot-1',
            kind: 'screenshot',
            mediaType: 'image/png',
            redaction: 'complete',
            path: 'shot.png',
            size: png.length,
            sha256: pngHash,
          }],
          steps: [{
            index: 0,
            id: 'step-0',
            kind: 'app',
            api: 'app.screenshot',
            label: 'Capture',
            status,
            durationMs: 10,
            artifacts: ['shot-1'],
          }],
        }],
      }],
    },
  } as unknown as Report
}

async function createFakeSuite(t: TestContext, extraPkg: Record<string, unknown> = {}) {
  const base = await mkdtemp(join(tmpdir(), 'flow-connect-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const homeDir = join(base, 'home')
  const suiteRoot = join(base, 'suite')
  await mkdir(homeDir, { recursive: true, mode: 0o700 })
  await mkdir(suiteRoot, { recursive: true })
  const pkg = {
    name: 'synthetic-suite',
    private: true,
    type: 'module',
    scripts: { 'test:web': 'e2e run' },
    devDependencies: {
      e2e: EXPECTED_E2E_VERSION,
      '@e2e-dev/web': EXPECTED_WEB_VERSION,
    },
    ...extraPkg,
  }
  await writeFile(join(suiteRoot, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
  // Must never be evaluated by connect.
  await writeFile(join(suiteRoot, 'e2e.config.ts'), 'throw new Error("suite config must never be evaluated")\n')
  return { base, homeDir, suiteRoot }
}

function makeMockPackAndInstall(tarballBytes = Buffer.from('synthetic-tarball-bytes'), corruptSidecar = false) {
  const expectedHash = sha256(tarballBytes)
  const expectedSpec = `file:vendor/${REPORTER_TARBALL_NAME}`
  return {
    expectedHash,
    expectedSpec,
    pack(_dashboardRoot: string, stageDir: string) {
      const tarball = join(stageDir, REPORTER_TARBALL_NAME)
      const sidecar = join(stageDir, REPORTER_SIDECAR_NAME)
      // Sync helpers via dynamic fs not needed; write via execFileSync-style sync node fs?
      // Use import-free closure? We can use writeFileSync from node:fs!
      throw new Error(`use createMockDeps instead: ${tarball} ${sidecar}`)
    },
  }
}

async function createMockDeps(homeDir: string, options: {
  tarballBytes?: Buffer
  printedHashOverride?: string
  sidecarHashOverride?: string
  lockIntegrityOverride?: string | null
  lockResolvedOverride?: string
  installSpy?: (suiteRoot: string, relPath: string) => void
} = {}) {
  const { writeFileSync, mkdirSync, readFileSync } = await import('node:fs')
  const tarballBytes = options.tarballBytes ?? Buffer.from('synthetic-reporter-tarball-v1')
  const actualHash = sha256(tarballBytes)
  const actualIntegrity = sha512Integrity(tarballBytes)
  const expectedSpec = `file:vendor/${REPORTER_TARBALL_NAME}`
  let packCalls = 0
  let installCalls = 0

  return {
    actualHash,
    actualIntegrity,
    expectedSpec,
    counts: () => ({ packCalls, installCalls }),
    deps: {
      homeDir,
      pack(_dashboardRoot: string, stageDir: string): string {
        packCalls++
        const tarball = join(stageDir, REPORTER_TARBALL_NAME)
        const sidecar = join(stageDir, REPORTER_SIDECAR_NAME)
        writeFileSync(tarball, tarballBytes)
        writeFileSync(sidecar, `${options.sidecarHashOverride ?? actualHash}  ${REPORTER_TARBALL_NAME}\n`)
        return `${options.printedHashOverride ?? actualHash}  ${tarball}\n`
      },
      install(suiteRoot: string, tarballRelPath: string): void {
        installCalls++
        options.installSpy?.(suiteRoot, tarballRelPath)
        const pkgPath = join(suiteRoot, 'package.json')
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
          devDependencies?: Record<string, string>
        }
        pkg.devDependencies = { ...(pkg.devDependencies ?? {}), 'e2e-flow-reporter': expectedSpec }
        writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)
        const reporterLock: Record<string, unknown> = {
          version: REPORTER_SOURCE_VERSION,
          resolved: options.lockResolvedOverride ?? expectedSpec,
        }
        if (options.lockIntegrityOverride !== null) {
          reporterLock.integrity = options.lockIntegrityOverride ?? actualIntegrity
        }
        writeFileSync(join(suiteRoot, 'package-lock.json'), JSON.stringify({
          lockfileVersion: 3,
          packages: {
            '': { devDependencies: pkg.devDependencies },
            'node_modules/e2e-flow-reporter': reporterLock,
          },
        }, null, 2) + '\n')
        mkdirSync(join(suiteRoot, 'node_modules/e2e'), { recursive: true })
        mkdirSync(join(suiteRoot, 'node_modules/@e2e-dev/web'), { recursive: true })
        mkdirSync(join(suiteRoot, 'node_modules/e2e-flow-reporter'), { recursive: true })
        writeFileSync(join(suiteRoot, 'node_modules/e2e/package.json'), JSON.stringify({ version: EXPECTED_E2E_VERSION }))
        writeFileSync(join(suiteRoot, 'node_modules/@e2e-dev/web/package.json'), JSON.stringify({ version: EXPECTED_WEB_VERSION }))
        writeFileSync(join(suiteRoot, 'node_modules/e2e-flow-reporter/package.json'), JSON.stringify({ version: REPORTER_SOURCE_VERSION }))
      },
    },
  }
}

test('parseTeamUrl accepts canonical HTTPS /p/slug URLs and rejects trailing DNS dots, demo aliases and noncanonical forms', () => {
  assert.deepEqual(parseTeamUrl('https://flow.example.invalid:9443/p/alpha'), {
    project: 'alpha',
    origin: 'https://flow.example.invalid:9443',
    host: 'flow.example.invalid:9443',
    teamUrl: 'https://flow.example.invalid:9443/p/alpha',
  })
  assert.deepEqual(parseTeamUrl('https://127.0.0.1:9443/p/team-1'), {
    project: 'team-1',
    origin: 'https://127.0.0.1:9443',
    host: '127.0.0.1:9443',
    teamUrl: 'https://127.0.0.1:9443/p/team-1',
  })

  for (const invalid of [
    'http://127.0.0.1:5173/p/alpha',
    'http://flow.example.invalid:9443/p/alpha',
    'https://flow.example.invalid:9443',
    'https://flow.example.invalid:9443/',
    'https://flow.example.invalid:9443/p/alpha/',
    'https://flow.example.invalid:443/p/alpha',
    'https://FLOW.example.invalid:9443/p/alpha',
    'https://flow.example.invalid:9443/p/%61lpha',
    'https://flow.example.invalid:9443/p/../p/alpha',
    'https://flow.example.invalid:9443/p/alpha/runs',
    'https://user:pass@flow.example.invalid:9443/p/alpha',
    'https://user@flow.example.invalid:9443/p/alpha',
    'https://flow.example.invalid:9443/p/alpha?x=1',
    'https://flow.example.invalid:9443/p/alpha#map',
    'https://flow.example.invalid:0/p/alpha',
    'https://flow.example.invalid.:9443/p/alpha',
    'https://flow.example.invalid./p/alpha',
    'https://e2e-flow.vercel.app/',
    'https://e2e-flow.vercel.app/p/kestrel',
    'https://e2e-flow.vercel.app./p/alpha',
    'https://preview-kestrel.vercel.app/p/alpha',
    'https://demo-alias.vercel.sh/p/alpha',
    'https://demo-alias.now.sh/p/alpha',
    'https://0.0.0.0:9443/p/alpha',
    'https://flow.example.invalid:9443/p/Alpha',
    'https://flow.example.invalid:9443/p/1alpha',
    `https://flow.example.invalid:9443/p/${'a'.repeat(49)}`,
  ]) {
    assert.throws(() => parseTeamUrl(invalid), /Team|demo|canonical|slug|hostname/i, invalid)
  }
})

test('connect preview makes zero writes, refuses unsafe key directories without chmodding, and validates overlapping HOME accurately', async t => {
  const { base, homeDir, suiteRoot } = await createFakeSuite(t)
  const mock = await createMockDeps(homeDir)
  const team = 'https://flow.example.invalid:9443/p/alpha'

  // Preview succeeds without writing files or evaluating e2e.config.ts.
  const preview = await runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
  }, mock.deps)
  assert.equal(preview.applied, false)
  assert.equal(preview.runnerId, undefined)
  assert.deepEqual(mock.counts(), { packCalls: 0, installCalls: 0 })
  assert.match(preview.output, /Preview|preview/)
  assert.match(preview.output, /assigned after key generation on --apply/)
  assert.match(preview.output, /Optional observations: OFF/)
  assert.match(preview.output, /native e2e screenshots/)
  assert.match(preview.output, /existing project reference PNG may also be uploaded/)
  assert.match(preview.output, /not collected as evidence/)
  assert.match(preview.output, /not redacted/)
  assert.match(preview.output, /team: 'https:\/\/flow\.example\.invalid:9443\/p\/alpha'/)
  assert.match(preview.output, /'list'/)
  assert.doesNotMatch(preview.output, /'junit'/)
  assert.doesNotMatch(preview.output, /PRIVATE KEY/)
  await assert.rejects(lstat(join(suiteRoot, 'vendor')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(suiteRoot, '.e2e-flow')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(homeDir, '.config')), { code: 'ENOENT' })

  // Path alias protection for --suite.
  const alias = join(base, 'suite-link')
  await symlink(suiteRoot, alias)
  await assert.rejects(runConnect({
    suite: alias,
    team,
    browser: 'chromium',
    viewport: '900x600',
  }, mock.deps), /symbolic link/)

  // Reject suite inside dashboard checkout.
  await assert.rejects(runConnect({
    suite: resolve('examples/team-ci'),
    team,
    browser: 'chromium',
    viewport: '900x600',
  }, mock.deps), /separate directory/)

  // Reject unsafe existing key storage directory without silently chmodding it.
  const unsafeKeyParent = join(homeDir, '.config', 'e2e-flow')
  await mkdir(unsafeKeyParent, { recursive: true, mode: 0o755 })
  await chmod(unsafeKeyParent, 0o755)
  await assert.rejects(runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, mock.deps), /owner-only/)
  const afterStat = await lstat(unsafeKeyParent)
  assert.equal(afterStat.mode & 0o777, 0o755, 'connect must never silently chmod existing key storage dirs')
  await rm(join(homeDir, '.config'), { recursive: true, force: true })

  // Overlapping HOME (enclosing .git repo in homeDir) fails with accurate HOME advice, not broken --key advice.
  const overlappingHome = join(base, 'repo-home')
  const nestedSuite = join(overlappingHome, 'apps/suite')
  await mkdir(join(overlappingHome, '.git'), { recursive: true })
  await mkdir(nestedSuite, { recursive: true })
  await writeFile(join(nestedSuite, 'package.json'), await readFile(join(suiteRoot, 'package.json')))
  await assert.rejects(
    runConnect({
      suite: nestedSuite,
      team,
      browser: 'chromium',
      viewport: '900x600',
    }, { ...mock.deps, homeDir: overlappingHome }),
    (error: unknown) => {
      assert(error instanceof Error)
      assert.match(error.message, /HOME/)
      assert.doesNotMatch(error.message, /pass --key/)
      return true
    },
  )
})

test('connect --apply verifies staged checksums before install, generates key after install, supports idempotent resume, and never clobbers', async t => {
  const { base, homeDir, suiteRoot } = await createFakeSuite(t)
  const team = 'https://flow.example.invalid:9443/p/alpha'

  // Checksum mismatch between printed digest and staged bytes aborts before touching suite or generating keys.
  const badMock = await createMockDeps(homeDir, { printedHashOverride: '0'.repeat(64) })
  await assert.rejects(runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, badMock.deps), /SHA-256 verification/)
  assert.deepEqual(badMock.counts(), { packCalls: 1, installCalls: 0 })
  await assert.rejects(lstat(join(suiteRoot, 'vendor')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(homeDir, '.config')), { code: 'ENOENT' })

  // Happy apply: packs, verifies, installs, generates owner-only key AFTER install, prints server-side path only.
  const order: string[] = []
  const mock = await createMockDeps(homeDir, {
    installSpy() { order.push('install') },
  })
  const first = await runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, mock.deps)
  assert.equal(first.applied, true)
  assert.match(first.runnerId ?? '', /^suite-[0-9a-f]{20}$/)
  assert.deepEqual(order, ['install'])
  assert.equal(first.tarballSha256, mock.actualHash)
  assert.doesNotMatch(first.output, /PRIVATE KEY/)
  assert.ok(first.output.includes(`Public SPKI file:         ${first.publicSpkiFile}`))
  assert.ok(first.output.includes(`Runner ID:                ${first.runnerId}`))
  assert.ok(first.output.includes(`/absolute/server/path/to/public.spki`))
  assert.ok(!first.output.includes(`< "${first.publicSpkiFile}"`), 'team:admin command must not use runner-side path')
  assert.equal((await lstat(first.privateKeyFile)).mode & 0o777, 0o600)
  await assert.rejects(lstat(join(suiteRoot, '.env.local')), { code: 'ENOENT' })
  assert.equal(await readFile(join(suiteRoot, 'e2e.config.ts'), 'utf8'), 'throw new Error("suite config must never be evaluated")\n')

  // Repeat --apply is safely idempotent (does not reinstall or replace key/connection) and keeps the same runner ID.
  const second = await runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, mock.deps)
  assert.equal(second.keyMode, 'reuse-generated')
  assert.equal(second.privateKeyFile, first.privateKeyFile)
  assert.equal(second.runnerId, first.runnerId)
  assert.equal(mock.counts().installCalls, 1)

  // Refuses to clobber existing connection with a different Team project.
  await assert.rejects(runConnect({
    suite: suiteRoot,
    team: 'https://flow.example.invalid:9443/p/bravo',
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, mock.deps), /refusing to clobber/)

  // Refuses to clobber differing tarball in vendor/.
  const tamperedMock = await createMockDeps(homeDir, { tarballBytes: Buffer.from('different-tarball-bytes') })
  await assert.rejects(runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, tamperedMock.deps), /refusing to clobber/)

  // Existing registered --key path outside suite/repo works without touching --key's directory.
  const { suiteRoot: suite2, homeDir: home2 } = await createFakeSuite(t)
  const extKeyDir = join(base, 'external-keys')
  await mkdir(extKeyDir, { mode: 0o700 })
  const extKeyPath = join(extKeyDir, 'registered.pem')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  await writeFile(extKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const expectedSpki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const mock2 = await createMockDeps(home2)
  const existingResult = await runConnect({
    suite: suite2,
    team,
    browser: 'chromium',
    viewport: '900x600',
    key: extKeyPath,
    apply: true,
  }, mock2.deps)
  assert.equal(existingResult.keyMode, 'existing')
  assert.equal(existingResult.privateKeyFile, extKeyPath)
  assert.equal(existingResult.runnerId, `suite-${sha256(expectedSpki).slice(0, 20)}`)
  assert.equal((await readFile(existingResult.publicSpkiFile, 'utf8')).trim(), expectedSpki)
  assert.doesNotMatch(existingResult.output, /PRIVATE KEY/)
})

test('connect refuses npm workspaces in suite or ancestor package.json with zero writes', async t => {
  const team = 'https://flow.example.invalid:9443/p/alpha'

  // 1. Suite package.json declares workspaces.
  const { homeDir, suiteRoot } = await createFakeSuite(t, { workspaces: ['packages/*'] })
  const mock = await createMockDeps(homeDir)
  for (const apply of [false, true]) {
    await assert.rejects(runConnect({
      suite: suiteRoot,
      team,
      browser: 'chromium',
      viewport: '900x600',
      apply,
    }, mock.deps), /workspaces/)
  }
  assert.deepEqual(mock.counts(), { packCalls: 0, installCalls: 0 })
  await assert.rejects(lstat(join(suiteRoot, 'vendor')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(suiteRoot, '.e2e-flow')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(homeDir, '.config')), { code: 'ENOENT' })

  // 2. Ancestor package.json declares workspaces above a nested suite.
  const base = await mkdtemp(join(tmpdir(), 'flow-ws-ancestor-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const ancestorHome = join(base, 'home')
  const monorepo = join(base, 'monorepo')
  const nestedSuite = join(monorepo, 'suites/web')
  await mkdir(ancestorHome, { recursive: true, mode: 0o700 })
  await mkdir(nestedSuite, { recursive: true })
  const ancestorPkgText = JSON.stringify({ name: 'root-ws', private: true, workspaces: ['suites/*'] }, null, 2) + '\n'
  await writeFile(join(monorepo, 'package.json'), ancestorPkgText)
  const suitePkgText = JSON.stringify({
    name: 'nested-web',
    private: true,
    type: 'module',
    devDependencies: { e2e: EXPECTED_E2E_VERSION, '@e2e-dev/web': EXPECTED_WEB_VERSION },
  }, null, 2) + '\n'
  await writeFile(join(nestedSuite, 'package.json'), suitePkgText)
  await writeFile(join(nestedSuite, 'e2e.config.ts'), 'throw new Error("must not evaluate")\n')
  const mock2 = await createMockDeps(ancestorHome)
  for (const apply of [false, true]) {
    await assert.rejects(runConnect({
      suite: nestedSuite,
      team,
      browser: 'chromium',
      viewport: '900x600',
      apply,
    }, mock2.deps), /ancestor.*workspaces/)
  }
  assert.deepEqual(mock2.counts(), { packCalls: 0, installCalls: 0 })
  assert.equal(await readFile(join(monorepo, 'package.json'), 'utf8'), ancestorPkgText)
  assert.equal(await readFile(join(nestedSuite, 'package.json'), 'utf8'), suitePkgText)
  await assert.rejects(lstat(join(nestedSuite, 'vendor')), { code: 'ENOENT' })
  await assert.rejects(lstat(join(ancestorHome, '.config')), { code: 'ENOENT' })
})

test('connect rejects stale or missing lock integrity and wrong resolution before or after install, while supporting interrupted-install resume', async t => {
  const team = 'https://flow.example.invalid:9443/p/alpha'
  const expectedSpec = `file:vendor/${REPORTER_TARBALL_NAME}`

  // 1. Preexisting stale/missing integrity or wrong resolved in package-lock.json fails BEFORE writing vendor/ or installing.
  for (const [label, lockEntry] of [
    ['missing integrity', { version: REPORTER_SOURCE_VERSION, resolved: expectedSpec }],
    ['stale integrity', { version: REPORTER_SOURCE_VERSION, resolved: expectedSpec, integrity: sha512Integrity(Buffer.from('stale')) }],
    ['wrong resolved', { version: REPORTER_SOURCE_VERSION, resolved: 'https://registry.example.invalid/reporter.tgz', integrity: sha512Integrity(Buffer.from('synthetic-reporter-tarball-v1')) }],
  ] as const) {
    const { homeDir, suiteRoot } = await createFakeSuite(t)
    await writeFile(join(suiteRoot, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { devDependencies: { e2e: EXPECTED_E2E_VERSION, '@e2e-dev/web': EXPECTED_WEB_VERSION, 'e2e-flow-reporter': expectedSpec } },
        'node_modules/e2e-flow-reporter': lockEntry,
      },
    }, null, 2) + '\n')
    const mock = await createMockDeps(homeDir)
    await assert.rejects(runConnect({
      suite: suiteRoot,
      team,
      browser: 'chromium',
      viewport: '900x600',
      apply: true,
    }, mock.deps), /stale or mismatched e2e-flow-reporter record/, label)
    assert.deepEqual(mock.counts(), { packCalls: 1, installCalls: 0 }, label)
    await assert.rejects(lstat(join(suiteRoot, 'vendor')), { code: 'ENOENT' }, label)
    await assert.rejects(lstat(join(homeDir, '.config')), { code: 'ENOENT' }, label)
  }

  // 2. Post-install verification rejects missing integrity or wrong resolved BEFORE key generation or connection write.
  for (const [label, overrides] of [
    ['post-install missing integrity', { lockIntegrityOverride: null }],
    ['post-install stale integrity', { lockIntegrityOverride: sha512Integrity(Buffer.from('wrong')) }],
    ['post-install wrong resolved', { lockResolvedOverride: `vendor/${REPORTER_TARBALL_NAME}` }],
  ] as const) {
    const { homeDir, suiteRoot } = await createFakeSuite(t)
    const mock = await createMockDeps(homeDir, overrides)
    await assert.rejects(runConnect({
      suite: suiteRoot,
      team,
      browser: 'chromium',
      viewport: '900x600',
      apply: true,
    }, mock.deps), /failed reporter verification/, label)
    await assert.rejects(lstat(join(homeDir, '.config')), { code: 'ENOENT' }, label)
    await assert.rejects(lstat(join(suiteRoot, CONNECTION_FILE)), { code: 'ENOENT' }, label)
  }

  // 3. Legitimate interrupted-install resume: verified vendor tarball and sidecar already exist, lockfile has no reporter record yet.
  const { homeDir, suiteRoot } = await createFakeSuite(t)
  const tarballBytes = Buffer.from('synthetic-reporter-tarball-v1')
  const tarballHash = sha256(tarballBytes)
  await mkdir(join(suiteRoot, 'vendor'), { recursive: true })
  await writeFile(join(suiteRoot, 'vendor', REPORTER_TARBALL_NAME), tarballBytes)
  await writeFile(join(suiteRoot, 'vendor', REPORTER_SIDECAR_NAME), `${tarballHash}  ${REPORTER_TARBALL_NAME}\n`)
  await writeFile(join(suiteRoot, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { devDependencies: { e2e: EXPECTED_E2E_VERSION, '@e2e-dev/web': EXPECTED_WEB_VERSION } },
    },
  }, null, 2) + '\n')
  const resumeMock = await createMockDeps(homeDir, { tarballBytes })
  const resumed = await runConnect({
    suite: suiteRoot,
    team,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, resumeMock.deps)
  assert.equal(resumed.applied, true)
  assert.equal(resumeMock.counts().installCalls, 1)
  assert.match(resumed.runnerId ?? '', /^suite-[0-9a-f]{20}$/)
})

test('connect derives distinct runner IDs from distinct keys at the same suite path and repeats the same ID for the same key', async t => {
  const { base, homeDir: homeA, suiteRoot } = await createFakeSuite(t)
  const homeB = join(base, 'home-b')
  await mkdir(homeB, { recursive: true, mode: 0o700 })
  const team = 'https://flow.example.invalid:9443/p/alpha'

  // Two distinct existing keys at the exact same suiteRoot path produce distinct fingerprint-based runner IDs.
  const extDir = join(base, 'distinct-keys')
  await mkdir(extDir, { mode: 0o700 })
  const keyAPath = join(extDir, 'a.pem')
  const keyBPath = join(extDir, 'b.pem')
  const pairA = generateKeyPairSync('ed25519')
  const pairB = generateKeyPairSync('ed25519')
  await writeFile(keyAPath, pairA.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  await writeFile(keyBPath, pairB.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const spkiA = pairA.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const spkiB = pairB.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

  const mockA = await createMockDeps(homeA)
  const previewA = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', key: keyAPath }, mockA.deps)
  const previewB = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', key: keyBPath }, mockA.deps)
  assert.equal(previewA.runnerId, `suite-${sha256(spkiA).slice(0, 20)}`)
  assert.equal(previewB.runnerId, `suite-${sha256(spkiB).slice(0, 20)}`)
  assert.notEqual(previewA.runnerId, previewB.runnerId)

  // Apply with keyA and repeat with keyA yields the exact same runnerId.
  const applyA1 = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', key: keyAPath, apply: true }, mockA.deps)
  const applyA2 = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', key: keyAPath, apply: true }, mockA.deps)
  assert.equal(applyA1.runnerId, previewA.runnerId)
  assert.equal(applyA2.runnerId, previewA.runnerId)

  // Two distinct machines (homeA fresh vs homeB fresh) generating new keys at the exact same suiteRoot path get distinct runner IDs.
  await rm(join(suiteRoot, CONNECTION_FILE))
  await rm(join(homeA, '.config'), { recursive: true, force: true })
  const gen1 = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', apply: true }, mockA.deps)
  await rm(join(suiteRoot, CONNECTION_FILE))
  const mockB = await createMockDeps(homeB)
  const gen2 = await runConnect({ suite: suiteRoot, team, browser: 'chromium', viewport: '900x600', apply: true }, mockB.deps)
  assert.match(gen1.runnerId ?? '', /^suite-[0-9a-f]{20}$/)
  assert.match(gen2.runnerId ?? '', /^suite-[0-9a-f]{20}$/)
  assert.notEqual(gen1.runnerId, gen2.runnerId)
})

test('guided Team upload and retry bind manifest digest, reject conflicts and incomplete restores with zero network, and keep legacy retry compatible', async t => {
  const { base, homeDir, suiteRoot } = await createFakeSuite(t)
  const teamUrl = 'https://flow.example.invalid:9443/p/alpha'
  const target: TeamTarget = parseTeamUrl(teamUrl)
  const mock = await createMockDeps(homeDir)
  const connected = await runConnect({
    suite: suiteRoot,
    team: teamUrl,
    browser: 'chromium',
    viewport: '900x600',
    apply: true,
  }, mock.deps)
  const expectedSpki = (await readFile(connected.publicSpkiFile, 'utf8')).trim()
  const publicKey = createPublicKey({ key: Buffer.from(expectedSpki, 'base64'), format: 'der', type: 'spki' })

  await writeFile(join(suiteRoot, 'shot.png'), png)

  const requests: { url: string; method: string; auth: string; body: Buffer }[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    assert.equal(init?.redirect, 'error')
    const headers = init?.headers as Record<string, string>
    assert.equal(headers['x-vercel-protection-bypass'], undefined)
    const auth = headers.authorization ?? ''
    assert.match(auth, /^Flow-v1 /)
    const body = Buffer.from(init?.body as Uint8Array)
    const parsedUrl = new URL(url)
    const match = /^Flow-v1 (\d+)\.([A-Za-z0-9_-]+)$/.exec(auth)
    assert(match)
    const message = uploadMessage(expectedSpki, parsedUrl.origin, 'POST', parsedUrl.pathname + parsedUrl.search, body, Number(match[1]))
    assert.equal(verify(null, message, publicKey, Buffer.from(match[2], 'base64url')), true)
    requests.push({ url, method: init?.method ?? 'GET', auth, body })
    if (parsedUrl.pathname === '/api/p/alpha/assets/missing') {
      return new Response(JSON.stringify({ missing: JSON.parse(body.toString()).hashes }), { status: 200 })
    }
    if (parsedUrl.pathname === '/api/p/alpha/asset') {
      return new Response(JSON.stringify({ hash: parsedUrl.searchParams.get('hash') }), { status: 200 })
    }
    if (parsedUrl.pathname === '/api/p/alpha/runs') {
      const run = runSchema.parse(JSON.parse(body.toString()))
      return new Response(JSON.stringify({ runId: run.id }), { status: 200 })
    }
    return new Response('unexpected', { status: 404 })
  })

  // 1. Successful guided upload via flowReporter({ team, browser, viewport }).
  const previousCwd = process.cwd()
  process.chdir(suiteRoot)
  t.after(() => process.chdir(previousCwd))

  const reporter = flowReporter({ team: teamUrl, browser: 'chromium', viewport: { width: 900, height: 600 } })
  await reporter.onRunFinished!({
    report: makeReport('passed'),
    artifactsRoot: suiteRoot,
    projectRoot: suiteRoot,
  } as Parameters<NonNullable<typeof reporter.onRunFinished>>[0], AbortSignal.timeout(5000))

  assert.equal(requests.length, 3)
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), [
    '/api/p/alpha/assets/missing',
    '/api/p/alpha/asset',
    '/api/p/alpha/runs',
  ])
  const uploadedRun = runSchema.parse(JSON.parse(requests[2].body.toString()))
  assert.equal(isGuidedRunId(uploadedRun.id), true)
  const bundleDir = join(suiteRoot, bundleRoot, uploadedRun.id)
  const receiptData = JSON.parse(await readFile(join(bundleDir, 'delivery.json'), 'utf8'))
  assert.equal(receiptData.runId, uploadedRun.id)
  assert.equal(receiptData.status, 'uploaded')
  assert.equal(receiptData.mode, 'team-guided')
  assert.equal(receiptData.url, `https://flow.example.invalid:9443/p/alpha#runs?run=${uploadedRun.id}`)

  // 2. Reject EVERY conflicting env and .env.local setting BEFORE any network call (calls stay 3).
  const beforeConflicts = requests.length
  const envConflicts: Record<string, string>[] = [
    { E2E_FLOW_PROJECT: 'bravo' },
    { E2E_FLOW_URL: 'https://other.example.invalid:9443' },
    { E2E_FLOW_URL: 'https://flow.example.invalid:9443/' },
    { E2E_FLOW_TRUSTED_HOST: 'other.example.invalid:9443' },
    { E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: join(base, 'other.pem') },
    { E2E_FLOW_UPLOAD_TOKEN: randomBytes(16).toString('hex') },
    { E2E_FLOW_UPLOAD_PUBLIC_KEY: expectedSpki },
    { VERCEL_AUTOMATION_BYPASS_SECRET: 'secret-bypass' },
    { VERCEL: '1' },
    { E2E_FLOW_PROTECTED: '1' },
    { BLOB_STORE_ID: 'blob-1' },
  ]
  for (const conflict of envConflicts) {
    await assert.rejects(
      uploadGuided(bundleDir, suiteRoot, AbortSignal.timeout(5000), uploadedRun.id, target, conflict),
      /conflicting/i,
      JSON.stringify(conflict),
    )
    assert.equal(requests.length, beforeConflicts, `network called for env conflict ${JSON.stringify(conflict)}`)
  }

  // Conflicting .env.local must fail even when processEnv has matching values.
  await writeFile(join(suiteRoot, '.env.local'), 'E2E_FLOW_URL=https://evil.example.invalid:9443\n', { mode: 0o600 })
  await assert.rejects(
    uploadGuided(bundleDir, suiteRoot, AbortSignal.timeout(5000), uploadedRun.id, target, {
      E2E_FLOW_URL: target.origin,
      E2E_FLOW_PROJECT: target.project,
    }),
    /conflicting E2E_FLOW_URL in \.env\.local/,
  )
  assert.equal(requests.length, beforeConflicts)
  await rm(join(suiteRoot, '.env.local'))

  // 3. Incomplete guided restore (missing delivery-binding.json) fails closed with zero network even with manual env set.
  const incompleteId = createGuidedRunId()
  const { dir: incompleteDir } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 } },
    suiteRoot,
    false,
    bundleRoot,
    incompleteId,
  )
  assert.equal(await isGuidedBundle(incompleteId, incompleteDir), true)
  await assert.rejects(
    uploadGuided(incompleteDir, suiteRoot, AbortSignal.timeout(5000), incompleteId, undefined, {
      E2E_FLOW_URL: 'http://127.0.0.1:5173',
      E2E_FLOW_UPLOAD_TOKEN: 'manual-token',
    }),
    /binding is missing/,
  )
  assert.equal(requests.length, beforeConflicts)

  // 4. Tampered manifest bytes fail manifestSha256 check before any network.
  const tamperedId = createGuidedRunId()
  const { dir: tamperedDir, manifestBytes } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 } },
    suiteRoot,
    false,
    bundleRoot,
    tamperedId,
  )
  await writeBundleBinding(tamperedDir, tamperedId, manifestBytes, target)
  const modified = JSON.parse(manifestBytes.toString())
  modified.durationMs = 999
  await writeFile(join(tamperedDir, 'run.json'), JSON.stringify(modified), { mode: 0o600 })
  await assert.rejects(
    uploadGuided(tamperedDir, suiteRoot, AbortSignal.timeout(5000), tamperedId),
    /manifest digest does not match/,
  )
  assert.equal(requests.length, beforeConflicts)

  // 5. Mismatched sidecar copied onto another guided run OR onto a legacy UUID run fails closed before network.
  const anotherGuidedId = createGuidedRunId()
  const { dir: anotherGuidedDir, manifestBytes: anotherBytes } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 } },
    suiteRoot,
    false,
    bundleRoot,
    anotherGuidedId,
  )
  await writeBundleBinding(anotherGuidedDir, tamperedId, anotherBytes, target)
  await assert.rejects(
    uploadGuided(anotherGuidedDir, suiteRoot, AbortSignal.timeout(5000), anotherGuidedId),
    /run ID does not match/,
  )
  assert.equal(requests.length, beforeConflicts)

  const legacyWithSidecarId = randomUUID()
  const { dir: legacyWithSidecarDir } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 } },
    suiteRoot,
    false,
    bundleRoot,
    legacyWithSidecarId,
  )
  await writeFile(join(legacyWithSidecarDir, BINDING_FILE), await readFile(join(bundleDir, BINDING_FILE)), { mode: 0o600 })
  assert.equal(await isGuidedBundle(legacyWithSidecarId, legacyWithSidecarDir), true)
  await assert.rejects(
    uploadGuided(legacyWithSidecarDir, suiteRoot, AbortSignal.timeout(5000), legacyWithSidecarId),
    /non-guided bundle run ID/,
  )
  assert.equal(requests.length, beforeConflicts)

  // 6. Receipt storage error is surfaced separately (does not silently mask stale delivery.json).
  const receiptFailId = createGuidedRunId()
  const { dir: receiptFailDir, manifestBytes: receiptFailBytes } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 } },
    suiteRoot,
    false,
    bundleRoot,
    receiptFailId,
  )
  await writeBundleBinding(receiptFailDir, receiptFailId, receiptFailBytes, target)
  await writeFile(join(receiptFailDir, 'stale.json'), JSON.stringify({ runId: receiptFailId, status: 'failed', mode: 'team-guided' }))
  await symlink(join(receiptFailDir, 'stale.json'), join(receiptFailDir, 'delivery.json'))
  const receiptFailResult = await uploadGuided(receiptFailDir, suiteRoot, AbortSignal.timeout(5000), receiptFailId)
  assert.match(receiptFailResult.receiptError ?? '', /failed to update delivery\.json/)
  assert.equal(await retry(receiptFailId), 1, 'retry must exit 1 when delivery.json cannot be updated')

  // 7. Plain flowReporter() shorthand stays local even when team-connection.json exists in the suite.
  const countBeforeShorthand = requests.length
  const localReporter = flowReporter()
  await localReporter.onRunFinished!({
    report: makeReport('passed'),
    artifactsRoot: suiteRoot,
    projectRoot: suiteRoot,
  } as Parameters<NonNullable<typeof localReporter.onRunFinished>>[0], AbortSignal.timeout(5000))
  assert.equal(requests.length, countBeforeShorthand)

  // 8. Mixed legacy/guided retry: an earlier plain-UUID legacy bundle in the SAME connected suite still retries via legacy path!
  const legacyId = randomUUID()
  const { dir: legacyDir } = await record(
    makeReport('passed'),
    suiteRoot,
    { project: 'legacy-proj' },
    suiteRoot,
    false,
    bundleRoot,
    legacyId,
  )
  assert.equal(await isGuidedBundle(legacyId, legacyDir), false, 'suite team-connection.json must not convert legacy bundles to guided')

  // Verify legacy retry actually uses legacy HTTP loopback upload while team-connection.json is present.
  t.mock.restoreAll()
  const legacyToken = randomBytes(16).toString('hex')
  const legacyPaths: string[] = []
  const legacyServer = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${legacyToken}`)
    legacyPaths.push(req.url ?? '')
    for await (const _chunk of req) { /* drain */ }
    res.end(JSON.stringify(req.url === '/api/runs' ? { runId: legacyId } : { hash: pngHash }))
  })
  legacyServer.listen(0, '127.0.0.1')
  await once(legacyServer, 'listening')
  t.after(() => legacyServer.close())
  const addr = legacyServer.address()
  assert(addr && typeof addr !== 'string')
  const prevUrl = process.env.E2E_FLOW_URL
  const prevTok = process.env.E2E_FLOW_UPLOAD_TOKEN
  process.env.E2E_FLOW_URL = `http://127.0.0.1:${addr.port}`
  process.env.E2E_FLOW_UPLOAD_TOKEN = legacyToken
  t.after(() => {
    if (prevUrl === undefined) delete process.env.E2E_FLOW_URL
    else process.env.E2E_FLOW_URL = prevUrl
    if (prevTok === undefined) delete process.env.E2E_FLOW_UPLOAD_TOKEN
    else process.env.E2E_FLOW_UPLOAD_TOKEN = prevTok
  })
  assert.equal(await retry(legacyId), 0)
  assert.deepEqual(legacyPaths, [`/api/asset?hash=${pngHash}`, '/api/runs'])

  // Meanwhile, retrying a guided bundle with legacy env set MUST fail closed!
  assert.equal(await retry(uploadedRun.id), 1)
  assert.ok(await lstat(join(suiteRoot, CONNECTION_FILE)))
})
