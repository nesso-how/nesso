import { lstat, readFile, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { persistenceSections, type PersistenceSection } from '../../shared/persistence.ts'
import { ElectronError } from '../errors.ts'
import { syncDirectory, writeFileData } from '../file-system.ts'
import { migrateRestoreJournal } from './migrations.ts'

const journalVersion = 2
const journalSchema = z.strictObject({
  version: z.literal(journalVersion),
  records: z.record(z.enum(persistenceSections), z.string().nullable()),
})

export function createRecordReplacement(directory: () => string) {
  const read = async (file: string) => {
    try {
      if (!(await lstat(file)).isFile())
        throw new ElectronError([{ path: 'backup', message: 'backupRestoreFailed' }])
      return await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  const write = async (file: string, text: string | null) => {
    if (text === null) {
      await unlink(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
      return
    }
    const temporary = `${file}.restore-tmp`
    await writeFileData(temporary, text, false)
    await rename(temporary, file)
  }
  const cleanup = async (base: string) => {
    for (const name of [
      '.nesso-restore.json',
      ...persistenceSections.map((section) => `${section}.json`),
    ])
      await unlink(path.join(base, `${name}.restore-tmp`)).catch(() => {})
  }
  // Rolls back an interrupted restore; rolledBack undoes its other effects before the journal
  // goes, so a second interruption retries it.
  const recover = async (rolledBack: () => Promise<void> = async () => {}) => {
    const base = directory()
    const journal = path.join(base, '.nesso-restore.json')
    const text = await read(journal)
    if (text === null) {
      await cleanup(base)
      return
    }
    const { records } = journalSchema.parse(migrateRestoreJournal(JSON.parse(text)))
    for (const section of persistenceSections) {
      const file = path.join(base, `${section}.json`)
      await write(file, records[section])
    }
    await syncDirectory(base)
    await rolledBack()
    await cleanup(base)
    await unlink(journal)
    await syncDirectory(base)
  }
  return {
    recover,
    // Journaled runs once the journal is durable, and rolledBack undoes it before the journal
    // goes, so a failed or interrupted restore leaves neither behind.
    replace: async (
      records: Record<PersistenceSection, unknown>,
      {
        journaled = async () => {},
        rolledBack = async () => {},
      }: { journaled?: () => Promise<void>; rolledBack?: () => Promise<void> } = {},
    ) => {
      const base = directory()
      const journal = path.join(base, '.nesso-restore.json')
      try {
        await recover()
      } catch {
        throw new ElectronError([{ path: 'backup', message: 'backupRecoveryRequired' }])
      }
      const originals = Object.fromEntries(
        await Promise.all(
          persistenceSections.map(async (section) => [
            section,
            await read(path.join(base, `${section}.json`)),
          ]),
        ),
      )
      const prepared = persistenceSections.map((section) => {
        const text = records[section] === null ? null : JSON.stringify(records[section])
        if (text === undefined)
          throw new ElectronError([{ path: 'backup', message: 'backupInvalid' }])
        return { section, text }
      })
      let committed = false
      try {
        // Persist the originals before replacing anything so startup can roll back a partial restore.
        await write(journal, JSON.stringify({ version: journalVersion, records: originals }))
        await syncDirectory(base)
        await journaled()
        for (const { section, text } of prepared)
          await write(path.join(base, `${section}.json`), text)
        await syncDirectory(base)
        // After removing the journal, there is nothing to replay if the final sync fails.
        await unlink(journal)
        committed = true
        await syncDirectory(base)
        await cleanup(base)
      } catch {
        if (committed)
          throw new ElectronError([{ path: 'backup', message: 'backupRecoveryRequired' }])
        try {
          await recover(rolledBack)
        } catch {
          throw new ElectronError([{ path: 'backup', message: 'backupRecoveryRequired' }])
        }
        throw new ElectronError([{ path: 'backup', message: 'backupRestoreFailed' }])
      }
    },
  }
}
