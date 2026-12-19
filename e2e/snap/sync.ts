import { ipcMain } from 'electron'
import { MergeEngine, type Operation } from '@nesso-how/sync'
import {
  syncFormatVersion,
  syncRecordVersion,
  type ScannedDevice,
  type SyncRecord,
  type SyncScan,
} from '../../shared/sync.ts'
import type { HostState } from '../../src/store/types.ts'
import { toChanges } from '../../src/sync/translate.ts'

const empty = {
  graph: { concepts: [], relationTypes: [], relations: [] },
  workspace: { maps: [], pinnedMapIds: [], mapGroups: [] },
  pluginStorage: [],
}

// A sync folder shared with another computer, which edited a note while this one changed it
// too, so the note has a recoverable copy.
export function connectFixtureSync(
  state: HostState,
  { concept, copy, recovered }: { concept: string; copy: string; recovered?: true },
) {
  const syncId = 'urn:uuid:7f1c2b9e-4d3a-4e8b-9c6f-2a5d8e1b0c47'
  const documentId = recovered ? 'urn:uuid:0b7d4c2e-5f1a-4c9b-8e3d-6a2f1c0e9b58' : state.documentId
  const folder = '/Users/demo/Dropbox/Nesso sync'
  const hour = 3_600_000
  const now = Date.now()
  const here = new MergeEngine(syncId, 'laptop')
  const there = new MergeEngine(syncId, 'studio')
  const office = new MergeEngine(syncId, 'office')
  const { graph, workspace, pluginStorage } = state
  const { maps, pinnedMapIds, mapGroups } = workspace
  const shared = { graph, workspace: { maps, pinnedMapIds, mapGroups }, pluginStorage }
  const orderOf = (target: Parameters<MergeEngine['field']>[0]) =>
    here.field(target, 'order')?.value as string | undefined
  const initial = here.write(toChanges(empty, shared, orderOf, here.nextDot), now - 3 * hour)
  there.receive(initial)
  office.receive(initial)
  const notes = (engine: MergeEngine, text: string, time: number) =>
    engine.write(
      [{ action: 'patch', target: { kind: 'concept', id: concept }, fields: { notes: text } }],
      time,
    )
  const remote = notes(there, copy, now - 2 * hour)
  const other = notes(office, `${copy} Grind fresh.`, now - 1.5 * hour)
  const local = notes(
    here,
    graph.concepts.find(({ id }) => id === concept)?.notes ?? '',
    now - hour,
  )
  here.receive(remote)
  here.receive(other)
  let saved: SyncRecord | null = {
    version: syncRecordVersion,
    folder,
    syncId,
    documentId,
    device: here.device,
    snapshot: here.snapshot(1),
    snapshotSequence: 0,
    pending: [],
    checkpoints: [local, remote, other],
    acknowledged: here.coverage,
    cursors: {},
    removed: [],
    activity: now - hour,
  }
  const device = (
    engine: MergeEngine,
    name: string,
    activity: number,
    operations: Operation[],
  ): ScannedDevice => ({
    device: engine.device,
    record: {
      format: 'nesso-sync-device',
      version: syncFormatVersion,
      syncId,
      device: engine.device,
      name,
      activity,
      coverage: { ...engine.coverage },
      snapshot: null,
      removed: [],
    },
    operations,
    problems: [],
  })
  const scan: SyncScan = {
    folder: {
      status: 'ready',
      root: {
        format: 'nesso-sync',
        version: syncFormatVersion,
        syncId,
        documentId,
      },
    },
    devices: [
      device(here, 'MacBook Air', now - hour, [initial, local]),
      device(there, 'Studio iMac', now - 2 * hour, [remote]),
      // Host names can be long and unbroken.
      device(office, 'MacBook-Pro-di-Studio-Grafico-Centrale.local', now - 1.5 * hour, [other]),
    ],
    problems: [],
  }
  ipcMain.removeHandler('sync:load')
  ipcMain.handle('sync:load', () => ({
    value: { record: structuredClone(saved), name: 'MacBook Air' },
  }))
  ipcMain.handle('sync:save', (_event, _session, record: SyncRecord | null) => {
    saved = record
    return { value: null }
  })
  ipcMain.handle('sync:choose', () => ({ value: { folder, state: scan.folder } }))
  ipcMain.handle('sync:scan', () => ({ value: saved ? scan : { folder: { status: 'empty' } } }))
  ipcMain.handle('sync:read-snapshot', () => ({
    issues: [{ path: 'sync', message: 'syncFolderUnavailable' }],
  }))
  ipcMain.handle('sync:publish', () => ({ value: null }))
  ipcMain.handle('sync:open', () => ({ value: null }))
  ipcMain.handle('sync:backup', () => ({ value: null }))
  // Restoring a backup while synced warns that it reaches every device.
  ipcMain.handle('backup:choose', () => ({
    value: { id: 'backup', createdAt: new Date(now - 24 * hour).toISOString() },
  }))
}
