import assert from 'node:assert/strict'
import { test } from 'node:test'
import { historyView, receiveHistory, type History } from '../app/useRunHistory'

function history(...ids: string[]): History {
  return {
    baselineId: null,
    runs: ids.map(id => ({
      version: 1, id, project: 'Shop', status: 'passed', durationMs: 20, flows: [],
      startedAt: `2026-12-0${id}T00:00:00Z`,
    })),
  }
}

test('absent or empty history populates and follows successive uploads', () => {
  for (const latest of [null, history()]) {
    const first = receiveHistory({ latest }, history('1'), false, false)
    assert.equal(historyView(first, '').data?.runs[0].id, '1')
    const second = receiveHistory(first, history('2', '1'), false, false)
    assert.deepEqual(historyView(second, '#runs'), { data: history('2', '1'), route: '#runs' })
    assert.equal(receiveHistory(second, history('2', '1'), false, false), second)
  }
})

test('the active dialog keeps its run and baseline, even as the chooser gains new runs', () => {
  const initial = { ...history('2', '1'), baselineId: '1' }
  const uploaded = { ...history('3', '2', '1'), baselineId: '2' }
  const open = receiveHistory({ latest: initial }, uploaded, false, true)
  assert.equal(historyView(open, '#runs').route, '#runs?run=2')
  assert.equal(historyView(open, '#runs').data?.baselineId, '1')
  assert.equal(historyView(open, '#runs').data?.runs[0].id, '3')
  const closed = receiveHistory(open, uploaded, false, false)
  assert.deepEqual(historyView(closed, '#runs'), { data: uploaded, route: '#runs?run=2' })
  const again = receiveHistory(closed, history('4', '3', '2', '1'), false, false)
  assert.equal(historyView(again, '').route, '#map?run=2')
  assert.equal(historyView(again, '#runs?run=1&step=4&view=Brand').route, '#runs?run=1&step=4&view=Brand')
})

test('preserve local map filters and the active Issues list until following the new run', () => {
  const initial = history('2', '1')
  const uploaded = history('3', '2', '1')
  const held = receiveHistory({ latest: initial }, uploaded, true, false)
  assert.equal(historyView(held, '#map?flow=Cart&node=cart&visit=3').route, '#map?flow=Cart&node=cart&visit=3&run=2')
  assert.equal(historyView(held, '#issues').data, initial)
  assert.equal(historyView({ latest: held.latest }, '#runs').data, uploaded)
  assert.deepEqual(historyView(receiveHistory(held, history(), true, false), ''), { data: history(), route: '' })
})
