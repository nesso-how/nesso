import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkMessageSize,
  parseContribution,
  parsePluginI18n,
  parsePluginManifest,
  parsePluginMessage,
  PluginError,
  pluginApiVersion,
  resolvePluginText,
  supportsPluginApi,
} from '../src/runtime.ts'
import { failureMessage, pluginErrorCode } from '../src/errors.ts'

const manifest = {
  apiVersion: pluginApiVersion,
  kind: 'extension',
  entry: 'dist/index.js',
  writes: ['selection.set'],
  capabilities: [],
  commands: [{ id: 'run', label: { en: 'Run' } }],
}

test('plugin API compatibility accepts the same major up to the supported minor', () => {
  const [major, minor] = pluginApiVersion.split('.').map(Number)
  assert.ok(supportsPluginApi(`${major}.0`))
  assert.ok(supportsPluginApi(pluginApiVersion))
  assert.ok(!supportsPluginApi(`${major}.${minor + 1}`))
  assert.ok(!supportsPluginApi(`${major + 1}.0`))
  assert.ok(!supportsPluginApi(`${major - 1}.${minor}`))
  assert.ok(!supportsPluginApi(`${major}`))
  for (const value of ['9.0', '9.1', '9.2']) assert.ok(supportsPluginApi(value, '9.2'), value)
  for (const value of ['9.3', '8.2', '10.0']) assert.ok(!supportsPluginApi(value, '9.2'), value)
})

test('manifests and contribution descriptors reject unknown authority, duplicates and oversized labels', () => {
  assert.equal(parsePluginManifest(manifest).kind, 'extension')
  assert.deepEqual(
    parsePluginManifest({
      ...manifest,
      capabilities: ['files', 'notifications', 'panels', 'storage'],
    }).capabilities,
    ['files', 'notifications', 'panels', 'storage'],
  )
  assert.deepEqual(
    parsePluginManifest({
      ...manifest,
      writes: [
        'concept.label',
        'concept.notes',
        'concept.color',
        'concept.strikethrough',
        'concept.position',
        'concept.positions',
        'concept.add',
        'concept.delete',
        'relation.connect',
        'relation.reconnect',
        'relation.type',
        'relation.type.create',
        'relation.remove',
        'selection.set',
        'map.create',
        'map.membership',
      ],
    }).writes.length,
    16,
  )
  for (const value of [
    { ...manifest, apiVersion: 8 },
    { ...manifest, apiVersion: 9 },
    { ...manifest, apiVersion: '9' },
    { ...manifest, apiVersion: '9.0' },
    { ...manifest, apiVersion: '11.0' },
    { ...manifest, apiVersion: '9.999' },
    { ...manifest, apiVersion: '09.0' },
    { ...manifest, apiVersion: '9.0.0' },
    { ...manifest, network: true },
    { ...manifest, writes: ['selection.set', 'selection.set'] },
    { ...manifest, operations: [] },
    { ...manifest, kind: 'renderer' },
    { ...manifest, styles: [] },
    { ...manifest, styles: ['dist/index.css'] },
    { ...manifest, writes: ['viewport.set'] },
    { ...manifest, writes: ['concept.remove'] },
    { ...manifest, writes: ['preferences.renderer'] },
    { ...manifest, writes: ['document.reset'] },
    { ...manifest, writes: ['history.undo'] },
    { ...manifest, writes: ['history.redo'] },
    { ...manifest, writes: ['preferences.locale'] },
    { ...manifest, writes: ['preferences.vocab'] },
    { ...manifest, writes: ['preferences.theme'] },
    { ...manifest, writes: ['preferences.panels'] },
    { ...manifest, writes: ['preferences.section'] },
    { ...manifest, writes: ['map.rename'] },
    { ...manifest, writes: ['map.pin'] },
    { ...manifest, writes: ['map.remove'] },
    { ...manifest, writes: ['map.activate'] },
    { ...manifest, reads: [] },
    { ...manifest, capabilities: ['network'] },
    { ...manifest, capabilities: ['notifications', 'notifications'] },
    ...['files.open', 'files.save', 'notifications.notify', 'storage.read', 'storage.write'].map(
      (capability) => ({ ...manifest, capabilities: [capability] }),
    ),
    { ...manifest, capabilities: ['clipboard.read'] },
    { ...manifest, capabilities: ['clipboard.write'] },
    { ...manifest, metadata: {} },
  ])
    assert.throws(() => parsePluginManifest(value), PluginError)
  const descriptor = { id: 'example', label: { en: 'Example' } }
  const panel = { id: 'panel', label: { en: 'Panel' }, icon: 'download' }
  const panels = { ...manifest, capabilities: ['panels'] }
  assert.deepEqual(parsePluginManifest({ ...manifest, commands: [descriptor] }), {
    ...manifest,
    commands: [descriptor],
    panels: [],
  })
  for (const value of [
    { commands: [], panels: [panel] },
    { commands: [descriptor], panels: [panel] },
  ]) {
    assert.deepEqual(parsePluginManifest({ ...panels, ...value }), { ...panels, ...value })
  }
  for (const value of [
    { ...manifest, commands: undefined },
    { ...manifest, commands: [] },
    { ...manifest, commands: [descriptor, descriptor] },
    { ...panels, commands: [descriptor], panels: [descriptor] },
    { ...manifest, commands: [descriptor], panels: [panel] },
    { ...manifest, commands: [{ ...descriptor, id: 'Example' }] },
    { ...manifest, commands: [{ ...descriptor, icon: 'Download' }] },
    { ...manifest, commands: [{ ...descriptor, label: { en: 'x'.repeat(129) } }] },
    { ...manifest, commands: [{ ...descriptor, run: true }] },
    { ...panels, panels: [{ ...panel, ui: true }] },
  ])
    assert.throws(() => parsePluginManifest(value), PluginError)
  const ids = { commands: ['example'], panels: ['panel'] }
  assert.deepEqual(parseContribution('extension', ids), ids)
  for (const value of [
    ['example'],
    { commands: [] },
    { commands: [descriptor], panels: [] },
    { commands: ['Example'], panels: [] },
    { ...ids, badges: [] },
  ])
    assert.throws(() => parseContribution('extension', value), PluginError)
  for (const kind of ['theme', 'vocab']) {
    const definition = {
      apiVersion: manifest.apiVersion,
      kind,
      entry: 'definition.json',
      writes: [],
      capabilities: [],
    }
    assert.equal(parsePluginManifest(definition).kind, kind)
    for (const change of [
      { entry: 'dist/index.js' },
      { entry: 'definition.js' },
      { reads: [] },
      { writes: ['concept.add'] },
      { capabilities: ['files'] },
      { capabilities: ['notifications'] },
      { capabilities: ['storage'] },
      { capabilities: ['panels'] },
      { commands: [descriptor] },
      { panels: [] },
      { styles: [] },
      { styles: ['dist/index.css'] },
    ])
      assert.throws(() => parsePluginManifest({ ...definition, ...change }), PluginError)
  }
  for (const entry of ['../index.js', 'dist/index.jsx', 'dist/index.ts'])
    assert.throws(() => parsePluginManifest({ ...manifest, entry }), PluginError)
})

test('package translations require localized metadata and admit only bounded plain-text runtime messages', () => {
  const metadata = {
    name: { en: 'Example', it: 'Esempio' },
    description: { en: 'Description' },
    documentation: { en: 'Documentation' },
  }
  const catalog = { metadata, action: { en: 'Run example', it: 'Esegui esempio' } }
  assert.deepEqual(parsePluginI18n(catalog), catalog)
  assert.equal(resolvePluginText(catalog.action, 'it'), 'Esegui esempio')
  assert.equal(resolvePluginText(catalog.action, 'zh-CN'), 'Run example')
  assert.equal(resolvePluginText(catalog.action, 'fr'), 'Run example')
  assert.equal(resolvePluginText(catalog.action, 'toString'), 'Run example')
  assert.equal(resolvePluginText(metadata.description, 'it'), 'Description')
  for (const value of [
    undefined,
    {},
    { en: catalog },
    { action: { en: 'Missing metadata' } },
    { ...catalog, action: { it: 'Missing English' } },
    { ...catalog, action: { en: 'Action', fr: 'Unsupported' } },
    { ...catalog, action: 'Not localized' },
    { ...catalog, action: { en: { text: 'Not plain text' } } },
    { ...catalog, metadata: { ...metadata, name: { en: '中'.repeat(100) } } },
    { ...catalog, metadata: { ...metadata, description: { en: '' } } },
    { ...catalog, metadata: { ...metadata, extra: true } },
    { ...catalog, action: { en: '中'.repeat(6000) } },
  ])
    assert.throws(() => parsePluginI18n(value), PluginError)
})

test('messages reject non-data values, excessive nesting, unknown methods and extra identity fields', () => {
  for (const value of [new Date(), new Map(), () => {}])
    assert.throws(() => checkMessageSize(value, 1024), PluginError)
  let nested: unknown = null
  for (let index = 0; index < 34; index++) nested = { nested }
  assert.throws(() => checkMessageSize(nested, 1024), PluginError)
  let shared: unknown = 'leaf'
  for (let index = 0; index < 32; index++) shared = { a: shared, b: shared }
  assert.throws(() => checkMessageSize(shared, 1024 * 1024), /Message limit exceeded/)
  const repeated = { text: 'x'.repeat(1000) }
  assert.throws(() => checkMessageSize(Array(2000).fill(repeated), 1024 * 1024), PluginError)
  assert.doesNotThrow(() => checkMessageSize({ a: repeated, b: repeated }, 4096))
  const request = {
    type: 'request',
    id: 1,
    contextId: 'context',
    method: 'document.refresh',
    params: {},
  }
  assert.equal(parsePluginMessage(request).type, 'request')
  for (const value of [
    { ...request, pluginId: 'another' },
    { ...request, method: 'host.setState' },
    { ...request, id: Number.MAX_SAFE_INTEGER + 1 },
  ])
    assert.throws(() => parsePluginMessage(value), PluginError)
  const write = {
    ...request,
    method: 'document.applyOperations',
    params: {
      operations: [{ kind: 'concept.label', id: 'urn:nesso:probe', value: 'Label' }],
      revision: 0,
    },
  }
  assert.deepEqual(parsePluginMessage(write), write)
  for (const revision of [undefined, -1, 0.5])
    assert.throws(
      () => parsePluginMessage({ ...write, params: { ...write.params, revision } }),
      PluginError,
    )
  assert.throws(
    () =>
      parsePluginMessage({
        ...write,
        params: {
          ...write.params,
          operations: [{ kind: 'concept.label', id: 'urn:nesso:probe', value: 42 }],
        },
      }),
    PluginError,
  )
  for (const operation of [
    { kind: 'viewport.set', rendererId: 'concept-map', value: { x: 0, y: 0, zoom: 1 } },
    { kind: 'preferences.renderer', id: 'concept-map' },
  ])
    assert.throws(
      () => parsePluginMessage({ ...write, params: { ...write.params, operations: [operation] } }),
      PluginError,
    )
  assert.throws(() => parsePluginMessage({ type: 'ready' }), PluginError)
  const notification = {
    ...request,
    method: 'notifications.notify',
    params: {
      tone: 'info',
      title: { en: 'Title', it: 'Titolo' },
      description: { en: 'Description' },
    },
  }
  assert.equal(parsePluginMessage(notification).type, 'request')
  for (const title of [
    'Not localized',
    {},
    { it: 'Missing English' },
    { en: 'Title', 'zk-CN': 'Unsupported' },
    { en: '中'.repeat(100) },
  ])
    assert.throws(
      () => parsePluginMessage({ ...notification, params: { ...notification.params, title } }),
      PluginError,
    )
  const complete = {
    type: 'complete',
    ok: false,
    error: {
      code: 'failed',
      issues: [{ path: 'action', message: 'Diagnostic' }],
      displayMessage: { en: 'Failed', it: 'Operazione fallita' },
    },
  }
  assert.deepEqual(parsePluginMessage(complete), complete)
  for (const displayMessage of [
    'Not localized',
    { it: 'Missing English' },
    { en: 'Failed', fr: 'Unsupported' },
    { en: '中'.repeat(1000) },
  ])
    assert.throws(
      () => parsePluginMessage({ ...complete, error: { ...complete.error, displayMessage } }),
      PluginError,
    )
})

test('plugin errors own bounded UTF-8 issues and never serialize oversized parser details', () => {
  const issues = Array.from({ length: 40 }, () => ({
    path: '中'.repeat(300),
    message: '中'.repeat(3000),
  }))
  const error = new PluginError('invalid-input', issues, { en: '中'.repeat(3000), it: 'Errore' })
  assert.equal(error.issues.length, 32)
  assert.notEqual(error.issues, issues)
  assert.ok(
    error.issues.every(
      ({ path, message }) =>
        new TextEncoder().encode(path).byteLength <= 256 &&
        new TextEncoder().encode(message).byteLength <= 2048,
    ),
  )
  assert.equal(
    error.message,
    error.issues.map(({ path, message }) => `${path}: ${message}`).join('\n'),
  )
  assert.ok(new TextEncoder().encode(error.displayMessage!.en).byteLength <= 2048)
  assert.equal(error.displayMessage!.it, 'Errore')
})

test('plugin error codes survive errors from another package copy and unknown codes fail', () => {
  class CopiedPluginError extends Error {
    code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  }
  assert.equal(pluginErrorCode(new PluginError('cancelled', [])), 'cancelled')
  assert.equal(pluginErrorCode(new CopiedPluginError('stale-state')), 'stale-state')
  for (const error of [new CopiedPluginError('constructor'), { code: 'denied' }, new Error('x')])
    assert.equal(pluginErrorCode(error), 'failed')
})

test('failure messages unwrap one error event and fall back on missing or throwing values', () => {
  const hostile = new Proxy(
    {},
    {
      get: () => {
        throw new Error('trap')
      },
    },
  )
  for (const [value, expected] of [
    [new TypeError('boom'), 'TypeError: boom'],
    [{ error: new RangeError('') }, 'RangeError'],
    [{ reason: 'x'.repeat(600) }, 'x'.repeat(512)],
    [{ error: null, message: 'Script error.' }, 'Script error.'],
    [hostile, 'Plugin content failed'],
    [42, 'Plugin content failed'],
  ] as const)
    assert.equal(failureMessage(value), expected)
  assert.equal(failureMessage({}, 'Action initialization failed'), 'Action initialization failed')
})
