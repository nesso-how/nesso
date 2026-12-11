import assert from 'node:assert/strict'
import test from 'node:test'
import type { SectionId, Selection, VocabDefinition, WorkspaceState } from '@nesso-how/core'
import { viewportKey } from '@nesso-how/core'
import { relationKey, SchemaError, type Graph } from '@nesso-how/schema'
import { maxConceptLabelLength, maxRelationLabelLength } from './settings.ts'
import { createNessoStore } from './create.ts'
import { NessoError } from '@nesso-how/errors'
import { aiChatLimits } from '@nesso-how/ai'
import { sectionIds, type HostOperation } from './types.ts'
import themeFixture from '../../packages/plugin/test/theme.json' with { type: 'json' }

const fixture = (): Graph => ({
  concepts: [
    { id: 'urn:n1', label: 'One' },
    { id: 'urn:n2', label: 'Two' },
    { id: 'urn:n3', label: 'Three' },
  ],
  relationTypes: [{ id: 'urn:links', label: 'links' }],
  relations: [
    { source: 'urn:n1', predicate: 'urn:links', target: 'urn:n2' },
    { source: 'urn:n1', predicate: 'urn:links', target: 'urn:n3' },
  ],
})
const viewed = (graph: Graph = fixture()): WorkspaceState => ({
  activeMapId: 'urn:map',
  pinnedMapIds: [],
  mapGroups: [],
  maps: [
    {
      id: 'urn:map',
      name: 'Map',
      members: graph.concepts.map(({ id }, x) => ({ id, position: { x, y: 0 } })),
    },
  ],
  viewports: {},
})

test('concept colors normalize hex, reject invalid batches atomically and reset with undo', () => {
  const { store } = createNessoStore(fixture(), { workspace: viewed() })
  const colors = () => store.getState().workspace.maps[0].members.map(({ color }) => color)
  store.setConceptColor('urn:n1', '#E1ECDE')
  store.setConceptColor('urn:n2', '#e9e2f3')
  const before = store.getState()
  assert.equal(before.mapGraph.concepts[0].color, '#e1ecde')
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'concept.color', id: 'urn:n1', value: '#fceec2' },
        { kind: 'concept.color', id: 'urn:n2', value: '#bad' },
      ]),
    NessoError,
  )
  assert.equal(store.getState(), before)
  store.applyOperations(
    ['urn:n1', 'urn:n2'].map((id) => ({ kind: 'concept.color', id, value: '' })),
  )
  assert.ok(
    store.getState().workspace.maps[0].members.every((member) => !Object.hasOwn(member, 'color')),
  )
  store.undo()
  assert.deepEqual(colors(), ['#e1ecde', '#e9e2f3', undefined])
  store.redo()
  assert.deepEqual(colors(), [undefined, undefined, undefined])
})

test('presentation edits require an active map that contains the concept', () => {
  const graph = fixture()
  const { store } = createNessoStore(graph)
  for (const operation of [
    { kind: 'concept.color', id: 'urn:n1', value: '#e1ecde' },
    { kind: 'concept.bold', id: 'urn:n1', value: true },
    { kind: 'concept.italic', id: 'urn:n1', value: true },
    { kind: 'concept.strikethrough', id: 'urn:n1', value: true },
    { kind: 'concept.position', id: 'urn:n1', value: { x: 1, y: 1 } },
    { kind: 'concept.positions', updates: [{ id: 'urn:n1', position: { x: 1, y: 1 } }] },
  ] as const)
    assert.throws(() => store.applyOperations([operation]), /No active map/)
  const workspace = viewed({ ...graph, concepts: graph.concepts.slice(0, 2) })
  const map = createNessoStore(graph, { workspace }).store
  assert.throws(() => map.setConceptColor('urn:n3', '#e1ecde'), /Concept is not in the active map/)
})

test('bulk color drags publish once per batch and undo to the original mixed colors', () => {
  const workspace = viewed()
  const members = workspace.maps[0].members
  const { store } = createNessoStore(fixture(), {
    workspace: {
      ...workspace,
      maps: [
        {
          ...workspace.maps[0],
          members: [{ ...members[0], color: '#e1ecde' }, ...members.slice(1)],
        },
      ],
    },
  })
  const before = store.getState()
  let publications = 0
  store.subscribe(() => publications++)
  for (const value of ['#fceec2', '#e9e2f3']) {
    store.applyOperations(
      ['urn:n1', 'urn:n2'].map((id) => ({ kind: 'concept.color', id, value })),
      { historyGroup: 'bulk-drag' },
    )
  }
  assert.equal(publications, 2)
  assert.deepEqual(
    store.getState().mapGraph.concepts.map(({ color }) => color),
    ['#e9e2f3', '#e9e2f3', undefined],
  )
  assert.equal(store.getState().graph, before.graph)
  store.undo()
  assert.deepEqual(store.getState().mapGraph, before.mapGraph)
  assert.equal(store.getState().history.canUndo, false)
  store.redo()
  assert.deepEqual(
    store.getState().mapGraph.concepts.map(({ color }) => color),
    ['#e9e2f3', '#e9e2f3', undefined],
  )
})

test('data transfers pause all public writes without losing state or history and remain instance-local', () => {
  const host = createNessoStore(fixture())
  const other = createNessoStore(fixture())
  host.store.setConceptLabel('urn:n1', 'Edited')
  const previous = host.store.getState()
  host.setWritesPaused(true)
  assert.throws(() => host.store.setConceptLabel('urn:n1', 'Blocked'), NessoError)
  assert.throws(() => host.store.undo(), NessoError)
  assert.throws(() => host.store.setLocale('it'), NessoError)
  assert.equal(host.store.getState(), previous)
  other.store.setConceptLabel('urn:n1', 'Independent')
  host.setWritesPaused(false)
  host.store.undo()
  assert.equal(host.store.getState().graph.concepts[0].label, 'One')
  host.store.redo()
  assert.equal(host.store.getState().graph.concepts[0].label, 'Edited')
})

const vocabA: VocabDefinition = {
  id: 'a',
  relationTypes: [
    { id: 'urn:links', label: 'links' },
    { id: 'urn:part', label: 'part' },
    { id: 'urn:ext', label: 'external' },
  ],
  defaultTypeId: 'urn:links',
}

const vocabB: VocabDefinition = {
  id: 'b',
  relationTypes: [{ id: 'urn:ext', label: 'ext' }],
  defaultTypeId: 'urn:ext',
}

const issuesOf = (run: () => void): NessoError['issues'] => {
  try {
    run()
  } catch (error) {
    if (error instanceof NessoError) return error.issues
    throw error
  }
  assert.fail('Expected NessoError')
}

test('conversation writes are validated, isolated from document history and cleared atomically on reset', () => {
  const { store } = createNessoStore(fixture())
  store.setConceptLabel('urn:n1', 'Changed')
  store.undo()
  const before = store.getState()
  const messages = [{ id: 'user', role: 'user' as const, content: 'Hello' }]
  let notifications = 0
  store.subscribe(() => notifications++)
  store.setChatMessages(messages)
  const saved = store.getState()
  messages[0].content = 'Mutated'
  assert.equal(saved.conversation.messages[0].content, 'Hello')
  assert.equal(saved.graph, before.graph)
  assert.equal(saved.workspace, before.workspace)
  assert.equal(saved.preferences, before.preferences)
  assert.equal(saved.history, before.history)
  assert.equal(notifications, 1)
  store.setChatMessages(saved.conversation.messages)
  assert.equal(store.getState(), saved)
  assert.equal(notifications, 1)
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'concept.label', id: 'urn:n1', value: 'Invalid batch' },
        { kind: 'conversation.messages', value: [{ id: '', role: 'user', content: 'Invalid' }] },
      ]),
    NessoError,
  )
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'conversation.clear' },
        { kind: 'concept.add', id: 'urn:n1' },
      ]),
    SchemaError,
  )
  assert.equal(store.getState(), saved)
  store.redo()
  assert.equal(store.getState().conversation, saved.conversation)
  store.clearChat()
  assert.deepEqual(store.getState().conversation.messages, [])
  assert.equal(store.getState().history.canUndo, true)
  store.setChatMessages(saved.conversation.messages)
  notifications = 0
  store.resetGraph()
  assert.equal(notifications, 1)
  assert.deepEqual(store.getState().conversation.messages, [])
  assert.deepEqual(store.getState().history, { canUndo: false, canRedo: false })
})

test('conversation appends extend one known message within its limit', () => {
  const { store } = createNessoStore(fixture())
  store.setChatMessages([
    { id: 'user', role: 'user', content: 'Hello' },
    { id: 'reply', role: 'assistant', content: 'Hi', outcome: 'cancelled' },
  ])
  const before = store.getState()
  store.appendChatText('reply', ' there')
  const after = store.getState()
  assert.deepEqual(after.conversation.messages[1], {
    id: 'reply',
    role: 'assistant',
    content: 'Hi there',
    outcome: 'cancelled',
  })
  assert.equal(after.conversation.messages[0], before.conversation.messages[0])
  assert.equal(after.history, before.history)
  store.appendChatText('reply', '')
  assert.equal(store.getState(), after)
  assert.throws(() => store.appendChatText('missing', 'text'), NessoError)
  assert.throws(
    () => store.appendChatText('reply', 'x'.repeat(aiChatLimits.messageLength)),
    NessoError,
  )
  assert.equal(store.getState(), after)
})

test('invalid batches leave state untouched whether validation or an operation fails', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  host.store.setSelection([
    {
      kind: 'relation',
      id: relationKey({ source: 'urn:n1', predicate: 'urn:links', target: 'urn:n3' }),
    },
  ])
  const before = host.store.getState()
  let notifications = 0
  host.store.subscribe(() => notifications++)
  const issues = issuesOf(() =>
    host.store.applyOperations([
      { kind: 'concept.label', id: 'urn:n1', value: 'Mutated' },
      { kind: 'relation.connect', source: 'urn:n1', target: 'urn:missing' },
    ]),
  )
  assert.ok(
    issues.some(({ path, message }) => path === 'relations[2]' && message.includes('urn:missing')),
  )
  assert.equal(host.store.getState(), before)
  for (const operation of [
    { kind: 'relation.type', id: relationKey(before.graph.relations[1]), typeId: 'urn:unknown' },
    { kind: 'relation.connect', source: 'urn:n1', target: 'urn:n3', typeId: 'urn:unknown' },
    { kind: 'relation.connect', source: 'urn:n1', target: 'urn:n1', typeId: 'urn:unknown' },
  ] as const)
    assert.throws(
      () => host.store.applyOperations([{ kind: 'concept.remove', id: 'urn:n2' }, operation]),
      SchemaError,
    )
  assert.throws(
    () =>
      host.store.applyOperations([
        { kind: 'concept.label', id: 'urn:n1', value: 'Mutated' },
        { kind: 'concept.add', id: 'urn:n1' },
      ]),
    SchemaError,
  )
  assert.throws(
    () =>
      host.store.applyOperations([
        { kind: 'concept.label', id: 'urn:n1', value: 'Mutated' },
        {
          kind: 'relation.type.create',
          id: relationKey(before.graph.relations[0]),
          typeId: 'urn:links',
          label: 'Other',
        },
      ]),
    SchemaError,
  )
  assert.equal(host.store.getState(), before)
  assert.equal(notifications, 0)
  host.store.setConceptLabel('urn:n1', 'Renamed')
  assert.equal(host.store.getState().graph.concepts[0].label, 'Renamed')
})

test('overlong concept and relation labels are rejected atomically at every write boundary', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  host.store.setConceptLabel('urn:n1', 'a'.repeat(maxConceptLabelLength))
  const edgeId = relationKey(host.store.getState().graph.relations[0])
  host.store.createRelationType(edgeId, 'b'.repeat(maxRelationLabelLength))
  const before = host.store.getState()
  let notifications = 0
  host.store.subscribe(() => notifications++)
  assert.throws(
    () => host.store.setConceptLabel('urn:n1', 'a'.repeat(maxConceptLabelLength + 1)),
    SchemaError,
  )
  assert.throws(
    () =>
      host.store.createRelationType(
        relationKey(before.graph.relations[0]),
        'b'.repeat(maxRelationLabelLength + 1),
      ),
    SchemaError,
  )
  assert.throws(
    () =>
      host.registerVocab({
        ...vocabB,
        relationTypes: [{ id: 'urn:ext', label: 'b'.repeat(maxRelationLabelLength + 1) }],
      }),
    SchemaError,
  )
  assert.equal(host.store.getState(), before)
  assert.equal(notifications, 0)
  const graph = fixture()
  graph.concepts[0].label = 'a'.repeat(maxConceptLabelLength + 1)
  assert.throws(() => createNessoStore(graph), SchemaError)
})

test('deleting a concept prunes incident relations, reconciles selection, and keeps one concept', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  host.store.setSelection([
    {
      kind: 'relation',
      id: relationKey({ source: 'urn:n1', predicate: 'urn:links', target: 'urn:n3' }),
    },
    { kind: 'concept', id: 'urn:n2' },
  ])
  host.store.removeConcept('urn:n1')
  const state = host.store.getState()
  assert.deepEqual(state.graph.relations, [])
  assert.deepEqual(state.selected, [{ kind: 'concept', id: 'urn:n2' }])
  host.store.removeConcept('urn:n3')
  assert.match(
    issuesOf(() => host.store.removeConcept('urn:n2'))
      .map(({ message }) => message)
      .join(' '),
    /at least one concept/,
  )
  assert.equal(host.store.getState().graph.concepts.length, 1)
  host.store.setSelection([
    {
      kind: 'relation',
      id: relationKey({ source: 'urn:n2', predicate: 'urn:links', target: 'urn:n1' }),
    },
  ])
  assert.deepEqual(host.store.getState().selected, [])
  host.store.setSelection([{ kind: 'concept', id: 'urn:n2' }])
  assert.deepEqual(host.store.getState().selected, [{ kind: 'concept', id: 'urn:n2' }])
})

test('vocab registration validates, switching never rewrites the document, and using a new default adds its type', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  assert.match(
    issuesOf(() => host.registerVocab(vocabA))
      .map(({ path, message }) => `${path} ${message}`)
      .join(' '),
    /^id /,
  )
  assert.match(
    issuesOf(() => host.registerVocab({ id: 'bad', relationTypes: [], defaultTypeId: 'urn:ext' }))
      .map(({ path }) => path)
      .join(' '),
    /^defaultTypeId$/,
  )
  assert.match(
    issuesOf(() =>
      host.registerVocab({
        id: 'dup',
        relationTypes: [
          { id: 'urn:links', label: 'links' },
          { id: 'urn:links', label: 'again' },
        ],
        defaultTypeId: 'urn:links',
      }),
    )
      .map(({ path }) => path)
      .join(' '),
    /relationTypes\[1\]\.id/,
  )
  assert.match(
    issuesOf(() =>
      host.registerVocab({
        id: 'empty',
        relationTypes: [{ id: '', label: 'none' }],
        defaultTypeId: '',
      }),
    )
      .map(({ path }) => path)
      .join(' '),
    /^relationTypes\[0\]\.id defaultTypeId$/,
  )
  assert.match(
    issuesOf(() => host.store.setActiveVocab('nope'))
      .map(({ message }) => message)
      .join(' '),
    /Unknown vocabulary/,
  )
  assert.equal(host.store.getState().vocabs.length, 1)
  const document = host.store.getState().graph
  host.registerVocab(vocabB)
  host.store.setActiveVocab('b')
  assert.equal(host.store.getState().preferences.activeVocabId, 'b')
  assert.equal(host.store.getState().graph, document)
  host.store.connect('urn:n2', 'urn:n3')
  const state = host.store.getState()
  assert.deepEqual(state.graph.relations.at(-1), {
    source: 'urn:n2',
    predicate: 'urn:ext',
    target: 'urn:n3',
  })
  assert.deepEqual(state.graph.relationTypes.at(-1), { id: 'urn:ext', label: 'ext' })
  assert.ok(state.graph.relationTypes.some(({ id: typeId }) => typeId === 'urn:links'))
})

test('provider replacement is atomic, restores saved choices once, and falls back without rewriting document or history', () => {
  const baseTheme = themeFixture
  const externalTheme = { ...baseTheme, id: 'external-theme' }
  const host = createNessoStore(fixture(), {
    preferences: {
      activeVocabId: vocabB.id,
      activeRendererId: '',
      activeThemeId: externalTheme.id,
      panels: { explorerWidth: 240, inspectorWidth: 320 },
    },
  })
  host.registerVocab(vocabA)
  host.registerTheme(baseTheme)
  host.store.setConceptLabel('urn:n1', 'Edited')
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  let calls = 0
  host.store.subscribe(() => calls++)
  host.replacePluginDefinitions([vocabA, vocabB, baseTheme, externalTheme], true)
  assert.equal(calls, 1)
  assert.equal(host.store.getState().preferences.activeVocabId, vocabB.id)
  assert.equal(host.store.getState().preferences.activeThemeId, externalTheme.id)
  assert.equal(host.store.getState().graph, before.graph)
  host.store.connect('urn:n2', 'urn:n3')
  assert.equal(host.store.getState().graph.relations.at(-1)!.predicate, vocabB.defaultTypeId)
  const current = host.store.getState()
  assert.throws(() =>
    host.replacePluginDefinitions([vocabA, { ...vocabB, defaultTypeId: 'urn:unknown' }, baseTheme]),
  )
  assert.throws(() => host.replacePluginDefinitions([vocabA, baseTheme, baseTheme]))
  assert.equal(host.store.getState(), current)
  assert.ok(host.getTheme(externalTheme.id))
  host.replacePluginDefinitions([vocabA, baseTheme])
  const fallback = host.store.getState()
  assert.equal(fallback.preferences.activeVocabId, vocabA.id)
  assert.equal(fallback.preferences.activeThemeId, baseTheme.id)
  for (const key of ['graph', 'mapGraph', 'workspace', 'selected', 'history'] as const)
    assert.equal(fallback[key], current[key])
  assert.equal(host.getTheme(externalTheme.id), undefined)
  host.replacePluginDefinitions([vocabA, vocabB, baseTheme, externalTheme])
  assert.equal(host.store.getState().preferences.activeVocabId, vocabA.id)
  assert.equal(host.store.getState().preferences.activeThemeId, baseTheme.id)
  host.store.undo()
  assert.equal(host.store.getState().graph.relations.length, before.graph.relations.length)
  host.store.undo()
  assert.equal(host.store.getState().graph.concepts[0].label, 'One')
})

test('maps materialize shared subsets, reconcile membership and never change the graph', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  let state = host.store.getState()
  assert.equal(state.workspace.activeMapId, null)
  assert.deepEqual(
    state.mapGraph.concepts.map((concept) => concept.id),
    ['urn:n1', 'urn:n2', 'urn:n3'],
  )
  const graph = state.graph
  const id = host.store.createMap('Pair', ['urn:n2', 'urn:n1'])
  state = host.store.getState()
  assert.equal(state.workspace.activeMapId, id)
  assert.equal(state.graph, graph)
  assert.deepEqual(
    state.mapGraph.concepts.map((concept) => concept.id),
    ['urn:n1', 'urn:n2'],
  )
  assert.deepEqual(state.mapGraph.relations, [
    { source: 'urn:n1', predicate: 'urn:links', target: 'urn:n2' },
  ])
  assert.deepEqual(state.mapGraph.relationTypes, [{ id: 'urn:links', label: 'links' }])
  const selected: Selection = [
    { kind: 'concept', id: 'urn:n1' },
    { kind: 'concept', id: 'urn:n2' },
  ]
  host.store.setSelection(selected)
  host.store.setMapMembership(id, 'urn:n2', false)
  assert.deepEqual(host.store.getState().selected, [selected[0]])
  assert.deepEqual(host.store.getState().mapGraph.relations, [])
  host.store.setSelection(selected)
  assert.deepEqual(host.store.getState().selected, [selected[0]])
  host.store.undo()
  assert.deepEqual(host.store.getState().selected, [selected[0]])
  host.store.redo()
  host.store.setMapMembership(id, 'urn:n2', true)
  const beforePin = host.store.getState()
  assert.deepEqual(beforePin.mapGraph.relations, [graph.relations[0]])
  host.store.setMapPinned(id, true)
  assert.equal(host.store.getState().mapGraph, beforePin.mapGraph)
  const added = host.store.addConcept()
  const member = (conceptId: string) =>
    host.store.getState().workspace.maps[0].members.some(({ id }) => id === conceptId)
  assert.ok(member(added))
  host.store.removeConcept(added)
  assert.equal(member(added), false)
  const empty = host.store.createMap('Empty', [])
  assert.deepEqual(host.store.getMapGraph(empty).concepts, [])
  assert.equal(
    host.store.getMapGraph(empty).relationTypes,
    host.store.getState().graph.relationTypes,
  )
  assert.deepEqual(
    host.store.getMapGraph(id).concepts.map(({ id }) => id),
    ['urn:n1', 'urn:n2'],
  )
  host.store.deleteMap(empty)
  assert.equal(host.store.getState().workspace.activeMapId, null)
  assert.equal(host.store.getState().mapGraph, host.store.getState().graph)
})

test('concept.delete leaves a shared concept in other maps and deletes the rest', () => {
  const host = createNessoStore(fixture())
  const other = host.store.createMap('Other', ['urn:n1'])
  const pair = host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
  const members = (id: string) =>
    host.store
      .getState()
      .workspace.maps.find((map) => map.id === id)!
      .members.map(({ id }) => id)
  host.store.applyOperations([
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'concept.delete', id: 'urn:n2' },
  ])
  assert.deepEqual(
    host.store.getState().graph.concepts.map(({ id }) => id),
    ['urn:n1', 'urn:n3'],
  )
  assert.deepEqual(members(pair), [])
  assert.deepEqual(members(other), ['urn:n1'])
  assert.throws(
    () => host.store.applyOperations([{ kind: 'concept.delete', id: 'urn:n3' }]),
    /Concept is not in the active map/,
  )
  host.store.undo()
  assert.deepEqual(members(pair), ['urn:n1', 'urn:n2'])
  host.store.applyOperations([
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'concept.delete', id: 'urn:n2' },
    { kind: 'concept.remove', id: 'urn:n3' },
    { kind: 'concept.delete', id: 'urn:n3' },
  ])
  assert.deepEqual(
    host.store.getState().graph.concepts.map(({ id }) => id),
    ['urn:n1'],
  )
  assert.deepEqual(members(pair), [])
  assert.deepEqual(members(other), ['urn:n1'])
  host.store.undo()
  host.store.applyOperations([
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'concept.remove', id: 'urn:n1' },
  ])
  assert.deepEqual(members(other), [])
  host.store.undo()
  assert.deepEqual(members(pair), ['urn:n1', 'urn:n2'])
  host.store.applyOperations([
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'selection.set', value: [] },
    { kind: 'concept.delete', id: 'urn:n1' },
    { kind: 'map.membership', mapId: pair, conceptId: 'urn:n1', included: true },
    { kind: 'concept.delete', id: 'urn:n1' },
  ])
  assert.deepEqual(members(pair), ['urn:n2'])
  assert.deepEqual(members(other), ['urn:n1'])
  host.store.undo()
  host.store.setMap(null)
  host.store.applyOperations([{ kind: 'concept.delete', id: 'urn:n1' }])
  assert.deepEqual(members(other), [])
  assert.equal(
    host.store.getState().graph.concepts.some(({ id }) => id === 'urn:n1'),
    false,
  )
})

test('switching maps preserves visible selections, including every selection in the complete graph', () => {
  const host = createNessoStore(fixture())
  const pair = host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
  const other = host.store.createMap('Other', ['urn:n1', 'urn:n3'])
  const graph = host.store.getState().graph
  const selected: Selection = [
    { kind: 'concept', id: 'urn:n1' },
    { kind: 'concept', id: 'urn:n2' },
    { kind: 'relation', id: relationKey(graph.relations[0]) },
  ]
  host.store.setMap(null)
  host.store.setSelection(selected)
  host.store.setMap(pair)
  assert.deepEqual(host.store.getState().selected, selected)
  host.store.setMap(null)
  assert.deepEqual(host.store.getState().selected, selected)
  assert.equal(host.store.getState().mapGraph, graph)
  host.store.setMap(other)
  assert.deepEqual(host.store.getState().selected, [selected[0]])
  assert.equal(host.store.getState().graph, graph)
  host.store.setSelection([{ kind: 'concept', id: 'urn:n3' }])
  host.store.setMap(pair)
  assert.deepEqual(host.store.getState().selected, [])
})

test('activating a map mid-batch includes relations added after the switch', () => {
  const graph = fixture()
  const { store } = createNessoStore(graph, { workspace: { ...viewed(), activeMapId: null } })
  const type = graph.relationTypes[0]
  const last = { source: 'urn:n3', predicate: type.id, target: 'urn:n1' }
  store.applyOperations([
    { kind: 'relation.connect', source: 'urn:n2', target: 'urn:n3', type },
    { kind: 'map.activate', id: 'urn:map' },
    { kind: 'relation.connect', source: last.source, target: last.target, type },
  ])
  const { mapGraph, selected } = store.getState()
  assert.deepEqual(mapGraph.relations.at(-1), last)
  assert.deepEqual(selected, [{ kind: 'relation', id: relationKey(last) }])
})

test('switching maps after a relation edit or history restore shows relations in graph order', () => {
  const graph = fixture()
  const { store } = createNessoStore(graph, { workspace: viewed() })
  const other = store.createMap(
    'Other',
    graph.concepts.map(({ id }) => id),
  )
  const [removed, retained] = graph.relations
  const type = graph.relationTypes[0]
  const added = { source: 'urn:n2', predicate: type.id, target: 'urn:n3' }
  store.applyOperations([
    { kind: 'relation.remove', id: relationKey(removed) },
    { kind: 'relation.connect', ...added, type },
  ])
  store.setMap('urn:map')
  assert.deepEqual(store.getState().mapGraph.relations, [retained, added])
  store.undo()
  store.setMap(other)
  assert.deepEqual(store.getState().mapGraph.relations, graph.relations)
  store.redo()
  store.setMap('urn:map')
  assert.deepEqual(store.getState().mapGraph.relations, [retained, added])
})

test('new concepts link to and inherit color only from a single selected concept and join the active map atomically', () => {
  for (const subset of [false, true]) {
    for (const kind of ['concept', 'relation', 'concepts', 'mixed', null] as const) {
      const host = createNessoStore(fixture(), { workspace: viewed() })
      host.registerVocab(vocabB)
      host.store.setConceptColor('urn:n2', '#e1ecde')
      if (subset) host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
      const relation = {
        kind: 'relation' as const,
        id: relationKey(host.store.getState().graph.relations[0]),
      }
      host.store.setSelection(
        kind === 'concept'
          ? [{ kind, id: 'urn:n2' }]
          : kind === 'relation'
            ? [relation]
            : kind === 'concepts' || kind === 'mixed'
              ? [
                  { kind: 'concept', id: 'urn:n1' },
                  kind === 'mixed' ? relation : { kind: 'concept', id: 'urn:n2' },
                ]
              : [],
      )
      const before = host.store.getState()
      assert.deepEqual(host.store.conceptPlacementOffset, { x: 160, y: 100 })
      assert.ok(Object.isFrozen(host.store.conceptPlacementOffset))
      let notifications = 0
      host.store.subscribe(() => notifications++)
      const id = host.store.addConcept()
      const after = host.store.getState()
      assert.equal(notifications, 1)
      assert.deepEqual(after.selected, [{ kind: 'concept', id }])
      assert.equal(after.graph.concepts.length, before.graph.concepts.length + 1)
      assert.deepEqual(after.mapGraph.concepts.at(-1)?.position, {
        x: kind === 'concept' ? 161 : 160,
        y: 100,
      })
      assert.equal(
        after.mapGraph.concepts.at(-1)?.color,
        kind === 'concept' ? '#e1ecde' : undefined,
      )
      if (kind === 'concept') {
        const relation = { source: 'urn:n2', predicate: vocabB.defaultTypeId, target: id }
        assert.deepEqual(after.graph.relations.at(-1), relation)
        assert.deepEqual(after.mapGraph.relations.at(-1), relation)
        assert.equal(after.graph.relations.length, before.graph.relations.length + 1)
        assert.deepEqual(after.graph.relationTypes.at(-1), vocabB.relationTypes[0])
      } else {
        assert.equal(after.graph.relations, before.graph.relations)
        assert.equal(after.graph.relationTypes, before.graph.relationTypes)
      }
      assert.deepEqual(
        after.workspace.maps.map((map) => map.members.some((member) => member.id === id)),
        subset ? [false, true] : [true],
      )
    }
  }
  const host = createNessoStore(fixture())
  host.registerVocab(vocabB)
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const id = host.store.addConcept({ x: 5, y: 5 })
  assert.equal(host.store.getState().mapGraph, host.store.getState().graph)
  assert.deepEqual(host.store.getState().graph.concepts.at(-1), { id, label: 'Concept 4' })
})

test('inherited concept colors are independent and restored with creation history', () => {
  const host = createNessoStore(fixture(), { workspace: viewed() })
  host.registerVocab(vocabB)
  const { store } = host
  store.setConceptColor('urn:n1', '#e1ecde')
  store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const id = store.addConcept()
  store.undo()
  assert.equal(
    store.getState().graph.concepts.some((concept) => concept.id === id),
    false,
  )
  store.redo()
  assert.equal(store.getState().mapGraph.concepts.at(-1)?.color, '#e1ecde')
  store.setConceptColor('urn:n1', '#dfeaf5')
  assert.equal(store.getState().mapGraph.concepts.at(-1)?.color, '#e1ecde')
  store.setSelection([{ kind: 'concept', id: 'urn:n2' }])
  store.addConcept()
  assert.equal(Object.hasOwn(store.getState().mapGraph.concepts.at(-1)!, 'color'), false)
})

test('renderer registration rejects duplicate ids and unknown activation, first one becomes active', () => {
  const host = createNessoStore(fixture())
  const renderer = { id: 'graph' }
  host.registerRenderer(renderer)
  assert.equal(host.store.getState().preferences.activeRendererId, 'graph')
  const issues = issuesOf(() => host.registerRenderer({ ...renderer }))
  assert.deepEqual(issues, [{ path: 'renderer.id', message: 'Duplicate renderer id: graph' }])
  assert.match(
    issuesOf(() => host.store.setActiveRenderer('other'))
      .map(({ message }) => message)
      .join(' '),
    /Unknown renderer/,
  )
  assert.equal(host.getRenderer('graph'), renderer)
})

test('initialization validates and owns a private copy of the graph', () => {
  assert.throws(
    () => createNessoStore({ concepts: [], relationTypes: [], relations: [] }),
    (error: unknown) => error instanceof SchemaError,
  )
  const input = fixture()
  const host = createNessoStore(input)
  input.concepts.pop()
  input.relations.push({ source: 'urn:n2', predicate: 'urn:links', target: 'urn:n3' })
  assert.equal(host.store.getState().graph.concepts.length, 3)
  assert.equal(host.store.getState().graph.relations.length, 2)
})

test('relation types are selected by IRI even when document and vocabulary labels collide', () => {
  const host = createNessoStore(fixture())
  host.registerVocab({
    id: 'collision',
    relationTypes: [{ id: 'urn:other-links', label: 'links' }],
    defaultTypeId: 'urn:other-links',
  })
  const before = host.store.getState()
  const id = relationKey(before.graph.relations[0])
  host.store.setRelationType(id, 'urn:links')
  assert.equal(host.store.getState(), before)
  const selected: Selection = [
    { kind: 'relation', id },
    { kind: 'concept', id: 'urn:n3' },
  ]
  host.store.setSelection(selected)
  host.store.setRelationType(id, 'urn:other-links')
  const state = host.store.getState()
  assert.equal(state.graph.relations[0].predicate, 'urn:other-links')
  assert.deepEqual(state.selected, [
    { kind: 'relation', id: relationKey(state.graph.relations[0]) },
    selected[1],
  ])
  assert.deepEqual(state.graph.relationTypes, [
    { id: 'urn:links', label: 'links' },
    { id: 'urn:other-links', label: 'links' },
  ])
})

test('naming a new relation type creates and assigns its own IRI atomically', () => {
  const host = createNessoStore(fixture())
  const before = host.store.getState()
  const id = relationKey(before.graph.relations[0])
  assert.deepEqual(
    issuesOf(() => host.store.createRelationType(id, '  ')),
    [{ path: 'label', message: 'Relation type label must not be empty' }],
  )
  assert.equal(host.store.getState(), before)
  host.store.createRelationType(id, ' links ')
  const state = host.store.getState()
  const type = state.graph.relationTypes.at(-1)
  assert.equal(type?.label, 'links')
  assert.notEqual(type?.id, 'urn:links')
  assert.equal(state.graph.relations[0].predicate, type?.id)
  assert.deepEqual(state.selected, [
    { kind: 'relation', id: relationKey(state.graph.relations[0]) },
  ])
})

test('reconnecting either endpoint preserves its predicate, shared objects and map membership', () => {
  for (const endpoint of ['source', 'target'] as const) {
    const graph = fixture()
    graph.relationTypes.push({ id: 'urn:custom', label: 'Custom' })
    graph.relations[0].predicate = 'urn:custom'
    const host = createNessoStore(graph)
    host.registerVocab(vocabB)
    const pair = host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
    host.store.setMap(null)
    const id = relationKey(graph.relations[0])
    const selected: Selection = [
      { kind: 'relation', id },
      { kind: 'concept', id: 'urn:n3' },
    ]
    host.store.setSelection(selected)
    const before = host.store.getState()
    const snapshot = structuredClone(before)
    let notifications = 0
    host.store.subscribe(() => notifications++)
    const expected = { ...graph.relations[0], [endpoint]: 'urn:n3' }
    host.store.reconnectRelation(id, expected.source, expected.target)
    const after = host.store.getState()
    assert.equal(notifications, 1)
    assert.deepEqual(after.graph.relations[0], expected)
    assert.deepEqual(after.selected, [{ kind: 'relation', id: relationKey(expected) }, selected[1]])
    assert.equal(after.graph.relations[1], before.graph.relations[1])
    assert.equal(after.graph.relationTypes, before.graph.relationTypes)
    assert.equal(after.graph.concepts, before.graph.concepts)
    assert.equal(after.workspace, before.workspace)
    assert.deepEqual(host.store.getMapGraph(pair).relations, [])
    assert.deepEqual(before, snapshot)
  }
})

test('group reconnections publish once, retain selection and undo in one step', () => {
  const graph = fixture()
  graph.concepts.push({ id: 'urn:n4', label: 'Four' })
  const { store } = createNessoStore(graph, { workspace: viewed(graph) })
  store.setSelection(
    graph.relations.map((relation) => ({ kind: 'relation', id: relationKey(relation) })),
  )
  let publications = 0
  store.subscribe(() => publications++)
  store.applyOperations(
    graph.relations.map((relation) => ({
      kind: 'relation.reconnect',
      id: relationKey(relation),
      source: 'urn:n4',
      target: relation.target,
    })),
  )
  const expected = graph.relations.map((relation) => ({ ...relation, source: 'urn:n4' }))
  assert.equal(publications, 1)
  assert.deepEqual(store.getState().mapGraph.relations, expected)
  assert.deepEqual(
    store.getState().selected,
    expected.map((relation) => ({ kind: 'relation', id: relationKey(relation) })),
  )
  store.undo()
  assert.deepEqual(store.getState().mapGraph.relations, graph.relations)
  assert.equal(store.getState().history.canUndo, false)
})

test('duplicate, self, empty, unknown or invalid reconnects roll back atomically', () => {
  const { store } = createNessoStore(fixture())
  const id = relationKey(store.getState().graph.relations[0])
  store.setSelection([{ kind: 'relation', id }])
  const before = store.getState()
  let notifications = 0
  store.subscribe(() => notifications++)
  store.reconnectRelation(id, 'urn:n1', 'urn:n2')
  for (const [edgeId, source, target] of [
    [id, 'urn:n1', 'urn:n3'],
    [id, 'urn:n1', 'urn:n1'],
    [id, '', 'urn:n2'],
    ['missing', 'urn:n2', 'urn:n3'],
  ])
    assert.throws(
      () =>
        store.applyOperations([
          { kind: 'concept.label', id: 'urn:n1', value: 'Temporary' },
          { kind: 'relation.reconnect', id: edgeId, source, target },
        ]),
      NessoError,
    )
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'concept.label', id: 'urn:n1', value: 'Temporary' },
        { kind: 'relation.reconnect', id, source: 'urn:missing', target: 'urn:n2' },
      ]),
    SchemaError,
  )
  assert.equal(store.getState(), before)
  assert.equal(notifications, 0)
})

test('mixed batches publish once, apply in order and own inputs while sharing untouched objects', () => {
  for (const subset of [false, true]) {
    const { store } = createNessoStore(fixture(), { workspace: viewed() })
    if (subset) store.createMap('Pair', ['urn:n1', 'urn:n2'])
    const before = store.getState()
    const snapshot = structuredClone(before)
    const rename = { kind: 'concept.label' as const, id: 'urn:n1', value: 'Renamed' }
    const updates = [
      { id: 'urn:n1', position: { x: 10, y: 20 } },
      { id: 'urn:n2', position: { x: 30, y: 40 } },
    ]
    let notifications = 0
    store.subscribe(() => notifications++)
    store.applyOperations([
      rename,
      { kind: 'concept.positions', updates },
      { kind: 'concept.label', id: 'urn:n2', value: 'Temporary' },
      { kind: 'concept.label', id: 'urn:n2', value: 'Second' },
    ])
    const after = store.getState()
    assert.equal(notifications, 1)
    assert.equal(after.graph.concepts[0].label, 'Renamed')
    assert.equal(after.graph.concepts[1].label, 'Second')
    assert.deepEqual(
      after.mapGraph.concepts.map(({ position }) => position),
      [...updates.map(({ position }) => position), ...(subset ? [] : [{ x: 2, y: 0 }])],
    )
    assert.equal(after.graph.concepts[2], before.graph.concepts[2])
    assert.equal(after.graph.relations, before.graph.relations)
    assert.equal(after.graph.relationTypes, before.graph.relationTypes)
    assert.equal(after.workspace.maps.length, subset ? 2 : 1)
    assert.deepEqual(before, snapshot)
    const published = structuredClone(after)
    rename.value = 'External mutation'
    updates[0].position.x = NaN
    assert.deepEqual(store.getState(), published)
    assert.equal(notifications, 1)
  }
})

test('batches can reference new concepts and types and reconcile navigation after deletion', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  const mapId = host.store.createMap('All', ['urn:n1', 'urn:n2', 'urn:n3'])
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const relation = { source: 'urn:n4', predicate: 'urn:links', target: 'urn:n5' }
  let notifications = 0
  host.store.subscribe(() => notifications++)
  host.store.applyOperations([
    { kind: 'concept.add', id: 'urn:n4' },
    { kind: 'concept.label', id: 'urn:n4', value: 'Four' },
    { kind: 'concept.add', id: 'urn:n5' },
    { kind: 'relation.connect', source: relation.source, target: relation.target },
    {
      kind: 'relation.type.create',
      id: relationKey(relation),
      typeId: 'urn:custom',
      label: ' Custom ',
    },
    {
      kind: 'relation.connect',
      source: relation.target,
      target: relation.source,
      typeId: 'urn:custom',
    },
    {
      kind: 'relation.connect',
      source: relation.source,
      target: relation.target,
      typeId: 'urn:part',
    },
    {
      kind: 'relation.type',
      id: relationKey({ source: 'urn:n1', predicate: 'urn:links', target: 'urn:n4' }),
      typeId: 'urn:custom',
    },
    { kind: 'concept.remove', id: 'urn:n1' },
  ])
  const state = host.store.getState()
  assert.equal(notifications, 1)
  assert.equal(state.graph.concepts.find((concept) => concept.id === 'urn:n4')?.label, 'Four')
  assert.deepEqual(state.graph.relations, [
    { ...relation, predicate: 'urn:custom' },
    { source: relation.target, predicate: 'urn:custom', target: relation.source },
    { ...relation, predicate: 'urn:part' },
  ])
  assert.deepEqual(state.graph.relationTypes, [
    { id: 'urn:links', label: 'links' },
    { id: 'urn:custom', label: 'Custom' },
    { id: 'urn:part', label: 'part' },
  ])
  assert.equal(state.workspace.activeMapId, mapId)
  assert.deepEqual(
    state.workspace.maps[0].members.map(({ id }) => id),
    ['urn:n2', 'urn:n3', 'urn:n4', 'urn:n5'],
  )
  assert.deepEqual(state.selected, [])
  assert.deepEqual(
    state.mapGraph.concepts.map((concept) => concept.id),
    ['urn:n2', 'urn:n3', 'urn:n4', 'urn:n5'],
  )
})

test('state batches share ordered graph, map and preference changes, including reset', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  host.registerVocab(vocabB)
  host.registerRenderer({ id: 'graph' })
  host.registerTheme(themeFixture)
  const { store } = host
  let notifications = 0
  store.subscribe(() => notifications++)
  store.applyOperations([
    { kind: 'map.create', id: 'urn:first', name: 'First', conceptIds: ['urn:n1'] },
    { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:n1' }] },
    { kind: 'preferences.vocab', id: vocabB.id },
    { kind: 'concept.add', id: 'urn:n4' },
    { kind: 'map.create', id: 'urn:second', name: 'Temporary', conceptIds: ['urn:n2'] },
    { kind: 'selection.set', value: [] },
    { kind: 'concept.add', id: 'urn:n5' },
    { kind: 'map.rename', id: 'urn:second', name: ' Second ' },
    { kind: 'map.membership', mapId: 'urn:second', conceptId: 'urn:n4', included: true },
    { kind: 'map.pin', id: 'urn:first', pinned: true },
    { kind: 'preferences.renderer', id: 'graph' },
    { kind: 'preferences.theme', id: 'light' },
    { kind: 'preferences.panels', value: { explorerWidth: 300, inspectorWidth: 350 } },
    { kind: 'preferences.section', id: 'sidebar.maps', open: false },
    { kind: 'viewport.set', rendererId: 'graph', value: { x: 10, y: 20, zoom: 0.8 } },
    { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:n4' }] },
    { kind: 'map.activate', id: 'urn:first' },
  ])
  const state = store.getState()
  assert.equal(notifications, 1)
  const maps = (value: typeof state) =>
    value.workspace.maps.map(({ members, ...map }) => ({
      ...map,
      members: members.map(({ id }) => id),
    }))
  assert.deepEqual(maps(state), [
    { id: 'urn:first', name: 'First', members: ['urn:n1', 'urn:n4'] },
    { id: 'urn:second', name: 'Second', members: ['urn:n2', 'urn:n5', 'urn:n4'] },
  ])
  assert.deepEqual(state.workspace.pinnedMapIds, ['urn:first'])
  assert.deepEqual(state.graph.relations.at(-1), {
    source: 'urn:n1',
    predicate: vocabB.defaultTypeId,
    target: 'urn:n4',
  })
  assert.deepEqual(
    state.mapGraph.concepts.map(({ id }) => id),
    ['urn:n1', 'urn:n4'],
  )
  assert.deepEqual(state.selected, [{ kind: 'concept', id: 'urn:n4' }])
  assert.deepEqual(state.preferences.panels, { explorerWidth: 300, inspectorWidth: 350 })
  assert.deepEqual(state.preferences.collapsedSections, ['sidebar.maps'])
  assert.deepEqual(state.workspace.viewports[viewportKey('graph', 'urn:second')], {
    x: 10,
    y: 20,
    zoom: 0.8,
  })
  store.applyOperations([
    { kind: 'document.reset', id: 'urn:fresh' },
    { kind: 'map.create', id: 'urn:fresh-map', name: 'Fresh', conceptIds: ['urn:fresh'] },
    { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:fresh' }] },
    { kind: 'concept.add', id: 'urn:child' },
  ])
  assert.equal(notifications, 2)
  assert.deepEqual(
    store.getState().graph.concepts.map(({ id }) => id),
    ['urn:fresh', 'urn:child'],
  )
  assert.deepEqual(
    maps(store.getState()).filter(({ id }) => id === 'urn:fresh-map'),
    [{ id: 'urn:fresh-map', name: 'Fresh', members: ['urn:fresh', 'urn:child'] }],
  )
  assert.deepEqual(store.getState().workspace.pinnedMapIds, [])
  assert.deepEqual(store.getState().workspace.viewports, {})
  assert.equal(store.getState().preferences, state.preferences)
})

test('invalid state batches reject every preceding change without notification', () => {
  const { store } = createNessoStore(fixture())
  const mapId = store.createMap('Pair', ['urn:n1', 'urn:n2'])
  const group = { kind: 'map-group.create', id: 'urn:group', name: 'Study' } as const
  store.applyOperations([group])
  const before = store.getState()
  const snapshot = structuredClone(before)
  let notifications = 0
  store.subscribe(() => notifications++)
  const invalid: readonly HostOperation[] = [
    { kind: 'map.rename', id: mapId, name: '' },
    { kind: 'map.create', id: mapId, name: 'Duplicate', conceptIds: [] },
    { kind: 'map.membership', mapId, conceptId: 'missing', included: true },
    { kind: 'map.group', id: mapId, groupId: 'urn:missing' },
    { kind: 'map.move', id: mapId, groupId: null, beforeId: mapId },
    { kind: 'map.move', id: mapId, groupId: 'urn:group', beforeId: 'urn:missing' },
    { kind: 'map.pin.move', id: 'urn:missing', beforeId: null },
    { kind: 'map-group.move', id: 'urn:group', beforeId: 'urn:group' },
    group,
    { ...group, id: 'urn:empty', name: ' ' },
    { kind: 'preferences.panels', value: { explorerWidth: NaN, inspectorWidth: 300 } },
    { kind: 'preferences.renderer', id: 'missing' },
    { kind: 'preferences.locale', value: 'fr' as never },
    { kind: 'preferences.mcpEnabled', value: 'true' as never },
    { kind: 'preferences.mcpEnabled', value: undefined as never },
    { kind: 'preferences.disabledBundledExtensions', value: 'notes' as never },
    { kind: 'preferences.disabledBundledExtensions', value: [''] },
    { kind: 'preferences.disabledBundledExtensions', value: ['notes', 'notes'] },
    { kind: 'preferences.unknown' as never },
    { kind: 'document.reset', id: '' },
    { kind: 'concept.position', id: 'urn:n1', value: { x: NaN, y: 0 } },
  ]
  for (const operation of invalid) {
    assert.throws(
      () =>
        store.applyOperations([
          { kind: 'concept.label', id: 'urn:n1', value: 'Changed' },
          { kind: 'map.pin', id: mapId, pinned: true },
          { kind: 'preferences.section', id: 'sidebar', open: false },
          { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:n2' }] },
          operation,
        ]),
      (error: unknown) =>
        (error instanceof SchemaError || error instanceof NessoError) && error.issues.length > 0,
    )
    assert.equal(store.getState(), before)
    assert.deepEqual(before, snapshot)
  }
  assert.equal(notifications, 0)
})

test('empty and cancelling batches preserve state identity and do not notify', () => {
  const host = createNessoStore(fixture())
  host.registerVocab(vocabA)
  host.registerRenderer({ id: 'graph' })
  const mapId = host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
  host.store.setViewport('graph', { x: 0, y: 0, zoom: 1 })
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  const relation = { source: 'urn:n2', predicate: 'urn:links', target: 'urn:n3' }
  let notifications = 0
  host.store.subscribe(() => notifications++)
  host.store.applyOperations([])
  host.store.applyOperations([
    { kind: 'map.rename', id: mapId, name: '' },
    { kind: 'map.rename', id: mapId, name: 'Pair' },
    { kind: 'map.pin', id: mapId, pinned: true },
    { kind: 'map.pin', id: mapId, pinned: false },
    { kind: 'map.membership', mapId, conceptId: 'urn:n2', included: false },
    { kind: 'map.membership', mapId, conceptId: 'urn:n2', included: true },
    { kind: 'map.create', id: 'urn:temporary-map', name: 'Temporary', conceptIds: [] },
    { kind: 'map.remove', id: 'urn:temporary-map' },
    { kind: 'map-group.create', id: 'urn:temporary-group', name: 'Temporary' },
    { kind: 'map.group', id: mapId, groupId: 'urn:temporary-group' },
    { kind: 'map.group', id: mapId, groupId: null },
    { kind: 'map-group.remove', id: 'urn:temporary-group' },
    { kind: 'map.move', id: mapId, groupId: null, beforeId: null },
    { kind: 'map.activate', id: mapId },
    { kind: 'viewport.set', rendererId: 'graph', value: { x: NaN, y: 10, zoom: 1 } },
    { kind: 'viewport.set', rendererId: 'graph', value: { x: 0, y: 0, zoom: 1 } },
    { kind: 'preferences.panels', value: { explorerWidth: NaN, inspectorWidth: 300 } },
    { kind: 'preferences.panels', value: before.preferences.panels },
    { kind: 'preferences.section', id: 'sidebar', open: false },
    { kind: 'preferences.section', id: 'sidebar', open: true },
    { kind: 'concept.label', id: 'urn:n1', value: 'Temporary' },
    { kind: 'concept.label', id: 'urn:n1', value: 'One' },
    { kind: 'concept.position', id: 'urn:n1', value: { x: NaN, y: 10 } },
    { kind: 'concept.position', id: 'urn:n1', value: { x: 0, y: 0 } },
    { kind: 'relation.connect', source: relation.source, target: relation.target },
    { kind: 'relation.remove', id: relationKey(relation) },
    {
      kind: 'relation.reconnect',
      id: relationKey(before.graph.relations[0]),
      source: 'urn:n2',
      target: 'urn:n3',
    },
    { kind: 'relation.reconnect', id: relationKey(relation), source: 'urn:n1', target: 'urn:n2' },
  ])
  assert.equal(host.store.getState(), before)
  assert.equal(notifications, 0)
  host.store.applyOperations([
    { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:n2' }] },
    { kind: 'concept.add', id: 'urn:temporary-concept' },
    { kind: 'concept.remove', id: 'urn:temporary-concept' },
  ])
  assert.deepEqual(host.store.getState().selected, [{ kind: 'concept', id: 'urn:n2' }])
  assert.equal(host.store.getState().graph, before.graph)
  assert.equal(host.store.getState().workspace, before.workspace)
  assert.equal(notifications, 1)
})

test('batches validate only the final document and link additions only to a surviving selection', () => {
  for (const empty of [false, true]) {
    const host = createNessoStore(fixture())
    host.registerVocab(vocabA)
    const removals = empty ? ['urn:n1', 'urn:n2', 'urn:n3'] : ['urn:n1', 'urn:n3']
    host.store.setSelection([{ kind: 'concept', id: 'urn:n2' }])
    let notifications = 0
    host.store.subscribe(() => notifications++)
    host.store.applyOperations([
      ...removals.map((id) => ({ kind: 'concept.remove' as const, id })),
      { kind: 'concept.add', id: 'urn:n4' },
    ])
    const state = host.store.getState()
    assert.equal(notifications, 1)
    assert.deepEqual(
      state.graph.concepts.map((concept) => concept.id),
      empty ? ['urn:n4'] : ['urn:n2', 'urn:n4'],
    )
    assert.deepEqual(
      state.graph.relations,
      empty ? [] : [{ source: 'urn:n2', predicate: 'urn:links', target: 'urn:n4' }],
    )
    assert.deepEqual(state.selected, [{ kind: 'concept', id: 'urn:n4' }])
  }
})

test('consecutive removals apply together between other edits and undo as one step', () => {
  const graph = fixture()
  graph.concepts.push({ id: 'urn:n4', label: 'Four' })
  graph.relations.push(
    { source: 'urn:n3', predicate: 'urn:links', target: 'urn:n4' },
    { source: 'urn:n2', predicate: 'urn:links', target: 'urn:n4' },
  )
  const host = createNessoStore(graph)
  host.registerVocab(vocabA)
  host.store.createMap('Group', ['urn:n1', 'urn:n2', 'urn:n4'])
  const before = host.store.getState()
  host.store.applyOperations([
    { kind: 'relation.remove', id: relationKey(graph.relations[3]) },
    { kind: 'concept.remove', id: 'urn:n1' },
    { kind: 'relation.remove', id: relationKey(graph.relations[0]) },
    { kind: 'concept.remove', id: 'urn:n1' },
    { kind: 'concept.label', id: 'urn:n2', value: 'Kept' },
    { kind: 'concept.remove', id: 'urn:n4' },
  ])
  const after = host.store.getState()
  assert.deepEqual(
    after.graph.concepts.map(({ id, label }) => [id, label]),
    [
      ['urn:n2', 'Kept'],
      ['urn:n3', 'Three'],
    ],
  )
  assert.deepEqual(after.graph.relations, [])
  assert.deepEqual(
    after.workspace.maps[0].members.map(({ id }) => id),
    ['urn:n2'],
  )
  host.store.undo()
  assert.deepEqual(host.store.getState().graph, before.graph)
  assert.deepEqual(host.store.getState().workspace, before.workspace)
  host.store.redo()
  assert.deepEqual(host.store.getState().graph, after.graph)
  assert.deepEqual(host.store.getState().workspace, after.workspace)
})

test('custom relation types disappear only after their last use in the whole graph is removed', () => {
  for (const action of ['retype', 'delete', 'concept'] as const) {
    const graph = fixture()
    graph.relationTypes.push({ id: 'urn:unused', label: 'Unused definition' })
    const host = createNessoStore(graph)
    host.registerVocab(vocabA)
    host.store.createRelationType(relationKey(graph.relations[0]), 'Custom')
    const type = host.store.getState().graph.relationTypes.at(-1)!
    host.store.setRelationType(relationKey(graph.relations[1]), type.id)
    host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
    host.store.setRelationType(
      relationKey(host.store.getState().graph.relations[0]),
      vocabA.defaultTypeId,
    )
    const before = host.store.getState()
    assert.ok(before.graph.relationTypes.includes(type))
    assert.ok(before.mapGraph.relationTypes.includes(type))
    assert.equal(
      before.mapGraph.relations.some((relation) => relation.predicate === type.id),
      false,
    )
    const last = relationKey(before.graph.relations[1])
    let notifications = 0
    host.store.subscribe(() => notifications++)
    if (action === 'retype') host.store.setRelationType(last, vocabA.defaultTypeId)
    else if (action === 'delete') host.store.removeRelation(last)
    else host.store.removeConcept('urn:n3')
    const after = host.store.getState()
    assert.equal(notifications, 1)
    assert.equal(
      after.graph.relationTypes.some((item) => item.id === type.id),
      false,
    )
    assert.equal(
      after.mapGraph.relationTypes.some((item) => item.id === type.id),
      false,
    )
    assert.ok(after.graph.relationTypes.some((item) => item.id === vocabA.defaultTypeId))
    assert.ok(after.graph.relationTypes.some((item) => item.id === 'urn:unused'))
    assert.ok(before.graph.relationTypes.includes(type))
  }
})

test('positions and multiple selections are owned, normalized and ignore no-ops', () => {
  const { store } = createNessoStore(fixture(), { workspace: viewed() })
  const position = { x: 10, y: 20 }
  const id = store.addConcept(position)
  const relationId = relationKey(store.getState().graph.relations[0])
  const concept = { kind: 'concept' as const, id }
  const relation = { kind: 'relation' as const, id: relationId }
  const input = [concept, relation, concept, { kind: 'concept' as const, id: 'missing' }]
  let notifications = 0
  store.subscribe(() => notifications++)
  store.setSelection(input)
  const before = store.getState()
  assert.equal(notifications, 1)
  assert.deepEqual(before.selected, [concept, relation])
  position.x = NaN
  concept.id = 'missing'
  relation.id = 'missing'
  input.length = 0
  assert.deepEqual(before.mapGraph.concepts.find((concept) => concept.id === id)?.position, {
    x: 10,
    y: 20,
  })
  assert.deepEqual(before.selected, [
    { kind: 'concept', id },
    { kind: 'relation', id: relationId },
  ])
  store.setSelection([...before.selected, before.selected[0]])
  assert.equal(store.getState(), before)
  assert.equal(notifications, 1)
  store.setSelection([])
  const cleared = store.getState()
  store.setSelection([])
  assert.equal(store.getState(), cleared)
  assert.equal(notifications, 2)
})

test('registered vocabularies and their inserted types are owned independently by each store', () => {
  const input = {
    id: 'shared',
    relationTypes: [{ id: 'urn:shared-type', label: 'shared', translations: { it: 'condivisa' } }],
    defaultTypeId: 'urn:shared-type',
  }
  const a = createNessoStore(fixture())
  const b = createNessoStore(fixture())
  a.registerVocab(input)
  b.registerVocab(input)
  input.id = 'changed'
  input.defaultTypeId = 'urn:changed'
  input.relationTypes[0].id = 'urn:changed'
  input.relationTypes[0].label = 'changed'
  input.relationTypes[0].translations.it = 'modificata'
  for (const host of [a, b]) {
    host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
    host.store.addConcept()
    const state = host.store.getState()
    assert.equal(state.preferences.activeVocabId, 'shared')
    assert.equal(state.vocabs[0].defaultTypeId, 'urn:shared-type')
    assert.equal(state.vocabs[0].relationTypes[0].translations?.it, 'condivisa')
    assert.deepEqual(state.graph.relationTypes.at(-1), { id: 'urn:shared-type', label: 'shared' })
    assert.notEqual(state.graph.relationTypes.at(-1), state.vocabs[0].relationTypes[0])
  }
  assert.notEqual(a.store.getState().vocabs[0], b.store.getState().vocabs[0])
  assert.notEqual(
    a.store.getState().vocabs[0].relationTypes[0],
    b.store.getState().vocabs[0].relationTypes[0],
  )
  assert.notEqual(
    a.store.getState().graph.relationTypes.at(-1),
    b.store.getState().graph.relationTypes.at(-1),
  )
})

test('position batches reject invalid coordinates atomically in every map mode', () => {
  for (const subset of [true, false]) {
    for (const invalid of [NaN, Infinity, -Infinity]) {
      const { store } = createNessoStore(fixture(), { workspace: viewed() })
      if (subset) store.createMap('Pair', ['urn:n1', 'urn:n3'])
      store.setSelection([{ kind: 'concept', id: 'urn:n2' }])
      const before = store.getState()
      let notifications = 0
      store.subscribe(() => notifications++)
      assert.deepEqual(
        issuesOf(() =>
          store.setConceptPositions([
            { id: 'urn:n1', position: { x: 10, y: 20 } },
            { id: 'urn:n3', position: { x: 30, y: invalid } },
          ]),
        ).map(({ path }) => path),
        [`workspace.maps[${subset ? 1 : 0}].members[${subset ? 1 : 2}].position.y`],
      )
      assert.equal(store.getState(), before)
      assert.equal(notifications, 0)
    }
  }
})

test('position batches use the last position for repeated ids', () => {
  const { store } = createNessoStore(fixture(), { workspace: viewed() })
  let notifications = 0
  store.subscribe(() => notifications++)
  store.setConceptPositions([
    { id: 'urn:n1', position: { x: NaN, y: NaN } },
    { id: 'urn:n1', position: { x: 10, y: 20 } },
  ])
  assert.equal(notifications, 1)
  assert.deepEqual(store.getState().mapGraph.concepts[0].position, { x: 10, y: 20 })
  const before = store.getState()
  store.setConceptPositions([
    { id: 'urn:n1', position: { x: 30, y: 40 } },
    { id: 'urn:n1', position: { x: 10, y: 20 } },
  ])
  assert.equal(store.getState(), before)
  assert.equal(notifications, 1)
})

test('domain no-ops preserve state identity and do not notify subscribers', () => {
  const graph = fixture()
  graph.relationTypes.push({ id: 'urn:part', label: 'part' })
  graph.relations.push({ source: 'urn:n1', predicate: 'urn:part', target: 'urn:n2' })
  const { store, registerVocab } = createNessoStore(graph, { workspace: viewed(graph) })
  registerVocab(vocabA)
  const before = store.getState()
  let notifications = 0
  store.subscribe(() => notifications++)
  store.setConceptPositions([])
  store.setConceptPosition('urn:n1', { x: 0, y: 0 })
  store.setConceptLabel('urn:n1', 'One')
  store.setRelationType(relationKey(graph.relations[0]), 'urn:links')
  store.connect('urn:n1', 'urn:n2')
  store.connect('urn:n1', 'urn:n1')
  assert.equal(store.getState(), before)
  assert.equal(notifications, 0)
})

test('edits and removals of unknown or duplicate items reject the whole batch', () => {
  const graph = fixture()
  graph.relationTypes.push({ id: 'urn:part', label: 'part' })
  graph.relations.push({ source: 'urn:n1', predicate: 'urn:part', target: 'urn:n2' })
  const { store, registerVocab } = createNessoStore(graph)
  registerVocab(vocabA)
  const before = store.getState()
  let notifications = 0
  store.subscribe(() => notifications++)
  const id = relationKey(graph.relations[0])
  const operations: HostOperation[] = [
    { kind: 'concept.label', id: 'urn:missing', value: 'Missing' },
    { kind: 'concept.notes', id: 'urn:missing', value: 'Missing' },
    { kind: 'concept.bold', id: 'urn:missing', value: true },
    { kind: 'concept.positions', updates: [{ id: 'urn:missing', position: { x: 1, y: 2 } }] },
    { kind: 'concept.remove', id: 'urn:missing' },
    { kind: 'relation.remove', id: 'missing' },
    { kind: 'relation.type', id: 'missing', typeId: 'urn:part' },
    { kind: 'relation.type', id, typeId: 'urn:part' },
  ]
  for (const operation of operations)
    assert.throws(
      () =>
        store.applyOperations([
          { kind: 'concept.label', id: 'urn:n1', value: 'Temporary' },
          operation,
        ]),
      NessoError,
    )
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'relation.reconnect', id, source: 'urn:n2', target: 'urn:n3' },
        { kind: 'relation.remove', id },
      ]),
    NessoError,
  )
  assert.throws(
    () =>
      store.applyOperations([
        { kind: 'concept.add', id: 'urn:n1' },
        { kind: 'concept.remove', id: 'urn:n2' },
      ]),
    /Duplicate concept IRI/,
  )
  assert.equal(store.getState(), before)
  assert.equal(notifications, 0)
})

test('restoration resolves saved plugin preferences, falling back when unavailable', () => {
  for (const missing of [false, true]) {
    const host = createNessoStore(fixture(), {
      workspace: { activeMapId: null, maps: [], pinnedMapIds: [], mapGroups: [], viewports: {} },
      preferences: {
        activeVocabId: missing ? 'removed' : 'b',
        activeRendererId: missing ? 'removed' : 'other',
        activeThemeId: missing ? 'removed' : 'alternative',
        panels: { explorerWidth: 256, inspectorWidth: 280 },
      },
    })
    host.registerVocab(vocabA)
    host.registerVocab(vocabB)
    for (const id of ['graph', 'other']) host.registerRenderer({ id })
    for (const id of ['light', 'alternative']) host.registerTheme({ ...themeFixture, id })
    const state = host.store.getState()
    assert.equal(state.preferences.activeVocabId, missing ? 'a' : 'b')
    assert.equal(state.preferences.activeRendererId, missing ? 'graph' : 'other')
    assert.equal(state.preferences.activeThemeId, missing ? 'light' : 'alternative')
    assert.equal(state.mapGraph, state.graph)
    assert.deepEqual(state.selected, [])
    assert.deepEqual(state.graph, fixture())
  }
})

test('locale changes leave document data, selection and history untouched', () => {
  const host = createNessoStore(fixture())
  host.store.createMap('Original map', ['urn:n1', 'urn:n2'])
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  host.store.setLocale('it')
  const after = host.store.getState()
  assert.deepEqual(after, { ...before, preferences: { ...before.preferences, locale: 'it' } })
  for (const key of ['graph', 'workspace', 'mapGraph', 'selected', 'history'] as const)
    assert.equal(after[key], before[key])
  host.store.setLocale('it')
  assert.equal(host.store.getState(), after)
})

test('inspector tab defaults to details and changes only preferences', () => {
  const host = createNessoStore(fixture())
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  assert.equal(before.preferences.inspectorTab ?? 'details', 'details')
  host.store.applyOperations([{ kind: 'preferences.inspectorTab', value: 'details' }])
  assert.equal(host.store.getState(), before)
  host.store.applyOperations([{ kind: 'preferences.inspectorTab', value: 'chat' }])
  const after = host.store.getState()
  assert.deepEqual(after, {
    ...before,
    preferences: { ...before.preferences, inspectorTab: 'chat' },
  })
  for (const key of ['graph', 'workspace', 'mapGraph', 'selected', 'history'] as const)
    assert.equal(after[key], before[key])
  host.store.applyOperations([{ kind: 'preferences.inspectorTab', value: 'chat' }])
  assert.equal(host.store.getState(), after)
  assert.throws(
    () =>
      host.store.applyOperations([
        { kind: 'concept.label', id: 'urn:n1', value: 'Changed' },
        { kind: 'preferences.inspectorTab', value: 'invalid' as 'chat' },
      ]),
    (error: unknown) =>
      error instanceof NessoError && error.issues[0].path === 'preferences.inspectorTab',
  )
  assert.equal(host.store.getState(), after)
  host.store.applyOperations([{ kind: 'preferences.inspectorTab', value: 'details' }])
  assert.equal(host.store.getState().preferences.inspectorTab, 'details')
})

test('section preferences are global, immutable, validated and independent of the document', () => {
  const host = createNessoStore(fixture())
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  let notifications = 0
  host.store.subscribe(() => notifications++)
  for (const id of sectionIds) {
    const previous = host.store.getState()
    host.store.setSectionOpen(id, true)
    assert.equal(host.store.getState(), previous)
    host.store.setSectionOpen(id, false)
    const closed = host.store.getState()
    assert.deepEqual(closed.preferences.collapsedSections, [id])
    assert.equal(closed.graph, before.graph)
    assert.equal(closed.workspace, before.workspace)
    assert.equal(closed.mapGraph, before.mapGraph)
    assert.equal(closed.selected, before.selected)
    assert.equal(previous.preferences.collapsedSections?.includes(id) ?? false, false)
    host.store.setSectionOpen(id, false)
    assert.equal(host.store.getState(), closed)
    host.store.setSectionOpen(id, true)
    assert.deepEqual(host.store.getState().preferences.collapsedSections, [])
    assert.deepEqual(closed.preferences.collapsedSections, [id])
  }
  assert.equal(notifications, sectionIds.length * 2)
  const collapsedSections: SectionId[] = ['sidebar', 'sidebar.maps']
  const restored = createNessoStore(fixture(), {
    preferences: { ...before.preferences, collapsedSections },
  })
  collapsedSections.push('inspector')
  assert.deepEqual(restored.store.getState().preferences.collapsedSections, [
    'sidebar',
    'sidebar.maps',
  ])
  const state = host.store.getState()
  assert.throws(() => host.store.setSectionOpen('missing' as SectionId, false), NessoError)
  assert.throws(() => host.store.setSectionOpen('sidebar', null as unknown as boolean), NessoError)
  assert.equal(host.store.getState(), state)
})

test('map renaming changes only the name and ignores no-ops', () => {
  const host = createNessoStore(fixture())
  const mapId = host.store.createMap('Pair', ['urn:n1', 'urn:n2'])
  host.store.setMapPinned(mapId, true)
  host.store.setSelection([{ kind: 'concept', id: 'urn:n1' }])
  const before = host.store.getState()
  host.store.renameMap(mapId, '  Renamed pair  ')
  const after = host.store.getState()
  assert.deepEqual(after.workspace.maps[0], {
    ...before.workspace.maps[0],
    name: 'Renamed pair',
  })
  assert.deepEqual(after, {
    ...before,
    workspace: { ...before.workspace, maps: after.workspace.maps },
  })
  assert.equal(after.graph, before.graph)
  assert.equal(after.mapGraph, before.mapGraph)
  assert.equal(before.workspace.maps[0].name, 'Pair')
  host.store.renameMap(mapId, ' Renamed pair ')
  assert.equal(host.store.getState(), after)
})

test('UI and viewport writes own their inputs, ignore no-ops and reject invalid changes atomically', () => {
  const host = createNessoStore(fixture())
  assert.deepEqual(host.store.getState().preferences.panels, {
    explorerWidth: 180,
    inspectorWidth: 210,
  })
  host.registerRenderer({ id: 'graph' })
  const graph = host.store.getState().graph
  const conceptIds = ['urn:n1', 'urn:n2']
  const panels = { explorerWidth: 300, inspectorWidth: 350 }
  const viewport = { x: 100, y: -200, zoom: 0.8 }
  const disabled = ['@nesso-how/notes']
  const mapId = host.store.createMap('Pair', conceptIds)
  host.store.setPanelSizes(panels)
  host.store.setViewport('graph', viewport)
  host.store.applyOperations([{ kind: 'preferences.disabledBundledExtensions', value: disabled }])
  conceptIds.push('urn:n3')
  panels.explorerWidth = NaN
  viewport.x = NaN
  disabled.push('@nesso-how/review')
  const state = host.store.getState()
  assert.equal(state.graph, graph)
  assert.deepEqual(
    state.workspace.maps[0].members.map(({ id }) => id),
    ['urn:n1', 'urn:n2'],
  )
  assert.deepEqual(state.workspace.viewports[viewportKey('graph', mapId)], {
    x: 100,
    y: -200,
    zoom: 0.8,
  })
  assert.deepEqual(state.preferences.panels, { explorerWidth: 300, inspectorWidth: 350 })
  assert.deepEqual(state.preferences.disabledBundledExtensions, ['@nesso-how/notes'])
  let notifications = 0
  host.store.subscribe(() => notifications++)
  host.store.setMapMembership(mapId, 'urn:n1', true)
  host.store.setMapPinned(mapId, false)
  host.store.setMap(mapId)
  host.store.setPanelSizes({ explorerWidth: 300, inspectorWidth: 350 })
  host.store.setViewport('graph', { x: 100, y: -200, zoom: 0.8 })
  host.store.applyOperations([
    { kind: 'preferences.disabledBundledExtensions', value: ['@nesso-how/notes'] },
  ])
  assert.equal(host.store.getState(), state)
  assert.equal(notifications, 0)
  const writes = [
    () => host.store.createMap('', []),
    () => host.store.createMap('x'.repeat(71), []),
    () => host.store.renameMap(mapId, '   '),
    () => host.store.renameMap(mapId, 'x'.repeat(71)),
    () => host.store.renameMap('missing', 'Name'),
    () => host.store.createMap('Invalid', ['missing']),
    () => host.store.setMapMembership(mapId, 'missing', true),
    () => host.store.deleteMap('missing'),
    () => host.store.setPanelSizes({ explorerWidth: 500, inspectorWidth: 300 }),
    () => host.store.setPanelSizes({ explorerWidth: 179, inspectorWidth: 300 }),
    () => host.store.setPanelSizes({ explorerWidth: 300, inspectorWidth: 100 }),
    () => host.store.setViewport('missing', { x: 0, y: 0, zoom: 1 }),
    () => host.store.setViewport('graph', { x: Infinity, y: 0, zoom: 1 }),
    () => host.store.setViewport('graph', { x: 0, y: 0, zoom: 0 }),
    () => host.store.setViewport('graph', { x: 0, y: 0, zoom: 1 }, 'missing'),
  ]
  for (const write of writes) {
    assert.throws(write, (error: unknown) => error instanceof NessoError && error.issues.length > 0)
    assert.equal(host.store.getState(), state)
  }
  host.store.setPanelSizes({ explorerWidth: 180, inspectorWidth: 200 })
  assert.deepEqual(host.store.getState().preferences.panels, {
    explorerWidth: 180,
    inspectorWidth: 200,
  })
  host.store.setPanelSizes({ explorerWidth: 480, inspectorWidth: 200 })
  assert.equal(host.store.getState().preferences.panels.explorerWidth, 480)
  const longestMap = host.store.createMap('x'.repeat(70), [])
  assert.equal(
    host.store.getState().workspace.maps.find((map) => map.id === longestMap)?.name.length,
    70,
  )
})

test('canvas tab order starts with bundled tabs, appends only unseen ids and ignores no-ops', () => {
  const host = createNessoStore(fixture())
  const bundled = ['@nesso-how/review:review']
  assert.deepEqual(host.store.getState().preferences.canvasTabOrder, bundled)
  const ids = ['@nesso-how/review:review', 'example:quiz', 'example:quiz', 'other:map']
  host.store.applyOperations([{ kind: 'preferences.canvasTabOrder.append', ids }])
  ids.push('late:tab')
  const state = host.store.getState()
  assert.deepEqual(state.preferences.canvasTabOrder, [...bundled, 'example:quiz', 'other:map'])
  let notifications = 0
  host.store.subscribe(() => notifications++)
  host.store.applyOperations([
    { kind: 'preferences.canvasTabOrder.append', ids: ['other:map', '@nesso-how/review:review'] },
  ])
  assert.equal(host.store.getState(), state)
  assert.equal(notifications, 0)
  for (const invalid of [[''], 'example:quiz' as never]) {
    assert.throws(
      () =>
        host.store.applyOperations([{ kind: 'preferences.canvasTabOrder.append', ids: invalid }]),
      NessoError,
    )
    assert.equal(host.store.getState(), state)
  }
  assert.equal(host.store.getState().history.canUndo, false)
})

test('theme registration and activation are validated, isolated, and leave the document untouched', () => {
  const host = createNessoStore(fixture())
  const other = createNessoStore(fixture())
  const before = host.store.getState()
  const theme = structuredClone(themeFixture)
  host.registerTheme(theme)
  theme.id = 'Changed externally'
  assert.deepEqual(host.getTheme('light'), themeFixture)
  assert.deepEqual(other.listThemes(), [])
  assert.equal(other.store.getState().preferences.activeThemeId, '')
  host.registerTheme({ ...themeFixture, id: 'alternative' })
  assert.deepEqual(
    host.listThemes().map(({ id }) => id),
    ['light', 'alternative'],
  )
  assert.equal(host.store.getState().preferences.activeThemeId, 'light')
  const snapshot = host.store.getState()
  let notifications = 0
  host.store.subscribe(() => notifications++)
  for (const invalid of [
    { ...themeFixture, id: 'light' },
    { ...themeFixture, id: '' },
    { ...themeFixture, id: ' ' },
  ]) {
    assert.throws(() => host.registerTheme(invalid), NessoError)
    assert.equal(host.store.getState(), snapshot)
  }
  assert.equal(host.getTheme('invalid'), undefined)
  assert.throws(
    () => host.store.setActiveTheme('missing'),
    (error: unknown) =>
      error instanceof NessoError && error.issues[0].path === 'preferences.activeThemeId',
  )
  host.store.setActiveTheme('light')
  assert.equal(host.store.getState(), snapshot)
  assert.equal(notifications, 0)
  host.store.setActiveTheme('alternative')
  assert.equal(host.store.getState().preferences.activeThemeId, 'alternative')
  assert.equal(notifications, 1)
  assert.equal(host.store.getState().graph, before.graph)
  assert.equal(host.store.getState().workspace, before.workspace)
  assert.equal(host.store.getState().mapGraph, before.mapGraph)
})
