import assert from 'node:assert/strict'
import test from 'node:test'
import { createNessoStore } from './create.ts'
import { graphOverlay, outlineColors, toggleTerm } from './graph-filter.ts'
import { buildDeleteMapOperations, exclusiveConceptIds } from './maps.ts'
import type { GraphFilterTerm } from '@nesso-how/core'

const fixture = () => ({
  concepts: ['urn:one', 'urn:two', 'urn:three'].map((id) => ({
    id,
    label: id,
  })),
  relationTypes: [{ id: 'urn:links', label: 'links' }],
  relations: [{ source: 'urn:one', predicate: 'urn:links', target: 'urn:two' }],
})

test('map deletion removes concepts exclusive to the map unless kept, as one undoable edit', () => {
  for (const keepConcepts of [false, true]) {
    const { store } = createNessoStore(fixture())
    const shared = store.createMap('Shared', ['urn:two'])
    const target = store.createMap('Target', ['urn:one', 'urn:two'])
    store.setSelection([{ kind: 'concept', id: 'urn:two' }])
    const before = store.getState()
    assert.deepEqual([...exclusiveConceptIds(before, target)], ['urn:one'])
    let notifications = 0
    store.subscribe(() => notifications++)
    store.applyOperations(buildDeleteMapOperations(before, target, keepConcepts))
    const after = store.getState()
    assert.equal(notifications, 1)
    assert.deepEqual(
      after.workspace.maps.map((map) => map.id),
      [shared],
    )
    assert.deepEqual(
      after.workspace.maps[0].members.map(({ id }) => id),
      ['urn:two'],
    )
    if (keepConcepts) assert.equal(after.graph, before.graph)
    else {
      assert.deepEqual(
        after.graph.concepts.map((concept) => concept.id),
        ['urn:two', 'urn:three'],
      )
      assert.deepEqual(after.graph.relations, [])
    }
    store.undo()
    assert.deepEqual(store.getState().graph, before.graph)
    assert.deepEqual(store.getState().workspace.maps, before.workspace.maps)
    store.redo()
    assert.deepEqual(store.getState().graph, after.graph)
    assert.deepEqual(store.getState().workspace.maps, after.workspace.maps)
  }
})

test('deleting all concepts leaves a fresh disconnected concept and preserves undo for either map scope', () => {
  for (const complete of [true, false]) {
    const { store } = createNessoStore(fixture())
    const shared = store.createMap('Shared', complete ? ['urn:two'] : [])
    const target = store.createMap('Target', ['urn:one', 'urn:two', 'urn:three'])
    store.setSelection([{ kind: 'concept', id: 'urn:two' }])
    const before = store.getState()
    store.applyOperations(buildDeleteMapOperations(before, complete ? null : target))
    const after = store.getState()
    assert.equal(after.graph.concepts.length, 1)
    assert.equal(
      before.graph.concepts.some((concept) => concept.id === after.graph.concepts[0].id),
      false,
    )
    assert.deepEqual(after.graph.relations, [])
    assert.deepEqual(after.selected, [])
    const [{ id, ...remaining }, ...rest] = after.workspace.maps
    assert.deepEqual(rest, [])
    assert.equal(after.workspace.activeMapId, id)
    if (!complete) assert.equal(id, shared)
    assert.deepEqual(remaining, {
      name: complete ? 'Map 1' : 'Shared',
      members: [{ id: after.graph.concepts[0].id, position: { x: 0, y: 0 } }],
    })
    store.undo()
    assert.deepEqual(store.getState().graph, before.graph)
    assert.deepEqual(store.getState().workspace.maps, before.workspace.maps)
    store.redo()
    assert.deepEqual(store.getState().graph, after.graph)
    assert.deepEqual(store.getState().workspace.maps, after.workspace.maps)
  }
})

test('the graph filter is saved in the workspace without history and never removes concepts', () => {
  const { store } = createNessoStore(fixture())
  store.applyOperations([
    { kind: 'map-group.create', id: 'urn:group', name: 'Group' },
    { kind: 'map.create', id: 'urn:grouped', name: 'Grouped', conceptIds: ['urn:one', 'urn:two'] },
    { kind: 'map.group', id: 'urn:grouped', groupId: 'urn:group' },
    { kind: 'map.create', id: 'urn:loose', name: 'Loose', conceptIds: ['urn:two'] },
    { kind: 'map.activate', id: null },
  ])
  const before = store.getState()
  const match = (terms: [GraphFilterTerm['kind'], string | null, boolean][]) => {
    store.applyOperations([
      {
        kind: 'graph-filter.set',
        terms: terms.map(([kind, id, exclude]) => ({ kind, id, exclude })),
      },
    ])
    const state = store.getState()
    assert.equal(state.mapGraph, state.graph)
    const ids = graphOverlay(state).focus
    return ids && [...ids]
  }
  assert.deepEqual(
    match([
      ['map', 'urn:loose', false],
      ['map', null, false],
    ]),
    ['urn:two', 'urn:three'],
  )
  assert.deepEqual(match([['group', 'urn:group', true]]), ['urn:two', 'urn:three'])
  assert.deepEqual([...graphOverlay(store.getState()).hidden], ['urn:one'])
  assert.deepEqual(
    match([
      ['group', 'urn:group', false],
      ['map', 'urn:grouped', true],
    ]),
    [],
  )
  assert.deepEqual(match([['group', null, false]]), ['urn:two'])
  assert.deepEqual(match([['map', null, true]]), ['urn:one', 'urn:two'])
  assert.deepEqual([...graphOverlay(store.getState()).hidden], ['urn:three'])
  match([
    ['map', 'urn:grouped', false],
    ['group', 'urn:group', true],
  ])
  assert.deepEqual(graphOverlay(store.getState()).outlines, [])
  assert.equal(match([]), null)
  let state = store.getState()
  assert.deepEqual(state.workspace, before.workspace)
  assert.equal(state.history, before.history)
  const loose = (exclude: boolean) => ({ kind: 'map', id: 'urn:loose', exclude }) as const
  assert.deepEqual(toggleTerm([], loose(false)), [loose(false)])
  assert.deepEqual(toggleTerm([loose(false)], loose(true)), [loose(true)])
  assert.deepEqual(toggleTerm([loose(true)], loose(true)), [])
  for (const operation of [
    { kind: 'graph-filter.set', terms: [{ kind: 'group', id: 'urn:x', exclude: false }] },
    { kind: 'graph-filter.setGroupOpen', id: 'urn:x', open: false },
    { kind: 'graph-filter.highlight', term: { kind: 'map', id: 'urn:x' } },
    { kind: 'graph-filter.highlight', term: { kind: 'group', id: 'urn:x' } },
  ] as const)
    assert.throws(() => store.applyOperations([operation]))

  store.applyOperations([
    {
      kind: 'graph-filter.set',
      terms: [
        { kind: 'map', id: 'urn:loose', exclude: false },
        { kind: 'group', id: 'urn:group', exclude: false },
      ],
    },
    { kind: 'graph-filter.setGroupOpen', id: 'urn:group', open: false },
    { kind: 'graph-filter.setGroupOpen', id: null, open: false },
    { kind: 'graph-filter.highlight', term: { kind: 'map', id: 'urn:grouped' } },
  ])
  state = store.getState()
  assert.deepEqual(state.workspace.collapsedFilterGroupIds, ['urn:group', null])
  assert.equal(state.workspace.collapsedMapGroupIds, undefined)
  assert.equal(state.history, before.history)
  const overlay = graphOverlay(state)
  assert.deepEqual([...overlay.focus!], ['urn:one', 'urn:two'])
  assert.deepEqual(
    overlay.outlines.map(({ id, members }) => [id, [...members]]),
    [['urn:loose', ['urn:two']]],
  )
  assert.deepEqual([...overlay.unmapped], ['urn:three'])
  assert.equal(overlay.hidden.size, 0)
  assert.equal(graphOverlay(store.getState()), overlay)

  const highlight = (kind: GraphFilterTerm['kind'], id: string | null) => {
    store.applyOperations([{ kind: 'graph-filter.highlight', term: { kind, id } }])
    return graphOverlay(store.getState())
  }
  const preview = highlight('map', 'urn:loose')
  assert.deepEqual([...preview.focus!], ['urn:two'])
  assert.deepEqual([...preview.filtered!], ['urn:one', 'urn:two'])
  assert.deepEqual([...highlight('map', null).focus!], ['urn:three'])
  assert.deepEqual([...highlight('group', null).focus!], ['urn:two'])
  assert.deepEqual([...highlight('group', 'urn:group').focus!], ['urn:one', 'urn:two'])
  highlight('map', 'urn:grouped')

  store.applyOperations([{ kind: 'map.remove', id: 'urn:grouped' }])
  assert.equal(store.getState().graphHighlight, null)
  highlight('group', 'urn:group')
  store.applyOperations([{ kind: 'map-group.remove', id: 'urn:group' }])
  state = store.getState()
  assert.deepEqual(state.workspace.graphFilterTerms, [
    { kind: 'map', id: 'urn:loose', exclude: false },
  ])
  assert.deepEqual(state.workspace.collapsedFilterGroupIds, [null])
  assert.equal(state.graphHighlight, null)
  store.undo()
  store.undo()
  assert.deepEqual(store.getState().workspace.graphFilterTerms, state.workspace.graphFilterTerms)
  store.applyOperations([
    { kind: 'map.create', id: 'null', name: 'Null', conceptIds: [] },
    {
      kind: 'graph-filter.set',
      terms: [
        { kind: 'map', id: 'null', exclude: false },
        { kind: 'map', id: null, exclude: false },
      ],
    },
  ])
  store.applyOperations([{ kind: 'document.reset', id: 'urn:document' }])
  assert.equal(store.getState().workspace.graphFilterTerms, undefined)
})

test('the concept under the pointer is kept without history until it is removed', () => {
  const { store } = createNessoStore(fixture())
  const before = store.getState()
  assert.throws(() => store.applyOperations([{ kind: 'graph.hover', id: 'urn:x' }]))
  store.applyOperations([{ kind: 'graph.hover', id: 'urn:one' }])
  assert.equal(store.getState().hoveredConceptId, 'urn:one')
  assert.equal(store.getState().history, before.history)
  store.applyOperations([{ kind: 'concept.remove', id: 'urn:one' }])
  assert.equal(store.getState().hoveredConceptId, null)
  store.undo()
  store.applyOperations([{ kind: 'graph.hover', id: 'urn:one' }])
  store.redo()
  assert.equal(store.getState().hoveredConceptId, null)
})

test('highlighted maps get distinct colors, at least a quarter turn apart up to four', () => {
  const ids = Array.from({ length: 9 }, (_, index) => `urn:map:${index}`)
  assert.equal(new Set(outlineColors(ids.slice(0, 8))).size, 8)
  const hue = (color: string) => Number(color.match(/(\d+)\)$/)![1])
  for (let start = 0; start < 6; start++) {
    const spread = outlineColors(ids.slice(start, start + 4)).map(hue)
    for (const [index, a] of spread.entries())
      for (const b of spread.slice(index + 1))
        assert.ok(Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) >= 90, `${a} ${b}`)
  }
  assert.deepEqual(outlineColors(ids.slice(0, 2)), outlineColors(ids).slice(0, 2))
})
