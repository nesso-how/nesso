import assert from 'node:assert/strict'
import test from 'node:test'
import type { Preferences, WorkspaceState } from '@nesso-how/core'
import { viewportKey } from '@nesso-how/core'
import { parseGraph, serializeGraph, type Graph } from '@nesso-how/schema'
import { createNessoStore } from './create.ts'
import { connectPersistence, loadPersistence } from './persistence.ts'
import { documentVersion } from './migrations.ts'
import { graphOverlay } from './graph-filter.ts'
import {
  createDesktopStorage,
  createIndexedDbStorage,
  requestPersistentStorage,
} from './storage.ts'
import { createBackup } from './backup.ts'
import type { Backup } from '../../shared/backup.ts'
import { sectionIds } from './types.ts'
import { maxConceptLabelLength, maxRelationLabelLength, splitWorkspace } from './settings.ts'
import { initializeNessoStore } from './initialize.ts'
import type { PersistenceSection, PersistenceStorage } from '../../shared/persistence.ts'
import themeFixture from '../../packages/plugin/test/theme.json' with { type: 'json' }

const fixture = (): Graph => ({
  concepts: [
    { id: 'urn:one', label: 'One', notes: 'Definition\nExample' },
    { id: 'urn:two', label: 'Two' },
    { id: 'urn:hidden', label: 'Hidden' },
  ],
  relations: [{ source: 'urn:one', predicate: 'urn:links', target: 'urn:two' }],
  relationTypes: [
    { id: 'urn:links', label: 'links' },
    { id: 'urn:unused', label: 'unused' },
  ],
})

const positions = new Map([
  ['urn:one', { x: 10, y: 20 }],
  ['urn:two', { x: 30, y: 40 }],
  ['urn:hidden', { x: 50, y: 60 }],
])
const workspace = (): WorkspaceState => ({
  activeMapId: 'urn:map',
  pinnedMapIds: [],
  mapGroups: [],
  viewports: {},
  maps: [
    {
      id: 'urn:map',
      name: 'Pair',
      members: ['urn:one', 'urn:two'].map((id) => ({ id, position: positions.get(id)! })),
    },
  ],
})
const legacyDocument = () => {
  const { schemaVersion: _, ...document } = serializeGraph(fixture()) as {
    schemaVersion: number
    '@graph': { '@id': string }[]
  }
  return {
    graph: {
      ...document,
      '@graph': document['@graph'].map((node) =>
        positions.has(node['@id']) ? { ...node, position: positions.get(node['@id']) } : node,
      ),
    },
    workspace: {
      activeViewId: 'urn:map',
      viewports: {},
      savedViews: [
        { id: 'urn:map', name: 'Pair', pinned: false, conceptIds: ['urn:one', 'urn:two'] },
      ],
    },
  }
}

const memoryStorage = () => {
  const records = new Map<PersistenceSection, unknown>()
  const writes: PersistenceSection[] = []
  const backups: Map<PersistenceSection, unknown>[] = []
  return {
    records,
    writes,
    backups,
    backup: async () => {
      backups.push(structuredClone(records))
    },
    read: async (key: PersistenceSection) => structuredClone(records.get(key)),
    write: async (key: PersistenceSection, value: unknown) => {
      records.set(key, structuredClone(value))
      writes.push(key)
    },
  }
}

// Records the backup that the real storages would create.
const validatingBackup = (storage: ReturnType<typeof memoryStorage>, started?: Promise<void>) => {
  storage.backup = async (omittable: readonly PersistenceSection[] = []) => {
    await started
    const { records } = await createBackup(storage, { omittable })
    storage.backups.push(new Map(Object.entries(records) as [PersistenceSection, unknown][]))
  }
}

const registeredHost = (graph: Graph | null, restored = {}) => {
  const host = createNessoStore(graph, restored)
  host.registerVocab({
    id: 'vocab',
    defaultTypeId: 'urn:links',
    relationTypes: [{ id: 'urn:links', label: 'links' }],
  })
  host.registerRenderer({ id: 'graph' })
  host.registerTheme(themeFixture)
  return host
}

const setPluginData = (host: ReturnType<typeof createNessoStore>, value: string, revision = 0) =>
  host.store.applyOperations([
    {
      kind: 'plugin-storage.set',
      pluginId: 'nesso-plugin-example',
      local: false,
      revision,
      record: { key: 'settings', value },
    },
  ])

const savedStorage = () => {
  const storage = memoryStorage()
  const host = registeredHost(fixture(), { workspace: workspace() })
  host.store.setLocale('it')
  const state = host.store.getState()
  storage.records.set(
    'document',
    currentDocument(state.documentId, serializeGraph(state.graph as Graph), state.workspace),
  )
  storage.records.set('preferences', { version: 8, preferences: state.preferences })
  return storage
}

const currentDocument = (documentId: string, graph: unknown, value: WorkspaceState) => ({
  version: documentVersion,
  documentId,
  graph,
  ...splitWorkspace(value),
})

type SavedDocument = { documentId: string; graph: unknown; workspace: WorkspaceState }

const version11Document = (storage: ReturnType<typeof memoryStorage>): SavedDocument => {
  const { workspace, view, ...saved } = storage.records.get('document') as SavedDocument & {
    view: object
  }
  return { ...saved, version: 11, workspace: { ...workspace, ...view } } as SavedDocument
}

const upgradedDocument = ({ documentId, graph, workspace }: SavedDocument) =>
  currentDocument(documentId, graph, workspace)

test('startup writes only missing records', async () => {
  for (const section of ['document', 'preferences'] as const) {
    const storage = savedStorage()
    storage.records.delete(section)
    const loaded = await loadPersistence(storage)
    const host = registeredHost(loaded.graph ?? fixture(), loaded)
    const persistence = connectPersistence(host, storage, loaded)
    assert.equal(await persistence.flush(), true)
    assert.deepEqual(storage.writes, [section])
    assert.deepEqual(storage.backups, [])
    await persistence.dispose()
  }
})

test('confirmed recovery omits an unreadable record from the migration backup that rejects it', async () => {
  for (const [section, reset, repaired] of [
    ['preferences', false, false],
    ['preferences', false, true],
    ['plugin-storage', false, false],
    ['plugin-storage', true, false],
  ] as const) {
    const storage = savedStorage()
    const original = version11Document(storage)
    const readable = storage.records.get('preferences')
    storage.records.set('document', original)
    storage.records.set(section, 'unreadable')
    validatingBackup(storage)
    const loaded = await loadPersistence(storage)
    assert.deepEqual(loaded.blocked, [section])
    const host = registeredHost(loaded.graph!, loaded)
    const persistence = connectPersistence(host, storage, loaded)
    host.store.setConceptLabel('urn:one', 'Edited')
    if (reset) host.store.applyOperations([{ kind: 'document.reset', id: 'urn:fresh' }])
    assert.equal(await persistence.flush(), false)
    assert.deepEqual(storage.records.get('document'), original)
    if (repaired) storage.records.set(section, readable)
    assert.equal(await persistence.recover(section), true)
    assert.equal(storage.backups.length, 1)
    assert.equal((storage.backups[0].get('document') as { version: number }).version, 11)
    assert.deepEqual(storage.backups[0].get(section), repaired ? readable : null)
    const reopened = await loadPersistence(storage)
    assert.deepEqual(reopened.blocked, [])
    assert.equal(reopened.upgrades, undefined)
    assert.equal(reopened.documentId, host.store.getState().documentId)
    if (!reset) assert.equal(reopened.graph?.concepts[0].label, 'Edited')
    assert.deepEqual(host.store.getState().persistenceIssues, [])
    await persistence.dispose()
  }
})

test('recovery confirmed during a running migration backup still replaces the record', async () => {
  const storage = savedStorage()
  storage.records.set('document', version11Document(storage))
  storage.records.set('preferences', 'unreadable')
  let release!: () => void
  validatingBackup(storage, new Promise<void>((resolve) => (release = resolve)))
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  host.store.setConceptLabel('urn:one', 'Edited')
  const running = persistence.flush()
  await new Promise((resolve) => setImmediate(resolve))
  const recovered = persistence.recover('preferences')
  release()
  assert.equal(await running, false)
  assert.equal(await recovered, true)
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'Edited')
  await persistence.dispose()
})

test('recovery confirmed during a running save is written by that save', async () => {
  const storage = savedStorage()
  storage.records.set('preferences', 'unreadable')
  const write = storage.write
  let release!: () => void
  const started = new Promise<void>((resolve) => (release = resolve))
  storage.write = async (section, value) => {
    if (section === 'document') await started
    await write(section, value)
  }
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  host.store.setConceptLabel('urn:one', 'Edited')
  const running = persistence.flush()
  await new Promise((resolve) => setImmediate(resolve))
  const recovered = persistence.recover('preferences')
  release()
  assert.equal(await running, true)
  assert.notEqual(storage.records.get('preferences'), 'unreadable')
  assert.equal(await recovered, true)
  await persistence.dispose()
})

test('plugin data waits for the migrated document identity to be saved without repeating its backup', async () => {
  const storage = savedStorage()
  const original = { version: 1, ...legacyDocument() }
  storage.records.set('document', original)
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const write = storage.write
  let denied = true
  storage.write = async (section, value) => {
    if (section === 'document' && denied) throw new Error('Disk full')
    await write(section, value)
  }
  const persistence = connectPersistence(host, storage, loaded)
  setPluginData(host, 'After migration')
  assert.equal(await persistence.flush(), false)
  assert.deepEqual(storage.records.get('document'), original)
  assert.equal(storage.records.has('plugin-storage'), false)
  denied = false
  assert.equal(await persistence.flush(), true)
  assert.equal(storage.backups.length, 1)
  assert.deepEqual(
    (await loadPersistence(storage)).pluginStorage,
    host.store.getState().pluginStorage,
  )
  await persistence.dispose()
})

test('legacy documents migrate map presentation and viewports and collect unsorted concepts', async () => {
  const storage = savedStorage()
  const original = { version: 2, documentId: 'urn:document', ...legacyDocument() }
  const viewport = { x: 100, y: -200, zoom: 0.8 }
  original.workspace.viewports = { graph: viewport }
  storage.records.set('document', original)
  const loaded = await loadPersistence(storage)
  assert.deepEqual(loaded.graph, fixture())
  assert.equal(loaded.documentId, 'urn:document')
  assert.deepEqual(loaded.workspace!.viewports, { [viewportKey('graph', 'urn:map')]: viewport })
  const [pair, unsorted, ...rest] = loaded.workspace!.maps
  assert.deepEqual(rest, [])
  assert.deepEqual(pair, workspace().maps[0])
  assert.deepEqual(
    { ...unsorted, id: undefined },
    {
      id: undefined,
      name: 'Unsorted',
      members: [{ id: 'urn:hidden', position: { x: 50, y: 60 } }],
    },
  )
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  assert.equal(await persistence.flush(), true)
  assert.deepEqual(storage.backups[0].get('document'), original)
  const saved = storage.records.get('document') as {
    version: number
    graph: { schemaVersion: number }
  }
  assert.equal(saved.version, documentVersion)
  assert.equal(saved.graph.schemaVersion, 4)
  assert.deepEqual(parseGraph(saved.graph).maps, [])
  await persistence.dispose()
})

test('document records replace legacy preset colors with preset ids', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  const {
    activeMapId,
    viewports,
    maps: [map],
  } = saved.workspace
  const members = [
    { ...map.members[0], color: '#F3EAD5' },
    { ...map.members[1], color: '#123456' },
  ]
  storage.records.set('document', {
    ...saved,
    version: 4,
    workspace: {
      activeViewId: activeMapId,
      viewports,
      savedViews: [{ ...map, members, pinned: false }],
    },
  })
  const loaded = await loadPersistence(storage)
  assert.deepEqual(
    loaded.workspace!.maps[0].members.map(({ color }) => color),
    ['sand', '#123456'],
  )
})

test('earlier records rename views to maps in documents, sections and plugin scopes', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  const { activeMapId, maps, viewports } = saved.workspace
  storage.records.set('document', {
    ...saved,
    version: 6,
    workspace: {
      activeViewId: activeMapId,
      viewports,
      savedViews: maps.map((map) => ({ ...map, pinned: false })),
    },
  })
  const { preferences } = storage.records.get('preferences') as { preferences: Preferences }
  storage.records.set('preferences', {
    version: 3,
    preferences: {
      ...preferences,
      collapsedSections: [
        'sidebar.pinned-views',
        'inspector.nodes',
        'sidebar.views',
        'inspector.views',
        'inspector.connections',
      ],
    },
  })
  const value = { version: 1, text: 'Notes' }
  const record = { key: 'notes', scope: { kind: 'view', id: activeMapId }, value }
  const plugin = { pluginId: '@nesso-how/notes', local: false, revision: 1 }
  storage.records.set('plugin-storage', {
    version: 3,
    documentId: saved.documentId,
    plugins: [{ ...plugin, records: [record] }],
  })
  const loaded = await loadPersistence(storage)
  assert.deepEqual(loaded.blocked, [])
  assert.deepEqual(loaded.workspace, {
    ...saved.workspace,
    maps: maps.map((map) => ({ ...map, notes: 'Notes' })),
  })
  assert.deepEqual(loaded.preferences?.collapsedSections, ['sidebar.pinned-maps', 'sidebar.maps'])
  assert.deepEqual(loaded.pluginStorage, [
    { ...plugin, records: [{ ...record, scope: { kind: 'map', id: activeMapId } }] },
  ])
})

test('version 9 documents take map notes from the retired Notes plugin and keep its records', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  const note = (key: string, text: unknown, scope?: { kind: string; id: string }) => ({
    key,
    ...(scope ? { scope } : {}),
    value: { version: 1, text },
  })
  const map = (id: string) => ({ kind: 'map', id })
  const records = [
    note('notes', '- [ ] Review the pair', map('urn:map')),
    note('notes', 'Graph overview', undefined),
    note('notes', '', map('urn:empty')),
    note('notes', 42, map('urn:invalid')),
    note('draft', 'Other key', map('urn:empty')),
  ]
  const maps = [
    ...saved.workspace.maps,
    ...['urn:empty', 'urn:invalid'].map((id) => ({ id, name: id, members: [] })),
  ]
  const pluginStorage = {
    version: 4,
    documentId: saved.documentId,
    plugins: [{ pluginId: '@nesso-how/notes', local: false, revision: 3, records }],
  }
  storage.records.set('document', { ...saved, version: 9, workspace: { ...saved.workspace, maps } })
  storage.records.set('plugin-storage', pluginStorage)
  const loaded = await loadPersistence(storage)
  const workspace = {
    ...saved.workspace,
    maps: [{ ...maps[0], notes: '- [ ] Review the pair' }, ...maps.slice(1)],
  }
  assert.deepEqual(loaded.blocked, [])
  assert.deepEqual(loaded.workspace, workspace)
  assert.deepEqual(loaded.upgrades?.document, upgradedDocument({ ...saved, workspace }))
  assert.equal(loaded.upgrades?.['plugin-storage'], undefined)
  assert.deepEqual(loaded.pluginStorage, pluginStorage.plugins)

  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  assert.equal(await persistence.flush(), true)
  assert.deepEqual(storage.writes, ['document'])
  assert.equal((storage.backups[0].get('document') as { version: number }).version, 9)
  assert.deepEqual((await loadPersistence(storage)).workspace, workspace)
  await persistence.dispose()

  storage.records.set('document', { ...saved, version: 9 })
  storage.records.set('plugin-storage', { ...pluginStorage, version: 99 })
  const unreadable = await loadPersistence(storage)
  assert.deepEqual(unreadable.blocked, ['document', 'plugin-storage'])
  assert.equal(unreadable.issues[0].path, 'document.workspace.maps')
  const omittable = ['document', 'plugin-storage'] as const
  const backup = await createBackup(storage, { omittable })
  assert.equal((backup.records.document as { version: number }).version, 9)
  assert.equal(backup.records['plugin-storage'], null)
})

test('version 11 documents move device-specific state from the workspace into the view', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  const viewports = { [viewportKey('graph', 'urn:map')]: { x: 1, y: 2, zoom: 1.5 } }
  const mapGroups = [{ id: 'urn:group', name: 'Group' }]
  const workspace: WorkspaceState = {
    ...saved.workspace,
    mapGroups,
    collapsedMapGroupIds: ['urn:group'],
    graphFilterTerms: [{ kind: 'group', id: 'urn:group', exclude: false }],
    collapsedFilterGroupIds: ['urn:group'],
    viewports,
  }
  storage.records.set('document', { ...saved, workspace })
  const loaded = await loadPersistence(storage)
  const upgraded = {
    version: documentVersion,
    documentId: saved.documentId,
    graph: saved.graph,
    workspace: { maps: saved.workspace.maps, pinnedMapIds: [], mapGroups },
    view: {
      activeMapId: 'urn:map',
      viewports,
      collapsedMapGroupIds: ['urn:group'],
      graphFilterTerms: [{ kind: 'group', id: 'urn:group', exclude: false }],
      collapsedFilterGroupIds: ['urn:group'],
    },
  }
  assert.deepEqual(loaded.blocked, [])
  assert.deepEqual(loaded.workspace, workspace)
  assert.deepEqual(loaded.upgrades?.document, upgraded)

  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  assert.equal(await persistence.flush(), true)
  assert.equal((storage.backups[0].get('document') as { version: number }).version, 11)
  assert.deepEqual(storage.records.get('document'), upgraded)
  assert.equal((await loadPersistence(storage)).upgrades, undefined)
  await persistence.dispose()

  storage.records.set('document', { ...saved, graph: null, workspace: null })
  const empty = await loadPersistence(storage)
  assert.equal(empty.graph, null)
  assert.deepEqual(empty.upgrades?.document, {
    version: documentVersion,
    documentId: saved.documentId,
    graph: null,
    workspace: null,
    view: null,
  })
})

test('version 12 documents keep exclusions, now hiding, and save the collapsed ungrouped filter section', async () => {
  const storage = savedStorage()
  const record = storage.records.get('document') as { view: object }
  const graphFilterTerms = [{ kind: 'map', id: 'urn:map', exclude: true }]
  const saved = { ...record, view: { ...record.view, graphFilterTerms } }
  storage.records.set('document', { ...saved, version: 12 })
  const loaded = await loadPersistence(storage)
  assert.deepEqual(loaded.upgrades?.document, saved)
  const host = registeredHost(loaded.graph!, loaded)
  assert.deepEqual([...graphOverlay(host.store.getState()).hidden], ['urn:one', 'urn:two'])
  const persistence = connectPersistence(host, storage, loaded)
  host.store.applyOperations([{ kind: 'graph-filter.setGroupOpen', id: null, open: false }])
  assert.equal(await persistence.flush(), true)
  assert.equal((storage.backups[0].get('document') as { version: number }).version, 12)
  assert.deepEqual((await loadPersistence(storage)).workspace?.collapsedFilterGroupIds, [null])
  await persistence.dispose()
})

test('version 10 documents upgrade unchanged and the graph filter is saved with the workspace', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  storage.records.set('document', { ...saved, version: 10 })
  const loaded = await loadPersistence(storage)
  assert.deepEqual(loaded.upgrades?.document, upgradedDocument(saved))
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  assert.equal(await persistence.flush(), true)
  assert.equal((storage.backups[0].get('document') as { version: number }).version, 10)
  host.store.applyOperations([
    { kind: 'map-group.create', id: 'urn:group', name: 'Group' },
    { kind: 'graph-filter.set', terms: [{ kind: 'map', id: 'urn:map', exclude: true }] },
    { kind: 'graph-filter.setGroupOpen', id: 'urn:group', open: false },
  ])
  assert.equal(await persistence.flush(), true)
  const { workspace } = await loadPersistence(storage)
  assert.deepEqual(workspace?.graphFilterTerms, [{ kind: 'map', id: 'urn:map', exclude: true }])
  assert.deepEqual(workspace?.collapsedFilterGroupIds, ['urn:group'])
  await persistence.dispose()
})

test('version 7 workspaces start ungrouped and earlier pins keep their map order', async () => {
  const storage = savedStorage()
  const saved = version11Document(storage)
  const { mapGroups: _groups, pinnedMapIds: _pins, ...legacyWorkspace } = saved.workspace
  const maps = [
    ...saved.workspace.maps,
    ...['urn:a', 'urn:b', 'urn:c'].map((id) => ({ id, name: id, members: [] })),
  ]
  const legacyMaps = maps.map((map, index) => ({ ...map, pinned: index !== 1 }))
  const workspace = { ...saved.workspace, maps, pinnedMapIds: ['urn:map', 'urn:b', 'urn:c'] }
  storage.records.set('document', {
    ...saved,
    version: 7,
    workspace: { ...legacyWorkspace, maps: legacyMaps },
  })
  const loaded = await loadPersistence(storage)
  assert.deepEqual(loaded.workspace, workspace)
  assert.deepEqual(loaded.upgrades?.document, upgradedDocument({ ...saved, workspace }))
})

test('stored renderer viewports survive navigation and reopening', async () => {
  const storage = savedStorage()
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  host.registerRenderer({ id: 'knowledge-graph' })
  const { store } = host
  const persistence = connectPersistence(host, storage, loaded)
  const first = { x: 100, y: 200, zoom: 0.8 }
  const second = { x: -50, y: 30, zoom: 1.2 }
  const graphViewport = { x: 20, y: -70, zoom: 0.5 }
  store.setViewport('graph', first)
  const other = store.createMap('Other', ['urn:two'])
  store.setViewport('graph', second)
  store.setMap(null)
  store.setViewport('knowledge-graph', graphViewport, null)
  store.setMap('urn:map')
  const expected = {
    [viewportKey('graph', 'urn:map')]: first,
    [viewportKey('graph', other)]: second,
    [viewportKey('knowledge-graph', null)]: graphViewport,
  }
  assert.equal(await persistence.flush(), true)
  const reopened = await loadPersistence(storage)
  assert.deepEqual(reopened.workspace?.viewports, expected)
  assert.equal(reopened.workspace?.activeMapId, 'urn:map')
  await persistence.dispose()
})

test('MCP intent round-trips in preferences without touching the document record', async () => {
  const storage = savedStorage()
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  storage.writes.length = 0
  host.store.applyOperations([{ kind: 'preferences.mcpEnabled', value: true }])
  assert.equal(await persistence.flush(), true)
  assert.deepEqual(storage.writes, ['preferences'])
  const restored = await loadPersistence(storage)
  const reopened = registeredHost(restored.graph!, restored)
  assert.equal(reopened.store.getState().preferences.mcpEnabled, true)
  await persistence.dispose()
})

test('earlier preferences migrate losslessly and seed the tab order after preserving originals', async () => {
  const current = (await loadPersistence(savedStorage())).preferences!
  const { canvasTabOrder: _, ...legacy } = current
  assert.deepEqual(current.canvasTabOrder, ['@nesso-how/review:review'])
  for (const [original, disabled] of [
    [{ version: 1, preferences: legacy }, {}],
    [
      {
        version: 2,
        preferences: { ...legacy, disabledBundledActionPlugins: ['@nesso-how/export'] },
      },
      { disabledBundledExtensions: ['@nesso-how/export'] },
    ],
  ] as const) {
    const storage = savedStorage()
    storage.records.set('preferences', original)
    const loaded = await loadPersistence(storage)
    const expected: Preferences = {
      ...legacy,
      ...disabled,
      canvasTabOrder: current.canvasTabOrder,
    }
    assert.deepEqual(loaded.preferences, expected)
    const host = registeredHost(loaded.graph!, loaded)
    const persistence = connectPersistence(host, storage, loaded)
    assert.equal(await persistence.flush(), true)
    assert.deepEqual(storage.writes, ['preferences'])
    assert.equal(storage.backups.length, 1)
    assert.deepEqual(storage.backups[0].get('preferences'), original)
    assert.deepEqual(storage.records.get('preferences'), { version: 8, preferences: expected })
    await persistence.dispose()
  }
})

test('version 5 preferences drop rearrange and merge canvas tab shortcuts', async () => {
  const storage = savedStorage()
  const { preferences } = storage.records.get('preferences') as { preferences: Preferences }
  const shortcuts = {
    mapRearrange: 'L',
    search: 'Alt+K',
    canvasTab2: 'Alt+J',
    canvasTab3: 'Alt+Meta+3',
    canvasTab4: 'Control+4',
  }
  storage.records.set('preferences', { version: 5, preferences: { ...preferences, shortcuts } })
  const loaded = await loadPersistence(storage)
  const expected = { ...preferences, shortcuts: { search: 'Alt+K', canvasTabs: 'Alt+Meta+1' } }
  assert.deepEqual(loaded.blocked, [])
  assert.deepEqual(loaded.preferences, expected)
  assert.deepEqual(loaded.upgrades?.preferences, { version: 8, preferences: expected })
})

test('version 6 preferences rename disabled bundled action plugins to extensions', async () => {
  const storage = savedStorage()
  const { preferences } = storage.records.get('preferences') as { preferences: Preferences }
  storage.records.set('preferences', {
    version: 6,
    preferences: { ...preferences, disabledBundledActionPlugins: ['@nesso-how/review'] },
  })
  const loaded = await loadPersistence(storage)
  const expected = { ...preferences, disabledBundledExtensions: ['@nesso-how/review'] }
  assert.deepEqual(loaded.blocked, [])
  assert.deepEqual(loaded.preferences, expected)
  assert.deepEqual(loaded.upgrades?.preferences, { version: 8, preferences: expected })
})

test('version 7 preferences drop the retired inspector tab', async () => {
  const storage = savedStorage()
  const { preferences } = storage.records.get('preferences') as { preferences: Preferences }
  for (const inspectorTab of ['details', 'chat']) {
    storage.records.set('preferences', {
      version: 7,
      preferences: { ...preferences, inspectorTab },
    })
    const loaded = await loadPersistence(storage)
    assert.deepEqual(loaded.blocked, [])
    assert.deepEqual(loaded.upgrades?.preferences, { version: 8, preferences })
  }
})

test('plugin resolution saves corrected preferences without rewriting other records', async () => {
  const storage = savedStorage()
  const original = await loadPersistence(storage)
  storage.records.set('preferences', {
    version: 8,
    preferences: {
      ...original.preferences,
      activeVocabId: 'unavailable-vocab',
      activeRendererId: 'unavailable-renderer',
      activeThemeId: 'unavailable-theme',
    },
  })
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  await persistence.flush()
  assert.deepEqual(storage.writes, ['preferences'])
  assert.deepEqual((await loadPersistence(storage)).preferences, original.preferences)
  await persistence.dispose()
})

test('startup saves durable changes made before autosave connects', async () => {
  const changes: {
    section: PersistenceSection
    apply: (host: ReturnType<typeof registeredHost>) => void
  }[] = [
    {
      section: 'document',
      apply: (host) => {
        host.store.setConceptLabel('urn:one', 'Changed before autosave')
      },
    },
    {
      section: 'document',
      apply: (host) => {
        host.store.setConceptNotes('urn:one', 'Changed notes')
      },
    },
    {
      section: 'document',
      apply: (host) => {
        host.store.setViewport('graph', { x: 30, y: 40, zoom: 0.75 })
      },
    },
    {
      section: 'preferences',
      apply: (host) => {
        host.store.applyOperations([{ kind: 'preferences.relationGroups', value: false }])
      },
    },
  ]
  for (const { section, apply } of changes) {
    const storage = savedStorage()
    const loaded = await loadPersistence(storage)
    const host = registeredHost(loaded.graph!, loaded)
    apply(host)
    const persistence = connectPersistence(host, storage, loaded)
    await persistence.flush()
    assert.deepEqual(storage.writes, [section])
    const restored = await loadPersistence(storage)
    for (const key of ['graph', 'workspace', 'preferences'] as const) {
      assert.deepEqual(restored[key], host.store.getState()[key])
    }
    await persistence.dispose()
  }
})

test('record reads start in parallel and isolate failures in section order', async () => {
  const storage = savedStorage()
  const started: PersistenceSection[] = []
  const completions = new Map<
    PersistenceSection,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >()
  const loading = loadPersistence({
    read: (section) =>
      new Promise((resolve, reject) => {
        started.push(section)
        completions.set(section, { resolve, reject })
      }),
  })
  assert.deepEqual(started, ['document', 'preferences', 'plugin-storage'])
  completions.get('plugin-storage')!.resolve({ version: 99 })
  completions.get('preferences')!.reject(new Error('Access denied'))
  completions.get('document')!.resolve(storage.records.get('document'))
  const loaded = await loading
  assert.deepEqual(loaded.graph, fixture())
  assert.deepEqual(loaded.blocked, ['preferences', 'plugin-storage'])
  assert.equal(loaded.issues.length, 2)
  assert.equal(loaded.issues[0].path, 'preferences')
  assert.match(loaded.issues[0].message, /Access denied/)
  assert.equal(loaded.issues[1].path, 'plugin-storage.version')
  assert.equal(loaded.preferences, undefined)
  assert.equal(loaded.pluginStorage, undefined)
  assert.deepEqual(
    loaded.issues.map(({ section, operation }) => ({ section, operation })),
    [
      { section: 'preferences', operation: 'read' },
      { section: 'plugin-storage', operation: 'read' },
    ],
  )
})

test('durable state round-trips without rewriting restored records or persisting runtime state', async () => {
  const storage = memoryStorage()
  const host = registeredHost(fixture())
  const mapId = host.store.createMap('Pair', ['urn:one', 'urn:two'])
  host.store.setMapPinned(mapId, true)
  host.store.applyOperations([
    { kind: 'map-group.create', id: 'urn:group', name: 'Work' },
    { kind: 'map.group', id: mapId, groupId: 'urn:group' },
    { kind: 'map-group.setOpen', id: 'urn:group', open: false },
    { kind: 'graph-filter.set', terms: [{ kind: 'map', id: mapId, exclude: true }] },
    { kind: 'graph-filter.setGroupOpen', id: 'urn:group', open: false },
  ])
  host.store.setPanelSizes({ explorerWidth: 310, inspectorWidth: 330 })
  host.store.setLocale('zh-CN')
  host.store.applyOperations([{ kind: 'preferences.relationGroups', value: false }])
  host.store.applyOperations([{ kind: 'preferences.shortcut', action: 'search', value: 'Alt+K' }])
  host.store.applyOperations([{ kind: 'preferences.intro-seen' }])
  for (const id of sectionIds) host.store.setSectionOpen(id, false)
  host.store.applyOperations([
    { kind: 'preferences.disabledBundledExtensions', value: ['@nesso-how/notes'] },
  ])
  host.store.setViewport('graph', { x: 100, y: 200, zoom: 0.75 })
  host.store.setConceptLabel('urn:one', 'Renamed')
  host.store.setSelection([{ kind: 'concept', id: 'urn:one' }])
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  host.store.renameMap(mapId, 'Renamed pair')
  await persistence.flush()
  const saved = storage.records.get('document') as {
    graph: unknown
    workspace: object
    view: object
  }
  assert.deepEqual(Object.keys(saved), ['version', 'documentId', 'graph', 'workspace', 'view'])
  assert.deepEqual(Object.keys(saved.workspace).sort(), ['mapGroups', 'maps', 'pinnedMapIds'])
  assert.deepEqual(Object.keys(saved.view).sort(), [
    'activeMapId',
    'collapsedFilterGroupIds',
    'collapsedMapGroupIds',
    'graphFilterTerms',
    'viewports',
  ])
  assert.deepEqual(parseGraph(saved.graph), { graph: host.store.getState().graph, maps: [] })
  const restored = await loadPersistence(storage)
  const reopenedHost = registeredHost(restored.graph!, restored)
  const reopened = reopenedHost.store.getState()
  for (const key of ['graph', 'workspace', 'preferences'] as const) {
    assert.deepEqual(reopened[key], host.store.getState()[key])
  }
  assert.deepEqual(reopened.selected, [])
  assert.equal(reopened.preferences.relationGroups, false)
  assert.deepEqual(reopened.preferences.shortcuts, { search: 'Alt+K' })
  assert.deepEqual(reopened.history, { canUndo: false, canRedo: false })
  assert.deepEqual(reopened.persistenceIssues, [])
  assert.deepEqual(
    reopened.mapGraph.concepts.map(({ id }) => id),
    ['urn:one', 'urn:two'],
  )
  assert.equal('themes' in (storage.records.get('preferences') as object), false)
  storage.writes.length = 0
  const reopenedPersistence = connectPersistence(reopenedHost, storage, restored)
  await reopenedPersistence.flush()
  await reopenedPersistence.dispose()
  assert.deepEqual(storage.writes, [])
  const preferences = host.store.getState().preferences
  host.store.applyOperations([{ kind: 'document.reset', id: 'urn:fresh' }])
  await persistence.flush()
  const reset = await loadPersistence(storage)
  assert.equal(reset.documentId, reopened.documentId)
  assert.equal(reset.graph?.concepts.length, 1)
  assert.deepEqual(reset.workspace, {
    activeMapId: reset.workspace?.maps[0].id,
    pinnedMapIds: [],
    mapGroups: [],
    maps: [
      {
        id: reset.workspace?.maps[0].id,
        name: 'Map 1',
        members: [{ id: reset.graph?.concepts[0].id, position: { x: 0, y: 0 } }],
      },
    ],
    viewports: {},
  })
  assert.deepEqual(reset.preferences, preferences)
  storage.records.set('document', {
    version: 2,
    documentId: 'urn:deleted',
    graph: null,
    workspace: null,
  })
  const deleted = await loadPersistence(storage)
  assert.equal(
    registeredHost(deleted.graph ?? null, deleted).store.getState().graph.concepts.length,
    1,
  )
  await persistence.dispose()
})

test('autosave writes continuous edits within the maximum delay', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const storage = memoryStorage()
  const host = registeredHost(fixture())
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  await persistence.flush()
  storage.writes.length = 0
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  for (let step = 1; step < 20; step++) {
    host.store.setConceptLabel('urn:one', `Step ${step}`)
    context.mock.timers.tick(100)
  }
  await settle()
  assert.deepEqual(storage.writes, [])
  host.store.setConceptLabel('urn:one', 'Step 20')
  context.mock.timers.tick(100)
  await settle()
  assert.deepEqual(storage.writes, ['document'])
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'Step 20')
  host.store.setConceptLabel('urn:one', 'Later')
  context.mock.timers.tick(199)
  await settle()
  assert.deepEqual(storage.writes, ['document'])
  context.mock.timers.tick(1)
  await settle()
  assert.deepEqual(storage.writes, ['document', 'document'])
  await persistence.dispose()
})

test('autosave debounces durable sections and drains edits on shutdown', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const storage = memoryStorage()
  const host = registeredHost(fixture())
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  await persistence.flush()
  storage.writes.length = 0
  host.store.setSelection([{ kind: 'concept', id: 'urn:one' }])
  context.mock.timers.tick(200)
  assert.deepEqual(storage.writes, [])
  host.store.setConceptLabel('urn:one', 'First')
  context.mock.timers.tick(100)
  host.store.setConceptLabel('urn:one', 'Last')
  context.mock.timers.tick(199)
  assert.deepEqual(storage.writes, [])
  context.mock.timers.tick(1)
  await persistence.flush()
  assert.deepEqual(storage.writes, ['document'])
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'Last')
  host.store.undo()
  await persistence.flush()
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'First')
  host.store.redo()
  await persistence.flush()
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'Last')
  storage.writes.length = 0
  host.store.setSectionOpen('sidebar.maps', false)
  await persistence.flush()
  assert.deepEqual(storage.writes, ['preferences'])
  storage.writes.length = 0
  host.store.applyOperations([{ kind: 'preferences.intro-seen' }])
  await persistence.flush()
  assert.deepEqual(storage.writes, ['preferences'])
  assert.equal((await loadPersistence(storage)).preferences?.introSeen, true)
  host.store.setConceptLabel('urn:one', 'Before closing')
  await persistence.dispose()
  assert.equal((await loadPersistence(storage)).graph?.concepts[0].label, 'Before closing')
  storage.writes.length = 0
  host.store.setConceptLabel('urn:one', 'After closing')
  await persistence.flush()
  assert.deepEqual(storage.writes, [])
})

test('malformed records stay protected while the other sections save', async () => {
  const state = registeredHost(fixture()).store.getState()
  const validWorkspace = workspace()
  const longConcept = fixture()
  longConcept.concepts[0].label = 'x'.repeat(maxConceptLabelLength + 1)
  const longType = fixture()
  longType.relationTypes[0].label = 'x'.repeat(maxRelationLabelLength + 1)
  const invalid: [PersistenceSection, unknown, string?][] = [
    ['document', null],
    ['preferences', null],
    ['document', { version: 2 }],
    [
      'document',
      { version: 99, graph: serializeGraph(fixture()), workspace: state.workspace },
      'document.version',
    ],
    [
      'document',
      currentDocument(
        state.documentId,
        { ...serializeGraph(fixture()), schemaVersion: 5 },
        state.workspace,
      ),
      'document.schemaVersion',
    ],
    ['document', currentDocument(state.documentId, serializeGraph(longConcept), state.workspace)],
    ['document', currentDocument(state.documentId, serializeGraph(longType), state.workspace)],
    [
      'document',
      currentDocument(
        state.documentId,
        serializeGraph({ concepts: [], relations: [], relationTypes: [] }),
        state.workspace,
      ),
    ],
    [
      'document',
      currentDocument(state.documentId, serializeGraph(fixture()), {
        ...state.workspace,
        activeMapId: 'unknown',
      }),
    ],
    [
      'document',
      currentDocument(state.documentId, serializeGraph(fixture()), {
        ...validWorkspace,
        maps: [{ ...validWorkspace.maps[0], groupId: 'urn:missing' }],
      }),
      'document.workspace.maps[0].groupId',
    ],
    [
      'document',
      currentDocument(state.documentId, serializeGraph(fixture()), {
        ...validWorkspace,
        graphFilterTerms: [{ kind: 'map', id: 'urn:missing', exclude: false }],
      }),
      'document.view.graphFilterTerms[0].id',
    ],
    ...(() => {
      const { view, ...record } = currentDocument(
        state.documentId,
        serializeGraph(fixture()),
        validWorkspace,
      )
      return [
        ['document', record, 'document.view'],
        [
          'document',
          { ...record, view, workspace: { ...record.workspace, activeMapId: 'urn:map' } },
          'document.workspace',
        ],
      ] satisfies [PersistenceSection, unknown, string][]
    })(),
    [
      'document',
      {
        version: 11,
        documentId: state.documentId,
        graph: serializeGraph(fixture()),
        workspace: { ...JSON.parse('{"__proto__":{}}'), ...validWorkspace },
      },
      'document.workspace',
    ],
    ...(
      [
        [['urn:missing'], 'document.workspace.pinnedMapIds[0]'],
        [['urn:map', 'urn:map'], 'document.workspace.pinnedMapIds'],
      ] as [string[], string][]
    ).map(([pinnedMapIds, path]): [PersistenceSection, unknown, string] => [
      'document',
      currentDocument(state.documentId, serializeGraph(fixture()), {
        ...validWorkspace,
        pinnedMapIds,
      }),
      path,
    ]),
    [
      'document',
      {
        version: 8,
        documentId: state.documentId,
        graph: serializeGraph(fixture()),
        workspace: {
          ...validWorkspace,
          maps: validWorkspace.maps.map((map) => ({ ...map, pinned: false })),
        },
      },
      'document.workspace.pinnedMapIds',
    ],
    [
      'document',
      currentDocument(state.documentId, serializeGraph(fixture()), {
        ...state.workspace,
        maps: [
          {
            id: 'bad',
            name: 'Bad',
            members: [{ id: 'missing', position: { x: 0, y: 0 } }],
          },
        ],
      }),
    ],
    ['document', currentDocument(state.documentId, legacyDocument().graph, state.workspace)],
    ['preferences', { version: 8, preferences: { ...state.preferences, activeThemeId: null } }],
    ...[null, 'invalid', 1].map((inspectorTab): [PersistenceSection, unknown] => [
      'preferences',
      { version: 7, preferences: { ...state.preferences, inspectorTab } },
    ]),
    [
      'preferences',
      {
        version: 8,
        preferences: { ...state.preferences, panels: { explorerWidth: 0, inspectorWidth: 280 } },
      },
    ],
    ...[null, ['missing'], ['sidebar', 'sidebar']].map(
      (collapsedSections): [PersistenceSection, unknown] => [
        'preferences',
        { version: 8, preferences: { ...state.preferences, collapsedSections } },
      ],
    ),
    ['preferences', { version: 8, preferences: { ...state.preferences, locale: 'fr' } }],
    ['preferences', { version: 8, preferences: { ...state.preferences, introSeen: 'true' } }],
    ['preferences', { version: 8, preferences: { ...state.preferences, inspectorTab: 'details' } }],
    [
      'preferences',
      { version: 7, preferences: { ...state.preferences, inspectorTab: 'content' } },
      'preferences.inspectorTab',
    ],
  ]
  for (const [section, value, expectedPath] of invalid) {
    const storage = memoryStorage()
    storage.records.set(section, value)
    const loaded = await loadPersistence(storage)
    assert.deepEqual(loaded.blocked, [section])
    if (section === 'document') {
      const restored = initializeNessoStore(loaded, ['en']).store.getState()
      assert.equal(restored.graph.concepts.length, 1)
      assert.deepEqual(restored.persistenceIssues, loaded.issues)
    }
    if (expectedPath) assert.equal(loaded.issues[0].path, expectedPath)
    const host = registeredHost(loaded.graph ?? fixture(), loaded)
    const initial = host.store.getState()
    const persistence = connectPersistence(host, storage, loaded)
    assert.equal(await persistence.flush(), true)
    host.store.setConceptLabel('urn:one', 'Memory only')
    host.store.setPanelSizes({ explorerWidth: 300, inspectorWidth: 350 })
    assert.equal(await persistence.flush(), false)
    assert.deepEqual(storage.records.get(section), value)
    assert.equal(storage.writes.includes(section), false)
    assert.deepEqual(host.store.getState().persistenceIssues, loaded.issues)
    host.store.undo()
    host.store.setPanelSizes(initial.preferences.panels)
    assert.equal(await persistence.flush(), true)
    await persistence.dispose()
  }
})

type FakeRequest = {
  result?: unknown
  error?: unknown
  onsuccess?: () => void
  onerror?: (event: { preventDefault: () => void }) => void
}

// Implements only the IndexedDB calls that storage makes, with injectable read and backup failures.
const fakeIndexedDb = (records: Map<string, unknown>, failing: Set<string>) =>
  ({
    open: () => {
      const opening: FakeRequest = {}
      const transaction = () => {
        const tx: { error?: unknown; oncomplete?: () => void; onabort?: () => void } = {}
        let aborted = false
        const request = (run: (request: FakeRequest) => void) => {
          const request: FakeRequest = {}
          queueMicrotask(() => run(request))
          return request
        }
        setTimeout(() => {
          if (aborted) tx.error ??= new Error('Transaction aborted')
          ;(aborted ? tx.onabort : tx.oncomplete)?.()
        })
        return Object.assign(tx, {
          objectStore: () => ({
            get: (key: string) =>
              request((request) => {
                if (!failing.has(key)) {
                  request.result = structuredClone(records.get(key))
                  return request.onsuccess?.()
                }
                let prevented = false
                request.error = new Error('Read failed')
                request.onerror?.({ preventDefault: () => (prevented = true) })
                aborted ||= !prevented
              }),
            put: (value: unknown, key: string) => request(() => records.set(key, value)),
            add: (value: unknown, key: string) =>
              request(() => {
                if (!failing.has('backup')) return records.set(key, value)
                tx.error = new DOMException('Backup quota exceeded', 'QuotaExceededError')
                aborted = true
              }),
          }),
        })
      }
      queueMicrotask(() => {
        opening.result = { transaction, close: () => {} }
        opening.onsuccess?.()
      })
      return opening
    },
  }) as unknown as IDBFactory

test('IndexedDB migration preserves a large original when backup quota is exhausted and retries', async () => {
  const initial = savedStorage()
  const graph = fixture()
  const notes = 'x'.repeat(33 * 1024 * 1024)
  graph.concepts[0] = { ...graph.concepts[0], notes }
  const original = { ...version11Document(initial), graph: serializeGraph(graph) }
  const records = new Map<string, unknown>(initial.records)
  records.set('document', original)
  const originals = new Map(records)
  const failing = new Set(['backup'])
  const storage = createIndexedDbStorage(() => fakeIndexedDb(records, failing))
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const persistence = connectPersistence(host, storage, loaded)
  host.store.setConceptLabel('urn:one', 'Edited after upgrade')
  host.store.setLocale('en')
  assert.equal(await persistence.flush(), false)
  assert.deepEqual(records, originals)
  assert.match(host.store.getState().persistenceIssues[0].message, /Backup quota exceeded/)

  failing.clear()
  assert.equal(await persistence.flush(), true)
  const backups = [...records].filter(([key]) => key.startsWith('backup:'))
  assert.equal(backups.length, 1)
  assert.deepEqual((backups[0][1] as Backup).records, {
    document: original,
    preferences: originals.get('preferences'),
    'plugin-storage': null,
  })
  const upgraded = await loadPersistence(storage)
  assert.equal(upgraded.upgrades, undefined)
  assert.deepEqual(upgraded.graph?.concepts[0], {
    ...graph.concepts[0],
    label: 'Edited after upgrade',
  })
  assert.equal(upgraded.preferences?.locale, 'en')
  assert.deepEqual(host.store.getState().persistenceIssues, [])
  await persistence.dispose()
})

test('IndexedDB backups omit a confirmed replacement that fails to read', async () => {
  const records = new Map<string, unknown>(savedStorage().records)
  const failing = new Set(['preferences'])
  const storage = createIndexedDbStorage(() => fakeIndexedDb(records, failing))
  const backup = async () => {
    await storage.backup(['preferences'])
    const backups = [...records].filter(([key]) => key.startsWith('backup:'))
    for (const [key] of backups) records.delete(key)
    assert.equal(backups.length, 1)
    return (backups[0][1] as Backup).records
  }
  await assert.rejects(storage.backup())
  const omitted = await backup()
  assert.deepEqual(omitted.document, records.get('document'))
  assert.equal(omitted.preferences, null)
  failing.clear()
  assert.deepEqual((await backup()).preferences, records.get('preferences'))
})

test('storage failures preserve records and allow retrying the latest edits', async () => {
  const denied = await loadPersistence(
    createIndexedDbStorage(() => {
      throw new Error('Access denied')
    }),
  )
  assert.deepEqual(denied.blocked, ['document', 'preferences', 'plugin-storage'])
  assert.match(denied.issues[0].message, /Access denied/)
  const storage = memoryStorage()
  let deniedWrite = false
  const limited = createDesktopStorage({
    read: async (section) => ({ value: await storage.read(section) }),
    write: async (section, value) => {
      if (deniedWrite) return { issues: [{ path: '', message: 'Disk full' }] }
      await storage.write(section, value)
      return { value: null }
    },
    beforeClose: () => () => {},
    backup: async () => {
      await storage.backup()
      return { value: null }
    },
  })
  const host = registeredHost(fixture())
  const persistence = connectPersistence(host, limited, await loadPersistence(limited))
  await persistence.flush()
  const original = storage.records.get('document')
  deniedWrite = true
  host.store.setConceptLabel('urn:one', 'Unsaved')
  assert.equal(await persistence.flush(), false)
  assert.deepEqual(storage.records.get('document'), original)
  assert.deepEqual(host.store.getState().persistenceIssues, [
    { section: 'document', operation: 'write', path: 'document', message: 'Disk full' },
  ])
  deniedWrite = false
  assert.equal(await persistence.flush(), true)
  assert.equal((await loadPersistence(limited)).graph?.concepts[0].label, 'Unsaved')
  assert.deepEqual(host.store.getState().persistenceIssues, [])
  await persistence.dispose()
})

test('flush serializes overlapping writes and drains changes made during a save', async () => {
  const storage = memoryStorage()
  const host = registeredHost(fixture())
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  const write = storage.write
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let active = 0
  storage.write = async (section, value) => {
    active++
    assert.equal(active, 1)
    await gate
    await write(section, value)
    active--
  }
  host.store.setConceptLabel('urn:one', 'First')
  setPluginData(host, 'First')
  const saving = persistence.flush()
  await Promise.resolve()
  host.store.setConceptLabel('urn:one', 'Latest')
  setPluginData(host, 'Latest', 1)
  host.store.setLocale('it')
  const overlapping = persistence.flush()
  release()
  await Promise.all([saving, overlapping])
  const restored = await loadPersistence(storage)
  assert.equal(restored.graph?.concepts[0].label, 'Latest')
  assert.equal(restored.preferences?.locale, 'it')
  assert.deepEqual(restored.pluginStorage, host.store.getState().pluginStorage)
  await persistence.dispose()
})

test('explicit recovery replaces only the chosen record and keeps failed replacements protected', async () => {
  const storage = savedStorage()
  storage.records.set('preferences', 'unreadable')
  storage.records.set('plugin-storage', 'unreadable')
  const loaded = await loadPersistence(storage)
  const host = registeredHost(loaded.graph!, loaded)
  const write = storage.write
  let denied = true
  storage.write = async (section, value) => {
    if (denied) throw new Error('Disk full')
    await write(section, value)
  }
  const persistence = connectPersistence(host, storage, loaded)
  assert.equal(await persistence.recover('preferences'), false)
  denied = false
  await persistence.flush()
  assert.equal(storage.records.get('preferences'), 'unreadable')
  assert.deepEqual(storage.writes, [])
  assert.equal(await persistence.recover('preferences'), true)
  assert.deepEqual(storage.writes, ['preferences'])
  assert.deepEqual((await loadPersistence(storage)).blocked, ['plugin-storage'])
  assert.equal(
    host.store.getState().persistenceIssues.some((issue) => issue.section === 'preferences'),
    false,
  )
  host.store.setLocale('en')
  assert.equal(await persistence.flush(), true)
  assert.deepEqual(storage.writes, ['preferences', 'preferences'])
  setPluginData(host, 'New')
  assert.equal(await persistence.flush(), false)
  assert.equal(storage.records.get('plugin-storage'), 'unreadable')
  assert.equal(await persistence.recover('plugin-storage'), true)
  const restored = await loadPersistence(storage)
  assert.deepEqual(restored.blocked, [])
  assert.deepEqual(restored.pluginStorage, host.store.getState().pluginStorage)
  assert.deepEqual(storage.writes, ['preferences', 'preferences', 'plugin-storage'])
  await persistence.dispose()
})

test('workspace-only changes reuse the serialized graph', async () => {
  const host = registeredHost(fixture())
  const graphs: unknown[] = []
  const storage: PersistenceStorage = {
    backup: async () => {},
    read: async () => undefined,
    write: async (section, value) => {
      if (section !== 'document') return
      graphs.push((value as { graph: unknown }).graph)
    },
  }
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  await persistence.flush()
  host.store.setViewport('graph', { x: 10, y: 20, zoom: 0.5 })
  await persistence.flush()
  assert.equal(graphs.length, 2)
  assert.equal(graphs[1], graphs[0])
  await persistence.dispose()
})

test('persistent storage is requested once at the first undoable edit', async () => {
  const host = registeredHost(fixture(), { workspace: workspace() })
  let requests = 0
  requestPersistentStorage(host.store, {
    persist: async () => {
      requests++
      throw new Error('denied')
    },
  })
  host.store.applyOperations([
    { kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:one' }] },
  ])
  setPluginData(host, 'settings')
  assert.equal(requests, 0)
  for (const label of ['Edited', 'Edited again'])
    host.store.applyOperations([{ kind: 'concept.label', id: 'urn:one', value: label }])
  assert.equal(requests, 1)
})
