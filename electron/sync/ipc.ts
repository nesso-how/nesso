import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { readFile, realpath, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import path from 'node:path'
import { NessoError } from '@nesso-how/errors'
import { persistenceSections, type PersistenceSection } from '../../shared/persistence.ts'
import { syncRecordSchema, type SyncRecord } from '../../shared/sync.ts'
import { createBackup } from '../../src/store/backup.ts'
import { ElectronError } from '../errors.ts'
import { containsPath, syncDirectory, writeFileData } from '../file-system.ts'
import type { TrustedRequest } from '../ipc.ts'
import { createFileStorage } from '../persistence/file-storage.ts'
import { createSyncFolder } from './folder.ts'

const syncRecordName = 'sync.json'
const scanInterval = 30_000
const notifyDelay = 1_000

const fail = (message: string): never => {
  throw new ElectronError([{ path: 'sync', message }])
}

async function writeRecord(directory: string, value: unknown) {
  const file = path.join(directory, syncRecordName)
  await writeFileData(`${file}.tmp`, JSON.stringify(value), false)
  await rename(`${file}.tmp`, file)
  await syncDirectory(directory)
}

async function readRecord(directory: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path.join(directory, syncRecordName), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new ElectronError([{ path: 'sync', message: 'syncRecordUnreadable' }])
  }
}

// Marks the local sync record so a restored document replaces the shared one on next start.
// An unreadable record pauses sync anyway, and must not block restoring a backup.
// Calls setting before writing a mark that an earlier restore has not set already.
export async function markSyncReplacement(directory: string, setting: () => void) {
  const record = syncRecordSchema.safeParse(await readRecord(directory).catch(() => null))
  if (!record.success || record.data.replace) return
  setting()
  await writeRecord(directory, { ...record.data, replace: true })
}

// Clears the mark of a restore that was rolled back, so the original document does not
// replace the shared one. An unreadable record must not block startup recovery.
export async function clearSyncReplacement(directory: string) {
  const record = syncRecordSchema.safeParse(await readRecord(directory).catch(() => null))
  if (!record.success || !record.data.replace) return
  const { replace: _replace, ...rest } = record.data
  await writeRecord(directory, rest)
}

export function connectSync(
  trusted: TrustedRequest,
  directory: () => string,
  locked: () => boolean,
  generation: () => number,
) {
  let folder: string | undefined
  // The saved record's folder, also while sync is stopped there.
  let recordFolder: string | undefined
  let syncId: string | undefined
  let device: string | undefined
  let candidate: string | undefined
  // This device's entry from an earlier identity in the folder, removed once the new root is out.
  let retired: { folder: string; device: string } | undefined
  let watcher: FSWatcher | undefined
  let notifying: ReturnType<typeof setTimeout> | undefined
  const notify = () => {
    clearTimeout(notifying)
    notifying = setTimeout(() => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('sync:changed')
    }, notifyDelay)
  }
  setInterval(() => {
    if (folder) notify()
  }, scanInterval).unref()
  const follow = (record: SyncRecord | null) => {
    const next = record && !record.stopped ? record.folder : undefined
    if (next !== folder || !next) {
      watcher?.close()
      watcher = undefined
      if (next) {
        try {
          // Notifications only start a scan earlier; periodic scans cover folders without them.
          watcher = watch(next, { recursive: true }, notify)
          watcher.on('error', () => {
            watcher?.close()
            watcher = undefined
          })
        } catch {
          watcher = undefined
        }
      }
    }
    folder = next
    recordFolder = record?.folder
    syncId = record?.syncId
    device = record?.device
  }
  // Removes this device's entry from an earlier identity once nothing reads it.
  const retire = async (target: string) => {
    if (retired?.folder !== target) return
    await createSyncFolder(target)
      .remove(retired.device)
      .catch(() => {})
    retired = undefined
  }
  const current = () => folder ?? fail('syncDisconnected')
  // Reads may also target a folder the user just chose, before connecting to it.
  const readable = (input: unknown) =>
    typeof input === 'string' && (input === folder || input === candidate)
      ? input
      : fail('syncFolderInvalid')
  const handle =
    (operation: (event: IpcMainInvokeEvent, ...input: unknown[]) => unknown) =>
    async (event: IpcMainInvokeEvent, session: unknown, ...input: unknown[]) => {
      try {
        if (!trusted(event) || session !== generation()) fail('Invalid sync request')
        if (locked()) throw new ElectronError([{ path: 'dataLocation', message: 'storageBusy' }])
        return { value: await operation(event, ...input) }
      } catch (error) {
        return {
          issues:
            error instanceof NessoError
              ? error.issues
              : [{ path: 'sync', message: error instanceof Error ? error.message : 'syncFailed' }],
        }
      }
    }
  const checkFolder = async (input: string) => {
    if (!path.isAbsolute(input)) fail('syncFolderInvalid')
    const canonical = await realpath(input).catch(() => fail('syncFolderUnavailable'))
    const data = await realpath(directory())
    const userData = await realpath(app.getPath('userData'))
    if (
      [data, userData].some(
        (base) => containsPath(base, canonical) || containsPath(canonical, base),
      )
    )
      fail('syncFolderNested')
    return canonical
  }

  ipcMain.handle(
    'sync:load',
    handle(async () => {
      const value = await readRecord(directory())
      const record = syncRecordSchema.safeParse(value)
      follow(record.success ? record.data : null)
      return { record: value, name: hostname().slice(0, 255) }
    }),
  )
  ipcMain.handle(
    'sync:save',
    handle(async (_event, input) => {
      if (input === null) {
        await unlink(path.join(directory(), syncRecordName)).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error
          },
        )
        follow(null)
        return null
      }
      const record = syncRecordSchema.parse(input)
      // A paused device still saves its record for the folder it leaves.
      if (record.folder !== recordFolder && record.folder !== candidate) fail('syncFolderInvalid')
      const previous =
        recordFolder === record.folder && syncId !== record.syncId ? device : undefined
      await writeRecord(directory(), record)
      if (record.folder === candidate) candidate = undefined
      follow(record)
      if (previous && previous !== record.device) {
        // Keep an earlier entry still waiting: an identity whose root never got out usually
        // left no files.
        if (retired?.folder !== record.folder) retired = { folder: record.folder, device: previous }
        // An identity that another device created already replaced the earlier one.
        if (!record.publishRoot) await retire(record.folder)
      }
      return null
    }),
  )
  ipcMain.handle(
    'sync:choose',
    handle(async (event) => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) return fail('syncFolderInvalid')
      const result = await dialog.showOpenDialog(window, {
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      const chosen = await checkFolder(result.filePaths[0])
      const state = await createSyncFolder(chosen).inspect()
      candidate = chosen
      return { folder: chosen, state }
    }),
  )
  // Opens only the connected folder, never a path from the renderer.
  ipcMain.handle(
    'sync:open',
    handle(async () => {
      if (await shell.openPath(current())) fail('syncFolderUnavailable')
      return null
    }),
  )
  ipcMain.handle(
    'sync:scan',
    handle(async (_event, input, cursors) => {
      const parsed = syncRecordSchema.shape.cursors.safeParse(cursors)
      if (!parsed.success) return fail('Invalid sync request')
      return createSyncFolder(readable(input)).scan(parsed.data)
    }),
  )
  ipcMain.handle(
    'sync:read-snapshot',
    handle(async (_event, input, owner, sequence) => {
      if (typeof owner !== 'string' || typeof sequence !== 'number') fail('Invalid sync request')
      return createSyncFolder(readable(input)).readSnapshot(owner as string, sequence as number)
    }),
  )
  ipcMain.handle(
    'sync:publish',
    handle(async (_event, publication) => {
      const value = publication as Parameters<ReturnType<typeof createSyncFolder>['publish']>[0]
      if (
        typeof value !== 'object' ||
        value === null ||
        !Array.isArray(value.operations) ||
        value.device?.device !== device ||
        value.device?.syncId !== syncId
      )
        fail('Invalid sync request')
      // A device that stops still publishes its last edits, or that it left the folder.
      const target = folder ?? recordFolder ?? fail('syncDisconnected')
      await createSyncFolder(target).publish(value)
      // Once the new root is out, no one reads this device's entry from the earlier identity.
      if (value.root) await retire(target)
      return null
    }),
  )
  ipcMain.handle(
    'sync:backup',
    handle(async (_event, input) => {
      if (typeof input !== 'object' || input === null) return fail('Invalid sync request')
      const records = input as Partial<Record<PersistenceSection, unknown>>
      const base = directory()
      const storage = createFileStorage(base)
      const text = await createBackup(
        {
          read: async (section) =>
            persistenceSections.includes(section) && section in records
              ? records[section]
              : storage.read(section),
        },
        { appVersion: app.getVersion() },
      )
      const file = path.join(base, `nesso-backup-${randomUUID()}.json`)
      await writeFileData(`${file}.tmp`, text)
      await rename(`${file}.tmp`, file)
      await syncDirectory(base)
      return null
    }),
  )
  // Also while paused, so the data folder cannot move into the folder sync resumes in.
  return { folder: () => recordFolder }
}
