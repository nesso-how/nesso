import { z } from 'zod'

// Formats of the shared sync folder and the device-local sync record. Operations and snapshots
// inside them keep their own versioned payloads, which the merge engine validates.

export const syncFormatVersion = 1
export const syncRecordVersion = 1

const device = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
const sequence = z.int().positive()
const progress = z.record(device, sequence)
const header = (format: string) =>
  z.object({ format: z.literal(format), version: z.int().positive() }).loose()

export const syncRootSchema = z.strictObject({
  format: z.literal('nesso-sync'),
  version: z.literal(syncFormatVersion),
  syncId: z.string().min(1),
  documentId: z.string().min(1),
})
export type SyncRoot = z.infer<typeof syncRootSchema>
export const syncRootHeader = header('nesso-sync')

export const deviceRecordSchema = z.strictObject({
  format: z.literal('nesso-sync-device'),
  version: z.literal(syncFormatVersion),
  syncId: z.string().min(1),
  device,
  name: z.string().max(255),
  activity: z.int().nonnegative(),
  coverage: progress,
  snapshot: z.strictObject({ sequence, coverage: progress }).nullable(),
  removed: z.array(device),
})
export type DeviceRecord = z.infer<typeof deviceRecordSchema>
export const deviceRecordHeader = header('nesso-sync-device')

// Devices that still count for compaction: those with a current record that no one removed.
export const registeredDevices = (records: readonly DeviceRecord[]): DeviceRecord[] => {
  const removed = new Set(records.flatMap((record) => record.removed))
  return records.filter((record) => !removed.has(record.device))
}

export const logSegmentSchema = z.strictObject({
  format: z.literal('nesso-sync-log'),
  version: z.literal(syncFormatVersion),
  operations: z.array(z.unknown()).min(1),
})
export const logSegmentHeader = header('nesso-sync-log')

export const syncRecordSchema = z.strictObject({
  version: z.literal(syncRecordVersion),
  folder: z.string().min(1),
  syncId: z.string().min(1),
  documentId: z.string().min(1),
  device,
  // Sync waits until the user reconnects: another device removed this one, or the user
  // disconnected it, which keeps it registered so edits made meanwhile merge on reconnect.
  stopped: z.enum(['removed', 'disconnected']).optional(),
  // A restored backup that must replace the shared document on the next start.
  replace: z.boolean().optional(),
  // The root of a new identity that the folder does not have yet, and the identity it replaces.
  publishRoot: z.strictObject({ replaces: z.string().min(1).nullable() }).optional(),
  // The formats this device read when it found newer ones; sync stays paused until the app
  // reads others, so its new identities never replace edits it cannot read.
  paused: z
    .strictObject({
      folder: z.int().positive(),
      operations: z.int().positive(),
      snapshots: z.int().positive(),
    })
    .optional(),
  snapshot: z.unknown(),
  snapshotSequence: z.int().nonnegative(),
  pending: z.array(z.unknown()),
  checkpoints: z.array(z.unknown()),
  acknowledged: progress,
  cursors: progress,
  removed: z.array(device),
  activity: z.int().nonnegative(),
})
export type SyncRecord = z.infer<typeof syncRecordSchema>

export type SyncFolderState =
  | { status: 'empty' }
  | { status: 'unsupported' }
  | { status: 'invalid' }
  | { status: 'ready'; root: SyncRoot }

export type ScannedDevice = {
  device: string
  record: DeviceRecord
  operations: unknown[]
  // Files that could not be read yet; they are retried on the next scan.
  problems: string[]
}

export type SyncScan =
  | { folder: Exclude<SyncFolderState, { status: 'ready' }> }
  | {
      folder: Extract<SyncFolderState, { status: 'ready' }>
      devices: ScannedDevice[]
      problems: string[]
    }

export type SyncPublication = {
  device: DeviceRecord
  operations: unknown[]
  snapshot?: { sequence: number; value: unknown }
  // Written last, so other devices find the device and its data before the new identity. It
  // fails with `syncFolderChanged` unless the folder still has the identity it replaces.
  root?: { value: SyncRoot; replaces: string | null }
}

type Result<T> = { value: T } | { issues: { path: string; message: string }[] }

export type SyncCandidate = { folder: string; state: SyncFolderState }

export type SyncBridge = {
  load: () => Promise<Result<{ record: unknown; name: string }>>
  save: (record: SyncRecord | null) => Promise<Result<null>>
  choose: () => Promise<Result<SyncCandidate | null>>
  // Opens the connected folder in the system file manager.
  open: () => Promise<Result<null>>
  scan: (folder: string, cursors: Record<string, number>) => Promise<Result<SyncScan>>
  readSnapshot: (folder: string, device: string, sequence: number) => Promise<Result<unknown>>
  publish: (publication: SyncPublication) => Promise<Result<null>>
  backup: (records: Record<string, unknown>) => Promise<Result<null>>
  subscribe: (listener: () => void) => () => void
}
