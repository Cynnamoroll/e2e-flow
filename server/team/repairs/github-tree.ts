import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { FileText } from './contracts.ts'
import { check, oid, type Client } from './github-client.ts'
import { checkText, treeDigest } from './patch.ts'

const entry = z.object({
  path: z.string().min(1).refine(part => !/[/\0\ud800-\udfff]/u.test(part)),
  mode: z.enum(['040000', '100644', '100755', '120000', '160000']),
  type: z.enum(['tree', 'blob', 'commit']), sha: oid, size: z.int().optional(),
})
type Entry = z.infer<typeof entry>
const directory = z.object({ sha: oid, truncated: z.literal(false), tree: z.array(entry).max(4096) })
const blob = z.object({
  sha: oid, encoding: z.literal('base64'), size: z.int().positive().max(8192), content: z.string().max(12_000),
})
const commit = z.object({ sha: oid, tree: z.object({ sha: oid }) })
const comparison = z.object({
  status: z.literal('ahead'), base_commit: z.object({ sha: oid }), merge_base_commit: z.object({ sha: oid }),
})

function objectId(type: 'tree' | 'blob', body: Buffer) {
  return createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest('hex')
}

// Git sorts directory names with a trailing slash but hashes their unsuffixed name and unpadded mode.
function treeId(entries: Entry[]) {
  const key = (item: Entry) => Buffer.from(item.path + (item.mode === '040000' ? '/' : ''))
  const bytes = [...entries].sort((a, b) => Buffer.compare(key(a), key(b))).flatMap(item =>
    [Buffer.from(`${Number(item.mode)} ${item.path}\0`), Buffer.from(item.sha, 'hex')])
  return objectId('tree', Buffer.concat(bytes))
}

export async function readTree(client: Client, base: string, paths: string[], current = false) {
  const head = await client.head()
  if (base !== head) {
    check(!current)
    const compared = await client.get(`/compare/${base}...${head}?per_page=1`, comparison)
    check(compared.base_commit.sha === base && compared.merge_base_commit.sha === base)
  }
  const original = await client.get(`/git/commits/${base}`, commit)
  check(original.sha === base)
  const root = original.tree.sha
  const dirs = new Map<string, Entry[]>()
  const files: FileText[] = []
  for (const path of [...paths].sort()) {
    let prefix = '', sha = root
    const parts = path.split('/')
    for (const [index, name] of parts.entries()) {
      let entries = dirs.get(prefix)
      if (!entries) {
        const listing = await client.get(`/git/trees/${sha}`, directory)
        entries = listing.tree
        check(listing.sha === sha && treeId(entries) === sha)
        dirs.set(prefix, entries)
      }
      const matches = entries.filter(item => item.path.normalize('NFKC').toLowerCase() === name.toLowerCase())
      check(matches.length === 1 && matches[0].path === name)
      const item = matches[0]
      if (index < parts.length - 1) {
        check(item.mode === '040000' && item.type === 'tree')
        sha = item.sha
        prefix += name + '/'
        continue
      }
      check(item.type === 'blob' && item.mode === '100644' && item.size && item.size > 0 && item.size <= 8192)
      const data = await client.get(`/git/blobs/${item.sha}`, blob)
      const raw = data.content.replace(/\n/g, '')
      const bytes = Buffer.from(raw, 'base64')
      check(data.sha === item.sha && bytes.toString('base64') === raw && data.size === item.size &&
        bytes.length === item.size && objectId('blob', bytes) === item.sha)
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      checkText(text)
      files.push({ path, text })
    }
  }

  // Recompute the whole root locally. Even one extra file outside the staging allowlist changes the root.
  function modified(changes: FileText[]) {
    const ids = new Map(changes.map(file => [file.path, objectId('blob', Buffer.from(file.text))]))
    for (const [prefix, entries] of [...dirs].reverse()) {
      const tree = entries.map(item => ({
        ...item, sha: ids.get(prefix + item.path + (item.mode === '040000' ? '/' : '')) ?? item.sha,
      }))
      ids.set(prefix, treeId(tree))
    }
    return ids.get('')!
  }
  return { root, modified, source: { files, tree: treeDigest(files) } }
}
