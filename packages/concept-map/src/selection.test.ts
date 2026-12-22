import assert from 'node:assert/strict'
import test from 'node:test'
import type { Selection } from '@nesso-how/core'
import {
  selectionForContextMenu,
  selectionForFormedGroups,
  selectionFromChanges,
} from './selection.ts'

test('renderer selection batches retain every selected item and toggle only their own kind', () => {
  const original: Selection = [
    { kind: 'concept', id: 'one' },
    { kind: 'relation', id: 'edge' },
  ]
  const selected = selectionFromChanges(original, 'concept', [
    { type: 'select', id: 'two', selected: true },
    { type: 'select', id: 'three', selected: true },
    { type: 'select', id: 'two', selected: true },
  ])
  assert.deepEqual(selected, [
    ...original,
    { kind: 'concept', id: 'two' },
    { kind: 'concept', id: 'three' },
  ])
  assert.deepEqual(
    selectionFromChanges(selected, 'concept', [
      { type: 'select', id: 'one', selected: false },
      { type: 'select', id: 'two', selected: false },
    ]),
    [
      { kind: 'relation', id: 'edge' },
      { kind: 'concept', id: 'three' },
    ],
  )
  assert.equal(
    selectionFromChanges(selected, 'concept', [{ type: 'select', id: 'two', selected: true }]),
    selected,
  )
  assert.equal(
    selectionFromChanges(selected, 'concept', [
      { type: 'position', id: 'two', position: { x: 1, y: 2 } },
    ]),
    selected,
  )
  assert.deepEqual(original, [
    { kind: 'concept', id: 'one' },
    { kind: 'relation', id: 'edge' },
  ])
})

test('selections extend to groups formed by a newly grouped selected relation', () => {
  const groups = [{ relations: ['a', 'b', 'c'] }, { relations: ['d', 'e'] }]
  const selected: Selection = [
    { kind: 'concept', id: 'x' },
    { kind: 'relation', id: 'c' },
    { kind: 'relation', id: 'd' },
  ]
  assert.deepEqual(selectionForFormedGroups(selected, groups, new Set(['a', 'b', 'd', 'e'])), [
    ...selected,
    { kind: 'relation', id: 'a' },
    { kind: 'relation', id: 'b' },
  ])
  const grouped = new Set(['a', 'b', 'c', 'd', 'e'])
  assert.equal(selectionForFormedGroups(selected, groups, grouped), selected)
  const empty: Selection = []
  assert.equal(selectionForFormedGroups(empty, groups, new Set()), empty)
})

test('context menus preserve a selected group and replace it for an unselected target', () => {
  const selected: Selection = [
    { kind: 'concept', id: 'one' },
    { kind: 'relation', id: 'edge' },
  ]
  assert.equal(selectionForContextMenu(selected, { kind: 'concept', id: 'one' }), selected)
  assert.equal(selectionForContextMenu(selected, { kind: 'relation', id: 'edge' }), selected)
  assert.deepEqual(selectionForContextMenu(selected, { kind: 'concept', id: 'two' }), [
    { kind: 'concept', id: 'two' },
  ])
  assert.deepEqual(selectionForContextMenu(selected, { kind: 'relation', id: 'one' }), [
    { kind: 'relation', id: 'one' },
  ])
  assert.deepEqual(selectionForContextMenu([], { kind: 'concept', id: 'one' }), [
    { kind: 'concept', id: 'one' },
  ])
})
