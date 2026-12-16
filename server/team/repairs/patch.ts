import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Candidate, FileText, Patch, Snapshot, SourcePolicy } from './contracts.ts'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const compare = (a: FileText, b: FileText) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0

export function treeDigest(files: FileText[]) {
  return sha256(JSON.stringify([...files].sort(compare).map(({ path, text }) => [path, text])))
}

const forbidden = /test|spec|e2e|playwright|cypress|puppeteer|vitest|jest|mocha|story|snapshot|baseline|golden|fixture|mock|coverage|reporter|verif|validator|sandbox|workflow|pipeline|action|build|deploy|config|settings|package|lockfile|node_modules|vendor|secret|credential|password|passwd|auth|cookie|session|token|key|vault|cert|private|env|\.d\.ts$/i
const appPath = /^(?:src|app|public)\/(?:[A-Za-z0-9][A-Za-z0-9_-]*\/){0,4}[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.(?:js|jsx|ts|tsx|css|html|json)$/

export function checkPaths({ files, editable }: SourcePolicy) {
  if (!Array.isArray(files) || !files.length || files.length > 16 ||
    !Array.isArray(editable) || !editable.length || editable.length > 4 ||
    new Set(editable).size !== editable.length || editable.some(path => !files.includes(path))) {
    throw new Error('Expected an explicit application file allowlist and editable subset.')
  }
  const names = new Map<string, string>()
  for (const path of files) {
    if (typeof path !== 'string' || path.length > 256 || !appPath.test(path) || forbidden.test(path) ||
      /(?:^|\/)(?:ci|dist|out|bin|scripts?|con|prn|aux|nul|com\d|lpt\d)(?:[./_-]|$)/i.test(path)) {
      throw new Error('Unsafe application path.')
    }
    let prefix = ''
    for (const part of path.split('/')) {
      prefix += '/' + part
      const key = prefix.toLowerCase()
      if (names.has(key) && (names.get(key) !== prefix || prefix === '/' + path)) {
        throw new Error('Ambiguous application path.')
      }
      names.set(key, prefix)
    }
  }
}

const credential = /-----BEGIN [^-]*PRIVATE KEY|(?:password|passwd|secret|token|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|credential|cookie|authorization)["'\s]*[:=]|(?:bearer|basic)\s+\S+|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|ASIA|AIza)[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|:\/\/[^/\s]+:[^/\s]+@/i

export function checkText(text: string) {
  if (typeof text !== 'string' || !text.length || text.length > 8192 || Buffer.byteLength(text) > 8192 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufeff]|\r(?!\n)/u.test(text) ||
    /version https:\/\/git-lfs\./.test(text) || credential.test(text)) {
    throw new Error('Unsupported, oversized or sensitive application content.')
  }
}

function checked(snapshot: Snapshot, policy: SourcePolicy) {
  const { files, tree } = snapshot
  checkPaths(policy)
  if (!Array.isArray(files) || files.length !== policy.files.length ||
    !policy.files.every(path => files.some(file => file.path === path))) throw new Error('Unexpected source files.')
  for (const file of files) checkText(file.text)
  if (treeDigest(files) !== tree) throw new Error('Source digest mismatch.')
  return [...files].sort(compare)
}

function lines(text: string) {
  const parts = text.split('\n')
  const last = parts.pop()
  if (last) parts.push(last + '\n\\ No newline at end of file')
  return parts
}

function hunk(path: string, before: string, after: string) {
  const left = lines(before), right = lines(after)
  let start = 0, end = 0
  const shorter = Math.min(left.length, right.length)
  while (start < shorter && left[start] === right[start]) start++
  while (start + end < shorter && left.at(-1 - end) === right.at(-1 - end)) end++
  const first = Math.max(0, start - 3), skip = Math.max(0, end - 3)
  return [
    `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
    `@@ -${first + 1},${left.length - first - skip} +${first + 1},${right.length - first - skip} @@`,
    ...left.slice(first, start).map(line => ' ' + line),
    ...left.slice(start, left.length - end).map(line => '-' + line),
    ...right.slice(start, right.length - end).map(line => '+' + line),
    ...left.slice(left.length - end, left.length - skip).map(line => ' ' + line),
  ].join('\n') + '\n'
}

function render(original: FileText[], files: FileText[], policy: SourcePolicy): Candidate {
  let diff = ''
  for (const [i, { path, text }] of files.entries()) {
    checkText(text)
    if (text === original[i].text) continue
    if (!policy.editable.includes(path)) throw new Error('File is read only.')
    diff += hunk(path, original[i].text, text)
  }
  if (!diff) throw new Error('Empty patch.')
  return { files, tree: treeDigest(files), diff, digest: sha256(diff) }
}

const fragment = z.string().min(1).max(4096).refine(text => !/[\ud800-\udfff]/u.test(text) && Buffer.byteLength(text) <= 4096)
const proposal = z.strictObject({
  edits: z.array(z.strictObject({ path: z.string().max(256), before: fragment, after: fragment })).min(1).max(4),
})

export function applyPatch(source: Snapshot, patch: Patch, policy: SourcePolicy): Candidate {
  const original = checked(source, policy)
  const parsed = proposal.safeParse(patch)
  if (!parsed.success) throw new Error('Malformed repair proposal.')
  const replacements = new Map<string, string>()
  for (const { path, before, after } of parsed.data.edits) {
    const text = original.find(file => file.path === path)?.text
    const offset = text?.indexOf(before) ?? -1
    if (!text || offset < 0 || text.lastIndexOf(before) !== offset || before === after ||
      replacements.has(path) || !policy.editable.includes(path)) throw new Error('Invalid or ambiguous edit.')
    replacements.set(path, text.slice(0, offset) + after + text.slice(offset + before.length))
  }
  return render(original, original.map(({ path, text }) => ({ path, text: replacements.get(path) ?? text })), policy)
}

export function checkedChanges(source: Snapshot, candidate: Candidate, policy: SourcePolicy) {
  const original = checked(source, policy)
  const files = checked(candidate, policy)
  const { diff, digest } = render(original, files, policy)
  if (diff !== candidate.diff || digest !== candidate.digest) throw new Error('Reviewed patch mismatch.')
  return files.filter(({ text }, i) => text !== original[i].text)
}
