import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDataLocation } from './data-location/index.ts'
import { createFileStorage } from './file-storage.ts'
import { createNessoStore } from '../../src/store/create.ts'
import { connectPersistence, loadPersistence } from '../../src/store/persistence.ts'
import type { AutomaticBackupState, BackupCandidate } from '../../shared/backup.ts'
import { createAutomaticBackups } from './automatic-backups.ts'
import { clearSyncReplacement } from '../sync/record.ts'

test('native backup IPC coordinates windows, honors cancellation, validates before confirmation and fences stale saves after restore', async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-backup-ipc-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const directory = path.join(root, 'data')
  await mkdir(directory)
  const location = await createDataLocation(directory)
  const storage = createFileStorage(directory)
  const host = createNessoStore(null)
  const persistence = connectPersistence(host, storage, await loadPersistence(storage))
  await persistence.flush()
  await persistence.dispose()
  type Event = { sender: (typeof windows)[number]['webContents']; trusted: boolean }
  const handlers = new Map<string, (event: Event, ...input: unknown[]) => Promise<unknown>>()
  const bus = Object.assign(new EventEmitter(), {
    handle: (name: string, handler: (event: Event, ...input: unknown[]) => Promise<unknown>) =>
      handlers.set(name, handler),
  })
  let nextFile: string | undefined
  let opened: string | undefined
  let saved = true
  let prepare = async (_windowId: number) => saved
  let reloads = 0
  const windows = [1, 2].map((id) => ({
    webContents: Object.assign(new EventEmitter(), {
      id,
      isDestroyed: () => false,
      reload: () => {
        reloads++
      },
      send: (channel: string, value: unknown) => {
        if (channel === 'data-location:prepare')
          void prepare(id).then((ready) =>
            bus.emit('data-location:prepared', { sender: { id }, trusted: true }, value, ready),
          )
      },
    }),
  }))
  const app = Object.assign(new EventEmitter(), {
    getPath: () => directory,
    getVersion: () => '1.0.0-alpha.33',
  })
  Reflect.set(globalThis, '__nessoBackupElectron', {
    app,
    ipcMain: bus,
    BrowserWindow: {
      getAllWindows: () => windows,
      fromWebContents: (sender: Event['sender']) =>
        windows.find((window) => window.webContents === sender),
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: !nextFile, filePaths: nextFile ? [nextFile] : [] }),
      showSaveDialog: async () => ({ canceled: !nextFile, filePath: nextFile }),
    },
    shell: {
      openPath: async (directory: string) => {
        opened = directory
        return ''
      },
    },
  })
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === 'electron'
        ? {
            url: 'data:text/javascript,export const {app,ipcMain,BrowserWindow,dialog,shell} = globalThis.__nessoBackupElectron',
            shortCircuit: true,
          }
        : next(specifier, context),
  })
  context.after(() => {
    hooks.deregister()
    Reflect.deleteProperty(globalThis, '__nessoBackupElectron')
  })
  const { connectDataLocation } = await import('./data-location/ipc.ts')
  const { connectDesktopPersistence } = await import('./persistence.ts')
  const { connectSync } = await import('../sync/ipc.ts')
  const trusted = (event: unknown) => (event as Event).trusted
  const automatic = await createAutomaticBackups(directory, storage, app.getVersion(), location)
  const copies = automatic.state().directory
  const transfer = connectDataLocation(
    trusted,
    location,
    () => false,
    automatic,
    () => undefined,
  )
  connectDesktopPersistence(trusted, location, transfer.locked, transfer.generation)
  connectSync(trusted, () => location.directory(), transfer.locked, transfer.generation)
  const event: Event = { sender: windows[0].webContents, trusted: true }
  const call = (channel: string, ...input: unknown[]) =>
    handlers.get(channel)!(event, ...input) as Promise<{
      value: unknown
      issues?: { message: string }[]
    }>
  for (const channel of [
    'backup:create',
    'storage:backup',
    'backup:directory',
    'backup:default-directory',
    'backup:open-directory',
  ]) {
    const input = channel === 'storage:backup' ? [[], 0] : [0]
    const result = (await handlers.get(channel)!({ ...event, trusted: false }, ...input)) as {
      issues?: unknown
    }
    assert.ok(result.issues)
  }
  assert.equal((await call('backup:open-directory')).value, null)
  assert.equal(opened, copies)
  assert.equal((await call('storage:backup', [], 0)).value, null)
  assert.ok((await call('storage:backup', ['other'], 0)).issues)
  const pluginStorage = path.join(directory, 'plugin-storage.json')
  await writeFile(pluginStorage, 'unreadable')
  assert.ok((await call('storage:backup', [], 0)).issues)
  assert.equal((await call('storage:backup', ['plugin-storage'], 0)).value, null)
  await rm(pluginStorage)
  assert.equal((await call('backup:create')).value, false)
  nextFile = path.join(directory, 'document.json')
  assert.equal((await call('backup:create')).issues?.[0].message, 'backupDestination')
  nextFile = path.join(root, 'backup.json')
  assert.equal((await call('backup:create')).value, true)
  const backup = JSON.parse(await readFile(nextFile, 'utf8'))
  const choose = async () => (await call('backup:choose')).value as BackupCandidate
  const cancelled = await choose()
  bus.emit('backup:cancel', event)
  assert.equal((await call('backup:restore', cancelled.id)).issues?.[0].message, 'backupInvalid')
  assert.equal(reloads, 0)
  const unsaved = await choose()
  saved = false
  assert.equal((await call('backup:restore', unsaved.id)).issues?.[0].message, 'storageSaveFailure')
  assert.equal(reloads, 0)
  assert.equal(transfer.generation(), 0)
  assert.equal(location.state().moving, false)
  saved = true
  const candidate = await choose()
  const current = (await storage.read('preferences')) as {
    preferences: { panels: { explorerWidth: number } }
  }
  const panels = { ...current.preferences.panels, explorerWidth: 300 }
  await storage.write('preferences', {
    ...current,
    preferences: { ...current.preferences, panels },
  })
  const syncRecord = {
    version: 1,
    folder: path.join(root, 'shared'),
    syncId: 'sync-1',
    documentId: 'urn:document',
    device: 'device-1',
    snapshot: null,
    snapshotSequence: 0,
    pending: [],
    checkpoints: [],
    acknowledged: {},
    cursors: {},
    removed: [],
    activity: 0,
  }
  await writeFile(path.join(directory, 'sync.json'), JSON.stringify(syncRecord))
  assert.ok((await call('sync:load', 0)).value)
  const pausedRecord = { ...syncRecord, paused: { folder: 1, operations: 1, snapshots: 1 } }
  // The renderer must be able to save a pause after the transaction requests preparation.
  prepare = async (windowId) => {
    if (windowId !== event.sender.id) return true
    const result = await call('sync:save', 0, pausedRecord)
    return location.state().moving && result.value === null
  }
  assert.equal((await call('backup:restore', candidate.id)).value, null)
  prepare = async () => saved
  // The restored document replaces the shared one instead of merging into it.
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'sync.json'), 'utf8')), {
    ...pausedRecord,
    replace: true,
  })
  // A failed restore keeps the mark of the earlier one, which the shared document is still missing.
  // Without the original, the rollback only removes the record it could not write.
  const preferences = path.join(directory, 'preferences.json')
  const restored = await readFile(preferences, 'utf8')
  await rm(preferences)
  await mkdir(`${preferences}.restore-tmp`)
  const failing = await choose()
  assert.equal(
    (await call('backup:restore', failing.id)).issues?.[0].message,
    'backupRestoreFailed',
  )
  await rm(`${preferences}.restore-tmp`, { recursive: true })
  await writeFile(preferences, restored)
  assert.equal(JSON.parse(await readFile(path.join(directory, 'sync.json'), 'utf8')).replace, true)
  // Clearing the mark leaves the rest of the record as it was.
  await clearSyncReplacement(directory)
  assert.deepEqual(
    JSON.parse(await readFile(path.join(directory, 'sync.json'), 'utf8')),
    pausedRecord,
  )
  assert.equal(reloads, 2)
  assert.equal(transfer.generation(), 1)
  assert.equal(transfer.locked(), false)
  assert.ok((await call('storage:write', 'preferences', { stale: true }, 0)).issues)
  assert.ok((await call('storage:backup', [], 0)).issues)
  for (const section of Object.keys(backup.records))
    assert.deepEqual(
      (await call('storage:read', section, 1)).value,
      backup.records[section] ?? undefined,
    )
  const [safetyCopy] = await readdir(copies)
  const preserved = JSON.parse(await readFile(path.join(copies, safetyCopy), 'utf8'))
  assert.equal(preserved.records.preferences.preferences.panels.explorerWidth, 300)
  nextFile = undefined
  assert.equal((await call('backup:directory')).value, null)
  nextFile = path.join(root, 'cloud')
  await mkdir(nextFile)
  const selected = (await call('backup:directory')).value as AutomaticBackupState
  assert.notEqual(selected.directory, copies)
  const reset = (await call('backup:default-directory')).value as AutomaticBackupState
  assert.equal(reset.directory, copies)
  nextFile = path.join(root, 'backup.json')
  const interrupted = await choose()
  await writeFile(path.join(directory, '.nesso-restore.json'), 'unreadable journal')
  assert.equal(
    (await call('backup:restore', interrupted.id)).issues?.[0].message,
    'backupRecoveryRequired',
  )
  assert.equal(transfer.locked(), true)
  assert.equal(transfer.generation(), 1)
  assert.equal(location.state().moving, false)
  assert.equal(
    ((await call('data-location:state')).value as { recoveryRequired: boolean }).recoveryRequired,
    true,
  )
  assert.ok((await call('storage:write', 'preferences', { stale: true }, 1)).issues)
  assert.ok((await call('storage:backup', [], 1)).issues)
  assert.equal((await call('sync:save', 1, pausedRecord)).issues?.[0].message, 'storageBusy')
  assert.equal((await call('backup:default-directory')).issues?.[0].message, 'storageBusy')
})
