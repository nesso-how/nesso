import { readFile, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { syncRecordSchema, type SyncRecord } from '../../shared/sync.ts'
import { ElectronError } from '../errors.ts'
import { syncDirectory, writeFileData } from '../file-system.ts'

// The device-local sync record, `sync.json` in the data folder.

const recordName = 'sync.json'

export async function readRecord(
  directory: string,
  { ignoreInvalidJson = false } = {},
): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path.join(directory, recordName), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    if (ignoreInvalidJson && error instanceof SyntaxError) return null
    throw new ElectronError([{ path: 'sync', message: 'syncRecordUnreadable' }])
  }
}

// Null removes the record.
export async function writeRecord(directory: string, record: SyncRecord | null) {
  const file = path.join(directory, recordName)
  if (!record) {
    await unlink(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    return
  }
  await writeFileData(`${file}.tmp`, JSON.stringify(record), false)
  await rename(`${file}.tmp`, file)
  await syncDirectory(directory)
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
// replace the shared one. A read failure preserves the journal so recovery can retry.
export async function clearSyncReplacement(directory: string) {
  const record = syncRecordSchema.safeParse(
    await readRecord(directory, { ignoreInvalidJson: true }),
  )
  if (!record.success || !record.data.replace) return
  const { replace: _replace, ...rest } = record.data
  await writeRecord(directory, rest)
}
