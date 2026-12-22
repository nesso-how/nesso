import { z } from 'zod'
import metadata from '../../package.json' with { type: 'json' }
import { backupSchema, backupVersion, type Backup } from '../../shared/backup.ts'
import {
  persistenceSections,
  type PersistenceSection,
  type PersistenceStorage,
} from '../../shared/persistence.ts'
import { loadPersistence } from './persistence.ts'
import { migrateBackup } from './migrations.ts'
import { fail } from './settings.ts'

async function loadBackupUpgrades(records: Backup['records']) {
  if (persistenceSections.some((section) => records[section] === undefined))
    fail('backup', 'backupInvalid')
  const loaded = await loadPersistence({
    read: async (section) => records[section] ?? undefined,
  })
  if (loaded.blocked.length || loaded.graph === undefined || !loaded.documentId)
    fail('backup', 'backupInvalid')
  return loaded.upgrades
}

export async function parseBackup(value: unknown): Promise<Backup> {
  const header = z
    .object({ format: z.literal('nesso-backup'), version: z.number() })
    .safeParse(value)
  if (header.success && header.data.version > backupVersion) fail('backup', 'backupUnsupported')
  try {
    const backup = migrateBackup(value)
    Object.assign(backup.records, await loadBackupUpgrades(backup.records))
    return backup
  } catch {
    return fail('backup', 'backupInvalid')
  }
}

// Omittable sections are confirmed replacements; they are left out only while still unreadable.
// A backup always keeps the document, which may only be unreadable because of another record.
export async function createBackup(
  storage: Pick<PersistenceStorage, 'read'>,
  {
    appVersion = metadata.version,
    omittable = [],
  }: { appVersion?: string; omittable?: readonly PersistenceSection[] } = {},
): Promise<Backup> {
  const omitted: readonly PersistenceSection[] = omittable.filter(
    (section) => section !== 'document',
  )
  const records: Record<PersistenceSection, unknown> = Object.fromEntries(
    await Promise.all(
      persistenceSections.map(async (section) => {
        try {
          return [section, (await storage.read(section)) ?? null]
        } catch (error) {
          if (omitted.includes(section)) return [section, null]
          throw error
        }
      }),
    ),
  )
  if (omitted.length) {
    const { blocked } = await loadPersistence({
      read: async (section) => records[section] ?? undefined,
    })
    for (const section of blocked) if (omitted.includes(section)) records[section] = null
  }
  const backup = backupSchema.parse({
    format: 'nesso-backup',
    version: backupVersion,
    createdAt: new Date().toISOString(),
    appVersion,
    records,
  })
  await loadBackupUpgrades(backup.records)
  return backup
}
