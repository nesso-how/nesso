import { newIri } from '@nesso-how/schema'
import { operationVersion, snapshotVersion, SyncError } from '@nesso-how/sync'
import {
  syncFormatVersion,
  syncRecordSchema,
  syncRecordVersion,
  type SyncCandidate,
  type SyncRoot,
} from '../../shared/sync.ts'
import { newWorkspace } from '../store/operations.ts'
import { serializeDocument, serializePluginStorage } from '../store/persistence.ts'
import type { SharedState } from '../store/types.ts'
import { createLocalCapture, emptyShared, sameShared, sharedOf } from './capture.ts'
import { fail, folderChanged, SyncClientError, unwrap } from './client-error.ts'
import type { SyncConflict, SyncOptions, SyncState, SyncStatus } from './client.ts'
import { createReplication } from './replication.ts'
import { fromRead, same, toChanges } from './translate.ts'

type Replica = ReturnType<typeof createReplication>
type ReadyScan = Awaited<ReturnType<Replica['scan']>>
type Conflicts = ReturnType<Replica['engine']['read']>['conflicts']

// The formats that this app reads.
const readable = {
  folder: syncFormatVersion,
  operations: operationVersion,
  snapshots: snapshotVersion,
}

export function createSyncLifecycle(
  { host, bridge, flush, backup, now, newId }: Required<SyncOptions>,
  {
    setStatus,
    scheduleSync,
  }: { setStatus: (status: Partial<SyncStatus>) => void; scheduleSync: () => void },
) {
  const { store } = host
  let replica: Replica | undefined
  let name = ''
  // The new engine belongs to a document that has not replaced the local one yet.
  let suspended = false
  // Why sync waits for the user or an app update, while local edits keep queueing.
  let blocked: SyncState | undefined
  const local = createLocalCapture({
    store,
    isRestoring: () => host.isRestoring(),
    source: () => (suspended ? undefined : replica),
    scheduleSync,
    settle: () => {
      if (replica) settle(replica)
    },
  })

  const reset = (next?: Replica) => {
    replica = next
    local.reset()
    blocked = undefined
  }

  const newReplica = (folder: string, syncId: string, documentId: string) => {
    const next = createReplication(
      {
        version: syncRecordVersion,
        folder,
        syncId,
        documentId,
        device: newId(),
        snapshot: null,
        snapshotSequence: 0,
        pending: [],
        checkpoints: [],
        acknowledged: {},
        cursors: {},
        removed: [],
        activity: now(),
      },
      name,
      { bridge, flush, now },
    )
    reset(next)
    return next
  }

  const showConflicts = ({ engine }: Replica, conflicts: Conflicts) => {
    const edit = ({ device, ms }: { device: string; ms: number }) => ({ device, time: ms })
    setStatus({
      conflicts: conflicts.map(({ target, text, versions, stamp }) => {
        const current = engine.field(target, 'notes')?.stamp
        const copy = { target, text: text ?? '', versions, edit: edit(stamp) }
        return { ...copy, current: current && edit(current) }
      }),
    })
  }

  // The merged state, with a new concept if merging left none, since a document needs one.
  const merged = ({ engine, write }: Replica) => {
    const read = engine.read()
    if (read.graph.concepts.length) return read
    write([
      {
        action: 'create',
        target: { kind: 'concept', id: newIri() },
        fields: { label: 'Concept 1', notes: null },
      },
    ])
    return engine.read()
  }

  // Applies the engine's merged state to the store, outside local history.
  const settle = (current: Replica) => {
    // A data folder move is in progress; the next cycle merges again from the local record.
    if (host.writesPaused()) fail('storageBusy')
    local.finish()
    const read = merged(current)
    const next = fromRead(read, sharedOf(store.getState()))
    local.apply(() => {
      try {
        host.applyRemote(next)
      } catch {
        // The local record keeps the state before this merge, so a fixed app can retry it.
        throw new SyncClientError('invalid', [{ path: 'sync', message: 'syncMergeInvalid' }])
      }
    })
    showConflicts(current, read.conflicts)
  }

  // The root stays pending in the local record until published, so an unavailable folder
  // cannot undo a reset. Joining devices start from the snapshot published alongside it.
  const publishRoot = async ({ record, publishSnapshot }: Replica) => {
    if (!record.publishRoot) return
    const value: SyncRoot = {
      format: 'nesso-sync',
      version: syncFormatVersion,
      syncId: record.syncId,
      documentId: record.documentId,
    }
    await publishSnapshot({ value, replaces: record.publishRoot.replaces })
    delete record.publishRoot
  }

  // While paused, keep the new identity local until this device can read the folder again.
  const createIdentity = async (folder: string, replaces: string | null) => {
    const state = store.getState()
    const [paused, versions] = [blocked, replica?.record.paused]
    const next = newReplica(folder, newId(), state.documentId)
    blocked = paused
    next.record.paused = versions
    next.record.publishRoot = { replaces }
    const current = sharedOf(state)
    next.write(toChanges(emptyShared, current, () => undefined, next.engine.nextDot))
    local.rebase(current)
    await (paused ? next.save() : publishRoot(next))
  }

  // Backs up local edits that will not reach the shared document.
  const recover = async (current: Replica) => {
    local.finish()
    if (!current.hasPendingEdits()) return
    if (!(await flush())) fail('storageWriteFailure')
    await backup()
    setStatus({ recovered: now() })
  }

  // Loads the folder's document into a new engine for this device.
  const load = async (folder: string, root: SyncRoot) => {
    suspended = true
    const next = newReplica(folder, root.syncId, root.documentId)
    const scan = await next.scan()
    if (scan.folder.root.syncId !== root.syncId) throw new SyncClientError('unavailable')
    await next.loadDocument(scan)
    return next
  }

  // Edits made since the last backup began need another backup before the swap.
  const replaceLocal = async (current: Replica, baseline: SharedState) => {
    suspended = true
    for (let attempt = 0; !sameShared(sharedOf(store.getState()), baseline); attempt++) {
      if (attempt === 3) fail('syncBusy')
      baseline = sharedOf(store.getState())
      if (!(await flush())) fail('storageWriteFailure')
      await backup()
    }
    const read = merged(current)
    try {
      local.apply(() => host.applyRemote(fromRead(read, emptyShared), current.record.documentId))
    } finally {
      suspended = false
    }
    showConflicts(current, read.conflicts)
  }

  const join = async (folder: string, root: SyncRoot, baseline: SharedState) => {
    const next = await load(folder, root)
    await replaceLocal(next, baseline)
    await next.save()
    await next.publish()
  }

  const merge = async (current: Replica, scan: ReadyScan) => {
    const { record } = current
    const { root } = scan.folder
    if (root.syncId !== record.syncId) {
      const baseline = sharedOf(store.getState())
      await recover(current)
      await join(record.folder, root, baseline)
      return
    }
    if (
      scan.devices.some(
        (device) =>
          device.record.removed.includes(record.device) && device.device !== record.device,
      )
    ) {
      await recover(current)
      record.stopped = 'removed'
      current.dropPending()
      await current.save()
      setStatus({ state: 'removed' })
      return
    }
    const results = await current.replicate(scan, local.finish, () => settle(current))
    setStatus({ state: 'synced', lastSync: now(), ...results })
  }

  const cycle = async () => {
    const current = replica
    if (!current) return
    const { record } = current
    if (record.stopped) return setStatus({ state: record.stopped })
    if (blocked) {
      if (blocked === 'unsupported') {
        local.capture()
        await current.save()
      }
      return setStatus({ state: blocked })
    }
    local.capture()
    setStatus({ state: 'syncing' })
    let scan: ReadyScan
    try {
      try {
        await publishRoot(current)
      } catch (error) {
        if (!folderChanged(error)) throw error
        // Another device replaced the shared document first, so this device adopts it.
        delete record.publishRoot
      }
      scan = await current.scan()
    } catch (error) {
      // The folder error decides whether sync pauses, even if saving fails too.
      await current.save().catch(() => {})
      throw error
    }
    await guarded(() => merge(current, scan))
  }

  // Pauses on a folder that this device cannot use until it opens the folder again.
  const guard = async (task: () => Promise<void>) => {
    try {
      await task()
    } catch (error) {
      const state = error instanceof SyncClientError ? error.state : 'unavailable'
      if (state !== 'unavailable') blocked = state
      setStatus({ state, problems: [error instanceof Error ? error.message : String(error)] })
      if (state === 'unsupported' && replica) {
        // Kept across restarts, so a restore or reset made before updating stays local.
        replica.record.paused = readable
        await replica.save().catch(() => {})
      }
    }
  }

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
    const record = parsed.data
    const current = createReplication(record, name, { bridge, flush, now })
    reset(current)
    if (unsupported) record.paused = readable
    if (same(record.paused, readable)) blocked = 'unsupported'
    else delete record.paused
    try {
      current.restore()
    } catch (error) {
      reset()
      return setStatus({
        state:
          error instanceof SyncError && error.code === 'unsupported-version'
            ? 'unsupported'
            : 'invalid',
      })
    }
    setStatus({ folder: record.folder, device: record.device })
    // A stopped device waits until the user reconnects it, even after a restore.
    if (record.stopped) return setStatus({ state: record.stopped })
    // Only a restore here replaces the shared document.
    if (record.replace)
      return createIdentity(
        record.folder,
        record.publishRoot ? record.publishRoot.replaces : record.syncId,
      )
    await attach(current, record.documentId !== store.getState().documentId)
  }

  // Starts turning local edits into operations against the engine's document.
  const attach = async (current: Replica, replaced: boolean) => {
    if (replaced) {
      // A document that never synced here goes to a backup, and the shared document comes back.
      try {
        // An empty baseline backs up the whole document before the swap.
        await replaceLocal(current, emptyShared)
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
    const read = current.engine.read()
    local.rebase(fromRead(read, sharedOf(store.getState())))
    showConflicts(current, read.conflicts)
    local.capture()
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

  // A backup restored while paused gives way to the shared document.
  const replaced = (record: Replica['record']) =>
    !!record.replace || record.documentId !== store.getState().documentId

  const resumes = ({ folder, state }: SyncCandidate) => {
    const record = replica?.record
    return (
      record?.stopped === 'disconnected' &&
      !record.removed.includes(record.device) &&
      record.folder === folder &&
      state.status === 'ready' &&
      state.root.syncId === record.syncId &&
      (replaced(record) ? 'replace' : 'merge')
    )
  }

  // The device is still registered, so edits made while paused merge like offline ones.
  const resume = async (current: Replica) => {
    const { record } = current
    const replacing = replaced(record)
    delete record.stopped
    delete record.replace
    await attach(current, replacing)
    await current.save()
    setStatus({ state: 'syncing', problems: [] })
  }

  // Marks the device removed in its paused folder, so the devices there stop waiting for it.
  const leave = async ({ record, save, publish }: Replica) => {
    const { removed } = record
    record.removed = [...new Set([...removed, record.device])]
    try {
      await save()
    } catch (error) {
      // Until the record is saved, the device can still resume in that folder.
      record.removed = removed
      throw error
    }
    // Another device can still remove this one if the folder is unreachable.
    await publish().catch(() => {})
  }

  const backupFolder = async (folder: string, root: SyncRoot) => {
    const current = await load(folder, root)
    const shared = fromRead(current.engine.read(), emptyShared)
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

  const connect = async (candidate: SyncCandidate, keep: 'local' | 'folder') => {
    const { folder, state } = candidate
    // Another device may have set up the folder since the user chose what to keep.
    const identity = (folder: SyncCandidate['state']) =>
      folder.status === 'ready' ? folder.root.syncId : folder.status
    if (identity(unwrap(await bridge.scan(folder, {})).folder) !== identity(state))
      fail('syncFolderChanged')
    local.endNote()
    const current = replica
    if (current && keep === 'folder' && resumes(candidate)) return guarded(() => resume(current))
    // Edits made while the backup is written are caught when joining.
    const baseline = sharedOf(store.getState())
    if (!(await flush())) fail('storageWriteFailure')
    await backup()
    if (state.status === 'unsupported') throw new SyncClientError('unsupported')
    if (state.status === 'invalid') throw new SyncClientError('invalid')
    if (current?.record.stopped === 'disconnected' && current.record.folder !== folder)
      await leave(current)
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
    setStatus({
      state: 'synced',
      folder,
      device: replica!.record.device,
      lastSync: now(),
      problems: [],
    })
  }

  // Pauses sync. The device stays registered so another device can remove it if it never returns.
  const disconnect = async () => {
    const current = replica
    if (!current || current.record.stopped) return
    const { record } = current
    local.finish()
    record.stopped = 'disconnected'
    try {
      await current.save()
    } catch (error) {
      delete record.stopped
      throw error
    }
    // Disconnecting never depends on the folder, and an incompatible folder must not receive edits.
    if (!blocked) await current.publish().catch(() => {})
    setStatus({ state: 'disconnected', devices: [], conflicts: [], problems: [] })
  }

  // Removes a copy on every device without changing the note.
  const discard = async ({ target, versions }: SyncConflict) => {
    const current = replica
    if (!current || current.record.stopped || suspended) return
    local.finish()
    current.write([{ action: 'discard-copy', target, versions: [...versions] }])
    showConflicts(current, current.engine.read().conflicts)
  }

  const remove = async (device: string) => {
    const current = replica
    if (!current || device === current.record.device) return
    const { record } = current
    record.removed = [...new Set([...record.removed, device])]
    await current.save()
  }

  return {
    start: () => guard(open),
    sync: () => guard(cycle),
    prepareTransfer: async () => {
      if (blocked === 'unsupported') await replica?.save()
    },
    connect,
    disconnect,
    resumes,
    discard,
    remove,
    capture: local.finish,
    dispose: local.dispose,
  }
}
