import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TeamBoardData, TeamCard, TeamOccurrence } from '../shared/team-board'
import { runSchema } from '../shared/schema'
import { Assignment } from '../src/Board'
import Explorer from '../src/Explorer'
import { WorkspaceContext, type TeamScope, type Workspace } from '../src/Workspace'
import { issueForStep, readBoard } from './TeamIssues'

function evidence(run: string, step: number, attempt = 0): TeamOccurrence {
  return { run, step, attempt, startedAt: '2026-12-15T00:00:00Z', url: `/p/shop#issues?run=${run}&step=${step}` }
}

const card: TeamCard = {
  id: 'bug', revision: 'one', title: 'Web failure', kind: 'Bug', status: 'In progress',
  description: '', assignee: 'tester',
  issue: {
    occurrences: [evidence('new', 3), evidence('old', 4, 1)],
    reliable: true, recurred: true, candidate: evidence('pass', 0),
    verified: { ...evidence('earlier-pass', 5), by: 'tester', at: '2026-12-15T01:00:00Z' },
  },
}

function boardWith(...cards: TeamCard[]): TeamBoardData {
  return { source: 'Local', members: ['tester'], revision: 'token+/=', cards }
}

test('scoped Board refresh uses a revision, retains unchanged data, and distinguishes revoked access from outages', async () => {
  const board = boardWith(card)
  const requests: string[] = []
  let status = 200
  const scope: TeamScope = {
    project: 'shop', role: 'viewer',
    async request(path) {
      requests.push(path)
      return Response.json(requests.length === 1 ? board : { unchanged: true, revision: board.revision }, { status })
    },
  }
  const signal = new AbortController().signal
  assert.deepEqual(await readBoard(scope, signal), board)
  assert.equal(await readBoard(scope, signal, board.revision), undefined)
  assert.deepEqual(requests, ['/board', '/board?revision=token%2B%2F%3D'])
  await assert.rejects(readBoard(scope, signal, 'wrong'), /revision mismatch/)
  status = 503
  await assert.rejects(readBoard(scope, signal, board.revision), /unavailable/)
  for (status of [401, 403]) assert.equal(await readBoard(scope, signal, board.revision), 'denied')
})

test('a missing or malformed Board revision cannot replace the last snapshot', async () => {
  for (const response of [
    { ...boardWith(card), revision: 42 },
    { ...boardWith(card), revision: '' },
    { unchanged: false, revision: 'last' },
  ]) {
    const scope: TeamScope = {
      project: 'shop', role: 'viewer', request: async () => Response.json(response),
    }
    await assert.rejects(readBoard(scope, new AbortController().signal, 'last'), /Board/)
  }
})

test('open the same issue for each exact occurrence, matching pass and verification, not adjacent or unrelated steps', () => {
  const board = boardWith(card)
  assert.equal(issueForStep(board, 'shop', 'new', 3, 0), card)
  assert.equal(issueForStep(board, 'shop', 'old', 4, 1), card)
  assert.equal(issueForStep(board, 'shop', 'pass', 0), card)
  assert.equal(issueForStep(board, 'shop', 'earlier-pass', 5), card)
  assert.equal(issueForStep(board, 'shop', 'old', 4, 0), undefined)
  assert.equal(issueForStep(board, 'shop', 'new', 4), undefined)
  assert.equal(issueForStep(board, 'shop', 'unrelated', 3), undefined)
})

test('a manually linked bug matches only its own project step; tracked evidence takes precedence', () => {
  const manual = { ...card, id: 'manual', issue: undefined, url: '/p/shop#runs?run=new&step=3&view=Motion' }
  const board = boardWith(manual)
  assert.equal(issueForStep(board, 'shop', 'new', 3), manual)
  assert.equal(issueForStep(board, 'other', 'new', 3), undefined)
  assert.equal(issueForStep(board, 'shop', 'new', 30), undefined)
  board.cards.push(card)
  assert.equal(issueForStep(board, 'shop', 'new', 3), card)
})

test('propagated groups and checkpoint children open one issue only through explicit aliases', () => {
  const occurrences = [
    { ...evidence('group', 3), aliases: [1] },
    { ...evidence('checkpoint', 1, 1), aliases: [3] },
    evidence('ambiguous', 3),
  ]
  const tracked = { ...card, issue: {
    ...card.issue!, occurrences, candidate: { ...evidence('pass', 3), aliases: [1] },
    verified: { ...card.issue!.verified!, aliases: [0] },
  } }
  const board = boardWith(tracked)
  assert.equal(issueForStep(board, 'shop', 'group', 1, 0), tracked)
  assert.equal(issueForStep(board, 'shop', 'group', 3, 0), tracked)
  assert.equal(issueForStep(board, 'shop', 'checkpoint', 3, 1), tracked)
  assert.equal(issueForStep(board, 'shop', 'checkpoint', 1, 1), tracked)
  assert.equal(issueForStep(board, 'shop', 'checkpoint', 3, 0), undefined)
  assert.equal(issueForStep(board, 'shop', 'ambiguous', 1, 0), undefined)
  assert.equal(issueForStep(board, 'shop', 'pass', 1, 0), tracked)
  assert.equal(issueForStep(board, 'shop', 'earlier-pass', 0, 0), tracked)
  assert.equal(issueForStep(board, 'shop', 'earlier-pass', 0, 1), undefined)
  assert.equal(occurrences.length, 3)
})

test('automatic issues cannot bypass verification through assignment; legacy status remains available', () => {
  const team = renderToStaticMarkup(<Assignment members={['tester']} card={card} membersOnly requirePass/>)
  assert.match(team, /<option disabled="">Done<\/option>/)
  assert.match(team, /value="tester" selected="">@tester/)
  const local = renderToStaticMarkup(<Assignment members={[]} card={card}/>)
  assert.match(local, /<option>Done<\/option>/)
  assert.match(local, /<input [^>]*name="assignee"/)
})

test('team Issues offers older summaries and cross-run Board without treating the loaded baseline as an issue source', () => {
  const run = (id: string) => runSchema.parse({
    id, project: 'shop', version: 1, startedAt: '2026-12-15T00:00:00Z', durationMs: 1, status: 'failed',
    flows: [{ id, name: `${id} flow`, status: 'failed', attempts: [] }],
  })
  const current = run('current')
  const route = '#issues?scope=all'
  const data = { runs: [current, run('baseline')], baselineId: 'baseline' }
  const value: Workspace = {
    scope: { project: 'shop', role: 'viewer', request: async () => assert.fail('unexpected request') },
    IssueAction: () => null, RunReview: () => null, Board: () => null,
    history: {
      route, data, baseline: null, hasMore: true, loading: false, error: null,
      inspect() {}, resume() {}, async refresh() {}, async loadMore() {},
      summaries: [current, run('older')].map(({ id, startedAt, durationMs, status }) => ({
        id, startedAt, durationMs, status, receivedAt: startedAt, flows: 1, failedFlows: 1, scopeKey: '', delivery: 'filed',
      })),
    },
  }
  const view = renderToStaticMarkup(<WorkspaceContext.Provider value={value}>
    <Explorer {...data} route={route}
      busy={false} refresh={async () => {}} report={() => {}}/>
  </WorkspaceContext.Provider>)
  assert.match(view, /current flow/)
  assert.match(view, /value="older"/)
  assert.match(view, /Load older runs/)
  assert.match(view, /href="#board"/)
  assert.doesNotMatch(view, /All runs|baseline flow|Draft bug|Factory/)
})
