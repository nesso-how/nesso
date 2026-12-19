import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('a paused device leaves its folder for one the user chose', async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-sync-ipc-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const [data, profile, first, second] = ['data', 'profile', 'first', 'second'].map((name) =>
    path.join(root, name),
  )
  for (const directory of [data, profile, first, second]) await mkdir(directory)
  type Handler = (event: unknown, session: number, ...input: unknown[]) => Promise<unknown>
  const handlers = new Map<string, Handler>()
  let chosen = first
  Reflect.set(globalThis, '__nessoSyncElectron', {
    app: { getPath: () => profile, getVersion: () => '1.0.0' },
    ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
    BrowserWindow: { getAllWindows: () => [], fromWebContents: () => ({}) },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [chosen] }) },
    shell: {},
  })
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === 'electron'
        ? {
            url: 'data:text/javascript,export const {app,ipcMain,BrowserWindow,dialog,shell} = globalThis.__nessoSyncElectron',
            shortCircuit: true,
          }
        : next(specifier, context),
  })
  context.after(() => {
    hooks.deregister()
    Reflect.deleteProperty(globalThis, '__nessoSyncElectron')
  })
  const { connectSync } = await import('./ipc.ts')
  const sync = connectSync(
    () => true,
    () => data,
    () => false,
    () => 0,
  )
  const call = async (name: string, ...input: unknown[]) => {
    const result = (await handlers.get(name)!({}, 0, ...input)) as {
      value?: { folder: string }
      issues?: { message: string }[]
    }
    return result.issues?.[0].message ?? result.value
  }
  // Closes the folder watcher, which would keep the test running.
  context.after(() => call('sync:save', null))
  const record = (folder: string, changes: object = {}) => ({
    version: 1,
    folder,
    syncId: 'sync',
    documentId: 'urn:document',
    device: 'device',
    snapshot: null,
    snapshotSequence: 0,
    pending: [],
    checkpoints: [],
    acknowledged: {},
    cursors: {},
    removed: [],
    activity: 0,
    ...changes,
  })
  const choose = async () => ((await call('sync:choose')) as { folder: string }).folder
  const paused = await choose()
  assert.equal(await call('sync:save', record(paused)), null)
  assert.equal(await call('sync:save', record(paused, { stopped: 'disconnected' })), null)
  assert.equal(sync.folder(), paused, 'the data folder stays out of a paused sync folder')

  chosen = second
  const next = await choose()
  const left = record(paused, { stopped: 'disconnected', removed: ['device'] })
  assert.equal(await call('sync:save', left), null)
  assert.deepEqual(await call('sync:scan', next, {}), { folder: { status: 'empty' } })
  assert.equal(await call('sync:save', record(next, { syncId: 'next', device: 'next' })), null)
  assert.equal(await call('sync:save', record(paused)), 'syncFolderInvalid')

  // An identity whose root never got out still lets the device leave the one before it.
  const published = {
    device: {
      format: 'nesso-sync-device',
      version: 1,
      syncId: 'next',
      device: 'next',
      name: 'Device',
      activity: 0,
      coverage: {},
      snapshot: null,
      removed: [],
    },
    operations: [],
    root: {
      value: { format: 'nesso-sync', version: 1, syncId: 'next', documentId: 'urn:document' },
      replaces: null,
    },
  }
  assert.equal(await call('sync:publish', published), null)
  const pending = { syncId: 'lost', device: 'lost', publishRoot: { replaces: 'next' } }
  assert.equal(await call('sync:save', record(next, pending)), null)
  assert.equal(await call('sync:save', record(next, { syncId: 'other', device: 'other' })), null)
  assert.deepEqual(await readdir(path.join(next, 'devices')), [])
})
