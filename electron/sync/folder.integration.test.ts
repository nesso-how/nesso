import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdir, mkdtemp, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DeviceRecord, SyncRoot } from '../../shared/sync.ts'
import { createSyncFolder } from './folder.ts'

const root: SyncRoot = { format: 'nesso-sync', version: 1, syncId: 'sync-1', documentId: 'urn:doc' }
const first = { value: root, replaces: null }

const device = (id: string, fields: Partial<DeviceRecord> = {}): DeviceRecord => ({
  format: 'nesso-sync-device',
  version: 1,
  syncId: 'sync-1',
  device: id,
  name: id,
  activity: 1,
  coverage: {},
  snapshot: null,
  removed: [],
  ...fields,
})

const operations = (id: string, first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => ({ device: id, sequence: first + index }))

async function folder(context: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'nesso-sync-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  return { directory, sync: createSyncFolder(directory) }
}

const files = (directory: string, id: string) =>
  readdir(path.join(directory, 'devices', id)).then((names) => names.sort())

test('a sync folder reports whether it is empty, foreign, newer or ready', async (context) => {
  const { directory, sync } = await folder(context)
  assert.deepEqual(await sync.inspect(), { status: 'empty' })
  await writeFile(path.join(directory, '.DS_Store'), '')
  assert.deepEqual(await sync.inspect(), { status: 'empty' })
  await writeFile(path.join(directory, 'notes.txt'), '')
  assert.deepEqual(await sync.inspect(), { status: 'invalid' })
  await writeFile(path.join(directory, 'nesso-sync.json'), JSON.stringify({ ...root, version: 2 }))
  assert.deepEqual(await sync.inspect(), { status: 'unsupported' })
  assert.deepEqual(await sync.scan({}), { folder: { status: 'unsupported' } })
  await assert.rejects(sync.publish({ device: device('a'), operations: [], root: first }), {
    message: /syncFolderUnsupported/,
  })
  assert.deepEqual(await readdir(directory), ['.DS_Store', 'nesso-sync.json', 'notes.txt'])
  await writeFile(path.join(directory, 'nesso-sync.json'), '{')
  assert.deepEqual(await sync.inspect(), { status: 'invalid' })
  // An unreadable root may be another device's identity that has not fully arrived.
  await assert.rejects(sync.publish({ device: device('a'), operations: [], root: first }), {
    message: /syncFolderUnavailable/,
  })
  await unlink(path.join(directory, 'nesso-sync.json'))
  await sync.publish({ device: device('a'), operations: [], root: first })
  assert.deepEqual(await sync.inspect(), { status: 'ready', root })
  // Publishing the same identity again is a no-op; a different one must name the current one.
  await sync.publish({ device: device('a'), operations: [], root: first })
  const other = { value: { ...root, syncId: 'sync-2' }, replaces: null }
  await assert.rejects(sync.publish({ device: device('a'), operations: [], root: other }), {
    message: /syncFolderChanged/,
  })
  await sync.publish({
    device: device('a'),
    operations: [],
    root: { ...other, replaces: root.syncId },
  })
  assert.deepEqual(await sync.inspect(), { status: 'ready', root: other.value })
  // A missing root is not a newer identity when one is replaced.
  await unlink(path.join(directory, 'nesso-sync.json'))
  const third = { value: { ...root, syncId: 'sync-3' }, replaces: 'sync-2' }
  await assert.rejects(sync.publish({ device: device('a'), operations: [], root: third }), {
    message: /syncFolderUnavailable/,
  })
})

test('a scan returns operations after each cursor and skips other sync identities', async (context) => {
  const { directory, sync } = await folder(context)
  await sync.publish({ device: device('a'), operations: operations('a', 1, 2), root: first })
  await sync.publish({ device: device('a'), operations: operations('a', 3, 3) })
  await sync.publish({
    device: device('old', { syncId: 'sync-0' }),
    operations: operations('old', 1, 1),
  })
  const scan = await sync.scan({ a: 1 })
  assert.ok('devices' in scan)
  assert.deepEqual(
    scan.devices.map(({ device, operations, problems }) => ({ device, operations, problems })),
    [{ device: 'a', operations: operations('a', 2, 3), problems: [] }],
  )
  await unlink(path.join(directory, 'devices', 'a', 'log-1-2.json'))
  const gap = await sync.scan({})
  assert.ok('devices' in gap)
  assert.deepEqual(gap.devices[0].operations, [])
  assert.deepEqual(gap.devices[0].problems, ['a/log-1: missing'])
  await assert.rejects(
    sync.publish({
      device: device('a'),
      operations: [...operations('a', 4, 4), ...operations('a', 6, 6)],
    }),
  )
})

test('retention keeps operations until the snapshot and every registered device cover them', async (context) => {
  const { directory, sync } = await folder(context)
  await sync.publish({ device: device('b'), operations: [], root: first })
  const snapshot = { sequence: 1, coverage: { a: 2 } }
  await sync.publish({
    device: device('a', { coverage: { a: 2 }, snapshot }),
    operations: operations('a', 1, 2),
    snapshot: { sequence: 1, value: { snapshot: true } },
  })
  assert.deepEqual(await files(directory, 'a'), ['device.json', 'log-1-2.json', 'snapshot-1.json'])
  assert.deepEqual(await sync.readSnapshot('a', 1), { snapshot: true })

  // An unreadable record may belong to a device that still needs the operations.
  await sync.publish({ device: device('b', { coverage: { a: 2 } }), operations: [] })
  await mkdir(path.join(directory, 'devices', 'c'))
  await writeFile(path.join(directory, 'devices', 'c', 'device.json'), '{')
  await sync.publish({ device: device('a', { coverage: { a: 2 }, snapshot }), operations: [] })
  assert.ok((await files(directory, 'a')).includes('log-1-2.json'))

  // A removed device no longer holds operations back.
  await rm(path.join(directory, 'devices', 'c'), { recursive: true })
  await sync.publish({ device: device('d', { activity: Date.now() }), operations: [] })
  await sync.publish({
    device: device('a', { coverage: { a: 3 }, snapshot, removed: ['d'] }),
    operations: operations('a', 3, 3),
  })
  assert.deepEqual(await files(directory, 'a'), ['device.json', 'log-3-3.json', 'snapshot-1.json'])

  // A new device starts from the snapshot and reads the remaining operations.
  const scan = await sync.scan({})
  assert.ok('devices' in scan)
  const a = scan.devices.find(({ device }) => device === 'a')
  assert.deepEqual(a?.operations, operations('a', 3, 3))
  assert.deepEqual(a?.problems, [])

  await sync.remove('a')
  assert.deepEqual(await readdir(path.join(directory, 'devices')), ['b', 'd'])
})

test('a device that left long ago goes once registered devices and a snapshot hold its operations', async (context) => {
  const { directory, sync } = await folder(context)
  const devices = () => readdir(path.join(directory, 'devices')).then((names) => names.sort())
  await sync.publish({
    device: device('gone', { activity: 1, coverage: { gone: 2 }, removed: ['gone'] }),
    operations: operations('gone', 1, 2),
    root: first,
  })
  // A device that has applied the operations is not enough until a snapshot holds them.
  await sync.publish({ device: device('b', { coverage: { gone: 2 } }), operations: [] })
  assert.deepEqual(await devices(), ['b', 'gone'])
  const b = device('b', { coverage: { gone: 2 }, snapshot: { sequence: 1, coverage: { gone: 2 } } })
  await writeFile(path.join(directory, 'devices', 'gone', '.DS_Store'), '')
  await sync.publish({ device: b, operations: [], snapshot: { sequence: 1, value: {} } })
  assert.deepEqual(await devices(), ['b', 'gone'])
  await unlink(path.join(directory, 'devices', 'gone', '.DS_Store'))
  await sync.publish({ device: b, operations: [] })
  assert.deepEqual(await devices(), ['b'])
})

test('a retired device keeps its record while other files remain in its directory', async (context) => {
  const { directory, sync } = await folder(context)
  await sync.publish({ device: device('a'), operations: [], root: first })
  await sync.publish({
    device: device('old', { syncId: 'sync-0' }),
    operations: operations('old', 1, 1),
  })
  await writeFile(path.join(directory, 'devices', 'old', '.DS_Store'), '')
  await sync.remove('old')
  assert.deepEqual(await files(directory, 'old'), ['.DS_Store', 'device.json'])
  const scan = await sync.scan({})
  assert.ok('devices' in scan)
  assert.deepEqual(scan.problems, [])
  assert.deepEqual(
    scan.devices.map(({ device }) => device),
    ['a'],
  )
})

test('links inside the folder are never followed', async (context) => {
  const { directory, sync } = await folder(context)
  const outside = await mkdtemp(path.join(tmpdir(), 'nesso-outside-'))
  context.after(() => rm(outside, { recursive: true, force: true }))
  await writeFile(path.join(outside, 'snapshot-1.json'), '{}')
  await sync.publish({ device: device('a'), operations: [], root: first })
  await symlink(outside, path.join(directory, 'devices', 'b'))
  await assert.rejects(sync.readSnapshot('b', 1), { message: /syncFolderInvalid/ })
  await assert.rejects(sync.publish({ device: device('b'), operations: operations('b', 1, 1) }), {
    message: /syncFolderInvalid/,
  })
  await assert.rejects(sync.remove('b'), { message: /syncFolderInvalid/ })
  assert.deepEqual(await readdir(outside), ['snapshot-1.json'])
  await symlink(
    path.join(outside, 'snapshot-1.json'),
    path.join(directory, 'devices', 'a', 'snapshot-1.json'),
  )
  await assert.rejects(sync.readSnapshot('a', 1))

  // A device record behind a link is never read.
  await writeFile(path.join(outside, 'device.json'), JSON.stringify(device('b')))
  const scan = await sync.scan({})
  assert.ok('devices' in scan)
  assert.deepEqual(
    scan.devices.map(({ device }) => device),
    ['a'],
  )

  // Nothing is created through a linked devices directory.
  const other = await folder(context)
  const target = await mkdtemp(path.join(tmpdir(), 'nesso-outside-'))
  context.after(() => rm(target, { recursive: true, force: true }))
  await symlink(target, path.join(other.directory, 'devices'))
  await assert.rejects(other.sync.publish({ device: device('a'), operations: [], root: first }), {
    message: /syncFolderInvalid/,
  })
  assert.deepEqual(await readdir(target), [])
})
