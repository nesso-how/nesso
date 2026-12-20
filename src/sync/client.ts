import { NessoError } from '@nesso-how/errors'
import { newIri } from '@nesso-how/schema'
import {
  MergeEngine,
  operationVersion,
  parseOperation,
  snapshotVersion,
  SyncError,
  type Change,
  type Dot,
  type Operation,
  type Progress,
  type Target,
} from '@nesso-how/sync'
import {
  registeredDevices,
  syncFormatVersion,
  syncRecordSchema,
  syncRecordVersion,
  type DeviceRecord,
  type ScannedDevice,
  type SyncBridge,
  type SyncPublication,
  type SyncCandidate,
  type SyncRecord,
  type SyncRoot,
} from '../../shared/sync.ts'
import { newWorkspace } from '../store/operations.ts'
import { serializeDocument, serializePluginStorage } from '../store/persistence.ts'
import type { HostState, HostStore, SharedState } from '../store/types.ts'
import { fromRead, same, toChanges } from './translate.ts'
import { validRemoteOperation } from './validate.ts'

export type SyncState =
  | 'disconnected'
  | 'syncing'
  | 'synced'
  | 'unavailable'
  | 'unsupported'
  | 'removed'
  | 'invalid'

type NoteTarget = { readonly kind: 'concept' | 'map'; readonly id: string }

// A recoverable copy of a note: a version that lost to a concurrent edit.
export type SyncConflict = {
  readonly target: NoteTarget
  readonly text: string
  // Every known version behind the copy; discarding it removes them all.
  readonly versions: readonly Dot[]
  // The latest edit behind the copy, and the one behind the current note.
  readonly edit: { readonly device: string; readonly time: number }
  readonly current?: { readonly device: string; readonly time: number }
}

export type SyncStatus = {
  readonly state: SyncState
  readonly folder?: string
  readonly device?: string
  readonly lastSync?: number
  readonly devices: readonly {
    readonly device: string
    readonly name: string
    readonly activity: number
    readonly current: boolean
  }[]
  readonly conflicts: readonly SyncConflict[]
  readonly problems: readonly string[]
  // When local edits that will not reach the shared document last went to a backup.
  readonly recovered?: number
}

// Whether this device syncs with a folder; a stopped device keeps its folder until it reconnects.
export const syncActive = ({ folder, state }: SyncStatus) =>
  !!folder && state !== 'removed' && state !== 'disconnected'

export type SyncHost = {
  readonly store: Pick<HostStore, 'getState' | 'subscribe'>
  readonly applyRemote: (shared: SharedState, documentId?: string) => void
  readonly isRestoring: () => boolean
  readonly writesPaused: () => boolean
}

export type SyncOptions = {
  readonly host: SyncHost
  readonly bridge: Omit<SyncBridge, 'subscribe'>
  // Saves the local records and resolves whether they all match the store.
  readonly flush: () => Promise<boolean>
  // Backs up the saved local records in the data folder.
  readonly backup: () => Promise<void>
  readonly now?: () => number
  readonly newId?: () => string
}

const captureDelay = 1_000
const noteIdle = 5_000
const snapshotInterval = 50
const emptyShared: SharedState = {
  graph: { concepts: [], relationTypes: [], relations: [] },
  workspace: { maps: [], pinnedMapIds: [], mapGroups: [] },
  pluginStorage: [],
}

const sharedOf = ({ graph, workspace, pluginStorage }: HostState): SharedState => ({
  graph,
  workspace: {
    maps: workspace.maps,
    pinnedMapIds: workspace.pinnedMapIds,
    mapGroups: workspace.mapGroups,
  },
  pluginStorage,
})

const sameShared = (a: SharedState, b: SharedState) =>
  a.graph === b.graph &&
  a.pluginStorage === b.pluginStorage &&
  a.workspace.maps === b.workspace.maps &&
  a.workspace.pinnedMapIds === b.workspace.pinnedMapIds &&
  a.workspace.mapGroups === b.workspace.mapGroups

const sees = (progress: Progress, { device, sequence }: { device: string; sequence: number }) =>
  (progress[device] ?? 0) >= sequence
const covers = (progress: Progress, other: Progress) =>
  Object.entries(other).every(([device, sequence]) => sees(progress, { device, sequence }))

// The one note whose text changed between two states, if any did.
function editedNote(previous: SharedState, next: SharedState): NoteTarget | null | undefined {
  let found: NoteTarget | null | undefined
  const compare = <T extends { id: string; notes?: string }>(
    kind: NoteTarget['kind'],
    before: readonly T[],
    after: readonly T[],
  ) => {
    if (before === after) return
    if (before.length !== after.length) {
      found = null
      return
    }
    for (let index = 0; index < after.length; index++) {
      const a = before[index]
      const b = after[index]
      if (a === b) continue
      if (a.id !== b.id) {
        found = null
        return
      }
      if ((a.notes ?? '') !== (b.notes ?? ''))
        found = found === undefined ? { kind, id: b.id } : null
    }
  }
  compare('concept', previous.graph.concepts, next.graph.concepts)
  compare('map', previous.workspace.maps, next.workspace.maps)
  return found
}

// Keeps the published text of a note while the user is still editing it.
function holdNote(current: SharedState, published: SharedState, note: NoteTarget): SharedState {
  const keep = <T extends { id: string; notes?: string }>(
    items: readonly T[],
    before: readonly T[],
  ) => {
    const old = before.find(({ id }) => id === note.id)
    const at = items.findIndex(({ id }) => id === note.id)
    if (!old || at < 0 || (old.notes ?? '') === (items[at].notes ?? '')) return items
    const { notes: _notes, ...rest } = items[at]
    const next = [...items]
    next[at] = (old.notes === undefined ? rest : { ...rest, notes: old.notes }) as T
    return next
  }
  return note.kind === 'concept'
    ? {
        ...current,
        graph: {
          ...current.graph,
          concepts: keep(current.graph.concepts, published.graph.concepts),
        },
      }
    : {
        ...current,
        workspace: {
          ...current.workspace,
          maps: keep(current.workspace.maps, published.workspace.maps),
        },
      }
}

class SyncClientError extends NessoError {
  override name = 'SyncClientError'
  readonly state: SyncState

  constructor(state: SyncState, issues: ConstructorParameters<typeof NessoError>[0] = []) {
    super(issues.length ? issues : [{ path: 'sync', message: state }])
    this.state = state
  }
}

const folderChanged = (error: unknown) =>
  error instanceof NessoError && error.issues.some(({ message }) => message === 'syncFolderChanged')

const fail = (message: string): never => {
  throw new SyncClientError('unavailable', [{ path: 'sync', message }])
}

function unwrap<T>(result: { value: T } | { issues: { path: string; message: string }[] }): T {
  if ('issues' in result) {
    const newer = result.issues.some(({ message }) => message === 'syncFolderUnsupported')
    throw new SyncClientError(newer ? 'unsupported' : 'unavailable', result.issues)
  }
  return result.value
}

// The formats that this app reads.
const readable = {
  folder: syncFormatVersion,
  operations: operationVersion,
  snapshots: snapshotVersion,
}

export function createSyncClient({
  host,
  bridge,
  flush,
  backup,
  now = Date.now,
  newId = () => crypto.randomUUID(),
}: SyncOptions) {
  const { store } = host
  let record: SyncRecord | undefined
  let engine: MergeEngine | undefined
  let mirror: SharedState = emptyShared
  let name = ''
  let note: NoteTarget | undefined
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  let captureTimer: ReturnType<typeof setTimeout> | undefined
  let applying = false
  // Set while the engine belongs to a folder whose document has not replaced the local one yet.
  let suspended = false
  // Why sync waits for the user or an app update, while local edits keep queueing.
  let blocked: SyncState | undefined
  let captures = 0
  let queue = Promise.resolve()
  let published: string | undefined
  // Operations not yet written to the folder.
  let pending: Operation[] = []
  let snapshotInfo: DeviceRecord['snapshot'] = null
  // What the local record holds: only these operations and this coverage may be published, so
  // a restart never reuses a sequence that other devices already received.
  let saved: { through: number; coverage: Progress } | undefined
  const buffered = new Map<string, Operation>()
  const checkpoints = new Map<string, Operation>()
  const loadedSnapshots = new Map<string, number>()
  const corrupt = new Set<string>()
  let status: SyncStatus = { state: 'disconnected', devices: [], conflicts: [], problems: [] }
  const listeners = new Set<() => void>()

  const setStatus = (next: Partial<SyncStatus>) => {
    status = { ...status, ...next }
    for (const listener of listeners) listener()
  }

  const orderOf = (target: Target) => engine?.field(target, 'order')?.value as string | undefined

  const write = (changes: readonly Change[]) => {
    if (!engine || !record || !changes.length) return
    const operation = engine.write(changes, now())
    pending.push(operation)
    checkpoints.set(operation.device, operation)
    record.acknowledged = engine.coverage
    record.activity = now()
    captures++
  }

  // The merged state, with a new concept if merging left none, since a document needs one.
  const merged = () => {
    const read = engine!.read()
    if (read.graph.concepts.length) return read
    write([
      {
        action: 'create',
        target: { kind: 'concept', id: newIri() },
        fields: { label: 'Concept 1', notes: null },
      },
    ])
    return engine!.read()
  }

  // Applies the engine's merged state to the store, outside local history.
  const settle = () => {
    if (!engine) return
    // A data folder move is in progress; the next cycle merges again from the local record.
    if (host.writesPaused()) fail('storageBusy')
    // Edits made while the merge awaited the folder become operations before the store changes.
    endNote()
    capture()
    const read = merged()
    const current = sharedOf(store.getState())
    const next = fromRead(read, current)
    applying = true
    try {
      host.applyRemote(next)
    } catch {
      // The local record keeps the state before this merge, so a fixed app can retry it.
      throw new SyncClientError('invalid', [{ path: 'sync', message: 'syncMergeInvalid' }])
    } finally {
      applying = false
    }
    mirror = sharedOf(store.getState())
    showConflicts(read.conflicts)
  }

  const showConflicts = (conflicts: ReturnType<MergeEngine['read']>['conflicts']) => {
    const edit = ({ device, ms }: { device: string; ms: number }) => ({ device, time: ms })
    setStatus({
      conflicts: conflicts.map(({ target, text, versions, stamp }) => {
        const current = engine!.field(target, 'notes')?.stamp
        const copy = { target, text: text ?? '', versions, edit: edit(stamp) }
        return { ...copy, current: current && edit(current) }
      }),
    })
  }

  // Undo and redo revert local edits only: skip fields that another device changed since, and
  // entities that another device also deleted.
  const localOnly = (changes: readonly Change[]): Change[] =>
    changes.flatMap((change): Change[] => {
      if (!engine || !record) return []
      const self = record.device
      if (change.action === 'create') {
        const deleted = Object.keys(engine.deleted(change.target))
        return deleted.some((device) => device !== self) ? [] : [change]
      }
      if (change.action !== 'patch') return [change]
      const fields = Object.fromEntries(
        Object.entries(change.fields).filter(([field]) => {
          const current = engine!.field(change.target, field)
          return !current || current.stamp.device === self
        }),
      )
      return Object.keys(fields).length ? [{ ...change, fields }] : []
    })

  const capture = (current = sharedOf(store.getState()), restoring = false) => {
    clearTimeout(captureTimer)
    captureTimer = undefined
    if (!engine || !record || record.stopped || suspended) return
    const next = note && !restoring ? holdNote(current, mirror, note) : current
    if (sameShared(next, mirror)) return
    const changes = toChanges(mirror, next, orderOf, engine.nextDot)
    const kept = restoring ? localOnly(changes) : changes
    write(kept)
    mirror = next
    if (kept.length !== changes.length || kept.some((change, index) => change !== changes[index]))
      queueMicrotask(settle)
    schedule()
  }

  const endNote = () => {
    clearTimeout(noteTimer)
    noteTimer = undefined
    if (!note) return
    note = undefined
    capture()
  }

  const scheduleCapture = () => {
    clearTimeout(captureTimer)
    captureTimer = setTimeout(() => capture(), captureDelay)
  }

  let syncTimer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => void sync(), captureDelay)
  }

  let previous = store.getState()
  const unsubscribe = store.subscribe(() => {
    const state = store.getState()
    const last = previous
    previous = state
    if (applying || suspended || !engine || !record) return
    const changed = onChange(state, last)
    if (changed) scheduleCapture()
  })
  const onChange = (state: HostState, previous: HostState) => {
    const before = sharedOf(previous)
    const after = sharedOf(state)
    if (state.selected !== previous.selected) endNote()
    if (sameShared(before, after)) return false
    if (host.isRestoring()) {
      note = undefined
      clearTimeout(noteTimer)
      capture(before)
      capture(after, true)
      return false
    }
    const edited = editedNote(before, after)
    if (edited && (note?.kind !== edited.kind || note.id !== edited.id)) {
      endNote()
      note = edited
    } else if (edited === null) endNote()
    if (note) {
      clearTimeout(noteTimer)
      noteTimer = setTimeout(endNote, noteIdle)
    }
    return true
  }

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)
    queue = run.then(
      () => {},
      () => {},
    )
    return run
  }

  const enqueueChange = (task: () => Promise<void>) =>
    enqueue(async () => {
      if (host.writesPaused()) fail('storageBusy')
      await task()
    })

  const deviceRecord = (): DeviceRecord => ({
    format: 'nesso-sync-device',
    version: syncFormatVersion,
    syncId: record!.syncId,
    device: record!.device,
    name,
    activity: record!.activity,
    coverage: saved?.coverage ?? {},
    snapshot: snapshotInfo,
    removed: [...record!.removed],
  })

  // Saves the local record once the local records hold everything the engine has merged.
  const save = async () => {
    if (!record || !engine) return
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = captures
      if (!(await flush())) fail('storageWriteFailure')
      if (captures !== before) continue
      record.snapshot = engine.snapshot(Math.max(1, record.snapshotSequence))
      record.pending = pending
      record.checkpoints = [...checkpoints.values()]
      const batch = { through: engine.coverage[record.device] ?? 0, coverage: engine.coverage }
      unwrap(await bridge.save(syncRecordSchema.parse(record)))
      saved = batch
      return
    }
    // Publishing operations that the local record lacks could reuse their sequences later.
    fail('syncBusy')
  }

  const newRecord = (
    folder: string,
    syncId: string,
    documentId: string,
    device: string,
  ): SyncRecord => ({
    version: syncRecordVersion,
    folder,
    syncId,
    documentId,
    device,
    snapshot: null,
    snapshotSequence: 0,
    pending: [],
    checkpoints: [],
    acknowledged: {},
    cursors: {},
    removed: [],
    activity: now(),
  })

  const reset = (next?: SyncRecord) => {
    record = next
    engine = next ? new MergeEngine(next.syncId, next.device) : undefined
    mirror = emptyShared
    note = undefined
    published = undefined
    pending = []
    snapshotInfo = null
    saved = undefined
    buffered.clear()
    checkpoints.clear()
    loadedSnapshots.clear()
    corrupt.clear()
    blocked = undefined
  }

  // Starts a new sync identity in the folder from the current document.
  // While paused, it waits until this device can read the folder again, as it does when the
  // folder is unreachable, so it never replaces edits that this device cannot read.
  const createIdentity = async (folder: string, replaces: string | null) => {
    const state = store.getState()
    const [paused, versions] = [blocked, record?.paused]
    reset(newRecord(folder, newId(), state.documentId, newId()))
    blocked = paused
    record!.paused = versions
    record!.publishRoot = { replaces }
    const current = sharedOf(state)
    write(toChanges(emptyShared, current, orderOf, engine!.nextDot))
    mirror = current
    await (paused ? save() : publishRoot())
  }

  // Starts the next snapshot of what this device has merged; the caller saves it first.
  const takeSnapshot = () => {
    const sequence = ++record!.snapshotSequence
    snapshotInfo = { sequence, coverage: engine!.coverage }
    return { sequence, value: engine!.snapshot(sequence) }
  }

  // The root of an identity created here stays pending in the local record until it is
  // published, so a folder that was unavailable cannot undo a reset.
  // Devices that join the new identity start from the snapshot published with it.
  const publishRoot = async () => {
    if (!record?.publishRoot || !engine) return
    const snapshot = takeSnapshot()
    await save()
    const value: SyncRoot = {
      format: 'nesso-sync',
      version: syncFormatVersion,
      syncId: record.syncId,
      documentId: record.documentId,
    }
    await publish({ snapshot, root: { value, replaces: record.publishRoot.replaces } })
    delete record.publishRoot
  }

  // The identity that a new one replaces in the folder.
  const sharedIdentity = () => (record!.publishRoot ? record!.publishRoot.replaces : record!.syncId)

  const parseOperations = (device: ScannedDevice): Operation[] => {
    const operations: Operation[] = []
    for (const value of device.operations) {
      let operation: Operation
      try {
        operation = parseOperation(value)
      } catch (error) {
        if (error instanceof SyncError && error.code === 'unsupported-version')
          throw new SyncClientError('unsupported')
        corrupt.add(device.device)
        break
      }
      if (
        operation.syncId !== record!.syncId ||
        operation.device !== device.device ||
        !validRemoteOperation(operation)
      ) {
        corrupt.add(device.device)
        break
      }
      operations.push(operation)
    }
    return operations
  }

  // Receives buffered operations until none can be applied, keeping blocked ones for later.
  const drain = () => {
    let applied = false
    let progress = true
    while (progress) {
      progress = false
      const ordered = [...buffered.values()].sort(
        (a, b) => a.sequence - b.sequence || a.device.localeCompare(b.device),
      )
      for (const operation of ordered) {
        const result = engine!.receive(operation)
        if (result === 'blocked') continue
        buffered.delete(`${operation.device}:${operation.sequence}`)
        if (result === 'applied') {
          applied = progress = true
          const latest = checkpoints.get(operation.device)
          if (!latest || latest.sequence < operation.sequence)
            checkpoints.set(operation.device, operation)
        }
      }
    }
    return applied
  }

  type Fetched = { device: string; sequence: number; coverage: Progress } & (
    | { value: unknown }
    | { error: unknown }
  )

  // Downloads the snapshots that hold more than this device has merged.
  const fetchSnapshots = async (devices: readonly ScannedDevice[]) => {
    const fetched: Fetched[] = []
    for (const { device, record: other } of devices) {
      const snapshot = other.snapshot
      if (device === record!.device || corrupt.has(device) || !snapshot) continue
      if (loadedSnapshots.get(device) === snapshot.sequence) continue
      if (covers(engine!.coverage, snapshot.coverage)) continue
      const { sequence, coverage } = snapshot
      try {
        const value = unwrap(await bridge.readSnapshot(record!.folder, device, sequence))
        fetched.push({ device, sequence, coverage, value })
      } catch (error) {
        // Complete logs may still cover what the snapshot holds.
        fetched.push({ device, sequence, coverage, error })
      }
    }
    return fetched
  }

  const loadSnapshot = ({ device, sequence, value }: Fetched & { value: unknown }) => {
    try {
      engine!.loadSnapshot(value)
    } catch (error) {
      if (error instanceof SyncError && error.code === 'unsupported-version')
        throw new SyncClientError('unsupported')
      corrupt.add(device)
      return false
    }
    loadedSnapshots.set(device, sequence)
    return true
  }

  // Merges what other devices published. Resolves whether the merged state changed.
  const receive = async (devices: readonly ScannedDevice[], local = true) => {
    const snapshots = await fetchSnapshots(devices)
    // Nothing below awaits, so no edit lands between the local capture and the merge.
    const self = record!.device
    const incoming: Operation[] = []
    for (const device of devices) {
      if (device.device === self || corrupt.has(device.device)) continue
      for (const operation of parseOperations(device))
        if (!sees(engine!.coverage, operation)) incoming.push(operation)
    }
    if (!incoming.length && !snapshots.length) return false
    // Publish local edits first, so concurrent note edits become copies instead of being lost.
    if (local) {
      endNote()
      capture()
    }
    for (const operation of incoming)
      buffered.set(`${operation.device}:${operation.sequence}`, operation)
    let changed = drain()
    // Snapshots fill in only what the logs do not hold, so their operations stay countable.
    for (const snapshot of snapshots) {
      if ('error' in snapshot || covers(engine!.coverage, snapshot.coverage)) continue
      if (!loadSnapshot(snapshot)) continue
      changed = true
      drain()
    }
    // Another device's snapshot or logs may have covered what an unreadable one holds.
    const missing = snapshots.find(
      (snapshot) => 'error' in snapshot && !covers(engine!.coverage, snapshot.coverage),
    )
    if (missing && 'error' in missing) throw missing.error
    for (const [device, sequence] of Object.entries(engine!.coverage))
      record!.cursors[device] = sequence
    return changed
  }

  // Emits a checkpoint once this device has seen note edits that it has not acknowledged, so
  // every registered device can eventually compact them.
  const acknowledge = () => {
    const { noteEdits, noteDeletions } = engine!.snapshot(1).payload
    if ([...noteEdits, ...noteDeletions].some(({ dot }) => !sees(record!.acknowledged, dot))) {
      const operation = engine!.write([], now())
      pending.push(operation)
      checkpoints.set(operation.device, operation)
      record!.acknowledged = engine!.coverage
      captures++
    }
  }

  const compact = (registered: readonly DeviceRecord[]) => {
    const latest = registered.map(({ device }) => checkpoints.get(device))
    if (latest.some((operation) => !operation)) return
    try {
      engine!.compactNotes(
        registered.map(({ device }) => device),
        latest as Operation[],
      )
    } catch {
      // A checkpoint may depend on operations that this device has not applied yet.
    }
  }

  const publish = async (
    extra: { snapshot?: { sequence: number; value: unknown }; root?: SyncPublication['root'] } = {},
  ) => {
    const through = saved?.through ?? 0
    const operations = pending.filter(({ sequence }) => sequence <= through)
    const device = deviceRecord()
    const text = JSON.stringify(device)
    if (!operations.length && !extra.snapshot && !extra.root && text === published) return
    unwrap(await bridge.publish({ device, operations, ...extra }))
    published = text
    const last = operations.at(-1)?.sequence ?? 0
    pending = pending.filter(({ sequence }) => sequence > last)
  }

  // Backs up local edits that will not reach the shared document.
  const recover = async () => {
    endNote()
    capture()
    if (!pending.some(({ payload }) => payload.changes.length)) return
    if (!(await flush())) fail('storageWriteFailure')
    await backup()
    setStatus({ recovered: now() })
  }

  // Loads the folder's document into a new engine for this device.
  const load = async (folder: string, root: SyncRoot) => {
    suspended = true
    reset(newRecord(folder, root.syncId, root.documentId, newId()))
    const scan = await scanFolder()
    if (scan.folder.root.syncId !== root.syncId) throw new SyncClientError('unavailable')
    await receive(scan.devices, false)
    // Cloud providers may download files in any order; never adopt a partial document.
    if (
      !scan.devices.length ||
      scan.problems.length ||
      scan.devices.some(
        ({ record, problems }) => problems.length || !covers(engine!.coverage, record.coverage),
      )
    )
      fail('syncFolderIncomplete')
  }

  // Replaces the local document with the merged one. Baseline is the local state before the
  // last backup started; edits made since are backed up too before the swap.
  const replaceLocal = async (baseline: SharedState, documentId: string) => {
    suspended = true
    for (let attempt = 0; !sameShared(sharedOf(store.getState()), baseline); attempt++) {
      if (attempt === 3) fail('syncBusy')
      baseline = sharedOf(store.getState())
      if (!(await flush())) fail('storageWriteFailure')
      await backup()
    }
    const read = merged()
    applying = true
    try {
      host.applyRemote(fromRead(read, emptyShared), documentId)
    } finally {
      applying = false
      suspended = false
    }
    mirror = sharedOf(store.getState())
    showConflicts(read.conflicts)
  }

  // Replaces the local document with the folder's.
  const join = async (folder: string, root: SyncRoot, baseline: SharedState) => {
    await load(folder, root)
    await replaceLocal(baseline, root.documentId)
    await save()
    await publish()
  }

  const scanFolder = async () => {
    const scan = unwrap(await bridge.scan(record!.folder, record!.cursors))
    if (scan.folder.status === 'unsupported') throw new SyncClientError('unsupported')
    if (scan.folder.status !== 'ready') throw new SyncClientError('unavailable')
    return scan as Extract<typeof scan, { devices: unknown }>
  }

  const cycle = async () => {
    if (!record || !engine) return
    if (record.stopped) return setStatus({ state: record.stopped })
    if (blocked) {
      if (blocked === 'unsupported') {
        capture()
        await save()
      }
      return setStatus({ state: blocked })
    }
    capture()
    setStatus({ state: 'syncing' })
    let scan: Awaited<ReturnType<typeof scanFolder>>
    try {
      try {
        await publishRoot()
      } catch (error) {
        if (!folderChanged(error)) throw error
        // Another device replaced the shared document first, so this device adopts it.
        delete record.publishRoot
      }
      scan = await scanFolder()
    } catch (error) {
      // The folder error decides whether sync pauses, even if saving fails too.
      await save().catch(() => {})
      throw error
    }
    // On failure, the engine returns to the saved local record and merges again next time.
    await guarded(() => merge(scan))
  }

  const merge = async (scan: Awaited<ReturnType<typeof scanFolder>>) => {
    if (!record || !engine) return
    const root = scan.folder.root
    if (root.syncId !== record.syncId) {
      // Another device replaced the shared document.
      const baseline = sharedOf(store.getState())
      await recover()
      await join(record.folder, root, baseline)
      return
    }
    const devices = scan.devices
    const self = record.device
    const registered = registeredDevices(devices.map(({ record }) => record))
    if (devices.some((device) => device.record.removed.includes(self) && device.device !== self)) {
      await recover()
      record.stopped = 'removed'
      pending = []
      await save()
      setStatus({ state: 'removed' })
      return
    }
    snapshotInfo ??= devices.find(({ device }) => device === self)?.record.snapshot ?? null
    if (await receive(devices)) {
      settle()
      acknowledge()
    }
    compact(
      registered.some(({ device }) => device === self)
        ? registered
        : [...registered, deviceRecord()],
    )
    const own = engine.coverage[self] ?? 0
    const snapshot =
      !snapshotInfo || own - (snapshotInfo.coverage[self] ?? 0) >= snapshotInterval
        ? takeSnapshot()
        : undefined
    await save()
    await publish({ snapshot })
    const problems = [
      ...scan.problems,
      ...devices.flatMap((device) => device.problems),
      ...[...corrupt].map((device) => `${device}: invalid data`),
    ]
    setStatus({
      state: 'synced',
      lastSync: now(),
      problems,
      devices: registered.map((device) => ({
        device: device.device,
        name: device.name,
        activity: device.activity,
        current: device.device === self,
      })),
    })
  }

  // Pauses on a folder that this device cannot use until it opens the folder again.
  const guard = async (task: () => Promise<void>) => {
    try {
      await task()
    } catch (error) {
      const state = error instanceof SyncClientError ? error.state : 'unavailable'
      if (state !== 'unavailable') blocked = state
      setStatus({ state, problems: [error instanceof Error ? error.message : String(error)] })
      if (state === 'unsupported' && record) {
        // Kept across restarts, so a restore or reset made before updating stays local.
        record.paused = readable
        await save().catch(() => {})
      }
    }
  }

  const sync = () =>
    enqueue(async () => {
      clearTimeout(syncTimer)
      if (!host.writesPaused()) await guard(cycle)
    })

  // The host has paused writes. Let in-flight sync finish and retry saving any version pause
  // before a restore can mark the record and reload the window.
  const prepareTransfer = () =>
    enqueue(async () => {
      if (blocked === 'unsupported') await save()
    })

  // Opens the saved local record, which also undoes a connection that failed halfway.
  const open = async (unsupported = false) => {
    suspended = false
    reset()
    const loaded = unwrap(await bridge.load())
    name = loaded.name
    if (loaded.record === null)
      return setStatus({
        state: 'disconnected',
        folder: undefined,
        device: undefined,
        devices: [],
        conflicts: [],
      })
    const parsed = syncRecordSchema.safeParse(loaded.record)
    if (!parsed.success) return setStatus({ state: 'invalid' })
    reset(parsed.data)
    if (unsupported) record!.paused = readable
    if (same(record!.paused, readable)) blocked = 'unsupported'
    else delete record!.paused
    try {
      if (parsed.data.snapshot) engine!.loadSnapshot(parsed.data.snapshot)
      for (const value of parsed.data.checkpoints) {
        const operation = parseOperation(value)
        checkpoints.set(operation.device, operation)
      }
      pending = parsed.data.pending.map((value) => parseOperation(value))
    } catch (error) {
      reset()
      return setStatus({
        state:
          error instanceof SyncError && error.code === 'unsupported-version'
            ? 'unsupported'
            : 'invalid',
      })
    }
    saved = { through: engine!.coverage[record!.device] ?? 0, coverage: engine!.coverage }
    setStatus({ folder: record!.folder, device: record!.device })
    // A stopped device waits until the user reconnects it, even after a restore.
    if (record!.stopped) return setStatus({ state: record!.stopped })
    // Only a restore here replaces the shared document.
    if (record!.replace) return createIdentity(record!.folder, sharedIdentity())
    await attach(record!.documentId !== store.getState().documentId)
  }

  // Starts turning local edits into operations against the engine's document.
  const attach = async (replaced: boolean) => {
    if (replaced) {
      // A document that never synced here, such as one created when the saved one was missing
      // or unreadable, or a backup restored while sync was paused, goes to a backup, and the
      // shared document comes back.
      try {
        // An empty baseline backs up the whole document before the swap.
        await replaceLocal(emptyShared, record!.documentId)
        setStatus({ recovered: now() })
      } catch (error) {
        // Leaves sync inactive until the next start, so the document never reaches the folder.
        reset()
        suspended = false
        throw error
      }
      return
    }
    // Local edits saved after the last sync record become new operations.
    const read = engine!.read()
    mirror = fromRead(read, sharedOf(store.getState()))
    showConflicts(read.conflicts)
    capture()
  }

  // Runs a step that may replace the engine, reopening the saved record if it fails.
  const guarded = async (step: () => Promise<void>) => {
    try {
      await step()
    } catch (error) {
      // A reset made meanwhile must not reach a folder that this device cannot read.
      await open(error instanceof SyncClientError && error.state === 'unsupported').catch(() => {})
      throw error
    }
  }

  const start = () => enqueue(() => guard(open)).then(sync)

  // A backup restored while paused gives way to the shared document.
  const replaced = () => !!record!.replace || record!.documentId !== store.getState().documentId

  // Whether connecting to this folder resumes the paused connection, and how.
  const resumes = ({ folder, state }: SyncCandidate) =>
    record?.stopped === 'disconnected' &&
    !record.removed.includes(record.device) &&
    record.folder === folder &&
    state.status === 'ready' &&
    state.root.syncId === record.syncId &&
    (replaced() ? 'replace' : 'merge')

  // The device is still registered, so edits made while paused merge like offline ones.
  const resume = async () => {
    const replacing = replaced()
    delete record!.stopped
    delete record!.replace
    await attach(replacing)
    await save()
    setStatus({ state: 'syncing', problems: [] })
  }

  const connect = (candidate: SyncCandidate, keep: 'local' | 'folder') =>
    enqueueChange(async () => {
      if (syncActive(status)) fail('syncConnected')
      const { folder, state } = candidate
      // Another device may have set up the folder since the user chose what to keep.
      const identity = (folder: SyncCandidate['state']) =>
        folder.status === 'ready' ? folder.root.syncId : folder.status
      if (identity(unwrap(await bridge.scan(folder, {})).folder) !== identity(state))
        fail('syncFolderChanged')
      endNote()
      if (keep === 'folder' && resumes(candidate)) return guarded(resume)
      // Edits made while the backup is written are caught when joining.
      const baseline = sharedOf(store.getState())
      if (!(await flush())) fail('storageWriteFailure')
      await backup()
      if (state.status === 'unsupported') throw new SyncClientError('unsupported')
      if (state.status === 'invalid') throw new SyncClientError('invalid')
      if (record?.stopped === 'disconnected' && record.folder !== folder) await leave()
      await guarded(async () => {
        if (state.status === 'ready' && keep === 'folder') return join(folder, state.root, baseline)
        if (state.status === 'ready') await backupFolder(folder, state.root)
        try {
          await createIdentity(folder, state.status === 'ready' ? state.root.syncId : null)
        } catch (error) {
          // The user chose what to keep for a folder that has changed since.
          if (folderChanged(error)) unwrap(await bridge.save(null))
          throw error
        }
      })
      setStatus({ state: 'synced', folder, device: record!.device, lastSync: now(), problems: [] })
    }).then(sync)

  // Marks this device removed in its paused folder, so the devices there stop waiting for it.
  // Returning there later starts as a new device, like a removed one.
  const leave = async () => {
    const { removed } = record!
    record!.removed = [...new Set([...removed, record!.device])]
    try {
      await save()
    } catch (error) {
      // Until the record is saved, the device can still resume in that folder.
      record!.removed = removed
      throw error
    }
    // Another device can still remove this one if the folder is unreachable.
    await publish().catch(() => {})
  }

  // Backs up the document in the folder before this device's document replaces it.
  const backupFolder = async (folder: string, root: SyncRoot) => {
    await load(folder, root)
    const shared = fromRead(engine!.read(), emptyShared)
    const document = {
      ...shared,
      documentId: root.documentId,
      workspace: { ...newWorkspace(), ...shared.workspace },
    }
    reset()
    suspended = false
    unwrap(
      await bridge.backup({
        document: serializeDocument(document),
        'plugin-storage': serializePluginStorage(document),
      }),
    )
  }

  // Pauses sync. The device stays registered, so another device removes it if it never returns.
  const disconnect = () =>
    enqueueChange(async () => {
      if (!record || !engine || record.stopped) return
      endNote()
      capture()
      record.stopped = 'disconnected'
      try {
        await save()
      } catch (error) {
        delete record.stopped
        throw error
      }
      // Disconnecting never depends on the folder, and a folder in a format this device cannot
      // merge must not receive its operations.
      if (!blocked) await publish().catch(() => {})
      setStatus({ state: 'disconnected', devices: [], conflicts: [], problems: [] })
    })

  // Removes a copy on every device without changing the note.
  const discard = ({ target, versions }: SyncConflict) =>
    enqueueChange(async () => {
      if (!engine || !record || record.stopped || suspended) return
      endNote()
      capture()
      write([{ action: 'discard-copy', target, versions: [...versions] }])
      showConflicts(engine.read().conflicts)
    }).then(sync)

  const remove = (device: string) =>
    enqueueChange(async () => {
      if (!record || device === record.device) return
      record.removed = [...new Set([...record.removed, device])]
      await save()
    }).then(sync)

  return {
    start,
    sync,
    prepareTransfer,
    connect,
    disconnect,
    remove,
    discard,
    choose: async () => unwrap(await bridge.choose()),
    resumes,
    open: async () => unwrap(await bridge.open()),
    // Ends the current note session, e.g. when focus leaves the note or before saving.
    capture: () => {
      endNote()
      capture()
    },
    status: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: () => {
      unsubscribe()
      clearTimeout(captureTimer)
      clearTimeout(noteTimer)
      clearTimeout(syncTimer)
    },
  }
}

export type SyncClient = ReturnType<typeof createSyncClient>
