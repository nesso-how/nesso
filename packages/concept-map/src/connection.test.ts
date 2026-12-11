import assert from 'node:assert/strict'
import test from 'node:test'
import type { GraphSnapshot } from '@nesso-how/core'
import { canConnect, connectOperations } from './connection.ts'

const graph: GraphSnapshot = { concepts: [], relations: [], relationTypes: [] }
const restriction = { source: 'coffee', target: 'sleep' }

test('guided connections accept only the requested direction and reject every parallel type', () => {
  assert.equal(canConnect(graph, 'coffee', 'sleep', 'default', restriction), true)
  for (const [source, target] of [
    ['sleep', 'coffee'],
    ['coffee', 'energy'],
    ['coffee', 'coffee'],
  ]) {
    assert.equal(canConnect(graph, source, target, 'default', restriction), false)
  }
  const connected = { ...graph, relations: [{ ...restriction, predicate: 'custom' }] }
  assert.equal(canConnect(connected, 'coffee', 'sleep', 'default', restriction), false)
  assert.equal(canConnect(connected, 'coffee', 'sleep', 'default'), true)
  assert.equal(canConnect(connected, 'coffee', 'sleep', 'custom'), false)
})

test('group connections link every member in one batch or reject the whole gesture', () => {
  const group = ['pending', 'ready']
  assert.deepEqual(connectOperations(graph, ['await'], group, 'default'), [
    { kind: 'relation.connect', source: 'await', target: 'pending' },
    { kind: 'relation.connect', source: 'await', target: 'ready' },
    {
      kind: 'selection.set',
      value: [
        { kind: 'relation', id: '["await","default","pending"]' },
        { kind: 'relation', id: '["await","default","ready"]' },
      ],
    },
  ])
  assert.equal(connectOperations(graph, group, ['await'], 'default').length, 3)
  const linked = {
    ...graph,
    relations: [{ source: 'ready', predicate: 'default', target: 'await' }],
  }
  assert.deepEqual(connectOperations(linked, group, ['await'], 'default'), [])
  assert.deepEqual(connectOperations(graph, ['pending'], group, 'default'), [])
  assert.deepEqual(connectOperations(graph, group, group, 'default'), [])
})
