import { z } from 'zod'
import type { GitHub, GitHubConfig, Publication } from './contracts.ts'
import { check, clientFactory, oid } from './github-client.ts'
import { readTree } from './github-tree.ts'
import { checkedChanges } from './patch.ts'

const object = z.object({ sha: oid })
const bot = z.object({ login: z.string(), type: z.literal('Bot'), id: z.int().positive() })
const commit = z.object({
  sha: oid, parents: z.array(object).length(1), author: bot, committer: bot,
  commit: z.object({ message: z.string(), tree: object }),
})
const target = z.object({
  ref: z.string(), sha: oid,
  repo: z.object({ id: z.int(), full_name: z.string(), private: z.literal(true) }),
})
const pull = z.object({
  number: z.int().positive(), html_url: z.string(), user: bot, title: z.string(),
  head: target, base: target, draft: z.literal(true), state: z.literal('open'), auto_merge: z.null(),
})

export function github(settings: GitHubConfig, send: typeof fetch = fetch): GitHub {
  const config = structuredClone(settings)
  const { repository, repositoryId, branch, files } = config
  const connect = clientFactory(config, send)

  async function publication(input: Publication, signal: AbortSignal, guard?: () => void) {
    const { id, base, source, candidate } = structuredClone(input)
    check(z.uuidv4().safeParse(id).success && oid.safeParse(base).success)
    const changes = checkedChanges(source, candidate, config)
    const name = `e2e-flow/repair-${id}`
    check(name !== branch)
    const title = `Review e2e-flow repair ${id}`
    const message = `${title}\n\nPatch SHA-256: ${candidate.digest}`
    const owner = repository.split('/')[0]
    const query = new URLSearchParams({ state: 'all', head: `${owner}:${name}`, per_page: '2' })
    const client = await connect(guard ? 'publish' : 'reconcile', signal, guard)
    const tree = await readTree(client, base, files, true)
    check(tree.source.tree === source.tree)
    const expected = tree.modified(changes)

    async function current() {
      check(await client.head() === base)
    }
    async function authored(sha: string) {
      const result = await client.get(`/commits/${sha}`, commit)
      check(result.sha === sha && result.parents[0].sha === base && result.commit.tree.sha === expected &&
        result.commit.message === message && result.author.login === client.bot &&
        result.committer.login === client.bot && result.author.id === result.committer.id)
      return result.author.id
    }
    async function confirm(number: number, sha: string, author: number) {
      const pr = await client.get(`/pulls/${number}`, pull)
      const url = `https://github.com/${repository}/pull/${number}`
      check(pr.number === number && pr.html_url === url && pr.user.id === author && pr.user.login === client.bot &&
        pr.title === title && pr.base.ref === branch && pr.base.sha === base && pr.head.ref === name &&
        pr.head.sha === sha && [pr.head, pr.base].every(side =>
          side.repo.id === repositoryId && side.repo.full_name === repository))
      check(await client.head(name) === sha)
      await current()
      return url
    }

    const pulls = () => client.get(`/pulls?${query}`, z.array(z.object({ number: z.int().positive() })).max(1))
    const existing = await pulls()
    if (existing.length) {
      const sha = await client.head(name)
      return confirm(existing[0].number, sha, await authored(sha))
    }
    // A ref without a verified draft is ambiguous, even if its tip looks right. Never adopt or reset it.
    check(guard)
    await client.get(`/git/matching-refs/heads/${name}`, z.array(z.unknown()).length(0))
    await current()
    const created = await client.post('/git/trees', object, {
      base_tree: tree.root,
      tree: changes.map(({ path, text }) => ({ path, content: text, type: 'blob', mode: '100644' })),
    })
    check(created.sha === expected)
    await current()
    const { sha } = await client.post('/git/commits', object, { tree: expected, message, parents: [base] })
    const author = await authored(sha)
    await current()
    await client.post('/git/refs', z.object({
      ref: z.literal(`refs/heads/${name}`), object: z.object({ type: z.literal('commit'), sha: z.literal(sha) }),
    }), { ref: `refs/heads/${name}`, sha })
    check(await client.head(name) === sha)
    await current()
    const draft = await client.post('/pulls', z.object({ number: z.int().positive() }), {
      base: branch, head: name, title, draft: true, maintainer_can_modify: false,
    })
    const matches = await pulls()
    check(matches.length === 1 && matches[0].number === draft.number)
    return confirm(draft.number, sha, author)
  }

  return {
    async head(signal) {
      return (await connect('source', signal)).head()
    },
    async snapshot(base, signal) {
      check(oid.safeParse(base).success)
      const client = await connect('source', signal)
      return (await readTree(client, base, files)).source
    },
    publish(input, guard, signal) {
      check(typeof guard === 'function')
      return publication(input, signal, guard)
    },
    async reconcile(input, signal) {
      try {
        return await publication(input, signal)
      } catch {
        return null
      }
    },
  }
}
