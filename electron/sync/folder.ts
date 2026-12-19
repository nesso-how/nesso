import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { z } from 'zod'
import {
  deviceRecordHeader,
  deviceRecordSchema,
  logSegmentHeader,
  logSegmentSchema,
  syncFormatVersion,
  syncRootHeader,
  syncRootSchema,
  registeredDevices,
  type DeviceRecord,
  type ScannedDevice,
  type SyncFolderState,
  type SyncPublication,
  type SyncScan,
} from '../../shared/sync.ts'
import { ElectronError } from '../errors.ts'
import { syncDirectory, writeFileData } from '../file-system.ts'

// Every name is lowercase ASCII, so names stay distinct on case-insensitive file systems.
const rootName = 'nesso-sync.json'
const devicesName = 'devices'
const deviceName = 'device.json'
const deviceId = /^[a-z0-9][a-z0-9-]{0,62}$/
const logName = /^log-([1-9]\d{0,15})-([1-9]\d{0,15})\.json$/
const snapshotName = /^snapshot-([1-9]\d{0,15})\.json$/
const fileLimit = 64 * 1024 * 1024
// How long a removed device keeps its directory.
const departedRetention = 30 * 24 * 60 * 60 * 1000
const owned = (name: string) => logName.test(name) || snapshotName.test(name)

// Devices that left this identity long ago, once every registered device has applied their
// operations and a registered snapshot holds them for devices that join later. A directory with
// other files is kept, since removing it would leave a record without its operations.
const departedDevices = (found: readonly { record: DeviceRecord; names: string[] }[]) => {
  const registered = registeredDevices(found.map(({ record }) => record))
  return found.flatMap(({ record, names }) => {
    const last = record.coverage[record.device] ?? 0
    return !registered.includes(record) &&
      Date.now() - record.activity > departedRetention &&
      names.every((name) => name === deviceName || owned(name)) &&
      registered.every((other) => (other.coverage[record.device] ?? 0) >= last) &&
      registered.some((other) => (other.snapshot?.coverage[record.device] ?? 0) >= last)
      ? [record.device]
      : []
  })
}

class Unsupported extends Error {}
class Unavailable extends Error {}

const failure = (message: string) => new ElectronError([{ path: 'sync', message }])

async function readJson(file: string): Promise<unknown> {
  let text: string
  try {
    const info = await lstat(file)
    // Links could lead outside the folder that the user chose.
    if (!info.isFile()) throw new Unavailable(`${file}: not a file`)
    if (info.size > fileLimit) throw new Unavailable(`${file}: file too large`)
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error instanceof Unavailable) throw error
    const code = (error as NodeJS.ErrnoException).code
    throw new Unavailable(
      code === 'ENOENT' ? `${file}: missing` : `${file}: ${code ?? 'unreadable'}`,
    )
  }
  try {
    return JSON.parse(text)
  } catch {
    // Providers may expose a file before it finishes downloading.
    throw new Unavailable(`${file}: incomplete`)
  }
}

function parseRecord<T extends z.ZodType>(
  file: string,
  value: unknown,
  header: z.ZodType<{ version: number }>,
  schema: T,
): z.infer<T> {
  const parsed = header.safeParse(value)
  if (parsed.success && parsed.data.version > syncFormatVersion) throw new Unsupported(file)
  const result = schema.safeParse(value)
  if (!result.success) throw new Unavailable(`${file}: invalid`)
  return result.data
}

// Lists a directory of the folder, refusing links that could lead outside it.
async function list(directory: string): Promise<string[]> {
  try {
    if (!(await lstat(directory)).isDirectory()) throw failure('syncFolderInvalid')
    return await readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

async function writeAtomic(file: string, value: unknown) {
  const temporary = path.join(path.dirname(file), `.${randomUUID()}.tmp`)
  await writeFileData(temporary, JSON.stringify(value))
  await rename(temporary, file)
}

const segments = (names: readonly string[]) =>
  names
    .flatMap((name) => {
      const match = logName.exec(name)
      return match ? [{ name, first: Number(match[1]), last: Number(match[2]) }] : []
    })
    .filter(({ first, last }) => first <= last)
    .sort((a, b) => a.first - b.first)

const snapshots = (names: readonly string[]) =>
  names
    .flatMap((name) => {
      const match = snapshotName.exec(name)
      return match ? [{ name, sequence: Number(match[1]) }] : []
    })
    .sort((a, b) => a.sequence - b.sequence)

export function createSyncFolder(root: string) {
  const devices = path.join(root, devicesName)
  // Links could lead outside the folder that the user chose.
  const directories = async (...paths: string[]) => {
    for (const directory of paths)
      if (!(await lstat(directory)).isDirectory()) throw failure('syncFolderInvalid')
  }
  const deviceDirectory = (device: string) => {
    if (!deviceId.test(device)) throw failure('Invalid device')
    return path.join(devices, device)
  }

  const inspect = async (): Promise<SyncFolderState> => {
    let value: unknown
    try {
      value = await readJson(path.join(root, rootName))
    } catch (error) {
      if (error instanceof Unavailable && error.message.endsWith(': missing')) {
        const entries = await list(root).catch(() => {
          throw failure('syncFolderUnavailable')
        })
        return entries.some((name) => !name.startsWith('.'))
          ? { status: 'invalid' }
          : { status: 'empty' }
      }
      return { status: 'invalid' }
    }
    try {
      return {
        status: 'ready',
        root: parseRecord(rootName, value, syncRootHeader, syncRootSchema),
      }
    } catch (error) {
      return { status: error instanceof Unsupported ? 'unsupported' : 'invalid' }
    }
  }

  // Resolves whether the folder already has the identity, and fails unless it has the one that
  // the identity replaces. A root that is missing or unreadable may still be downloading.
  const expectIdentity = async ({ value, replaces }: NonNullable<SyncPublication['root']>) => {
    const state = await inspect()
    if (state.status === 'unsupported') throw failure('syncFolderUnsupported')
    const current =
      state.status === 'ready'
        ? state.root.syncId
        : replaces === null && !(await list(root)).includes(rootName)
          ? null
          : undefined
    if (current === value.syncId) return true
    if (current === undefined) throw failure('syncFolderUnavailable')
    if (current !== replaces) throw failure('syncFolderChanged')
    return false
  }

  const records = async (syncId: string) => {
    const found: { record: DeviceRecord; names: string[] }[] = []
    const problems: string[] = []
    for (const device of await list(devices)) {
      if (!deviceId.test(device)) continue
      const directory = path.join(devices, device)
      try {
        await directories(directory)
        const record = parseRecord(
          device,
          await readJson(path.join(directory, deviceName)),
          deviceRecordHeader,
          deviceRecordSchema,
        )
        // Devices of a previous sync identity stay until their owners clean them up.
        if (record.syncId !== syncId) continue
        if (record.device !== device) throw new Unavailable(`${device}: invalid`)
        found.push({ record, names: await list(directory) })
      } catch (error) {
        if (error instanceof Unsupported) throw error
        problems.push(error instanceof Error ? error.message : device)
      }
    }
    return { found, problems }
  }

  const scan = async (cursors: Readonly<Record<string, number>>): Promise<SyncScan> => {
    const folder = await inspect()
    if (folder.status !== 'ready') return { folder }
    try {
      const { found, problems } = await records(folder.root.syncId)
      const scanned: ScannedDevice[] = []
      for (const { record, names } of found) {
        const device: ScannedDevice = {
          device: record.device,
          record,
          operations: [],
          problems: [],
        }
        let next = (cursors[record.device] ?? 0) + 1
        for (const segment of segments(names)) {
          if (segment.last < next) continue
          if (segment.first > next) {
            // Retention deletes segments that the device's snapshot covers.
            const covered = record.snapshot?.coverage[record.device] ?? 0
            // Otherwise a segment is missing, and later operations wait for it.
            if (covered < segment.first - 1) {
              device.problems.push(`${record.device}/log-${next}: missing`)
              break
            }
            next = segment.first
          }
          try {
            const { operations } = parseRecord(
              segment.name,
              await readJson(path.join(devices, record.device, segment.name)),
              logSegmentHeader,
              logSegmentSchema,
            )
            if (operations.length !== segment.last - segment.first + 1)
              throw new Unavailable(`${record.device}/${segment.name}: invalid`)
            device.operations.push(...operations.slice(next - segment.first))
            next = segment.last + 1
          } catch (error) {
            if (error instanceof Unsupported) throw error
            device.problems.push(error instanceof Error ? error.message : segment.name)
            break
          }
        }
        scanned.push(device)
      }
      return { folder, devices: scanned, problems }
    } catch (error) {
      if (error instanceof Unsupported) return { folder: { status: 'unsupported' } }
      throw error
    }
  }

  const readSnapshot = async (device: string, sequence: number) => {
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw failure('Invalid snapshot')
    try {
      const directory = deviceDirectory(device)
      await directories(devices, directory)
      return await readJson(path.join(directory, `snapshot-${sequence}.json`))
    } catch (error) {
      if (error instanceof Unavailable) throw failure(error.message)
      throw error
    }
  }

  // Deletes the files that no device needs anymore after this device published.
  const prune = async (record: DeviceRecord, directory: string) => {
    const names = await list(directory)
    const latest = record.snapshot?.sequence ?? 0
    for (const { name, sequence } of snapshots(names))
      if (sequence < latest) await unlink(path.join(directory, name)).catch(() => {})
    // Keep each operation until this device's snapshot covers it and every registered device
    // has applied it, so a new device can start from the snapshot and the remaining logs.
    // An unreadable device record may belong to a device that still needs these operations.
    const { found, problems } = await records(record.syncId)
    const own = problems.length ? 0 : (record.snapshot?.coverage[record.device] ?? 0)
    const retained = registeredDevices(found.map((entry) => entry.record))
      .filter((other) => other.device !== record.device)
      .reduce((limit, other) => Math.min(limit, other.coverage[record.device] ?? 0), own)
    for (const segment of segments(names))
      if (segment.last <= retained) await unlink(path.join(directory, segment.name)).catch(() => {})
    if (!problems.length) for (const device of departedDevices(found)) await remove(device)
  }

  const publish = async ({
    device: record,
    operations,
    snapshot,
    root: published,
  }: SyncPublication) => {
    const directory = deviceDirectory(record.device)
    if (snapshot && (!Number.isSafeInteger(snapshot.sequence) || snapshot.sequence < 1))
      throw failure('Invalid snapshot')
    const identity = published && {
      value: syncRootSchema.parse(published.value),
      replaces: z.string().min(1).nullable().parse(published.replaces),
    }
    // Nothing is written to a folder that the identity cannot go to.
    if (identity) await expectIdentity(identity)
    // One level at a time, so a link in place of a directory is refused before writing.
    for (const parent of [devices, directory]) {
      await mkdir(parent).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
      await directories(parent)
    }
    if (operations.length) {
      const sequences = operations.map((operation) => {
        const { device, sequence } = (operation ?? {}) as { device?: unknown; sequence?: unknown }
        if (device !== record.device || !Number.isSafeInteger(sequence))
          throw failure('Invalid operation')
        return sequence as number
      })
      if (sequences.some((sequence, index) => sequence !== sequences[0] + index))
        throw failure('Operations must be contiguous')
      await writeAtomic(path.join(directory, `log-${sequences[0]}-${sequences.at(-1)}.json`), {
        format: 'nesso-sync-log',
        version: syncFormatVersion,
        operations,
      })
    }
    if (snapshot)
      await writeAtomic(path.join(directory, `snapshot-${snapshot.sequence}.json`), snapshot.value)
    await writeAtomic(path.join(directory, deviceName), deviceRecordSchema.parse(record))
    await syncDirectory(directory)
    await prune(record, directory)
    // Never overwrite an identity that another device created after this one was chosen.
    if (identity && !(await expectIdentity(identity))) {
      await writeAtomic(path.join(root, rootName), identity.value)
      await syncDirectory(root)
    }
  }

  // Removes this device's files from an earlier sync identity.
  const remove = async (device: string) => {
    const directory = deviceDirectory(device)
    await directories(devices, directory)
    const names = await list(directory)
    for (const name of names.filter(owned)) await unlink(path.join(directory, name)).catch(() => {})
    // A directory without a device record counts as unreadable and stops retention, so keep
    // the record, which names the earlier identity, while other files remain.
    if (names.some((name) => name !== deviceName && !owned(name))) return
    await unlink(path.join(directory, deviceName)).catch(() => {})
    await rmdir(directory).catch(() => {})
  }

  return { inspect, scan, readSnapshot, publish, remove }
}
