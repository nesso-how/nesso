import { z } from 'zod'
import { persistenceSections } from '../../shared/persistence.ts'

const journalV1 = z.strictObject({
  version: z.literal(1),
  records: z.record(z.enum([...persistenceSections, 'conversation']), z.string().nullable()),
})

export function migrateRestoreJournal(value: unknown): unknown {
  const header = z.object({ version: z.unknown() }).parse(value)
  if (header.version !== 1) return value
  const { records } = journalV1.parse(value)
  const { conversation: _conversation, ...kept } = records
  return { version: 2, records: kept }
}
