import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { createGzip, gunzipSync, gzipSync } from 'node:zlib'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Header, Pax, type HeaderData } from 'tar'
import { acquireNpmPlugin, latestNpmPlugin, searchNpmPlugins, type RegistryFetch } from './npm.ts'
import { archiveLimits } from './archive.ts'
import { preparePluginPackage } from '@nesso-how/plugin/package'
import { pluginApiVersion } from '@nesso-how/plugin/runtime'
import themeFixture from '../../packages/plugin/test/theme.json' with { type: 'json' }

const manifest = {
  name: '@nesso/test',
  version: '1.0.0-alpha.1+build.1',
  author: { name: 'Test Author', email: 'private@example.test' },
  repository: { type: 'git', url: 'git+https://github.com/example/plugin.git' },
  scripts: { install: 'never run' },
  dependencies: { anything: '*' },
  nesso: {
    apiVersion: pluginApiVersion,
    kind: 'extension',
    entry: 'dist/index.js',
    writes: [],
    capabilities: [],
    commands: [{ id: 'run', label: { en: 'Run' } }],
  },
  i18n: {
    metadata: { name: { en: 'Test' }, description: { en: 'Test' }, documentation: { en: 'Test' } },
  },
}
const code = 'throw new Error("Never run in the host")'
const spec = { name: manifest.name, version: manifest.version }
const url = 'https://registry.npmjs.org/test/-/test.tgz'
type Entry = HeaderData & {
  data?: string | Buffer
  pax?: { path?: string; size?: number; global?: boolean; overlong?: true }
}
// `overlong` declares one more byte than the record holds, which the reader must not clamp.
const paxBlock = (header: Pax, { overlong }: NonNullable<Entry['pax']>) => {
  const block = header.encode()
  const digits = /^\d+/.exec(block.toString('latin1', 512))![0]
  if (overlong) block.write(String(Number(digits) + 1).padStart(digits.length, '0'), 512, 'latin1')
  return block
}
const archive = (entries: Entry[]) =>
  gzipSync(
    Buffer.concat([
      ...entries.flatMap(({ data = '', pax, ...fields }) => {
        const bytes = Buffer.from(data)
        const header = new Header({ type: 'File', size: bytes.length, ...fields })
        header.encode()
        return [
          ...(pax ? [paxBlock(new Pax({ path: pax.path, size: pax.size }, pax.global), pax)] : []),
          header.block!,
          bytes,
          Buffer.alloc((512 - (bytes.length % 512)) % 512),
        ]
      }),
      Buffer.alloc(1024),
    ]),
  )
const entries: Entry[] = [
  { path: 'package/dist/index.js', data: code },
  { path: 'package/package.json', data: JSON.stringify(manifest) },
  { path: 'package/README.md', data: 'Not installed or executed' },
]
const metadata = (bytes: Buffer) => ({
  ...manifest,
  dist: {
    tarball: url,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  },
})

const registry =
  (handler: (url: URL, init: RequestInit) => Response | Promise<Response>): RegistryFetch =>
  async (url, init) => {
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.cache, 'no-store')
    init.signal?.throwIfAborted()
    return handler(new URL(url), init)
  }
const respond = (body: string | Uint8Array, init?: ResponseInit) =>
  new Response(body as BodyInit, init)

test('latest metadata admits all supported kinds and rejects deprecated versions, prereleases, mismatched identities and APIs', async () => {
  let document: Record<string, unknown> = { ...manifest, version: '1.2.0' }
  let requests = 0
  const request = registry(() => {
    requests++
    return respond(JSON.stringify(document))
  })
  for (const name of [null, 42, '', 'has spaces', 'a'.repeat(215), 'https://example.com/plugin']) {
    await assert.rejects(latestNpmPlugin(name, new AbortController().signal, request), {
      code: 'invalid-input',
    })
  }
  assert.equal(requests, 0)
  for (const kind of ['extension', 'theme', 'vocab']) {
    document = {
      ...document,
      nesso:
        kind === 'extension'
          ? { ...manifest.nesso, entry: 'index.js' }
          : {
              apiVersion: manifest.nesso.apiVersion,
              kind,
              entry: 'definition.json',
              writes: [],
              capabilities: [],
            },
    }
    const plugin = await latestNpmPlugin(manifest.name, new AbortController().signal, request)
    assert.ok(plugin)
    assert.equal(plugin.name, manifest.name)
    assert.equal(plugin.version, '1.2.0')
    assert.equal(plugin.nesso.kind, kind)
    assert.equal(plugin.author, 'Test Author')
    assert.equal(plugin.repository, 'https://github.com/example/plugin')
  }
  for (const invalid of [
    { ...manifest, version: '1.2.0', deprecated: 'Temporary test package' },
    { ...manifest, version: '1.3.0-beta.1' },
    { ...manifest, name: 'other-package' },
    { ...manifest, nesso: { ...manifest.nesso, apiVersion: '9.0' } },
    { ...manifest, nesso: { ...manifest.nesso, apiVersion: '11.0' } },
  ]) {
    document = invalid
    assert.equal(
      await latestNpmPlugin(manifest.name, new AbortController().signal, request),
      undefined,
    )
  }
})

test('discovery enforces the exact keyword, excludes deprecated plugins, filters names rather than descriptions, and preserves pagination', async () => {
  const requested: URL[] = []
  let offline = false
  const request = registry((url) => {
    requested.push(url)
    if (url.pathname === '/-/v1/search') {
      return respond(
        JSON.stringify({
          total: 30,
          objects: [
            { package: { name: manifest.name, keywords: ['nesso-plugin'] } },
            { package: { name: 'untagged', keywords: ['nesso-plugin-other'] } },
            { package: { name: 'future', keywords: ['nesso-plugin'] } },
            { package: { name: 'deprecated', keywords: ['nesso-plugin'] } },
          ],
        }),
      )
    } else {
      if (offline) return respond('', { status: 503 })
      const name = decodeURIComponent(url.pathname.split('/')[1])
      return respond(
        JSON.stringify({
          ...manifest,
          name,
          version: '1.2.0',
          deprecated: name === 'deprecated' ? 'Temporary test package' : undefined,
          description: 'Description-only match',
          i18n: { metadata: { ...manifest.i18n.metadata, name: { en: 'Visible display name' } } },
          nesso: { ...manifest.nesso, apiVersion: name === 'future' ? '11.0' : pluginApiVersion },
        }),
      )
    }
  })
  const found = await searchNpmPlugins(
    { query: 'Visible display', offset: 10 },
    new AbortController().signal,
    request,
  )
  assert.deepEqual(
    found.packages.map(({ name }) => name),
    [manifest.name],
  )
  assert.equal(found.next, 14)
  assert.equal(requested[0].searchParams.get('from'), '10')
  assert.equal(requested[0].searchParams.get('text'), 'keywords:nesso-plugin')
  assert.equal(
    requested.some(({ pathname }) => pathname.includes('untagged')),
    false,
  )
  const descriptions = await searchNpmPlugins(
    { query: 'Description-only' },
    new AbortController().signal,
    request,
  )
  assert.equal(descriptions.packages.length, 0)
  offline = true
  await assert.rejects(searchNpmPlugins({ query: '' }, new AbortController().signal, request))
  await assert.rejects(
    searchNpmPlugins({ query: 'x'.repeat(129) }, new AbortController().signal, request),
  )
  await assert.rejects(
    searchNpmPlugins({ query: '', offset: -1 }, new AbortController().signal, request),
  )
})

test('latest discovery gates prereleases by app channel and tolerates missing metadata', async () => {
  let document: unknown = { ...manifest, version: '1.0.0' }
  const requested: string[] = []
  const request = registry((url) => {
    requested.push(url.pathname)
    if (url.pathname === '/-/v1/search')
      return respond(
        JSON.stringify({
          total: 1,
          objects: [{ package: { name: manifest.name, keywords: ['nesso-plugin'] } }],
        }),
      )
    return document ? respond(JSON.stringify(document)) : respond('', { status: 404 })
  })
  const signal = new AbortController().signal
  assert.equal((await latestNpmPlugin(manifest.name, signal, request))?.version, '1.0.0')
  assert.equal(
    requested.some((url) => url.endsWith('/beta')),
    false,
  )
  const found = await searchNpmPlugins({ query: '' }, signal, request, true)
  assert.equal(found.packages[0]?.version, '1.0.0')
  document = { ...manifest, version: '1.1.0-beta.2' }
  assert.equal(await latestNpmPlugin(manifest.name, signal, request), undefined)
  assert.equal(
    (await latestNpmPlugin(manifest.name, signal, request, true))?.version,
    '1.1.0-beta.2',
  )
  document = { ...manifest, version: '1.1.0' }
  assert.equal((await latestNpmPlugin(manifest.name, signal, request, true))?.version, '1.1.0')
  for (const invalid of [
    { ...manifest, version: '1.1.0-beta.2', nesso: { ...manifest.nesso, apiVersion: '11.0' } },
    { ...manifest, version: '2.0.0-alpha.1' },
    { ...manifest, version: '2.0.0-rc.1' },
  ]) {
    document = invalid
    assert.equal(await latestNpmPlugin(manifest.name, signal, request, true), undefined)
  }
  document = undefined
  await assert.rejects(latestNpmPlugin(manifest.name, signal, request, true))
  await assert.rejects(searchNpmPlugins({ query: '' }, signal, request, true))
})

test('npm acquisition streams registry responses, verifies SHA-512, and admits only the declared entry without executing scripts', async () => {
  const bytes = archive(entries)
  const requested: string[] = []
  const request = registry((url) => {
    requested.push(url.pathname)
    return respond(url.pathname.endsWith('.tgz') ? bytes : JSON.stringify(metadata(bytes)))
  })
  assert.deepEqual(await acquireNpmPlugin(spec, new AbortController().signal, request), {
    ...(await preparePluginPackage({
      manifest,
      files: [{ path: manifest.nesso.entry, bytes: Buffer.from(code) }],
    })),
    npmIntegrity: metadata(bytes).dist.integrity,
  })
  assert.deepEqual(requested, ['/%40nesso%2Ftest/1.0.0-alpha.1%2Bbuild.1', '/test/-/test.tgz'])
})

test('npm definition acquisition shares validation and ignores assets outside the JSON entry', async () => {
  let received: Record<string, unknown> = manifest
  let bytes = archive(entries)
  const request = registry((url) =>
    respond(
      url.pathname.endsWith('.tgz') ? bytes : JSON.stringify({ ...metadata(bytes), ...received }),
    ),
  )
  const vocab = {
    id: 'test-vocab',
    relationTypes: [{ id: 'urn:nesso:test', label: 'Test' }],
    defaultTypeId: 'urn:nesso:test',
  }
  const theme = { ...themeFixture, id: 'test-theme' }
  for (const kind of ['vocab', 'theme']) {
    const definition = kind === 'theme' ? theme : vocab
    received = {
      ...manifest,
      nesso: {
        apiVersion: manifest.nesso.apiVersion,
        kind,
        entry: 'definition.json',
        writes: [],
        capabilities: [],
      },
    }
    const definitionFile = { path: 'package/definition.json', data: JSON.stringify(definition) }
    const fonts =
      kind === 'theme' ? [{ path: 'fonts/sans.woff2', bytes: Buffer.from('wOF2font') }] : []
    bytes = archive([
      { path: 'package/package.json', data: JSON.stringify(received) },
      definitionFile,
      ...fonts.map(({ path, bytes }) => ({ path: `package/${path}`, data: bytes })),
    ])
    const prepared = await acquireNpmPlugin(spec, new AbortController().signal, request)
    assert.deepEqual(prepared, {
      ...(await preparePluginPackage({
        manifest: received,
        files: [{ path: 'definition.json', bytes: Buffer.from(definitionFile.data) }],
      })),
      npmIntegrity: metadata(bytes).dist.integrity,
    })
  }
  bytes = archive([
    { path: 'package/package.json', data: JSON.stringify(received) },
    { path: 'package/definition.json', data: JSON.stringify(theme) },
    { path: 'package/fonts/bad.woff2', data: 'invalid' },
  ])
  assert.equal(
    (await acquireNpmPlugin(spec, new AbortController().signal, request)).code,
    JSON.stringify(theme),
  )
})

test('npm acquisition rejects inexact identities, untrusted URLs, malformed metadata, integrity mismatches and cancelled requests', async () => {
  const bytes = archive(entries)
  let document: unknown = metadata(bytes)
  let tarball = bytes
  let hold = false
  let waiting: (() => void) | undefined
  let requests = 0
  const request = registry((url, init) => {
    requests++
    if (hold)
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        waiting?.()
      })
    return respond(url.pathname.endsWith('.tgz') ? tarball : JSON.stringify(document))
  })
  for (const input of [
    { ...spec, version: 'latest' },
    { ...spec, version: '^1.0.0' },
    { ...spec, name: 'https://example.com/test' },
  ])
    await assert.rejects(acquireNpmPlugin(input, new AbortController().signal, request))
  assert.equal(requests, 0)
  for (const tarball of [
    'http://registry.npmjs.org/test.tgz',
    'https://evil.example/test.tgz',
    'https://user:pass@registry.npmjs.org/test.tgz',
    'https://registry.npmjs.org:444/test.tgz',
  ]) {
    document = { ...metadata(bytes), dist: { ...metadata(bytes).dist, tarball } }
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
  }
  for (const bad of [
    null,
    { ...metadata(bytes), name: 'another-package' },
    { ...metadata(bytes), version: '1.0.1' },
    { ...manifest, dist: { tarball: url } },
    { ...manifest, dist: { tarball: url, integrity: 'invalid' } },
  ]) {
    document = bad
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
  }
  document = metadata(bytes)
  tarball = archive([...entries, { path: 'package/tampered', data: 'tampered' }])
  await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
  hold = true
  const controller = new AbortController()
  const started = new Promise<void>((resolve) => {
    waiting = resolve
  })
  const pending = acquireNpmPlugin(spec, controller.signal, request)
  await started
  controller.abort()
  await assert.rejects(pending)
})

test('npm archive admission accepts ustar prefixes, pax paths and directories, and rejects traversal, duplicates, links, special and global entries, missing or mismatched manifests and oversized files', async () => {
  let bytes = archive(entries)
  const request = registry((url) =>
    respond(url.pathname.endsWith('.tgz') ? bytes : JSON.stringify(metadata(bytes))),
  )
  for (const valid of [
    [{ path: 'package/', type: 'Directory' as const }, ...entries],
    [...entries, { path: `package/${'nested/'.repeat(20)}file.md`, data: 'ustar prefix' }],
    [
      { path: 'package/other.js', data: code, pax: { path: 'package/dist/index.js' } },
      ...entries.slice(1),
    ],
    [{ ...entries[0], size: 1, pax: { size: code.length } }, ...entries.slice(1)],
  ]) {
    bytes = archive(valid)
    assert.equal((await acquireNpmPlugin(spec, new AbortController().signal, request)).code, code)
  }
  const invalid: Entry[][] = [
    [...entries, { path: 'package/../escape', data: 'bad' }],
    [...entries, { path: '/package/escape', data: 'bad' }],
    [...entries, { path: 'package/a\\b', data: 'bad' }],
    [...entries, { path: 'package/%2e%2e/escape', data: 'bad' }],
    [...entries, { path: 'package/a//b', data: 'bad' }],
    [...entries, { path: 'package/index.js?query', data: 'bad' }],
    [...entries, { path: 'package/index.js#fragment', data: 'bad' }],
    [...entries, { path: 'package/dist/index.js', data: 'duplicate' }],
    [...entries, { path: 'package/link', type: 'SymbolicLink', linkpath: 'dist/index.js' }],
    [...entries, { path: 'package/link', type: 'Link', linkpath: 'package/dist/index.js' }],
    [...entries, { path: 'package/pipe', type: 'FIFO' }],
    [...entries, { path: 'package/device', type: 'CharacterDevice' }],
    [...entries, { path: 'package/large', size: 17 * 1024 * 1024 }],
    [...entries, { path: 'package/global', pax: { path: 'package/global', global: true } }],
    [
      {
        path: 'package/other.js',
        data: code,
        pax: { path: 'package/dist/index.js', overlong: true },
      },
      ...entries.slice(1),
    ],
    [entries[0]],
    [entries[1]],
    [{ ...entries[1], data: JSON.stringify({ ...manifest, name: 'another-package' }) }, entries[0]],
    [{ ...entries[1], data: Buffer.from([0xff]) }, entries[0]],
  ]
  for (const input of invalid) {
    bytes = archive(input)
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request), {
      name: 'NessoError',
    })
  }
})

test('npm network budgets leave rejected bodies unread and stop streaming at the limit', async () => {
  const bytes = archive(entries)
  const valid = JSON.stringify(metadata(bytes))
  let pulled = 0
  let cancelled = false
  const stream = (text: string) => {
    const encoded = new TextEncoder().encode(text)
    let offset = 0
    return new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          pulled++
          if (offset >= encoded.length) controller.close()
          else controller.enqueue(encoded.subarray(offset, (offset += 16 * 1024)))
        },
        cancel: () => {
          cancelled = true
        },
      },
      { highWaterMark: 0 },
    )
  }
  let described = () => respond(valid)
  const request = registry((url) => (url.pathname.endsWith('.tgz') ? respond(bytes) : described()))
  assert.equal((await acquireNpmPlugin(spec, new AbortController().signal, request)).code, code)
  for (const init of [
    { status: 404 },
    { headers: { 'content-length': String(archiveLimits.metadata + 1) } },
  ]) {
    pulled = 0
    described = () => new Response(stream(valid), init)
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
    assert.equal(pulled, 0)
  }
  pulled = 0
  cancelled = false
  described = () => new Response(stream(valid + ' '.repeat(archiveLimits.metadata)))
  await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
  assert.equal(pulled, Math.ceil((archiveLimits.metadata + 1) / (16 * 1024)))
  assert.ok(cancelled)
})

test(
  'npm archive budgets reject excessive entry counts, expansion, truncation, nested compression and oversized download headers',
  { timeout: 10_000 },
  async () => {
    let bytes = archive(entries)
    let oversized = false
    const request = registry((url) =>
      url.pathname.endsWith('.tgz')
        ? respond(bytes, {
            headers: oversized ? { 'content-length': String(33 * 1024 * 1024) } : {},
          })
        : respond(JSON.stringify(metadata(bytes))),
    )
    for (const invalid of [
      archive([
        ...entries,
        ...Array.from({ length: 1024 }, (_, i) => ({ path: `package/file-${i}` })),
      ]),
      gzipSync(archive(entries)),
      gzipSync(gunzipSync(archive(entries)).subarray(0, -1024)),
      gzipSync(gunzipSync(archive(entries)).subarray(0, -512)),
      Buffer.from('invalid gzip'),
    ]) {
      bytes = invalid
      await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
    }
    bytes = archive(entries)
    oversized = true
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
    oversized = false
    const compressed: Buffer[] = []
    await pipeline(
      Readable.from(
        (function* () {
          yield gunzipSync(archive(entries))
          const padding = Buffer.alloc(1024 * 1024)
          for (let i = 0; i < 129; i++) yield padding
        })(),
      ),
      createGzip(),
      async (source) => {
        for await (const chunk of source) compressed.push(chunk)
      },
    )
    bytes = Buffer.concat(compressed)
    await assert.rejects(acquireNpmPlugin(spec, new AbortController().signal, request))
  },
)
