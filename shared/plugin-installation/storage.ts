import { z } from 'zod'
import { NessoError } from '@nesso-how/errors'
import {
  packageLimits,
  parsePackageIdentity,
  verifyPluginPackage,
  type PreparedPlugin,
} from '@nesso-how/plugin/package'
import { isPluginApiVersion, parsePluginI18n, supportsPluginApi } from '@nesso-how/plugin/runtime'
import { npmIntegrity, type IncompatiblePlugin, type InstalledPlugin } from '../plugins.ts'
import { migrateInstalledPlugin } from './migrations.ts'

/** Device-local storage of installed package records, one text record per key. */
export type PluginRecords = {
  readonly keys: () => Promise<readonly string[]>
  /** May stop after `limit + 1` bytes; rejects anything other than a plain record. */
  readonly read: (key: string, limit: number) => Promise<Uint8Array>
  readonly write: (key: string, text: string, current: () => boolean) => Promise<boolean>
  readonly backup: (key: string, original: Uint8Array) => Promise<void>
  readonly remove: (key: string) => Promise<void>
  /** Serializes changes with reads and changes of other app instances sharing the records. */
  readonly lock?: <T>(mode: 'shared' | 'exclusive', run: () => Promise<T>) => Promise<T>
}
type Candidate = PreparedPlugin & Pick<InstalledPlugin, 'npmIntegrity'>

const installedRecord = z.strictObject({
  version: z.literal(1),
  package: z.strictObject({
    name: z.unknown(),
    version: z.unknown(),
    author: z.unknown().optional(),
    repository: z.unknown().optional(),
    nesso: z.unknown(),
    i18n: z.unknown(),
    code: z.unknown(),
    contentId: z.unknown(),
  }),
  enabled: z.boolean(),
  npmIntegrity: npmIntegrity.optional(),
})
const sha256 = async (value: string | Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        (typeof value === 'string' ? new TextEncoder().encode(value) : value) as BufferSource,
      ),
    ),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('')
const recordKey = async (name: string) => `${await sha256(name)}.json`
const encode = ({ enabled, npmIntegrity, ...prepared }: InstalledPlugin) =>
  JSON.stringify({ version: 1, package: prepared, enabled, npmIntegrity })
const bundled = new Set([
  '@nesso-how/kernel-theme',
  '@nesso-how/paper-theme',
  '@nesso-how/mist-theme',
  '@nesso-how/base-vocab',
  '@nesso-how/import',
  '@nesso-how/export',
  '@nesso-how/review',
  '@nesso-how/notes',
])
const incompatibleRecord = z.object({
  nesso: z.object({
    apiVersion: z.union([
      z
        .number()
        .int()
        .transform((value) => String(value)),
      z
        .string()
        .refine(isPluginApiVersion)
        .refine((value) => !supportsPluginApi(value)),
    ]),
    kind: z
      .enum(['actions', 'extension', 'theme', 'vocab'])
      .transform((kind) => (kind === 'actions' ? 'extension' : kind)),
  }),
  contentId: z.string().regex(/^[a-f0-9]{64}$/),
  enabled: z.boolean(),
  npmIntegrity: npmIntegrity.optional(),
})

function parseIncompatible(record: unknown): IncompatiblePlugin | undefined {
  const parsed = incompatibleRecord.safeParse(record)
  if (!parsed.success) return undefined
  const { nesso, contentId, enabled, npmIntegrity } = parsed.data
  let identity: ReturnType<typeof parsePackageIdentity>
  try {
    identity = parsePackageIdentity(record)
  } catch {
    return undefined
  }
  const { name, version, author, repository } = identity
  let i18n: IncompatiblePlugin['i18n']
  try {
    i18n = parsePluginI18n(identity.i18n)
  } catch {
    i18n = { metadata: { name: { en: name }, description: { en: '' }, documentation: { en: '' } } }
  }
  return {
    name,
    version,
    author,
    repository,
    i18n,
    contentId,
    enabled,
    kind: nesso.kind,
    apiVersion: nesso.apiVersion,
    ...(npmIntegrity ? { npmIntegrity } : {}),
  }
}

export function createRecordStorage(records: PluginRecords) {
  let queue = Promise.resolve()
  const fail = (message: string): never => {
    throw new NessoError([{ path: 'plugins', message }])
  }
  const origin = (value: unknown) => {
    if (value === undefined) return {}
    const parsed = npmIntegrity.safeParse(value)
    if (!parsed.success) return fail('Invalid npm provenance')
    return { npmIntegrity: parsed.data }
  }
  const scan = async (strict = true) => {
    const keys = (await records.keys()).filter((key) => key.endsWith('.json'))
    if (keys.length > packageLimits.installed) fail('Installed package budget exceeded')
    const installed: InstalledPlugin[] = []
    const incompatible: IncompatiblePlugin[] = []
    const issues: { path: string; message: string; name?: string }[] = []
    const sizes = new Map<string, number>()
    const originals = new Map<string, Uint8Array>()
    let total = 0
    for (const key of keys) {
      let name: string | undefined
      try {
        if (!/^[a-f0-9]{64}\.json$/.test(key)) fail('Invalid installed package record')
        const bytes = await records.read(key, packageLimits.record)
        const size = bytes.byteLength
        total += size
        if (size > packageLimits.record || total > packageLimits.total)
          fail('Installed package budget exceeded')
        const migrated = migrateInstalledPlugin(
          JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        )
        const hint = (migrated.record as { package?: { name?: unknown } }).package?.name
        if (typeof hint === 'string' && hint.length <= 214 && (await recordKey(hint)) === key)
          name = hint
        const parsed = installedRecord.safeParse(migrated.record)
        const record = parsed.success ? parsed.data : fail('Invalid installed package record')
        const unsupported = name
          ? parseIncompatible({
              ...record.package,
              enabled: record.enabled,
              npmIntegrity: record.npmIntegrity,
            })
          : undefined
        if (unsupported) {
          incompatible.push(unsupported)
          sizes.set(unsupported.name, size)
          continue
        }
        const prepared = await verifyPluginPackage(record.package as PreparedPlugin)
        if (
          key !== (await recordKey(prepared.name)) ||
          installed.some(({ name }) => name === prepared.name)
        )
          fail('Invalid installed package record')
        installed.push({
          ...prepared,
          ...origin(record.npmIntegrity),
          enabled: record.enabled,
        })
        sizes.set(prepared.name, size)
        if (migrated.upgraded) originals.set(prepared.name, bytes)
      } catch (error) {
        if (strict || total > packageLimits.total) throw error
        issues.push({
          path: key,
          message: 'Could not read installed package record',
          ...(name ? { name } : {}),
        })
      }
    }
    return { installed, incompatible, total, sizes, originals, issues }
  }
  const locked = <T>(mode: 'shared' | 'exclusive', run: () => Promise<T>) =>
    records.lock ? records.lock(mode, run) : run()
  const change = <T>(run: () => Promise<T>) => {
    const result = queue.then(() => locked('exclusive', run))
    queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  const check = async (prepared: Candidate, replacing?: string) => {
    if (bundled.has(prepared.name)) fail('Bundled package identities are reserved')
    let scanned: Awaited<ReturnType<typeof scan>>
    try {
      scanned = await scan()
    } catch (error) {
      const relaxed = await scan(false)
      const stale = await recordKey(prepared.name)
      if (!relaxed.issues.length) throw error
      const blocking = relaxed.issues.filter(({ path }) => path !== stale)
      if (blocking.length)
        fail(
          `Unreadable installed package records block changes: ${blocking
            .map(({ name, path }) => name ?? path)
            .join(', ')}. Reinstall them from npm or remove their records, then retry.`,
        )
      scanned = relaxed
    }
    const { installed, incompatible, total, sizes } = scanned
    const previous =
      installed.find(({ name }) => name === prepared.name) ??
      incompatible.find(({ name }) => name === prepared.name)
    if (
      replacing === undefined
        ? previous
        : !previous || previous.contentId !== replacing || previous.contentId === prepared.contentId
    )
      fail('Package identity changed or is already installed')
    if (previous && !previous.npmIntegrity !== !prepared.npmIntegrity)
      fail('Package provenance changed')
    const record: InstalledPlugin = {
      ...prepared,
      ...origin(prepared.npmIntegrity),
      enabled: previous?.enabled ?? true,
    }
    const text = encode(record)
    const size = new TextEncoder().encode(text).byteLength
    const previousSize = sizes.get(prepared.name) ?? 0
    if (
      (!previous && installed.length + incompatible.length >= packageLimits.installed) ||
      size > packageLimits.record ||
      total - previousSize + size > packageLimits.total
    )
      fail('Installed package budget exceeded')
    return { record, text }
  }
  const find = async (contentId: string) => {
    const { installed, total, sizes, originals } = await scan()
    const record = installed.find((entry) => entry.contentId === contentId)
    if (!record) return fail('Installed package identity changed')
    return {
      record,
      remaining: total - (sizes.get(record.name) ?? 0),
      original: originals.get(record.name),
    }
  }
  const save = async (record: InstalledPlugin, text: string, current: () => boolean) => {
    if (!current() || !(await records.write(await recordKey(record.name), text, current)))
      fail('Installation cancelled')
    return record
  }
  return {
    list: async () => {
      await queue
      const { installed, incompatible, issues } = await locked('shared', () => scan(false))
      return { packages: installed, incompatible, issues }
    },
    check: async (prepared: Candidate, replacing?: string) => {
      await queue
      return (await locked('shared', () => check(prepared, replacing))).record
    },
    /** Rejects `input.enabled` that no longer matches the stored state, such as after another tab changed it. */
    install: (
      input: Candidate & { enabled?: boolean },
      current: () => boolean,
      replacing?: string,
    ) =>
      change(async () => {
        const prepared = await verifyPluginPackage(input)
        const { record, text } = await check(
          { ...prepared, ...origin(input.npmIntegrity) },
          replacing,
        )
        if (input.enabled !== undefined && input.enabled !== record.enabled)
          fail('Installed package state changed')
        return save(record, text, current)
      }),
    setEnabled: (contentId: string, enabled: boolean) =>
      change(async () => {
        const previous = await find(contentId)
        const record = { ...previous.record, enabled }
        const text = encode(record)
        const size = new TextEncoder().encode(text).byteLength
        if (size > packageLimits.record || previous.remaining + size > packageLimits.total)
          fail('Installed package budget exceeded')
        if (previous.original)
          await records.backup(
            `${await recordKey(record.name)}.backup-${await sha256(previous.original)}`,
            previous.original,
          )
        return save(record, text, () => true)
      }),
    remove: (contentId: string) =>
      change(async () => {
        const { installed, incompatible } = await scan()
        const record = [...installed, ...incompatible].find(
          (entry) => entry.contentId === contentId,
        )
        if (!record) return fail('Installed package identity changed')
        await records.remove(await recordKey(record.name))
      }),
  }
}

export type PluginStorage = ReturnType<typeof createRecordStorage>
