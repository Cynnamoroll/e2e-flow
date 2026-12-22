import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const output = resolve(process.argv[2] || 'dist')
const temp = await mkdtemp(join(tmpdir(), 'flow-reporter-'))
const manifest = {
  name: 'e2e-flow-reporter', version: '0.1.0-rc.3.source.0', license: 'MIT', type: 'module',
  description: 'Local and team journey reporter for e2e web suites',
  engines: { node: '>=24.8.0 <25' },
  peerDependencies: { e2e: '0.26.1', '@e2e-dev/web': '0.17.2' },
  peerDependenciesMeta: { '@e2e-dev/web': { optional: true } },
  dependencies: { zod: '4.6.7', ajv: '8.20.0', 'ajv-formats': '3.0.1' },
  exports: { '.': { types: './extension/index.d.ts', import: './extension/index.js' } },
  bin: { 'e2e-flow': 'extension/cli.js' },
}
try {
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '--module', 'ESNext', '--target', 'ES2022',
    '--moduleResolution', 'bundler', '--strict', '--skipLibCheck', '--declaration',
    '--rewriteRelativeImportExtensions', '--rootDir', '.', '--outDir', temp, '--types', 'node',
    'extension/index.ts', 'extension/cli.ts',
  ], { cwd: root, stdio: 'inherit' })
  await copyFile(join(root, 'LICENSE'), join(temp, 'LICENSE'))
  await copyFile(join(root, 'extension/PACKAGE.md'), join(temp, 'README.md'))
  await writeFile(join(temp, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  // Preserve owner-only documentation and an executable CLI in the packed tarball.
  const archiveModes = new Map([
    [join(temp, 'LICENSE'), 0o600],
    [join(temp, 'README.md'), 0o600],
    [join(temp, manifest.bin['e2e-flow']), 0o755],
  ])
  for (const entry of await readdir(temp, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    // tsc rewrites JS specifiers but leaves the source extensions in declarations.
    if (entry.name.endsWith('.d.ts')) {
      const source = await readFile(file, 'utf8')
      await writeFile(file, source.replace(/(['"]\.\.?\/[^'"]+)\.ts(['"])/g, '$1.js$2'))
    }
    await chmod(file, archiveModes.get(file) ?? 0o644)
  }
  await mkdir(output, { recursive: true })
  const name = execFileSync('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', output],
    { cwd: temp, encoding: 'utf8' }).trim()
  const tarball = join(output, name)
  const hash = createHash('sha256').update(await readFile(tarball)).digest('hex')
  await writeFile(`${tarball}.sha256`, `${hash}  ${name}\n`)
  console.log(`${hash}  ${tarball}`)
} finally {
  await rm(temp, { recursive: true, force: true })
}
