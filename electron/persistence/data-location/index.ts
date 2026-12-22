import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { DataLocationState } from '../../../shared/data-location.ts'
import { persistenceSections } from '../../../shared/persistence.ts'
import { ElectronError } from '../../errors.ts'
import { containsPath, syncDirectory, writeFileData } from '../../file-system.ts'
import { automaticBackupName } from '../../../shared/backup.ts'
import { migrateDataLocation, type RetiredFile } from './migrations.ts'

const marker = '.nesso-data-id'
const names = [
  ...persistenceSections.map((section) => `${section}.json` as const),
  'sync.json',
  marker,
] as const
const ownedName = z.union([z.enum(names), z.string().regex(automaticBackupName)])
const fileSchema = z.strictObject({ name: ownedName, hash: z.string().regex(/^[0-9a-f]{64}$/) })
const configSchema = z.strictObject({
  version: z.literal(2),
  directory: z.string(),
  identity: z.uuid(),
  transfer: z
    .strictObject({ source: z.string(), destination: z.string(), files: z.array(fileSchema) })
    .optional(),
})
type Config = z.infer<typeof configSchema>
const fail = (message: string): never => {
  throw new ElectronError([{ path: 'dataLocation', message }])
}
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const readFileData = async (file: string) => {
  try {
    if (!(await lstat(file)).isFile()) fail('storageSource')
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
  return readFile(file)
}

export async function createDataLocation(userData: string) {
  await mkdir(userData, { recursive: true })
  const defaultDirectory = await realpath(userData)
  const bootstrap = path.join(defaultDirectory, 'data-location.json')
  let config: Config
  let original: Buffer | undefined
  let retired: readonly RetiredFile[] = []
  let moving = false
  try {
    const bytes = await readFile(bootstrap)
    const migrated = migrateDataLocation(JSON.parse(bytes.toString('utf8')))
    config = configSchema.parse(migrated.config)
    if (migrated.upgraded) original = bytes
    retired = migrated.retired
  } catch (error) {
    if (!missing(error)) fail('storageConfig')
    const identity = await readFileData(path.join(defaultDirectory, marker))
    const parsed = z.uuid().safeParse(identity?.toString() ?? randomUUID())
    if (!parsed.success) return fail('storageConfig')
    config = { version: 2, directory: defaultDirectory, identity: parsed.data }
    if (!identity) {
      await writeFileData(path.join(defaultDirectory, marker), config.identity)
      await syncDirectory(defaultDirectory)
    }
  }
  const checkDirectory = async (directory: string, identity?: string) => {
    try {
      if (!path.isAbsolute(directory) || (await realpath(directory)) !== directory)
        fail('storageUnavailable')
      if (identity && (await readFileData(path.join(directory, marker)))?.toString() !== identity)
        fail('storageUnavailable')
    } catch {
      fail('storageUnavailable')
    }
  }
  await checkDirectory(config.directory, config.identity)
  const persist = async (next: Config) => {
    if (original) {
      const backup = `${bootstrap}.backup-${digest(original)}`
      await writeFileData(`${backup}.tmp`, original, false)
      await rename(`${backup}.tmp`, backup)
      await syncDirectory(defaultDirectory)
      original = undefined
    }
    await writeFileData(`${bootstrap}.tmp`, JSON.stringify(next), false)
    await rename(`${bootstrap}.tmp`, bootstrap)
    config = next
    await syncDirectory(defaultDirectory)
  }
  const cleanup = async () => {
    const transfer = config.transfer
    if (!transfer) return
    const { source, destination, files } = transfer
    const committed = config.directory === destination
    if (
      !path.isAbsolute(source) ||
      !path.isAbsolute(destination) ||
      containsPath(source, destination) ||
      containsPath(destination, source) ||
      (config.directory !== source && !committed) ||
      (committed &&
        (files.at(-1)?.name !== marker || files.at(-1)?.hash !== digest(config.identity))) ||
      new Set(files.map(({ name }) => name)).size !== files.length
    )
      fail('storageConfig')
    await checkDirectory(source)
    await checkDirectory(destination)
    const originalIdentity = committed ? await readFileData(path.join(source, marker)) : undefined
    if (originalIdentity && originalIdentity.toString() !== config.identity) fail('storageCleanup')
    await syncDirectory(defaultDirectory)
    const inactive = committed ? source : destination
    const removeCopy = async (entry: { name: string; hash: string }) => {
      const file = path.join(inactive, entry.name)
      const data = await readFileData(file)
      if (!data) return
      if (digest(data) !== entry.hash || (committed && !originalIdentity)) fail('storageCleanup')
      if (committed && !retired.some(({ name }) => name === entry.name)) {
        const active = await readFileData(path.join(destination, entry.name))
        if (!active || digest(active) !== entry.hash) fail('storageCleanup')
      }
      await unlink(file)
    }
    let conflict = false
    for (const entry of [...files.slice(0, -1), ...retired])
      await removeCopy(entry).catch(() => (conflict = true))
    if (conflict) fail('storageCleanup')
    for (const entry of files.slice(-1)) await removeCopy(entry)
    await syncDirectory(inactive)
    await persist({ version: 2, directory: config.directory, identity: config.identity })
    retired = []
  }
  if (config.transfer) {
    try {
      await cleanup()
    } catch {}
  }
  const state = (): DataLocationState => ({
    directory: config.directory,
    defaultDirectory,
    moving,
    cleanupPending: !!config.transfer,
  })
  const validate = async (directory: string) => {
    if (!path.isAbsolute(directory)) fail('storageDestination')
    let canonical: string
    try {
      canonical = await realpath(directory)
    } catch {
      return fail('storageUnavailable')
    }
    if (canonical === config.directory) return canonical
    if (containsPath(config.directory, canonical) || containsPath(canonical, config.directory))
      fail('storageNested')
    const entries = await readdir(canonical)
    if (
      canonical === defaultDirectory
        ? entries.some(
            (name) =>
              ownedName.safeParse(name).success || names.some((owned) => name === `${owned}.tmp`),
          )
        : entries.length > 0
    )
      fail('storageOccupied')
    return canonical
  }
  const move = async (directory: string) => {
    if (config.transfer) fail('storageCleanup')
    const destination = await validate(directory)
    if (destination === config.directory) return state()
    const source = config.directory
    await checkDirectory(source, config.identity)
    const data = new Map<string, Buffer>()
    const backups = (await readdir(source)).filter((name) => automaticBackupName.test(name)).sort()
    for (const name of [...names.slice(0, -1), ...backups, marker]) {
      const bytes = await readFileData(path.join(source, name))
      if (bytes) data.set(name, bytes)
    }
    const transfer = { source, destination, files: [] as z.infer<typeof fileSchema>[] }
    try {
      await persist({ ...config, transfer })
      for (const [name, bytes] of data) {
        const target = path.join(destination, name)
        const handle = await open(target, 'wx', 0o600)
        try {
          transfer.files.push({ name, hash: digest(bytes) })
          await persist({ ...config, transfer })
          await handle.writeFile(bytes)
          await handle.sync()
        } finally {
          await handle.close()
        }
      }
      await syncDirectory(destination)
      await checkDirectory(source, config.identity)
      await checkDirectory(destination, config.identity)
      for (const { name, hash } of transfer.files) {
        const original = await readFileData(path.join(source, name))
        const copied = await readFileData(path.join(destination, name))
        if (!original || !copied || digest(original) !== hash || digest(copied) !== hash)
          fail('storageVerification')
      }
      await persist({ ...config, directory: destination })
    } catch (error) {
      if (config.directory === source) {
        try {
          await cleanup()
        } catch {}
        if (error instanceof ElectronError) throw error
        const code = (error as NodeJS.ErrnoException).code
        fail(
          code === 'ENOSPC'
            ? 'storageSpace'
            : code === 'EACCES' || code === 'EPERM' || code === 'EROFS'
              ? 'storageReadonly'
              : 'storageMoveFailure',
        )
      }
    }
    try {
      await cleanup()
    } catch {}
    return state()
  }
  return {
    identity: () => config.identity,
    state,
    validate,
    move,
    cleanup,
    setMoving: (value: boolean) => {
      moving = value
    },
    directory: () => {
      try {
        const file = path.join(config.directory, marker)
        if (
          realpathSync(config.directory) !== config.directory ||
          !lstatSync(file).isFile() ||
          readFileSync(file, 'utf8') !== config.identity
        )
          fail('storageUnavailable')
      } catch {
        fail('storageUnavailable')
      }
      return config.directory
    },
  }
}

export type DataLocation = Awaited<ReturnType<typeof createDataLocation>>
