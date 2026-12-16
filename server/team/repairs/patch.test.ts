import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { FileText, SourcePolicy } from './contracts.ts'
import { applyPatch, checkedChanges, checkPaths, checkText, treeDigest } from './patch.ts'

const path = 'src/receipt.json'
const policy: SourcePolicy = {
  repository: 'synthetic/checkout', branch: 'main', repositoryId: 1, installationId: 2,
  files: [path], editable: [path],
}
const snapshot = (files: FileText[]) => ({ files, tree: treeDigest(files) })
const text = '{"total":"$42.00","accent":"#2563eb"}\n'
const source = snapshot([{ path, text }])
const edit = { path, before: '$42.00', after: '$24.00' }
const patch = { edits: [edit] }

test('canonical review digest binds exact bytes; every file is checked, not just edited ones', () => {
  const result = applyPatch(source, patch, policy)
  assert.equal(source.files[0].text, text)
  assert.equal(result.files[0].text, '{"total":"$24.00","accent":"#2563eb"}\n')
  const diff = 'diff --git a/src/receipt.json b/src/receipt.json\n--- a/src/receipt.json\n+++ b/src/receipt.json\n' +
    '@@ -1,1 +1,1 @@\n-{"total":"$42.00","accent":"#2563eb"}\n+{"total":"$24.00","accent":"#2563eb"}\n'
  assert.equal(result.diff, diff)
  assert.equal(result.digest, createHash('sha256').update(diff).digest('hex'))
  assert.deepEqual(checkedChanges(source, result, policy), result.files)
  for (const key of ['diff', 'digest', 'tree']) {
    assert.throws(() => checkedChanges(source, { ...result, [key]: 'altered' }, policy))
  }
  const extra = { path: 'app/Card.tsx', text: 'Card' }
  const more = snapshot([...source.files, extra])
  assert.equal(more.tree, createHash('sha256').update(JSON.stringify([[extra.path, 'Card'], [path, text]])).digest('hex'))
  const selected = { ...policy, files: [path, extra.path] }
  const candidate = applyPatch(more, patch, selected)
  assert.throws(() => checkedChanges(more, { ...candidate, ...snapshot([
    { ...extra, text: 'Altered' }, result.files[0],
  ]) }, selected))
  assert.throws(() => applyPatch(more, patch, policy))
  assert.throws(() => applyPatch({ ...source, tree: 'c'.repeat(64) }, patch, policy))
})

test('Git applies the downloaded patch to CRLF, missing final newline, inserted and removed lines', () => {
  const cache = join(homedir(), '.cache')
  mkdirSync(cache, { recursive: true })
  const cwd = mkdtempSync(join(cache, 'e2e-patch-'))
  try {
    mkdirSync(join(cwd, 'src'))
    const originals = ['a\r\nb\r\nc\r\n', 'a\nb\n尾', 'a\nb\nc\nd\ne\nf\ng\nh\ni\n', 'a\nb\nc\n']
    const files = originals.map((text, i) => ({ path: `src/card-${i}.js`, text }))
    const edits = [
      { path: files[0].path, before: 'b', after: '$& $`' },
      { path: files[1].path, before: '尾', after: '終' },
      { path: files[2].path, before: 'e', after: 'new\ne' },
      { path: files[3].path, before: 'b\nc\n', after: 'c\n' },
    ]
    for (const file of files) writeFileSync(join(cwd, file.path), file.text)
    const names = files.map(file => file.path)
    const result = applyPatch(snapshot(files), { edits }, { ...policy, files: names, editable: names })
    execFileSync('git', ['apply', '--whitespace=nowarn', '-'], { input: result.diff, cwd })
    assert.deepEqual(names.map(path => readFileSync(join(cwd, path), 'utf8')), [
      'a\r\n$& $`\r\nc\r\n', 'a\nb\n終', 'a\nb\nc\nd\nnew\ne\nf\ng\nh\ni\n', 'a\nc\n',
    ])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('rejects non-application files, path aliases and credential material even if allowlisted', () => {
  for (const name of [
    '.github/workflows/job.yml', 'src/../test.js', 'src//a.js', 'src\\a.js', '/src/a.js', 'src/Ａ.js',
    'src/receipt.json\n', 'src/a%2fb.ts', 'src/.env', 'src/env.local.ts', 'src/tests/example.ts',
    'src/verify.js', 'app/WORKFLOW.ts', 'src/receipt.spec.ts', 'src/receiptTest.ts', 'src/__snapshots__/a.js',
    'src/playwright.config.ts', 'src/fixture.ts', 'src/Verifier.ts', 'src/package.json', 'src/secrets.json',
    'public/credentials.json', 'src/api-key.ts', 'app/BASELine.css', 'src/aux.ts', 'src/ci/script.js',
  ]) assert.throws(() => checkPaths({ ...policy, files: [name], editable: [name] }), name)
  for (const files of [[path, path], [path, 'src/Receipt.json'], ['src/UI/a.ts', 'src/ui/b.ts']]) {
    assert.throws(() => checkPaths({ ...policy, files, editable: [files[0]] }))
  }
  for (const value of [
    'version https://git-lfs.github.com/spec/v1', '\0', 'a\rb', '\ud800', '\u202e', '\ufeff',
    '-----BEGIN RSA PRIVATE KEY-----', '{"apiKey":"hidden"}', 'GITHUB_TOKEN = "hidden"',
    'ghp_' + 'f'.repeat(32), 'https://user:pass@example.invalid', 'é'.repeat(4097),
  ]) assert.throws(() => checkText(value))
})

test('rejects nonunique (including overlapping), stale, oversized, no-op and malformed edits', () => {
  for (const edits of [
    [], [edit, edit], [{ ...edit, after: '' }], [{ ...edit, before: '' }], [{ ...edit, after: edit.before }],
    [{ ...edit, before: 'missing' }], [{ ...edit, after: 'é'.repeat(2049) }], [{ ...edit, after: 'password=x' }],
    [{ ...edit, after: '\ud800' }], [{ ...edit, path: 'src/other.json' }], [{ ...edit, extra: true }],
  ]) assert.throws(() => applyPatch(source, { edits }, policy))
  assert.throws(() => applyPatch(snapshot([{ path, text: 'aaa' }]), { edits: [{ ...edit, before: 'aa' }] }, policy))
  assert.throws(() => applyPatch(snapshot([{ path, text: 'x'.repeat(8191) + 'a' }]),
    { edits: [{ ...edit, before: 'a', after: 'ab' }] }, policy))
})
