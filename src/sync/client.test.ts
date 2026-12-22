import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { Graph } from '@nesso-how/schema'
import type {
  DeviceRecord,
  SyncBridge,
  SyncPublication,
  SyncRecord,
  SyncRoot,
  SyncScan,
} from '../../shared/sync.ts'
import { createNessoStore } from '../store/create.ts'
import type { HostState } from '../store/types.ts'
import { createSyncClient } from './client.ts'

const folder = '/sync'

// An in-memory sync folder with the semantics of the desktop one, without retention.
function createFolder() {
  let root: SyncRoot | undefined
  let unsupported = false
  let unavailable = false
  let unreadable = false
  const devices = new Map<
    string,
    { record: DeviceRecord; operations: unknown[]; snapshots: Map<number, unknown> }
  >()
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
  return {
    root: () => root,
    devices,
    setUnsupported: (value: boolean) => {
      unsupported = value
    },
    setUnavailable: (value: boolean) => {
      unavailable = value
    },
    // The root file exists but has not fully downloaded.
    setUnreadable: (value: boolean) => {
      unreadable = value
    },
    scan: (cursors: Record<string, number>): SyncScan => {
      if (unavailable) throw new Error('unavailable')
      if (unreadable) return { folder: { status: 'invalid' } }
      if (unsupported) return { folder: { status: 'unsupported' } }
      if (!root) return { folder: { status: 'empty' } }
      const syncId = root.syncId
      return copy({
        folder: { status: 'ready', root },
        problems: [],
        devices: [...devices.values()]
          .filter(({ record }) => record.syncId === syncId)
          .map(({ record, operations }) => ({
            device: record.device,
            record,
            operations: operations.slice(cursors[record.device] ?? 0),
            problems: [],
          })),
      })
    },
    readSnapshot: (device: string, sequence: number) =>
      copy(devices.get(device)!.snapshots.get(sequence)),
    publish: (publication: SyncPublication) => {
      if (unavailable) throw new Error('unavailable')
      // Like the desktop folder, which checks the format only before writing a root.
      if (unsupported && publication.root) throw new Error('syncFolderUnsupported')
      const { device: record, operations, snapshot } = copy(publication)
      const entry = devices.get(record.device) ?? {
        record,
        operations: [],
        snapshots: new Map(),
      }
      if (entry.record.syncId !== record.syncId) entry.operations = []
      entry.record = record
      for (const operation of operations)
        entry.operations[(operation as { sequence: number }).sequence - 1] = operation
      if (snapshot) entry.snapshots.set(snapshot.sequence, snapshot.value)
      devices.set(record.device, entry)
      const identity = publication.root
      if (!identity || root?.syncId === identity.value.syncId) return
      if (unreadable) throw new Error('syncFolderUnavailable')
      if ((root?.syncId ?? null) !== identity.replaces) throw new Error('syncFolderChanged')
      root = copy(identity.value)
    },
  }
}

type Folder = ReturnType<typeof createFolder>

const graph = (): Graph => ({
  concepts: ['a', 'b', 'c'].map((id) => ({ id: `urn:${id}`, label: id.toUpperCase() })),
  relationTypes: [],
  relations: [],
})

const result = async <T>(run: () => T) => {
  try {
    return { value: run() }
  } catch (error) {
    return { issues: [{ path: 'sync', message: (error as Error).message }] }
  }
}

function createDevice(
  context: TestContext,
  shared: Folder,
  initial: Graph = graph(),
  folders = new Map([[folder, shared]]),
) {
  const host = createNessoStore(initial, {
    documentId: `urn:document:${Math.random()}`,
    workspace: {
      activeMapId: 'urn:map',
      maps: [
        {
          id: 'urn:map',
          name: 'Map',
          members: initial.concepts.map(({ id }, x) => ({ id, position: { x, y: 0 } })),
        },
      ],
      pinnedMapIds: [],
      mapGroups: [],
      viewports: {},
    },
  })
  let saved: SyncRecord | null = null
  let onSave = (_record: SyncRecord | null): Promise<void> | void => {}
  let onScan = () => {}
  let onReadSnapshot = () => {}
  let onBackup = () => {}
  const backups: unknown[] = []
  const bridge: Omit<SyncBridge, 'subscribe'> = {
    load: async () => ({ value: { record: saved && structuredClone(saved), name: 'Device' } }),
    save: async (record) => {
      await onSave(record)
      saved = record && structuredClone(record)
      return { value: null }
    },
    choose: async () => ({ value: null }),
    open: async () => ({ value: null }),
    scan: async (name, cursors) => {
      const scanned = await result(() => folders.get(name)!.scan(cursors))
      onScan()
      return scanned
    },
    readSnapshot: async (name, device, sequence) => {
      onReadSnapshot()
      return { value: folders.get(name)!.readSnapshot(device, sequence) }
    },
    publish: async (publication) =>
      result(() => {
        // Like the main process, it publishes to the folder of the saved record.
        folders.get(saved?.folder ?? folder)!.publish(publication)
        return null
      }),
    backup: async (records) => {
      backups.push(records)
      return { value: null }
    },
  }
  const connect = () => {
    const client = createSyncClient({
      host,
      bridge,
      flush: async () => true,
      backup: async () => {
        backups.push(document(host.store.getState()))
        onBackup()
      },
    })
    context.after(client.dispose)
    return client
  }
  const device = {
    host,
    store: host.store,
    backups,
    saved: () => saved,
    folders,
    client: connect(),
    connect,
    onSave: (listener: typeof onSave) => {
      onSave = listener
    },
    onScan: (listener: () => void) => {
      onScan = listener
    },
    onReadSnapshot: (listener: () => void) => {
      onReadSnapshot = listener
    },
    onBackup: (listener: () => void) => {
      onBackup = listener
    },
  }
  return device
}

const candidate = (shared: Folder) => {
  const root = shared.root()
  return { folder, state: root ? { status: 'ready' as const, root } : { status: 'empty' as const } }
}

const document = ({ graph, workspace, documentId }: HostState) => ({
  documentId,
  concepts: graph.concepts,
  relations: graph.relations,
  maps: workspace.maps,
})

const label = (state: HostState, id: string) =>
  state.graph.concepts.find((concept) => concept.id === id)?.label

// Restores a backup on the device: the window reloads with its document and a marked record.
async function restore(device: ReturnType<typeof createDevice>, id = 'urn:fresh') {
  device.client.dispose()
  device.store.applyOperations([{ kind: 'document.reset', id }])
  device.saved()!.replace = true
  device.client = device.connect()
  await device.client.start()
}

async function pair(context: TestContext) {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const shared = createFolder()
  const a = createDevice(context, shared)
  await a.client.connect(candidate(shared), 'local')
  const b = createDevice(context, shared, {
    concepts: [{ id: 'urn:other', label: 'Other' }],
    relationTypes: [],
    relations: [],
  })
  await b.client.connect(candidate(shared), 'folder')
  return { shared, a, b }
}

test('devices that join a folder converge on concurrent edits', async (context) => {
  const { a, b } = await pair(context)
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
  assert.equal(a.client.status().state, 'synced')
  assert.equal(b.backups.length, 1, 'joining backs up the local document first')
  assert.equal(b.client.status().recovered, undefined, 'the user chose to replace it')

  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'From A' }])
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: 'From B' }])
  b.store.applyOperations([{ kind: 'concept.delete', id: 'urn:c', mapId: null }])
  await a.client.sync()
  await b.client.sync()
  await a.client.sync()
  assert.deepEqual(document(a.store.getState()), document(b.store.getState()))
  assert.equal(label(a.store.getState(), 'urn:a'), 'From A')
  assert.equal(label(a.store.getState(), 'urn:b'), 'From B')
  assert.equal(label(a.store.getState(), 'urn:c'), undefined)
  assert.deepEqual(
    b.client
      .status()
      .devices.map(({ current }) => current)
      .sort(),
    [false, true],
  )
})

test('undo reverts local edits but keeps what other devices changed since', async (context) => {
  const { a, b } = await pair(context)
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Local' }])
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: 'Local too' }])
  await a.client.sync()
  await b.client.sync()
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Remote' }])
  await b.client.sync()
  await a.client.sync()
  assert.equal(label(a.store.getState(), 'urn:a'), 'Remote')

  a.store.applyOperations([{ kind: 'history.undo' }])
  assert.equal(label(a.store.getState(), 'urn:b'), 'B')
  a.store.applyOperations([{ kind: 'history.undo' }])
  await Promise.resolve()
  assert.equal(label(a.store.getState(), 'urn:a'), 'Remote')
  await a.client.sync()
  await b.client.sync()
  assert.equal(label(b.store.getState(), 'urn:a'), 'Remote')
  assert.equal(label(b.store.getState(), 'urn:b'), 'B')
})

test('a note being edited is published once the editing session ends', async (context) => {
  const { a, b } = await pair(context)
  a.store.applyOperations([{ kind: 'concept.notes', id: 'urn:a', value: 'Draft' }])
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: 'Renamed' }])
  // The capture timer schedules sync without ending the active note session.
  context.mock.timers.tick(1_000)
  context.mock.timers.tick(1_000)
  await setImmediate()
  await b.client.sync()
  const note = () => b.store.getState().graph.concepts.find(({ id }) => id === 'urn:a')?.notes
  assert.equal(label(b.store.getState(), 'urn:b'), 'Renamed')
  assert.equal(note(), undefined)
  assert.equal(a.store.getState().graph.concepts[0].notes, 'Draft', 'the editor keeps its text')

  a.store.applyOperations([{ kind: 'selection.set', value: [] }])
  a.store.applyOperations([{ kind: 'selection.set', value: [{ kind: 'concept', id: 'urn:b' }] }])
  await a.client.sync()
  await b.client.sync()
  assert.equal(note(), 'Draft')
})

test('a restore replaces the shared document and other devices back up unpublished edits', async (context) => {
  const { a, b } = await pair(context)
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Unpublished' }])
  b.client.capture()
  await restore(a)
  const before = b.backups.length
  await b.client.sync()
  assert.equal(b.backups.length, before + 1)
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
  assert.notEqual(b.saved()?.device, undefined)
  assert.equal(b.saved()?.syncId, a.saved()?.syncId)
  assert.notEqual(b.saved()?.device, a.saved()?.device)

  a.store.applyOperations([
    { kind: 'concept.label', id: a.store.getState().graph.concepts[0].id, value: 'After' },
  ])
  await a.client.sync()
  await b.client.sync()
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
})

test('a document that never synced here goes to a backup and the shared one comes back', async (context) => {
  const { shared, a, b } = await pair(context)
  const syncId = shared.root()?.syncId
  const expected = document(b.store.getState())
  // The saved document was missing, so the app started with a new one.
  a.client.dispose()
  a.store.applyOperations([{ kind: 'document.reset', id: 'urn:fresh' }])
  const { graph, workspace, pluginStorage } = a.store.getState()
  a.host.applyRemote({ graph, workspace, pluginStorage }, 'urn:document:new')
  const fresh = document(a.store.getState())
  // Without a backup, sync stays inactive until the next start.
  a.onBackup(() => {
    a.onBackup(() => {})
    throw new Error('backup')
  })
  a.client = a.connect()
  await a.client.start()
  await a.client.sync()
  await b.client.sync()
  assert.deepEqual(document(b.store.getState()), expected)
  assert.deepEqual(document(a.store.getState()), fresh)
  await assert.rejects(a.client.connect(candidate(shared), 'folder'), /syncConnected/)

  a.client.dispose()
  a.client = a.connect()
  await a.client.start()
  assert.deepEqual(a.backups.at(-1), fresh)
  assert.equal(shared.root()?.syncId, syncId)
  await b.client.sync()
  assert.deepEqual(document(a.store.getState()), expected)
  assert.deepEqual(document(b.store.getState()), expected)
})

test('a removed device stops until it reconnects', async (context) => {
  const { shared, a, b } = await pair(context)
  await a.client.remove(b.saved()!.device)
  await b.client.sync()
  assert.equal(b.client.status().state, 'removed')
  assert.equal(b.saved()?.stopped, 'removed')
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Ignored' }])
  await b.client.sync()
  await a.client.sync()
  assert.equal(label(a.store.getState(), 'urn:a'), 'A')
  assert.deepEqual(
    a.client.status().devices.map(({ current }) => current),
    [true],
  )
  const syncId = shared.root()?.syncId
  await restore(b)
  assert.equal(b.client.status().state, 'removed')
  assert.equal(shared.root()?.syncId, syncId)
})

test('a newer folder format pauses sync while local edits keep queueing', async (context) => {
  const { shared, a } = await pair(context)
  shared.setUnsupported(true)
  await a.client.sync()
  assert.equal(a.client.status().state, 'unsupported')
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Queued' }])
  await a.client.sync()
  assert.equal(a.client.status().state, 'unsupported')
  assert.equal(a.saved()?.pending.length, 1)
})

// Publishes an operation from b in a newer format than a reads.
async function publishNewer(shared: Folder, b: ReturnType<typeof createDevice>) {
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Newer' }])
  b.client.capture()
  await b.client.sync()
  const operations = shared.devices.get(b.saved()!.device)!.operations
  ;(operations.at(-1) as { payload: { version: number } }).payload.version += 1
}

test('a pause for newer operations is saved at once, so a restore before the next sync stays local', async (context) => {
  const { shared, a, b } = await pair(context)
  await publishNewer(shared, b)
  await a.client.sync()
  assert.equal(a.client.status().state, 'unsupported')
  assert.ok(a.saved()?.paused)
})

test('a restore started while saving a pause for newer operations waits for an update, across restarts', async (context) => {
  const { shared, a, b } = await pair(context)
  await publishNewer(shared, b)
  const previous = shared.root()?.syncId
  const saving = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  a.onSave(async (record) => {
    if (!record?.paused) return
    saving.resolve()
    await release.promise
  })
  const syncing = a.client.sync()
  await saving.promise
  a.host.setWritesPaused(true)
  const prepared = a.client.prepareTransfer().then(() => assert.ok(a.saved()?.paused))
  release.resolve()
  await prepared
  await syncing
  a.host.setWritesPaused(false)
  await restore(a)
  assert.equal(a.client.status().state, 'unsupported')
  assert.equal(shared.root()?.syncId, previous)
  assert.equal(a.saved()?.publishRoot?.replaces, previous)
  const restart = async () => {
    a.client.dispose()
    a.client = a.connect()
    await a.client.start()
    await a.client.sync()
  }
  await restart()
  assert.equal(a.client.status().state, 'unsupported')
  assert.equal(shared.root()?.syncId, previous)
  // An app that reads other versions publishes the restored document.
  a.saved()!.paused = { folder: 99, operations: 99, snapshots: 99 }
  await restart()
  assert.equal(shared.root()?.syncId, a.saved()?.syncId)
})

test('transfer preparation retries an unsaved version pause and fails if it still cannot be saved', async (context) => {
  const { shared, a, b } = await pair(context)
  await publishNewer(shared, b)
  let writable = false
  a.onSave((record) => {
    if (record?.paused && !writable) throw new Error('sync record write failed')
  })
  await a.client.sync()
  assert.equal(a.client.status().state, 'unsupported')
  assert.equal(a.saved()?.paused, undefined)

  a.host.setWritesPaused(true)
  await assert.rejects(a.client.prepareTransfer(), /sync record write failed/)
  writable = true
  await a.client.prepareTransfer()
  assert.ok(a.saved()?.paused)
})

test('edits saved while sync was closed are published on the next start', async (context) => {
  const { a, b } = await pair(context)
  a.client.dispose()
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Offline' }])
  const restarted = a.connect()
  await restarted.start()
  await b.client.sync()
  assert.equal(label(b.store.getState(), 'urn:a'), 'Offline')
  assert.equal(label(a.store.getState(), 'urn:a'), 'Offline')
})

test('joining waits until the folder has every file its devices advertise', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const shared = createFolder()
  const a = createDevice(context, shared)
  await a.client.connect(candidate(shared), 'local')
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Second' }])
  await a.client.sync()
  const b = createDevice(context, shared)
  const before = document(b.store.getState())

  // The device record advertises an operation whose log has not arrived yet.
  const entry = shared.devices.get(a.saved()!.device)!
  const latest = entry.operations.pop()
  await assert.rejects(b.client.connect(candidate(shared), 'folder'), /syncFolderIncomplete/)
  assert.deepEqual(document(b.store.getState()), before)
  assert.equal(b.saved(), null)

  // Only the root has arrived.
  entry.operations.push(latest)
  const files = new Map(shared.devices)
  shared.devices.clear()
  await assert.rejects(b.client.connect(candidate(shared), 'folder'), /syncFolderIncomplete/)
  assert.equal(b.saved(), null)

  for (const [id, value] of files) shared.devices.set(id, value)
  await b.client.connect(candidate(shared), 'folder')
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
})

test('a restore made while the folder is unavailable is published once it returns', async (context) => {
  const { shared, a, b } = await pair(context)
  shared.setUnavailable(true)
  await restore(a)
  const fresh = document(a.store.getState())
  const previous = shared.root()?.syncId
  await a.client.sync().catch(() => {})
  await a.client.sync().catch(() => {})
  assert.equal(a.saved()?.publishRoot?.replaces, b.saved()?.syncId)
  shared.setUnavailable(false)
  // A root that has not fully downloaded is not a newer identity.
  shared.setUnreadable(true)
  await a.client.sync().catch(() => {})
  assert.equal(a.saved()?.publishRoot?.replaces, b.saved()?.syncId)
  shared.setUnreadable(false)
  await a.client.sync()
  await b.client.sync()
  assert.notEqual(shared.root()?.syncId, previous)
  assert.equal(shared.root()?.syncId, a.saved()?.syncId)
  assert.equal(a.saved()?.publishRoot, undefined)
  assert.deepEqual(document(a.store.getState()), fresh)
  assert.deepEqual(document(b.store.getState()), fresh)
})

test("edits made while another device's document loads go to a backup", async (context) => {
  const { a, b } = await pair(context)
  await restore(a)
  let scans = 0
  b.onScan(() => {
    // The second scan loads the replacement document.
    if (++scans === 2)
      b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Late' }])
  })
  const before = b.backups.length
  await b.client.sync()
  assert.equal(b.backups.length, before + 1)
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
})

test('connecting fails when another device set up the folder after the choice', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const shared = createFolder()
  const a = createDevice(context, shared)
  const chosen = candidate(shared)
  await a.client.connect(chosen, 'local')
  await assert.rejects(a.client.connect(candidate(shared), 'folder'), /syncConnected/)
  const b = createDevice(context, shared)
  await assert.rejects(b.client.connect(chosen, 'local'), /syncFolderChanged/)
  assert.equal(b.saved(), null)
  assert.equal(shared.root()?.syncId, a.saved()?.syncId)
})

// Publishes enough operations from a for a new snapshot, ending with a note edit.
async function snapshotAfterNote(a: ReturnType<typeof createDevice>, note: string) {
  for (let index = 0; index < 50; index++) {
    a.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: `B${index}` }])
    a.client.capture()
  }
  a.store.applyOperations([{ kind: 'concept.notes', id: 'urn:a', value: note }])
  a.client.capture()
  await a.client.sync()
  return a.saved()!.snapshotSequence
}

test('a note edited while a snapshot downloads keeps both drafts', async (context) => {
  const { shared, a, b } = await pair(context)
  const sequence = await snapshotAfterNote(a, 'Remote draft')
  // Only the snapshot holds the operations, as after retention.
  shared.devices.get(a.saved()!.device)!.operations.length = 0
  b.onReadSnapshot(() => {
    b.store.applyOperations([{ kind: 'concept.notes', id: 'urn:a', value: 'Local draft' }])
  })
  await b.client.sync()
  assert.ok(sequence > 1)
  const notes = (device: ReturnType<typeof createDevice>) =>
    device.store.getState().graph.concepts.find(({ id }) => id === 'urn:a')?.notes
  const kept = notes(b)
  const [conflict] = b.client.status().conflicts
  assert.deepEqual([conflict.text, kept].sort(), ['Local draft', 'Remote draft'])
  assert.notEqual(conflict.edit.device, conflict.current?.device)
  await a.client.sync()
  assert.equal(a.client.status().conflicts.length, 1)
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
  // Copies show after a restart, before anything new arrives.
  await b.client.sync()
  b.client.dispose()
  b.client = b.connect()
  await b.client.start()
  assert.equal(b.client.status().conflicts.length, 1)
  // Discarding the copy removes it on every device and keeps the note.
  await a.client.discard(a.client.status().conflicts[0])
  assert.deepEqual(a.client.status().conflicts, [])
  await b.client.sync()
  assert.deepEqual(b.client.status().conflicts, [])
  assert.equal(notes(b), kept)
})

test('complete logs replace a snapshot that has not arrived', async (context) => {
  const { shared, a, b } = await pair(context)
  const sequence = await snapshotAfterNote(a, 'Remote draft')
  shared.devices.get(a.saved()!.device)!.snapshots.delete(sequence)
  await b.client.sync()
  assert.equal(b.client.status().state, 'synced')
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
})

test("another device's snapshot replaces one that has not arrived", async (context) => {
  const { shared, a, b } = await pair(context)
  await snapshotAfterNote(a, 'Remote draft')
  const c = createDevice(context, shared)
  await c.client.connect(candidate(shared), 'folder')
  c.store.applyOperations([{ kind: 'concept.label', id: 'urn:c', value: 'From C' }])
  c.client.capture()
  await c.client.sync()
  // Only c's snapshot holds a's operations.
  const entry = shared.devices.get(a.saved()!.device)!
  entry.operations.length = 0
  entry.snapshots.clear()
  await b.client.sync()
  assert.equal(b.client.status().state, 'synced')
  assert.equal(
    b.store.getState().graph.concepts.find(({ id }) => id === 'urn:a')?.notes,
    'Remote draft',
  )
})

test('disconnecting never depends on the folder and never writes to a newer format', async (context) => {
  const { shared, a, b } = await pair(context)
  shared.setUnavailable(true)
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Offline' }])
  await a.client.disconnect()
  assert.equal(a.saved()?.stopped, 'disconnected')
  assert.equal(label(a.store.getState(), 'urn:a'), 'Offline')
  shared.setUnavailable(false)

  const records = () => [...shared.devices.values()].map(({ record }) => structuredClone(record))
  const before = records()
  shared.setUnsupported(true)
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Queued' }])
  await b.client.sync()
  assert.equal(b.client.status().state, 'unsupported')
  await b.client.disconnect()
  assert.equal(b.saved()?.stopped, 'disconnected')
  assert.deepEqual(records(), before)
})

test('a disconnected device merges edits made meanwhile when it reconnects', async (context) => {
  const { shared, a, b } = await pair(context)
  await b.client.disconnect()
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: 'Paused' }])
  a.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Meanwhile' }])
  await a.client.sync()
  assert.equal(label(a.store.getState(), 'urn:b'), 'B')
  assert.equal(a.client.status().devices.length, 2, 'a paused device stays registered')
  const backups = b.backups.length
  assert.equal(b.client.resumes(candidate(shared)), 'merge')
  await b.client.connect(candidate(shared), 'folder')
  await a.client.sync()
  assert.equal(b.backups.length, backups)
  assert.equal(label(a.store.getState(), 'urn:b'), 'Paused')
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))

  // A backup restored while disconnected stays on this device, even one of the same document.
  await b.client.disconnect()
  await restore(b, b.store.getState().documentId)
  const restored = document(b.store.getState())
  assert.equal(b.client.status().state, 'disconnected')
  assert.equal(b.client.resumes(candidate(shared)), 'replace')
  await b.client.connect(candidate(shared), 'folder')
  assert.deepEqual(b.backups.at(-1), restored)
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))

  // Moving to another folder leaves this one, so the devices there stop waiting for it.
  await b.client.disconnect()
  b.folders.set('/other', createFolder())
  await b.client.connect({ folder: '/other', state: { status: 'empty' } }, 'local')
  assert.equal(b.client.status().folder, '/other')
  await a.client.sync()
  assert.deepEqual(
    a.client.status().devices.map(({ current }) => current),
    [true],
  )
})

test('edits made while unpublished edits are backed up reach a backup before a restore', async (context) => {
  const { a, b } = await pair(context)
  b.store.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Unpublished' }])
  b.client.capture()
  await restore(a)
  let edited = false
  b.onBackup(() => {
    if (edited) return
    edited = true
    b.store.applyOperations([{ kind: 'concept.label', id: 'urn:b', value: 'Late' }])
  })
  const before = b.backups.length
  await b.client.sync()
  assert.equal(b.backups.length, before + 2)
  assert.ok(b.client.status().recovered)
  const last = b.backups.at(-1) as ReturnType<typeof document>
  assert.equal(last.concepts.find(({ id }) => id === 'urn:b')?.label, 'Late')
  assert.deepEqual(document(b.store.getState()), document(a.store.getState()))
})
