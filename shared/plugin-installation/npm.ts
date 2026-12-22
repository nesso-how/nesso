import validateName from 'validate-npm-package-name'
import { z } from 'zod'
import { NessoError } from '@nesso-how/errors'
import { parsePackageIdentity, preparePluginPackage } from '@nesso-how/plugin/package'
import { parsePluginI18n, parsePluginManifest, PluginError } from '@nesso-how/plugin/runtime'
import prerelease from 'semver/functions/prerelease.js'
import { npmIntegrity, type NpmPlugin } from '../plugins.ts'
import { archiveLimits, readPackageArchive } from './archive.ts'

export type RegistryFetch = (url: string, init: RequestInit) => Promise<Response>

const registry = 'https://registry.npmjs.org'
const limits = { compressed: 32 * 1024 * 1024, search: 512 * 1024, deadline: 60_000 }
const failure = () =>
  new NessoError([
    {
      path: 'npm',
      message:
        'Could not download or validate the package. Check the connection and package compatibility, then retry.',
    },
  ])
const deadline = (cancellation: AbortSignal) =>
  AbortSignal.any([cancellation, AbortSignal.timeout(limits.deadline)])

async function download(url: string, limit: number, signal: AbortSignal, request: RegistryFetch) {
  const target = new URL(url)
  if (target.origin !== registry || target.username || target.password || target.hash)
    throw failure()
  const response = await request(target.href, {
    signal,
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  const length = response.headers.get('content-length')
  if (
    response.status !== 200 ||
    !response.body ||
    (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
  ) {
    void response.body?.cancel().catch(() => {})
    throw failure()
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw failure()
      chunks.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  signal.throwIfAborted()
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

const decode = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const json = async (url: string, limit: number, signal: AbortSignal, request: RegistryFetch) =>
  decode(await download(url, limit, signal, request))

function parseNpmPlugin(metadata: unknown, name: string, beta: boolean): NpmPlugin {
  const { deprecated } = z.object({ deprecated: z.string().optional() }).parse(metadata)
  const received = parsePackageIdentity(metadata)
  const preview = prerelease(received.version)
  if (deprecated || received.name !== name || (preview && (!beta || preview[0] !== 'beta')))
    throw failure()
  return {
    name: received.name,
    version: received.version,
    author: received.author,
    repository: received.repository,
    nesso: parsePluginManifest(received.nesso),
    i18n: parsePluginI18n(received.i18n),
  }
}

export async function latestNpmPlugin(
  name: unknown,
  cancellation: AbortSignal,
  request: RegistryFetch = fetch,
  beta = false,
): Promise<NpmPlugin | undefined> {
  if (typeof name !== 'string' || !validateName(name).validForNewPackages) {
    throw new PluginError('invalid-input', [
      { path: 'name', message: 'Expected a valid npm package name' },
    ])
  }
  const metadata = await json(
    `${registry}/${encodeURIComponent(name)}/latest`,
    archiveLimits.metadata,
    deadline(cancellation),
    request,
  )
  try {
    return parseNpmPlugin(metadata, name, beta)
  } catch {
    return undefined
  }
}

export async function searchNpmPlugins(
  input: unknown,
  cancellation: AbortSignal,
  request: RegistryFetch = fetch,
  beta = false,
) {
  const { query, offset } = z
    .object({
      query: z.string().trim().max(128),
      offset: z.number().int().min(0).max(10_000).default(0),
    })
    .parse(input)
  const signal = deadline(cancellation)
  const params = new URLSearchParams({
    text: 'keywords:nesso-plugin',
    size: '10',
    from: String(offset),
  })
  const result = z
    .object({
      objects: z
        .array(
          z.object({
            package: z.object({
              name: z.string().max(214),
              keywords: z.array(z.string()).optional(),
            }),
          }),
        )
        .max(10),
      total: z.number().int().nonnegative(),
    })
    .parse(await json(`${registry}/-/v1/search?${params}`, limits.search, signal, request))
  const packages: NpmPlugin[] = []
  for (const { package: entry } of result.objects) {
    signal.throwIfAborted()
    if (!entry.keywords?.includes('nesso-plugin')) continue
    let plugin: NpmPlugin | undefined
    try {
      plugin = await latestNpmPlugin(entry.name, signal, request, beta)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof PluginError) continue
      throw error
    }
    if (!plugin) continue
    const names = [plugin.name, ...Object.values(plugin.i18n.metadata.name)].join(' ').toLowerCase()
    if (names.includes(query.toLowerCase())) packages.push(plugin)
  }
  const next = offset + result.objects.length
  return {
    packages,
    ...(result.objects.length && next < result.total && next <= 10_000 ? { next } : {}),
  }
}

async function sha512(bytes: Uint8Array) {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-512', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha512-${btoa(String.fromCharCode(...digest))}`
}

export async function acquireNpmPlugin(
  input: unknown,
  cancellation: AbortSignal,
  request: RegistryFetch = fetch,
) {
  const signal = deadline(cancellation)
  try {
    const { name, version } = parsePackageIdentity(input)
    const metadata = await json(
      `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
      archiveLimits.metadata,
      signal,
      request,
    )
    const identity = parsePackageIdentity(metadata)
    if (identity.name !== name || identity.version !== version) throw failure()
    const dist = z
      .object({ tarball: z.string().max(2048), integrity: npmIntegrity })
      .parse((metadata as { dist?: unknown }).dist)
    const archive = await download(dist.tarball, limits.compressed, signal, request)
    if ((await sha512(archive)) !== dist.integrity) throw failure()
    const files = await readPackageArchive(archive, signal)
    const bytes = files.get('package.json')
    if (!bytes) throw failure()
    const manifest = decode(bytes)
    const received = parsePackageIdentity(manifest)
    if (received.name !== name || received.version !== version) throw failure()
    const nesso = parsePluginManifest(received.nesso)
    const entry = files.get(nesso.entry)
    if (!entry) throw failure()
    const prepared = await preparePluginPackage({
      manifest,
      files: [{ path: nesso.entry, bytes: entry }],
    })
    signal.throwIfAborted()
    return { ...prepared, npmIntegrity: dist.integrity }
  } catch {
    throw failure()
  }
}
