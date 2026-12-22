import assert from 'node:assert/strict'
import test from 'node:test'
import type { AiEffects, AiToolResults } from '@nesso-how/ai'
import type { Graph } from '@nesso-how/schema'
import { relationKey } from '@nesso-how/schema'
import { createNessoStore } from '../store/create.ts'
import { NessoError } from '@nesso-how/errors'
import { createAiTurn } from './turn.ts'

const fixture = (count = 3) => {
  const graph: Graph = {
    concepts: Array.from({ length: count }, (_, index) => ({
      id: `urn:n${index}`,
      label: `Node ${index}`,
    })),
    relations: [{ source: 'urn:n0', predicate: 'urn:links', target: 'urn:n1' }],
    relationTypes: [{ id: 'urn:links', label: 'links' }],
  }
  const host = createNessoStore(graph)
  host.registerVocab({
    id: 'vocab',
    defaultTypeId: 'urn:links',
    relationTypes: graph.relationTypes,
  })
  return host
}

test('staged edits stay private and apply as one undoable document edit', async () => {
  const host = fixture()
  const map = host.store.createMap('Pair', ['urn:n0', 'urn:n1'])
  host.store.setSelection([{ kind: 'concept', id: 'urn:n0' }])
  const before = host.store.getState()
  let publications = 0
  host.store.subscribe(() => publications++)
  const turn = createAiTurn(host)
  turn.execute('edit', {
    operations: [
      { kind: 'concept.add', id: 'urn:new' },
      { kind: 'concept.label', id: 'urn:new', value: 'New concept' },
      { kind: 'concept.notes', id: 'urn:new', value: 'Definition\nExample' },
      { kind: 'map.rename', id: map, name: 'Renamed' },
      { kind: 'map.notes', id: map, value: '- [ ] Compare' },
    ],
  })
  assert.equal(host.store.getState(), before)
  assert.equal((await turn.commit()).status, 'applied')
  assert.equal(publications, 1)
  const added = createAiTurn(host).execute('concepts', {
    ids: ['urn:new'],
  }) as AiToolResults['concepts']
  assert.equal(added.items[0].label, 'New concept')
  assert.equal(added.items[0].notes, 'Definition\nExample')
  const renamed = createAiTurn(host).execute('maps', { id: map }) as { notes?: string }
  assert.equal(renamed.notes, '- [ ] Compare')
  host.store.undo()
  assert.deepEqual(host.store.getState().graph, before.graph)
  assert.deepEqual(host.store.getState().workspace.maps, before.workspace.maps)
})

test('invalid operations, extra calls and cancellation discard all staged writes', async () => {
  const host = fixture()
  const before = host.store.getState()
  for (const operation of [
    { kind: 'preferences.theme', id: 'dark' },
    { kind: 'relation.connect', source: 'urn:n0', target: 'urn:missing' },
  ]) {
    const turn = createAiTurn(host)
    assert.throws(
      () =>
        turn.execute('edit', {
          operations: [{ kind: 'concept.label', id: 'urn:n0', value: 'Staged' }, operation],
        }),
      NessoError,
    )
    await assert.rejects(turn.commit(), NessoError)
    assert.equal(host.store.getState(), before)
  }
  const repeated = createAiTurn(host)
  repeated.execute('history', { action: 'undo' })
  assert.throws(
    () => repeated.execute('edit', { operations: [{ kind: 'concept.remove', id: 'urn:n0' }] }),
    /closed/,
  )
  await assert.rejects(repeated.commit(), /closed/)
  assert.equal(host.store.getState(), before)
  const controller = new AbortController()
  const cancelled = createAiTurn(host, controller.signal)
  cancelled.execute('edit', {
    operations: [{ kind: 'concept.label', id: 'urn:n0', value: 'Staged' }],
  })
  controller.abort()
  await assert.rejects(cancelled.commit(), NessoError)
  assert.equal(host.store.getState(), before)
})

test('AI group reads include assignments, pinned maps and empty groups', async () => {
  const host = fixture()
  host.store.createMap('Loose', [])
  const mapId = host.store.createMap('Pair', ['urn:n0', 'urn:n1'])
  host.store.setMapPinned(mapId, true)
  const groupId = 'urn:group'
  const turn = createAiTurn(host)
  const effects = turn.execute('edit', {
    operations: [
      { kind: 'map-group.create', id: groupId, name: 'Work' },
      { kind: 'map-group.create', id: 'urn:empty', name: 'Empty' },
      { kind: 'map-group.rename', id: groupId, name: 'Study' },
      { kind: 'map.group', id: mapId, groupId },
    ],
  }) as AiEffects
  assert.equal(effects.mapGroups.added, 2)
  assert.deepEqual(host.store.getState().workspace.mapGroups, [])
  assert.equal((await turn.commit()).status, 'applied')
  assert.deepEqual(createAiTurn(host).execute('map_groups', {}), {
    items: [
      { id: groupId, name: 'Study', maps: 1 },
      { id: 'urn:empty', name: 'Empty', maps: 0 },
    ],
    nextOffset: null,
    total: 2,
  })
  assert.deepEqual(createAiTurn(host).execute('maps', { groupId }), {
    items: [{ id: mapId, name: 'Pair', groupId, concepts: 2, pinned: true }],
    nextOffset: null,
    total: 1,
  })
})

test('AI concept search ranks scoped matches before pagination', () => {
  const host = fixture()
  host.store.createMap('Active', ['urn:n0', 'urn:n1'])
  host.store.applyOperations([
    { kind: 'concept.notes', id: 'urn:n0', value: 'Recall from mémory.' },
    { kind: 'concept.label', id: 'urn:n1', value: 'Recall (mémory)' },
    { kind: 'concept.label', id: 'urn:n2', value: 'Memory recall' },
  ])
  const concepts = (input: object) =>
    createAiTurn(host).execute('concepts', input) as AiToolResults['concepts']
  const query = '  MEMORY recall '
  const first = concepts({ query, limit: 1 })
  assert.deepEqual(
    first.items.map(({ id }) => id),
    ['urn:n1'],
  )
  assert.equal(first.total, 2)
  assert.equal(first.nextOffset, 1)
  const second = concepts({ query, offset: first.nextOffset })
  assert.deepEqual(
    second.items.map(({ notes }) => notes),
    ['Recall from mémory.'],
  )
  assert.equal(second.nextOffset, null)
  assert.deepEqual(
    concepts({ query, scope: 'all', ids: ['urn:n0', 'urn:n2'] }).items.map(({ id }) => id),
    ['urn:n2', 'urn:n0'],
  )
})

test('AI map search ranks summaries and composes with group filters', () => {
  const host = fixture()
  const notesMatch = host.store.createMap('Study', [])
  const nameMatch = host.store.createMap('Mémory recall', [])
  const groupId = 'urn:group'
  host.store.applyOperations([
    { kind: 'map.notes', id: notesMatch, value: 'Practice recall from memory.' },
    { kind: 'map-group.create', id: groupId, name: 'Work' },
    { kind: 'map.group', id: notesMatch, groupId },
  ])
  const maps = (input: object) =>
    createAiTurn(host).execute('maps', input) as Extract<AiToolResults['maps'], { items: unknown }>
  const query = 'memory recall'
  assert.deepEqual(maps({ query, limit: 1 }), {
    items: [{ id: nameMatch, name: 'Mémory recall', groupId: null, concepts: 0, pinned: false }],
    total: 2,
    nextOffset: 1,
  })
  assert.deepEqual(maps({ query, groupId }), {
    items: [{ id: notesMatch, name: 'Study', groupId, concepts: 0, pinned: false }],
    total: 1,
    nextOffset: null,
  })
  assert.deepEqual(
    maps({ query: ' ' }).items.map(({ id }) => id),
    [null, notesMatch, nameMatch],
  )
})

test('AI presentation edits are staged, map-local, resettable and undoable', async () => {
  const host = fixture()
  host.store.createMap('Other', ['urn:n0', 'urn:n1'])
  host.store.createMap('Active', ['urn:n0', 'urn:n1'])
  const before = host.store.getState()
  const turn = createAiTurn(host)
  const effects = turn.execute('edit', {
    operations: [
      { kind: 'concept.color', id: 'urn:n0', value: '#e1ecde' },
      { kind: 'concept.bold', id: 'urn:n0', value: true },
      { kind: 'concept.italic', id: 'urn:n0', value: true },
      { kind: 'concept.strikethrough', id: 'urn:n0', value: true },
      { kind: 'relation.bend', id: relationKey(before.graph.relations[0]), value: 0.25 },
      { kind: 'relation.connect', source: 'urn:n1', target: 'urn:n0', bend: -0.5 },
    ],
  }) as AiEffects
  assert.equal(effects.maps.updated, 1)
  assert.equal(host.store.getState(), before)
  assert.equal((await turn.commit()).status, 'applied')
  const styled = host.store.getState()
  assert.equal(styled.workspace.maps[0], before.workspace.maps[0])
  const relations = createAiTurn(host).execute('relations', {}) as AiToolResults['relations']
  assert.deepEqual(
    relations.items.map(({ bend }) => bend),
    [0.25, -0.5],
  )
  const read = createAiTurn(host).execute('concepts', {
    ids: ['urn:n0'],
  }) as AiToolResults['concepts']
  assert.deepEqual(read.items[0], {
    ...before.mapGraph.concepts[0],
    color: '#e1ecde',
    bold: true,
    italic: true,
    strikethrough: true,
  })
  assert.deepEqual(styled.mapGraph.concepts[0], read.items[0])
  const reset = createAiTurn(host)
  reset.execute('edit', {
    operations: [
      { kind: 'concept.color', id: 'urn:n0', value: '' },
      { kind: 'concept.bold', id: 'urn:n0', value: false },
      { kind: 'concept.italic', id: 'urn:n0', value: false },
      { kind: 'concept.strikethrough', id: 'urn:n0', value: false },
      ...relations.items.map(({ id }) => ({ kind: 'relation.bend', id, value: 0 })),
    ],
  })
  await reset.commit()
  const { mapGraph } = host.store.getState()
  for (const key of ['color', 'bold', 'italic', 'strikethrough'])
    assert.equal(Object.hasOwn(mapGraph.concepts[0], key), false)
  assert.deepEqual(
    mapGraph.relations.map((relation) => [relationKey(relation), Object.hasOwn(relation, 'bend')]),
    relations.items.map(({ id }) => [id, false]),
  )
  host.store.undo()
  assert.deepEqual(host.store.getState().workspace.maps, styled.workspace.maps)
  host.store.undo()
  assert.deepEqual(host.store.getState().workspace.maps, before.workspace.maps)
})

test('edits apply directly without approval, including bulk updates and additions', async () => {
  const host = fixture(12)
  const begin = () => createAiTurn(host)
  for (const count of [10, 11]) {
    const turn = begin()
    turn.execute('edit', {
      operations: host.store
        .getState()
        .graph.concepts.slice(0, count)
        .map(({ id }) => ({ kind: 'concept.label', id, value: `Updated ${count}` })),
    })
    assert.equal((await turn.commit()).status, 'applied')
  }
  const edge = relationKey(host.store.getState().graph.relations[0])
  const retype = begin()
  const effects = retype.execute('edit', {
    operations: [
      { kind: 'relation.type.create', id: edge, typeId: 'urn:custom', label: 'Custom' },
      { kind: 'relation.connect', source: 'urn:n1', target: 'urn:n2', typeId: 'urn:custom' },
    ],
  }) as AiEffects
  assert.deepEqual(effects.relations, { added: 1, updated: 1, removed: 0 })
  assert.equal((await retype.commit()).status, 'applied')
  assert.deepEqual(host.store.getState().graph.relations.at(-1), {
    source: 'urn:n1',
    predicate: 'urn:custom',
    target: 'urn:n2',
  })
  host.store.createMap('Bulk', ['urn:n0'])
  host.store.setSelection([{ kind: 'concept', id: 'urn:n0' }])
  const before = host.store.getState()
  const additions = begin()
  const preview = additions.execute('edit', {
    operations: Array.from({ length: 12 }, (_, index) => ({
      kind: 'concept.add',
      id: `urn:new${index}`,
    })),
  }) as AiEffects
  assert.equal(preview.concepts.added, 12)
  assert.deepEqual(preview.relations, { added: 0, updated: 0, removed: 0 })
  const result = await additions.commit()
  assert.equal(result.status, 'applied')
  assert.deepEqual(result.effects, preview)
  assert.equal(host.store.getState().graph.relations, before.graph.relations)
  assert.equal(host.store.getState().mapGraph.concepts.length, before.mapGraph.concepts.length + 12)
})

test('deletion applies directly without host consent; reset and selection are rejected', async () => {
  const host = fixture()
  host.store.createMap('Pair', ['urn:n0', 'urn:n1'])
  const turn = createAiTurn(host)
  turn.execute('edit', { operations: [{ kind: 'concept.remove', id: 'urn:n0' }] })
  assert.equal((await turn.commit()).status, 'applied')
  assert.deepEqual(
    host.store.getState().graph.concepts.map(({ id }) => id),
    ['urn:n1', 'urn:n2'],
  )
  for (const operations of [
    [{ kind: 'document.reset', id: 'urn:fresh' }],
    [{ kind: 'selection.set', value: [] }],
  ]) {
    const rejected = createAiTurn(host)
    assert.throws(() => rejected.execute('edit', { operations }), NessoError)
  }
})

test('selection reads page through the full selection', () => {
  const host = fixture(5)
  host.store.setSelection([
    { kind: 'concept', id: 'urn:n0' },
    { kind: 'concept', id: 'urn:n1' },
    { kind: 'concept', id: 'urn:n2' },
    { kind: 'concept', id: 'urn:n3' },
    { kind: 'concept', id: 'urn:n4' },
  ])
  const read = (offset: number, limit: number) =>
    createAiTurn(host).execute('selection', { offset, limit }) as AiToolResults['selection']
  const first = read(0, 2)
  assert.deepEqual(
    first.items.map(({ id }) => id),
    ['urn:n0', 'urn:n1'],
  )
  assert.equal(first.total, 5)
  assert.equal(first.nextOffset, 2)
  const rest = read(2, 10)
  assert.deepEqual(
    rest.items.map(({ id }) => id),
    ['urn:n2', 'urn:n3', 'urn:n4'],
  )
  assert.equal(rest.nextOffset, null)
})

test('relation type reads use vocabulary translations for the active locale', () => {
  const host = createNessoStore({
    concepts: [{ id: 'urn:n0', label: 'Node' }],
    relations: [],
    relationTypes: [],
  })
  host.registerVocab({
    id: 'vocab',
    defaultTypeId: 'urn:part',
    relationTypes: [{ id: 'urn:part', label: 'partOf', translations: { it: 'è parte di' } }],
  })
  host.store.setLocale('it')
  assert.deepEqual(
    (createAiTurn(host).execute('relation_types', {}) as AiToolResults['relation_types']).items,
    [{ id: 'urn:part', label: 'è parte di' }],
  )
})

test('changes during generation reject stale plans without overwriting user edits', async () => {
  const host = fixture()
  const generating = createAiTurn(host)
  generating.execute('edit', {
    operations: [{ kind: 'concept.label', id: 'urn:n0', value: 'Staged' }],
  })
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  await assert.rejects(generating.commit(), /start a new turn/)
  const editing = createAiTurn(host)
  editing.execute('edit', { operations: [{ kind: 'concept.remove', id: 'urn:n0' }] })
  host.store.setConceptLabel('urn:n2', 'User edit')
  await assert.rejects(editing.commit(), /start a new turn/)
  assert.equal(host.store.getState().graph.concepts.length, 3)
  assert.equal(host.store.getState().graph.concepts[2].label, 'User edit')

  host.store.applyOperations([{ kind: 'map-group.create', id: 'urn:group', name: 'Study' }])
  const grouping = createAiTurn(host)
  grouping.execute('edit', { operations: [{ kind: 'map-group.remove', id: 'urn:group' }] })
  host.store.applyOperations([{ kind: 'map-group.rename', id: 'urn:group', name: 'Work' }])
  await assert.rejects(grouping.commit(), /start a new turn/)
})
