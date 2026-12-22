import assert from 'node:assert/strict'
import test from 'node:test'
import { relationKey } from '@nesso-how/schema'
import { MergeEngine } from '@nesso-how/sync'
import { createNessoStore } from '../store/create.ts'
import type { HostState, SharedState as Shared } from '../store/types.ts'
import { fromRead, same, toChanges } from './translate.ts'

const shared = ({ graph, workspace, pluginStorage }: HostState): Shared => ({
  graph,
  workspace,
  pluginStorage,
})
const empty: Shared = {
  graph: { concepts: [], relationTypes: [], relations: [] },
  workspace: { maps: [], pinnedMapIds: [], mapGroups: [] },
  pluginStorage: [],
}
const comparable = ({ graph, workspace, pluginStorage }: Shared) => ({
  graph,
  workspace: {
    maps: workspace.maps,
    pinnedMapIds: workspace.pinnedMapIds,
    mapGroups: workspace.mapGroups,
  },
  pluginStorage: pluginStorage.map(({ revision: _revision, ...namespace }) => namespace),
})

const graph = () => ({
  concepts: [
    { id: 'urn:one', label: 'One' },
    { id: 'urn:two', label: 'Two', notes: 'notes' },
    { id: 'urn:three', label: 'Three' },
  ],
  relationTypes: [{ id: 'urn:links', label: 'links' }],
  relations: [{ source: 'urn:one', predicate: 'urn:links', target: 'urn:two' }],
})

test('local edits round-trip through the merge engine', () => {
  const { store } = createNessoStore(graph())
  const engine = new MergeEngine('sync', 'device')
  let mirror = empty
  const publish = () => {
    const next = shared(store.getState())
    const changes = toChanges(
      mirror,
      next,
      (target) => engine.field(target, 'order')?.value as string | undefined,
      engine.nextDot,
    )
    if (changes.length) engine.write(changes, 100)
    const read = fromRead(engine.read(), next)
    assert.ok(same(comparable(read), comparable(next)), JSON.stringify(changes))
    assert.equal(read.graph, next.graph)
    assert.equal(read.workspace.maps, next.workspace.maps)
    assert.equal(read.workspace.mapGroups, next.workspace.mapGroups)
    assert.equal(read.workspace.pinnedMapIds, next.workspace.pinnedMapIds)
    mirror = next
  }
  publish()
  const first = store.createMap('First', ['urn:one', 'urn:two'])
  publish()
  const second = store.createMap('Second', ['urn:two', 'urn:three'])
  publish()
  store.setConceptLabel('urn:one', 'Uno')
  store.setConceptNotes('urn:three', 'more')
  publish()
  store.setMap(first)
  store.setConceptPosition('urn:one', { x: 10, y: 20 })
  store.setConceptColor('urn:two', '#ff0000')
  store.setRelationBend(
    relationKey({ source: 'urn:one', predicate: 'urn:links', target: 'urn:two' }),
    3,
  )
  publish()
  store.setMapPinned(second, true)
  store.setMapPinned(first, true)
  store.setMapNotes(first, 'map notes')
  publish()
  store.applyOperations([{ kind: 'map-group.create', id: 'group-a', name: 'A' }])
  store.applyOperations([{ kind: 'map-group.create', id: 'group-b', name: 'B' }])
  store.applyOperations([{ kind: 'map.move', id: second, groupId: 'group-a', beforeId: null }])
  store.applyOperations([{ kind: 'map.pin.move', id: second, beforeId: null }])
  publish()
  store.applyOperations([{ kind: 'map-group.move', id: 'group-b', beforeId: 'group-a' }])
  store.applyOperations([{ kind: 'map.move', id: first, groupId: 'group-a', beforeId: second }])
  publish()
  store.removeConcept('urn:two')
  publish()
  store.undo()
  publish()
  store.deleteMap(first)
  publish()
  store.undo()
  publish()
  store.applyOperations([{ kind: 'map-group.remove', id: 'group-a' }])
  publish()
  store.applyOperations([{ kind: 'document.reset', id: 'urn:fresh' }])
  publish()
})
