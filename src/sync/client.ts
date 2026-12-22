import type { Dot } from '@nesso-how/sync'
import type { SyncBridge, SyncCandidate } from '../../shared/sync.ts'
import type { HostStore, SharedState } from '../store/types.ts'
import { captureDelay, type NoteTarget } from './capture.ts'
import { fail, unwrap } from './client-error.ts'
import { createSyncLifecycle } from './lifecycle.ts'

export type SyncState =
  | 'disconnected'
  | 'syncing'
  | 'synced'
  | 'unavailable'
  | 'unsupported'
  | 'removed'
  | 'invalid'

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

export function createSyncClient({
  host,
  bridge,
  flush,
  backup,
  now = Date.now,
  newId = () => crypto.randomUUID(),
}: SyncOptions) {
  let queue = Promise.resolve()
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  let status: SyncStatus = { state: 'disconnected', devices: [], conflicts: [], problems: [] }
  const listeners = new Set<() => void>()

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

  const lifecycle = createSyncLifecycle(
    { host, bridge, flush, backup, now, newId },
    {
      setStatus: (next) => {
        status = { ...status, ...next }
        for (const listener of listeners) listener()
      },
      scheduleSync: () => {
        clearTimeout(syncTimer)
        syncTimer = setTimeout(() => void sync(), captureDelay)
      },
    },
  )

  const sync = () =>
    enqueue(async () => {
      clearTimeout(syncTimer)
      if (!host.writesPaused()) await lifecycle.sync()
    })

  return {
    start: () => enqueue(lifecycle.start).then(sync),
    sync,
    // Let in-flight sync finish and persist any version pause before a restore reloads the window.
    prepareTransfer: () => enqueue(lifecycle.prepareTransfer),
    connect: (candidate: SyncCandidate, keep: 'local' | 'folder') =>
      enqueueChange(() => {
        if (syncActive(status)) fail('syncConnected')
        return lifecycle.connect(candidate, keep)
      }).then(sync),
    disconnect: () => enqueueChange(lifecycle.disconnect),
    remove: (device: string) => enqueueChange(() => lifecycle.remove(device)).then(sync),
    discard: (conflict: SyncConflict) =>
      enqueueChange(() => lifecycle.discard(conflict)).then(sync),
    choose: async () => unwrap(await bridge.choose()),
    resumes: lifecycle.resumes,
    open: async () => unwrap(await bridge.open()),
    // Ends the current note session, e.g. when focus leaves the note or before saving.
    capture: lifecycle.capture,
    status: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: () => {
      lifecycle.dispose()
      clearTimeout(syncTimer)
    },
  }
}

export type SyncClient = ReturnType<typeof createSyncClient>
