import {
  MergeEngine,
  parseOperation,
  SyncError,
  type Change,
  type Operation,
  type Progress,
} from '@nesso-how/sync'
import {
  registeredDevices,
  syncFormatVersion,
  syncRecordSchema,
  type DeviceRecord,
  type ScannedDevice,
  type SyncBridge,
  type SyncPublication,
  type SyncRecord,
  type SyncScan,
} from '../../shared/sync.ts'
import { fail, SyncClientError, unwrap } from './client-error.ts'
import { validRemoteOperation } from './validate.ts'

const snapshotInterval = 50

const sees = (progress: Progress, { device, sequence }: { device: string; sequence: number }) =>
  (progress[device] ?? 0) >= sequence
const covers = (progress: Progress, other: Progress) =>
  Object.entries(other).every(([device, sequence]) => sees(progress, { device, sequence }))

type ReadyScan = Extract<SyncScan, { devices: unknown }>
type Fetched = { device: string; sequence: number; coverage: Progress } & (
  | { value: unknown }
  | { error: unknown }
)

// One replica per local record. Lifecycle owns the identity fields; replication updates
// the saved engine state, cursors, and acknowledgements on that same record.
export function createReplication(
  record: SyncRecord,
  name: string,
  {
    bridge,
    flush,
    now,
  }: {
    bridge: Pick<SyncBridge, 'save' | 'scan' | 'readSnapshot' | 'publish'>
    flush: () => Promise<boolean>
    now: () => number
  },
) {
  const engine = new MergeEngine(record.syncId, record.device)
  let writes = 0
  let published: string | undefined
  let pending: Operation[] = []
  let snapshotInfo: DeviceRecord['snapshot'] = null
  // Only operations and coverage saved locally may be published, so a restart never reuses
  // a sequence that other devices already received.
  let saved: { through: number; coverage: Progress } | undefined
  const buffered = new Map<string, Operation>()
  const checkpoints = new Map<string, Operation>()
  const loadedSnapshots = new Map<string, number>()
  const corrupt = new Set<string>()

  const durableBatch = () => {
    const coverage = engine.coverage
    return { through: coverage[record.device] ?? 0, coverage }
  }

  const restore = () => {
    if (record.snapshot) engine.loadSnapshot(record.snapshot)
    for (const value of record.checkpoints) {
      const operation = parseOperation(value)
      checkpoints.set(operation.device, operation)
    }
    pending = record.pending.map((value) => parseOperation(value))
    saved = durableBatch()
  }

  const emit = (changes: readonly Change[]) => {
    const operation = engine.write(changes, now())
    pending.push(operation)
    checkpoints.set(operation.device, operation)
    record.acknowledged = engine.coverage
    if (changes.length) record.activity = now()
    writes++
  }

  const deviceRecord = (): DeviceRecord => ({
    format: 'nesso-sync-device',
    version: syncFormatVersion,
    syncId: record.syncId,
    device: record.device,
    name,
    activity: record.activity,
    coverage: saved?.coverage ?? {},
    snapshot: snapshotInfo,
    removed: [...record.removed],
  })

  // Saves the local record once the local records hold everything the engine has merged.
  const save = async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = writes
      if (!(await flush())) fail('storageWriteFailure')
      if (writes !== before) continue
      record.snapshot = engine.snapshot(Math.max(1, record.snapshotSequence))
      record.pending = pending
      record.checkpoints = [...checkpoints.values()]
      const batch = durableBatch()
      unwrap(await bridge.save(syncRecordSchema.parse(record)))
      saved = batch
      return
    }
    fail('syncBusy')
  }

  const takeSnapshot = () => {
    const sequence = ++record.snapshotSequence
    snapshotInfo = { sequence, coverage: engine.coverage }
    return { sequence, value: engine.snapshot(sequence) }
  }

  const parseOperations = (device: ScannedDevice): Operation[] => {
    const operations: Operation[] = []
    for (const value of device.operations) {
      let operation: Operation
      try {
        operation = parseOperation(value)
      } catch (error) {
        if (error instanceof SyncError && error.code === 'unsupported-version')
          throw new SyncClientError('unsupported')
        corrupt.add(device.device)
        break
      }
      if (
        operation.syncId !== record.syncId ||
        operation.device !== device.device ||
        !validRemoteOperation(operation)
      ) {
        corrupt.add(device.device)
        break
      }
      operations.push(operation)
    }
    return operations
  }

  // Receives buffered operations until none can be applied, keeping blocked ones for later.
  const drain = () => {
    let applied = false
    let progress = true
    while (progress) {
      progress = false
      const ordered = [...buffered.values()].sort(
        (a, b) => a.sequence - b.sequence || a.device.localeCompare(b.device),
      )
      for (const operation of ordered) {
        const result = engine.receive(operation)
        if (result === 'blocked') continue
        buffered.delete(`${operation.device}:${operation.sequence}`)
        if (result === 'applied') {
          applied = progress = true
          const latest = checkpoints.get(operation.device)
          if (!latest || latest.sequence < operation.sequence)
            checkpoints.set(operation.device, operation)
        }
      }
    }
    return applied
  }

  // Downloads the snapshots that hold more than this device has merged.
  const fetchSnapshots = async (devices: readonly ScannedDevice[]) => {
    const fetched: Fetched[] = []
    for (const { device, record: other } of devices) {
      const snapshot = other.snapshot
      if (device === record.device || corrupt.has(device) || !snapshot) continue
      if (loadedSnapshots.get(device) === snapshot.sequence) continue
      if (covers(engine.coverage, snapshot.coverage)) continue
      const { sequence, coverage } = snapshot
      try {
        const value = unwrap(await bridge.readSnapshot(record.folder, device, sequence))
        fetched.push({ device, sequence, coverage, value })
      } catch (error) {
        // Complete logs may still cover what the snapshot holds.
        fetched.push({ device, sequence, coverage, error })
      }
    }
    return fetched
  }

  const loadSnapshot = ({ device, sequence, value }: Fetched & { value: unknown }) => {
    try {
      engine.loadSnapshot(value)
    } catch (error) {
      if (error instanceof SyncError && error.code === 'unsupported-version')
        throw new SyncClientError('unsupported')
      corrupt.add(device)
      return false
    }
    loadedSnapshots.set(device, sequence)
    return true
  }

  // Merges what other devices published. Resolves whether the merged state changed.
  const receive = async (devices: readonly ScannedDevice[], beforeMerge?: () => void) => {
    const snapshots = await fetchSnapshots(devices)
    const incoming: Operation[] = []
    for (const device of devices) {
      if (device.device === record.device || corrupt.has(device.device)) continue
      for (const operation of parseOperations(device))
        if (!sees(engine.coverage, operation)) incoming.push(operation)
    }
    if (!incoming.length && !snapshots.length) return false
    // Capture local edits first, so concurrent note edits become copies instead of being lost.
    beforeMerge?.()
    for (const operation of incoming)
      buffered.set(`${operation.device}:${operation.sequence}`, operation)
    let changed = drain()
    // Snapshots fill in only what the logs do not hold, so their operations stay countable.
    for (const snapshot of snapshots) {
      if ('error' in snapshot || covers(engine.coverage, snapshot.coverage)) continue
      if (!loadSnapshot(snapshot)) continue
      changed = true
      drain()
    }
    // Another device's snapshot or logs may have covered what an unreadable one holds.
    const missing = snapshots.find(
      (snapshot) => 'error' in snapshot && !covers(engine.coverage, snapshot.coverage),
    )
    if (missing && 'error' in missing) throw missing.error
    for (const [device, sequence] of Object.entries(engine.coverage))
      record.cursors[device] = sequence
    return changed
  }

  const loadDocument = async ({ devices, problems }: ReadyScan) => {
    await receive(devices)
    // Cloud providers may download files in any order; never adopt a partial document.
    if (
      !devices.length ||
      problems.length ||
      devices.some(
        ({ record, problems }) => problems.length || !covers(engine.coverage, record.coverage),
      )
    )
      fail('syncFolderIncomplete')
  }

  // Acknowledges note edits this device has seen so every device can eventually compact them.
  const acknowledge = () => {
    const { noteEdits, noteDeletions } = engine.snapshot(1).payload
    if ([...noteEdits, ...noteDeletions].some(({ dot }) => !sees(record.acknowledged, dot)))
      emit([])
  }

  const compact = (registered: readonly DeviceRecord[]) => {
    const latest = registered.map(({ device }) => checkpoints.get(device))
    if (latest.some((operation) => !operation)) return
    try {
      engine.compactNotes(
        registered.map(({ device }) => device),
        latest as Operation[],
      )
    } catch {
      // A checkpoint may depend on operations that this device has not applied yet.
    }
  }

  const publish = async (extra: Pick<SyncPublication, 'snapshot' | 'root'> = {}) => {
    const through = saved?.through ?? 0
    const operations = pending.filter(({ sequence }) => sequence <= through)
    const device = deviceRecord()
    const text = JSON.stringify(device)
    if (!operations.length && !extra.snapshot && !extra.root && text === published) return
    unwrap(await bridge.publish({ device, operations, ...extra }))
    published = text
    const last = operations.at(-1)?.sequence ?? 0
    pending = pending.filter(({ sequence }) => sequence > last)
  }

  const replicate = async (scan: ReadyScan, beforeMerge: () => void, settle: () => void) => {
    const { devices } = scan
    const self = record.device
    const registered = registeredDevices(devices.map(({ record }) => record))
    snapshotInfo ??= devices.find(({ device }) => device === self)?.record.snapshot ?? null
    if (await receive(devices, beforeMerge)) {
      settle()
      acknowledge()
    }
    compact(
      registered.some(({ device }) => device === self)
        ? registered
        : [...registered, deviceRecord()],
    )
    const own = engine.coverage[self] ?? 0
    const snapshot =
      !snapshotInfo || own - (snapshotInfo.coverage[self] ?? 0) >= snapshotInterval
        ? takeSnapshot()
        : undefined
    await save()
    await publish({ snapshot })
    return {
      problems: [
        ...scan.problems,
        ...devices.flatMap((device) => device.problems),
        ...[...corrupt].map((device) => `${device}: invalid data`),
      ],
      devices: registered.map((device) => ({
        device: device.device,
        name: device.name,
        activity: device.activity,
        current: device.device === self,
      })),
    }
  }

  const identity: Pick<
    SyncRecord,
    | 'folder'
    | 'syncId'
    | 'documentId'
    | 'device'
    | 'paused'
    | 'publishRoot'
    | 'stopped'
    | 'replace'
    | 'removed'
  > = record
  const reader: Pick<MergeEngine, 'device' | 'read' | 'field' | 'deleted' | 'nextDot'> = engine
  return {
    record: identity,
    engine: reader,
    restore,
    scan: async () => {
      const scan = unwrap(await bridge.scan(record.folder, record.cursors))
      if (scan.folder.status === 'unsupported') throw new SyncClientError('unsupported')
      if (!('devices' in scan)) throw new SyncClientError('unavailable')
      return scan
    },
    loadDocument,
    replicate,
    write: (changes: readonly Change[]) => {
      if (changes.length) emit(changes)
    },
    hasPendingEdits: () => pending.some(({ payload }) => payload.changes.length),
    dropPending: () => {
      pending = []
    },
    save,
    publish,
    publishSnapshot: async (root: NonNullable<SyncPublication['root']>) => {
      const snapshot = takeSnapshot()
      await save()
      await publish({ snapshot, root })
    },
  }
}
