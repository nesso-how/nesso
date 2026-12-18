import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPluginClient,
  themeTokens,
  runtimeLimits,
  PluginError,
  type ContributionIds,
  type ExtensionDescriptors,
  type FileOpenResult,
  type ImageRenderOptions,
  type RenderedImage,
} from '@nesso-how/plugin/runtime'
import { createNessoStore } from '../store/create.ts'
import { connectExtensionChannel } from './extension-channel.ts'
import {
  createId,
  type ExtensionState,
  type PluginOperation,
  type SelectionUpdate,
} from '@nesso-how/plugin'
import { relationKey } from '@nesso-how/schema'

const example = { id: 'example', label: { en: 'Example' } }
const descriptors: ExtensionDescriptors = { commands: [example], panels: [] }
const idsOf = ({ commands, panels }: ExtensionDescriptors): ContributionIds => ({
  commands: commands.map(({ id }) => id),
  panels: panels.map(({ id }) => id),
})
const base = {
  contextId: 'context',
  locale: 'en' as const,
  theme: Object.fromEntries(themeTokens.map((token) => [token, ''])),
  colorScheme: 'light' as const,
}
const graph = {
  concepts: [
    { id: 'urn:a', label: 'A' },
    { id: 'urn:b', label: 'B' },
  ],
  relationTypes: [],
  relations: [],
}

function fixture(
  open: () => Promise<FileOpenResult> = async () => null,
  writes: readonly PluginOperation['kind'][] = ['concept.label', 'concept.color'],
  capabilities: readonly string[] = ['files'],
  host = createNessoStore(graph),
  pluginId = 'nesso-plugin-example',
  panel = false,
  renderImage?: Parameters<typeof connectExtensionChannel>[4]['renderImage'],
  inGraph = false,
) {
  const contributions: ExtensionDescriptors = panel
    ? { commands: [], panels: [example] }
    : descriptors
  const target = host.store.createMap('Target', ['urn:a'])
  host.store.setMap(null)
  host.store.setSelection([{ kind: 'concept', id: 'urn:b' }])
  const channel = new MessageChannel()
  const failures: PluginError[] = []
  const notified: string[] = []
  const descriptions: (string | undefined)[] = []
  const dismissed: string[] = []
  const unresponsive: number[] = []
  const runtime = connectExtensionChannel(
    channel.port1,
    host.store,
    {
      pluginId,
      local: false,
      writes,
      capabilities,
      ...contributions,
      ...(panel ? { mode: 'panel' } : {}),
      invocation: { contributionId: 'example', mapId: inGraph ? null : target },
    },
    base,
    {
      files: { open, save: async () => ({ saved: true }) },
      renderImage,
      notify: ({ title, description }) => {
        notified.push(title)
        descriptions.push(description)
        return title
      },
      dismiss: (id) => {
        dismissed.push(id)
      },
      activated: () => {},
      unresponsive: () => unresponsive.push(failures.length),
      complete: () => {},
      failed: (error) => failures.push(error),
    },
  )
  let client: ReturnType<typeof createPluginClient> | undefined
  const messages: { type: string }[] = []
  channel.port2.addEventListener('message', ({ data }) => messages.push(data))
  channel.port2.start()
  const start = (value: ContributionIds = idsOf(contributions)) =>
    new Promise<void>((resolve, reject) => {
      channel.port2.onmessage = ({ data }) => {
        if (data.type === 'invoke') {
          client = createPluginClient(channel.port2, data)
          if (panel) {
            channel.port2.postMessage({ type: 'panel-mounting', value })
            channel.port2.postMessage({ type: 'panel-ready' })
          }
          resolve()
        }
        if (data.type === 'close')
          reject(new PluginError('closed', [{ path: 'channel', message: data.reason }]))
      }
      channel.port2.postMessage(panel ? { type: 'panel-ready' } : { type: 'contribution', value })
    })
  const close = () => {
    runtime.close()
    client?.close()
    channel.port2.close()
  }
  return {
    host,
    target,
    channel,
    runtime,
    get client() {
      assert.ok(client)
      return client
    },
    messages,
    failures,
    notified,
    descriptions,
    dismissed,
    unresponsive,
    start,
    close,
  }
}

test('image rendering requires its own capability, is scoped to the invoked map and revokes pending renders', async (t) => {
  const started = Promise.withResolvers<AbortSignal>()
  const rendered = Promise.withResolvers<RenderedImage>()
  const render = t.mock.fn(
    (_mapId: string | null, _options: ImageRenderOptions, signal: AbortSignal) => {
      started.resolve(signal)
      return rendered.promise
    },
  )
  const denied = fixture(undefined, [], ['files'], undefined, undefined, false, render)
  t.after(denied.close)
  await denied.start()
  await assert.rejects(denied.client.context.images.renderCanvas({ format: 'png' }), {
    code: 'denied',
  })
  assert.equal(render.mock.callCount(), 0)
  const allowed = fixture(undefined, [], ['images'], undefined, undefined, false, render)
  t.after(allowed.close)
  await allowed.start()
  const pending = allowed.client.context.images.renderCanvas({ format: 'png' })
  const rejected = assert.rejects(pending, { code: 'closed' })
  const signal = await started.promise
  await assert.rejects(allowed.client.context.images.renderCanvas({ format: 'png' }), {
    code: 'unavailable',
  })
  assert.deepEqual(render.mock.calls[0].arguments.slice(0, 2), [allowed.target, { format: 'png' }])
  assert.equal(allowed.host.store.getState().workspace.activeMapId, null)
  allowed.close()
  assert.equal(signal.aborted, true)
  rendered.resolve({ mediaType: 'image/png', base64: 'AA==' })
  await rejected
})

test('extension projections stay bound to the invoked map, filter off-map selection and synchronize atomic writes', async (t) => {
  const instance = fixture()
  t.after(instance.close)
  instance.host.store.setConceptLabel('urn:a', 'Before invocation')
  await instance.start()
  const { document } = instance.client.context
  const before = document.getState()
  assert.equal('mapId' in instance.client.context, false)
  assert.equal(before.targetMapId, instance.target)
  assert.equal(before.mapGraph.concepts[0].label, 'Before invocation')
  assert.equal('graph' in before, false)
  assert.equal('pluginStorage' in before, false)
  assert.deepEqual(
    before.mapGraph.concepts.map(({ id }) => id),
    ['urn:a'],
  )
  assert.deepEqual(before.selected, [])
  assert.equal('conceptIds' in before.workspace.maps[0], false)
  await assert.rejects(
    document.applyOperations([{ kind: 'concept.color', id: 'urn:a', value: '#123456' }]),
    { code: 'stale-context' },
  )
  instance.host.store.setMap(instance.target)
  await document.refresh()
  await document.applyOperations([{ kind: 'concept.label', id: 'urn:a', value: 'Changed' }])
  const state = document.getState()
  assert.equal(state.targetMapId, instance.target)
  assert.equal(state.mapGraph.concepts[0].label, 'Changed')
  assert.equal('getMapGraph' in document, false)
  await assert.rejects(
    document.applyOperations([
      { kind: 'concept.label', id: 'urn:a', value: 'No' },
      { kind: 'concept.delete', id: 'urn:b' },
    ]),
    { code: 'denied' },
  )
  await document.applyOperations([{ kind: 'concept.color', id: 'urn:a', value: '#123456' }])
  assert.equal(instance.host.store.getState().mapGraph.concepts[0].color, '#123456')
})

test('snapshots keep unknown selection kinds while writes accept only concepts and relations', async (t) => {
  const instance = fixture(undefined, ['selection.set'])
  t.after(instance.close)
  await instance.start()
  const invoke = instance.messages.find(({ type }) => type === 'invoke') as unknown as {
    state: ExtensionState
  }
  const selected = [{ kind: 'group', id: 'urn:group' }]
  const { port1 } = new MessageChannel()
  t.after(() => port1.close())
  const client = createPluginClient(port1, { ...invoke, state: { ...invoke.state, selected } })
  t.after(() => client.close())
  assert.deepEqual(client.context.document.getState().selected, selected)
  await assert.rejects(
    instance.client.context.document.setSelection(selected as unknown as SelectionUpdate),
  )
  assert.deepEqual(instance.host.store.getState().selected, [{ kind: 'concept', id: 'urn:b' }])
})

test('action clients receive vocabulary translations without adding them to document types', async (t) => {
  const instance = fixture(undefined, ['relation.connect'])
  t.after(instance.close)
  const vocab = {
    id: 'example',
    relationTypes: [{ id: 'urn:part', label: 'partOf', translations: { it: 'è parte di' } }],
    defaultTypeId: 'urn:part',
  }
  instance.host.registerVocab(vocab)
  await instance.start()
  const { document } = instance.client.context
  assert.deepEqual(document.getState().activeVocab, vocab)
  await document.connect('urn:a', 'urn:b')
  assert.deepEqual(instance.host.store.getState().graph.relationTypes, [
    { id: 'urn:part', label: 'partOf' },
  ])
})

test('injected panel presentation updates never advance the graph write baseline', async (t) => {
  const instance = fixture(undefined, ['concept.label'], ['panels'], undefined, undefined, true)
  t.after(instance.close)
  await instance.start()
  const { document } = instance.client.context
  const original = document.getState().mapGraph.concepts[0].label
  document.subscribe(() => instance.client.getPresentation())
  instance.host.store.setConceptLabel('urn:a', 'Concurrent edit')
  instance.host.store.setLocale('it')
  await assert.rejects(instance.client.context.storage.list(), { code: 'denied' })
  assert.equal(instance.client.getPresentation().locale, 'it')
  await assert.rejects(document.setConceptLabel('urn:a', original.toUpperCase()), {
    code: 'stale-state',
  })
  assert.equal(instance.host.store.getState().graph.concepts[0].label, 'Concurrent edit')
})

test('panel sessions have heartbeats rather than a bounded action lifetime', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const instance = fixture(undefined, [], ['panels'], undefined, undefined, true)
  t.after(instance.close)
  await instance.start()
  await instance.client.context.document.refresh()
  assert.equal(instance.runtime.phase(), 'runtime')
  for (let time = 0; time <= runtimeLimits.command * 2; time += runtimeLimits.heartbeat) {
    t.mock.timers.tick(runtimeLimits.heartbeat)
    await instance.client.context.document.refresh()
  }
  assert.equal(instance.failures.length, 0)
  instance.channel.port2.onmessage = null
  t.mock.timers.tick(runtimeLimits.heartbeat * 2)
  assert.deepEqual(instance.unresponsive, [0])
  assert.equal(instance.failures[0].code, 'timeout')
  assert.equal(instance.runtime.signal.aborted, true)
})

test('panel initialization and action execution cannot bypass their accepted execution modes', async (t) => {
  const undeclared = fixture(undefined, [], [], undefined, undefined, true)
  t.after(undeclared.close)
  await assert.rejects(undeclared.start(), { code: 'closed' })
  assert.equal(undeclared.failures[0].code, 'denied')
  const mounting = { type: 'panel-mounting', value: { commands: [], panels: ['example'] } }
  for (const [sent, phase, issue] of [
    [[{ type: 'panel-ready' }], 'load', 'Unexpected panel initialization'],
    [[mounting, mounting], 'mount', 'Unexpected panel mount'],
  ] as const) {
    const panel = fixture(undefined, [], ['panels'], undefined, undefined, true)
    t.after(panel.close)
    await new Promise<void>((resolve) => {
      panel.channel.port2.onmessage = ({ data }) => {
        if (data.type === 'invoke')
          for (const message of sent) panel.channel.port2.postMessage(message)
        if (data.type === 'close') resolve()
      }
      panel.channel.port2.postMessage({ type: 'panel-ready' })
    })
    assert.equal(panel.failures[0].code, 'invalid-input')
    assert.equal(panel.failures[0].issues[0].message, issue)
    assert.equal(panel.runtime.phase(), phase)
  }
  const command = fixture()
  t.after(command.close)
  command.channel.port2.postMessage({ type: 'panel-ready' })
  await new Promise<void>((resolve) => {
    command.channel.port2.onmessage = () => resolve()
  })
  assert.equal(command.failures[0].code, 'denied')
})

test('plugin batches and helpers automatically reject stale reads without changes or retries', async (t) => {
  for (const delivered of [false, true]) {
    const instance = fixture()
    t.after(instance.close)
    instance.host.store.setMap(instance.target)
    await instance.start()
    const { document, files } = instance.client.context
    const snapshot = document.getState()
    instance.host.store.setConceptLabel('urn:a', 'Newer edit')
    if (delivered) await files.open({ extensions: ['json'], mimeTypes: [] })
    const before = instance.host.store.getState()
    await assert.rejects(
      document.applyOperations([
        { kind: 'concept.color', id: 'urn:a', value: '#123456' },
        {
          kind: 'concept.label',
          id: 'urn:a',
          value: snapshot.mapGraph.concepts[0].label.toUpperCase(),
        },
      ]),
      { code: 'stale-state' },
    )
    await assert.rejects(document.setConceptLabel('urn:a', 'Still stale'), { code: 'stale-state' })
    assert.equal(instance.host.store.getState(), before)
    assert.equal(instance.host.store.getState().graph.concepts[0].label, 'Newer edit')
    if (delivered) document.getState()
    else await document.refresh()
    await document.setConceptLabel('urn:a', 'Recomputed')
    await document.setConceptColor('urn:a', '#123456')
    assert.equal(instance.host.store.getState().graph.concepts[0].label, 'Recomputed')
    assert.equal(instance.host.store.getState().mapGraph.concepts[0].color, '#123456')
  }
})

test('isolated clients have no clipboard API and raw clipboard requests close the channel without effects', async (t) => {
  for (const method of ['clipboard.readText', 'clipboard.writeText']) {
    const instance = fixture()
    t.after(instance.close)
    await instance.start()
    assert.equal('clipboard' in instance.client.context, false)
    const before = instance.host.store.getState()
    instance.channel.port2.postMessage({
      type: 'request',
      id: 1000,
      contextId: base.contextId,
      method,
      params: method === 'clipboard.writeText' ? { text: 'Forbidden' } : {},
    })
    await assert.rejects(instance.client.context.document.refresh(), { code: 'closed' })
    assert.equal(instance.failures[0].code, 'invalid-input')
    assert.equal(instance.host.store.getState(), before)
  }
})

test('files capability is required for both opening and saving', async (t) => {
  const open = t.mock.fn(async () => null)
  const denied = fixture(open, [], ['storage', 'notifications'])
  const allowed = fixture(open, [], ['files'])
  for (const instance of [denied, allowed]) {
    t.after(instance.close)
    await instance.start()
  }
  const read = { extensions: ['json'], mimeTypes: [] }
  const write = { name: 'example.json', mediaType: 'application/json', text: '{}' }
  await assert.rejects(denied.client.context.files.open(read), { code: 'denied' })
  await assert.rejects(denied.client.context.files.save(write), { code: 'denied' })
  assert.equal(open.mock.callCount(), 0)
  assert.equal(await allowed.client.context.files.open(read), null)
  assert.deepEqual(await allowed.client.context.files.save(write), { saved: true })
  assert.equal(open.mock.callCount(), 1)
})

test('notifications require a declared capability and retain host rate limits and revocation', async (t) => {
  const denied = fixture()
  t.after(denied.close)
  await denied.start()
  await assert.rejects(
    denied.client.context.notifications.notify({ tone: 'info', title: { en: 'Undeclared' } }),
    { code: 'denied' },
  )
  assert.deepEqual(denied.notified, [])
  const allowed = fixture(undefined, [], ['notifications'])
  t.after(allowed.close)
  await allowed.start()
  for (let index = 0; index < 10; index++)
    await allowed.client.context.notifications.notify({
      tone: 'info',
      title: { en: `Notice ${index}` },
    })
  assert.deepEqual(
    allowed.notified,
    Array.from({ length: 10 }, (_, index) => `Notice ${index}`),
  )
  await assert.rejects(
    allowed.client.context.notifications.notify({ tone: 'info', title: { en: 'Over limit' } }),
    { code: 'denied' },
  )
  assert.equal(allowed.notified.length, 10)
  assert.deepEqual(allowed.dismissed, allowed.notified.slice(0, 5))
  allowed.runtime.close()
  await assert.rejects(
    allowed.client.context.notifications.notify({ tone: 'info', title: { en: 'Late' } }),
    { code: 'closed' },
  )
  assert.equal(allowed.notified.length, 10)
  assert.deepEqual(allowed.dismissed, allowed.notified)
})

test('the host resolves notification text in the current locale and preserves localized action failures', async (t) => {
  const instance = fixture(undefined, [], ['notifications'])
  t.after(instance.close)
  await instance.start()
  instance.host.store.setLocale('it')
  const notification = {
    tone: 'info' as const,
    title: { en: 'Notice', it: 'Avviso' },
    description: { en: 'English fallback' },
  }
  assert.equal(await instance.client.context.notifications.notify(notification), undefined)
  instance.host.store.setLocale('zh-CN')
  await instance.client.context.notifications.notify(notification)
  assert.deepEqual(instance.notified, ['Avviso', 'Notice'])
  assert.deepEqual(instance.descriptions, ['English fallback', 'English fallback'])
  const displayMessage = { en: 'Failed', it: 'Operazione fallita' }
  instance.channel.port2.postMessage({
    type: 'complete',
    ok: false,
    error: {
      code: 'failed',
      issues: [{ path: 'action', message: 'Technical failure' }],
      displayMessage,
    },
  })
  await assert.rejects(instance.client.context.document.refresh(), { code: 'closed' })
  assert.deepEqual(instance.failures[0].displayMessage, displayMessage)
  assert.deepEqual(instance.failures[0].issues, [{ path: 'action', message: 'Technical failure' }])
})

test('extensions get no state or effects before initialization and must provide exactly the declared contributions', async (t) => {
  const pending = fixture(undefined, undefined, ['files', 'notifications', 'storage'])
  t.after(pending.close)
  let id = 0
  for (const [method, params] of [
    ['document.refresh', {}],
    ['document.applyOperations', { operations: [], revision: 0 }],
    ['files.open', { extensions: ['json'], mimeTypes: [] }],
    ['notifications.notify', { tone: 'info', title: { en: 'Denied' } }],
    ['storage.list', {}],
    ['storage.set', { revision: 0, key: 'denied', value: 0 }],
    ['storage.delete', { revision: 0, key: 'denied' }],
  ]) {
    const response = new Promise((resolve) =>
      pending.channel.port2.addEventListener('message', ({ data }) => resolve(data), {
        once: true,
      }),
    )
    pending.channel.port2.postMessage({
      type: 'request',
      id: ++id,
      contextId: base.contextId,
      method,
      params,
    })
    assert.deepEqual(await response, {
      type: 'response',
      id,
      ok: false,
      error: {
        code: 'denied',
        issues: [{ path: 'extension', message: 'Extension effects are disabled' }],
      },
    })
  }
  assert.ok(pending.messages.every(({ type }) => type === 'response'))
  for (const [panel, value] of [
    [false, { commands: ['other'], panels: [] }],
    [false, { commands: ['example', 'other'], panels: [] }],
    [true, { commands: ['example'], panels: [] }],
  ] as const) {
    const instance = fixture(undefined, [], ['panels'], undefined, undefined, panel)
    t.after(instance.close)
    const closed = new Promise((resolve) =>
      instance.runtime.signal.addEventListener('abort', resolve, { once: true }),
    )
    await instance.start(value).catch(() => {})
    await closed
    assert.equal(instance.failures[0].code, 'invalid-input')
    assert.match(instance.failures[0].message, /do not match the manifest/)
  }
})

test('typed plugin writes are asynchronous, synchronize snapshots and preserve validation, declarations and history groups', async (t) => {
  const instance = fixture(undefined, ['concept.label', 'concept.color', 'concept.notes'])
  t.after(instance.close)
  instance.host.store.setMap(instance.target)
  await instance.start()
  const { document } = instance.client.context
  const before = instance.host.store.getState()
  const pending = document.setConceptLabel('urn:a', 'First', 'edit')
  assert.ok(pending instanceof Promise)
  assert.equal(instance.host.store.getState(), before)
  assert.equal(await pending, undefined)
  await document.setConceptLabel('urn:a', 'Second', 'edit')
  const state = document.getState()
  assert.equal(state.mapGraph.concepts[0].label, 'Second')
  await document.setConceptLabel('urn:a', 'Second', 'edit')
  assert.equal(document.getState(), state)
  await assert.rejects(document.setConceptLabel('urn:a', 'x'.repeat(300)), {
    code: 'invalid-input',
  })
  const committed = instance.host.store.getState()
  await assert.rejects(document.addConcept(), { code: 'denied' })
  await assert.rejects(document.createMap('Denied', []), { code: 'denied' })
  assert.equal('setMap' in document, false)
  assert.equal('undo' in document, false)
  assert.equal(instance.host.store.getState(), committed)
  await document.setConceptColor('urn:a', '#123456')
  assert.equal(instance.host.store.getState().mapGraph.concepts[0].color, '#123456')
  await document.setConceptNotes('urn:a', 'Notes')
  assert.equal(instance.host.store.getState().graph.concepts[0].notes, 'Notes')
  instance.host.store.setConceptLabel('urn:a', 'Host edit', 'edit')
  await document.refresh()
  await document.setConceptLabel('urn:a', 'Plugin edit', 'edit')
  assert.equal(instance.host.store.getState().graph.concepts[0].label, 'Plugin edit')
  assert.equal(
    'resetGraph' in document || 'setViewport' in document || 'setActiveRenderer' in document,
    false,
  )
})

test('concept colors cross isolated snapshots and declared commands with atomic validation', async (t) => {
  const denied = fixture(undefined, ['concept.label'])
  t.after(denied.close)
  await denied.start()
  await assert.rejects(denied.client.context.document.setConceptColor('urn:a', '#654321'), {
    code: 'denied',
  })
  const instance = fixture(undefined, ['concept.color', 'concept.label'])
  t.after(instance.close)
  instance.host.store.setMap(instance.target)
  instance.host.store.setConceptColor('urn:a', '#123456')
  await instance.start()
  const { document } = instance.client.context
  const color = () => {
    const state = document.getState()
    return state.mapGraph.concepts[0].color
  }
  assert.equal(color(), '#123456')
  await document.setConceptColor('urn:a', '#ABCDEF')
  assert.equal(color(), '#abcdef')
  const before = instance.host.store.getState()
  await assert.rejects(document.setConceptColor('urn:a', 'red'), { code: 'invalid-input' })
  assert.equal(instance.host.store.getState(), before)
  await document.setConceptColor('urn:a', '')
  assert.equal(color(), undefined)
  await document.setConceptColor('urn:a', '#abcdef')
  assert.equal(color(), '#abcdef')
  await document.setConceptColor('urn:a', '#123456')
  assert.equal(color(), '#123456')
})

test('strikethrough requires its own declared plugin write', async (t) => {
  const denied = fixture(undefined, ['concept.bold', 'concept.italic'])
  t.after(denied.close)
  await denied.start()
  const unchanged = denied.host.store.getState()
  await assert.rejects(denied.client.context.document.setConceptStrikethrough('urn:a', true), {
    code: 'denied',
  })
  assert.equal(denied.host.store.getState(), unchanged)
  const instance = fixture(undefined, ['concept.strikethrough'])
  t.after(instance.close)
  instance.host.store.setMap(instance.target)
  await instance.start()
  const { document } = instance.client.context
  await document.setConceptStrikethrough('urn:a', true)
  assert.equal(document.getState().mapGraph.concepts[0].strikethrough, true)
})

test('relation bends cross isolated snapshots with declarations and active-map guards', async (t) => {
  for (const allowed of [false, true]) {
    const relation = { source: 'urn:a', predicate: 'urn:p', target: 'urn:b' }
    const host = createNessoStore({
      ...graph,
      relationTypes: [{ id: 'urn:p', label: 'links' }],
      relations: [relation],
    })
    const instance = fixture(
      undefined,
      allowed ? ['relation.bend', 'relation.connect'] : [],
      [],
      host,
    )
    t.after(instance.close)
    host.store.setMapMembership(instance.target, 'urn:b', true)
    host.store.setMap(instance.target)
    await instance.start()
    const { document } = instance.client.context
    if (!allowed) {
      await assert.rejects(document.setRelationBend(relationKey(relation), 0.25), {
        code: 'denied',
      })
      continue
    }
    const [snapshot] = document.getState().mapGraph.relations
    assert.equal(snapshot.id, relationKey(relation))
    const semantic = host.store.getState().graph
    await document.setRelationBend(snapshot.id, 0.25)
    assert.equal(document.getState().mapGraph.relations[0].bend, 0.25)
    assert.equal(host.store.getState().graph, semantic)
    host.store.setMap(null)
    await document.refresh()
    await assert.rejects(document.setRelationBend(snapshot.id, 0.5), {
      code: 'stale-context',
    })
    await assert.rejects(
      document.applyOperations([
        { kind: 'relation.connect', source: relation.source, target: relation.target, bend: 0.5 },
      ]),
      { code: 'stale-context' },
    )
  }
})

test('deleteConcept follows Delete on the invoked map and rejects once the user leaves it', async (t) => {
  const host = createNessoStore(graph)
  const instance = fixture(undefined, ['concept.delete', 'map.create'], [], host)
  t.after(instance.close)
  host.store.setSelection([])
  const outside = host.store.addConcept()
  host.store.setMap(null)
  const other = host.store.createMap('Other', ['urn:a'])
  host.store.setMapMembership(instance.target, 'urn:b', true)
  host.store.setMap(instance.target)
  await instance.start()
  const { document } = instance.client.context
  await assert.rejects(
    document.applyOperations([
      { kind: 'map.create', id: createId(), name: 'Elsewhere', conceptIds: [outside] },
      { kind: 'concept.delete', id: outside },
    ]),
    /Concept is not in the active map/,
  )
  await document.deleteConcept('urn:a')
  await document.deleteConcept('urn:b')
  const state = host.store.getState()
  assert.deepEqual(
    state.graph.concepts.map(({ id }) => id),
    ['urn:a', outside],
  )
  assert.deepEqual(
    state.workspace.maps.find(({ id }) => id === other)!.members.map(({ id }) => id),
    ['urn:a'],
  )
  assert.deepEqual(document.getState().mapGraph.concepts, [])
  host.store.setMap(null)
  await document.refresh()
  await assert.rejects(document.deleteConcept('urn:a'), { code: 'stale-context' })
  assert.equal(host.store.getState().graph.concepts.length, 2)
})

test('deleteConcept invoked from the graph deletes from the graph after map.create', async (t) => {
  const host = createNessoStore(graph)
  const instance = fixture(
    undefined,
    ['concept.delete', 'map.create'],
    [],
    host,
    undefined,
    false,
    undefined,
    true,
  )
  t.after(instance.close)
  await instance.start()
  await instance.client.context.document.applyOperations([
    { kind: 'map.create', id: createId(), name: 'Empty', conceptIds: [] },
    { kind: 'concept.delete', id: 'urn:a' },
  ])
  const state = host.store.getState()
  assert.deepEqual(
    state.graph.concepts.map(({ id }) => id),
    ['urn:b'],
  )
  assert.ok(state.workspace.maps.every(({ members }) => members.length === 0))
})

test('plugin concepts never link to the selection and get distinct default positions', async (t) => {
  const host = createNessoStore(graph)
  host.registerVocab({
    id: 'vocab',
    relationTypes: [{ id: 'urn:p', label: 'p' }],
    defaultTypeId: 'urn:p',
  })
  const instance = fixture(undefined, ['concept.add', 'relation.connect'], [], host)
  t.after(instance.close)
  host.store.setMap(instance.target)
  host.store.setSelection([{ kind: 'concept', id: 'urn:a' }])
  await instance.start()
  const { document } = instance.client.context
  await document.addConcept({ x: 0, y: 0 })
  const first = await document.addConcept()
  const second = await document.addConcept()
  assert.deepEqual(host.store.getState().graph.relations, [])
  const position = (id: string) =>
    host.store
      .getState()
      .workspace.maps.find(({ id }) => id === instance.target)!
      .members.find((member) => member.id === id)!.position
  assert.notDeepEqual(position(first), position(second))
  const linked = [createId(), createId()]
  await document.applyOperations([
    ...linked.map((target) => ({ kind: 'relation.connect' as const, source: 'urn:a', target })),
    ...linked.map((id) => ({ kind: 'concept.add' as const, id })),
  ])
  assert.notDeepEqual(position(linked[0]), position(linked[1]))
})

test('relations keep long IDs usable and reject self-relation bends in either write form', async (t) => {
  const long = (letter: string) => `urn:${letter.repeat(900)}`
  const relation = { source: long('a'), predicate: long('p'), target: long('b') }
  const loop = { source: 'urn:a', predicate: 'urn:p', target: 'urn:a' }
  const host = createNessoStore({
    concepts: [
      ...graph.concepts,
      { id: relation.source, label: 'C' },
      { id: relation.target, label: 'D' },
    ],
    relationTypes: [
      { id: relation.predicate, label: 'long' },
      { id: loop.predicate, label: 'loop' },
    ],
    relations: [relation, loop],
  })
  const instance = fixture(
    undefined,
    ['relation.bend', 'relation.connect', 'concept.label'],
    [],
    host,
  )
  t.after(instance.close)
  for (const id of [relation.source, relation.target])
    host.store.setMapMembership(instance.target, id, true)
  host.store.setMap(instance.target)
  await instance.start()
  const { document } = instance.client.context
  const id = relationKey(relation)
  assert.ok(id.length > 2048)
  await document.setRelationBend(id, 0.25)
  assert.equal(document.getState().mapGraph.relations.find((item) => item.id === id)?.bend, 0.25)
  const before = host.store.getState()
  const selfBend = {
    code: 'invalid-input',
    issues: [
      { path: 'workspace.maps[0].relationBends[1]', message: 'Self-relations cannot be bent' },
    ],
  }
  await assert.rejects(document.setRelationBend(relationKey(loop), 0.25), selfBend)
  const connect = {
    kind: 'relation.connect',
    source: loop.source,
    target: loop.target,
    type: { id: loop.predicate, label: 'loop' },
  } as const
  await assert.rejects(
    document.applyOperations([
      { kind: 'concept.label', id: 'urn:a', value: 'Must roll back' },
      { ...connect, bend: 0.25 },
    ]),
    selfBend,
  )
  assert.equal(host.store.getState(), before)
  await document.applyOperations([connect])
  assert.equal(host.store.getState(), before)
  host.store.setMap(null)
  const graphView = host.store.getState()
  assert.throws(
    () =>
      host.store.applyOperations([
        { kind: 'concept.label', id: 'urn:a', value: 'Must roll back' },
        { ...connect, bend: 0 },
      ]),
    { issues: [{ path: 'workspace.activeMapId', message: 'No active map' }] },
  )
  assert.equal(host.store.getState(), graphView)
})

test('declared writes reject relative graph identifiers atomically without changing snapshots or history', async (t) => {
  const instance = fixture(undefined, ['concept.add', 'concept.label', 'relation.connect'])
  t.after(instance.close)
  await instance.start()
  const { document } = instance.client.context
  const before = instance.host.store.getState()
  const snapshot = document.getState()
  for (const operation of [
    { kind: 'concept.add', id: 'relative-concept' },
    {
      kind: 'relation.connect',
      source: 'urn:a',
      target: 'urn:b',
      type: { id: 'relative-type', label: 'Invalid' },
    },
  ] satisfies PluginOperation[]) {
    await assert.rejects(
      document.applyOperations([
        { kind: 'concept.label', id: 'urn:a', value: 'Must roll back' },
        operation,
      ]),
      { code: 'invalid-input' },
    )
    assert.equal(instance.host.store.getState(), before)
    assert.equal(document.getState(), snapshot)
  }
})

test('plugin creation helpers resolve stable IDs after commit and reject failed or closed requests without publishing IDs', async (t) => {
  const instance = fixture(undefined, ['concept.add', 'concept.label', 'map.create'])
  t.after(instance.close)
  await instance.start()
  instance.host.store.setMap(instance.target)
  instance.host.store.setSelection([])
  const { document } = instance.client.context
  await document.refresh()
  const concept = await document.addConcept({ x: 40, y: 50 })
  const state = document.getState()
  assert.ok(state.mapGraph.concepts.some(({ id }) => id === concept))
  assert.ok(
    instance.host.store.getState().workspace.maps[0].members.some(({ id }) => id === concept),
  )
  await document.setConceptLabel(concept, 'Created', 'edit')
  const created = document.getState()
  assert.equal(created.mapGraph.concepts.find(({ id }) => id === concept)?.label, 'Created')
  const map = await document.createMap('Created', [concept])
  assert.ok(document.getState().workspace.maps.some(({ id }) => id === map))
  const committed = instance.host.store.getState()
  assert.equal(committed.graph.concepts.find(({ id }) => id === concept)?.label, 'Created')
  await assert.rejects(document.addConcept({ x: NaN, y: 0 }), { code: 'invalid-input' })
  await assert.rejects(document.setConceptLabel(concept, 'x'.repeat(300)), {
    code: 'invalid-input',
  })
  assert.equal(instance.host.store.getState(), committed)
  instance.runtime.close()
  await assert.rejects(document.addConcept(), { code: 'closed' })
  await assert.rejects(document.setConceptLabel(concept, 'Closed'), { code: 'closed' })
  assert.equal(instance.host.store.getState(), committed)
})

test('a panel write that switches maps and closes the channel still reports its commit', async (t) => {
  const host = createNessoStore(graph)
  let watched: { target: string; close: () => void } | undefined
  const unsubscribe = host.store.subscribe(() => {
    if (watched && host.store.getState().workspace.activeMapId !== watched.target) watched.close()
  })
  t.after(unsubscribe)
  const instance = fixture(undefined, ['map.create'], ['panels'], host, undefined, true)
  t.after(instance.close)
  await instance.start()
  host.store.setMap(instance.target)
  watched = { target: instance.target, close: instance.runtime.close }
  const { document } = instance.client.context
  await document.refresh()
  const id = createId()
  const result = await document.applyOperations([
    { kind: 'map.create', id, name: 'Created', conceptIds: [] },
  ])
  assert.equal(result.changed, true)
  assert.equal(host.store.getState().workspace.activeMapId, id)
  assert.equal(instance.runtime.signal.aborted, true)
  await assert.rejects(document.createMap('Late', []), { code: 'closed' })
  assert.equal(host.store.getState().workspace.maps.length, 2)
})

test('pending file work survives navigation but target deletion revokes it and prevents late effects', async (t) => {
  let resolve: (value: FileOpenResult) => void = () => {}
  let began: () => void = () => {}
  const started = new Promise<void>((done) => {
    began = done
  })
  const instance = fixture(() => {
    began()
    return new Promise((done) => {
      resolve = done
    })
  })
  t.after(instance.close)
  await instance.start()
  const result = instance.client.context.files.open({ extensions: ['json'], mimeTypes: [] })
  await started
  instance.host.store.setMap(instance.target)
  await instance.client.context.document.refresh()
  await assert.rejects(
    instance.client.context.files.open({ extensions: ['json'], mimeTypes: [] }),
    { code: 'unavailable' },
  )
  instance.host.store.deleteMap(instance.target)
  await assert.rejects(result, { code: 'closed' })
  assert.equal(instance.failures[0].code, 'stale-context')
  resolve({ name: 'late.json', mediaType: 'application/json', text: '{}' })
  await assert.rejects(
    instance.client.context.document.applyOperations([
      { kind: 'concept.label', id: 'urn:a', value: 'Late' },
    ]),
    { code: 'closed' },
  )
  assert.equal(instance.host.store.getState().graph.concepts[0].label, 'A')
})

test('initialization timeout identifies the plugin and closes its extension channel', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const instance = fixture()
  t.after(instance.close)
  t.mock.timers.tick(runtimeLimits.initialization)
  assert.equal(instance.runtime.signal.aborted, true)
  assert.equal(instance.failures[0].code, 'timeout')
  assert.match(instance.failures[0].message, /nesso-plugin-example/)
})

test('host deadlines revoke running actions and pause only within the bounded file interaction budget', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const running = fixture()
  t.after(running.close)
  await running.start()
  t.mock.timers.tick(runtimeLimits.command)
  assert.equal(running.runtime.signal.aborted, true)
  assert.equal(running.failures[0].code, 'timeout')
  let began: () => void = () => {}
  const started = new Promise<void>((resolve) => {
    began = resolve
  })
  const waiting = fixture(() => {
    began()
    return new Promise(() => {})
  })
  t.after(waiting.close)
  await waiting.start()
  const result = waiting.client.context.files.open({ extensions: ['json'], mimeTypes: [] })
  const rejected = assert.rejects(result, { code: 'closed' })
  await started
  t.mock.timers.tick(runtimeLimits.command)
  assert.equal(waiting.runtime.signal.aborted, false)
  t.mock.timers.tick(runtimeLimits.interaction - runtimeLimits.command)
  await rejected
  assert.equal(waiting.runtime.signal.aborted, true)
  assert.equal(waiting.failures[0].code, 'timeout')
})

test('storage capability authorizes listing and single writes independently of graph revisions and history', async (t) => {
  const denied = fixture()
  t.after(denied.close)
  await denied.start()
  await assert.rejects(denied.client.context.storage.list(), { code: 'denied' })
  await assert.rejects(denied.client.context.storage.set('settings', null), { code: 'denied' })
  await assert.rejects(denied.client.context.storage.delete('settings'), { code: 'denied' })
  const writable = fixture(undefined, ['concept.label'], ['storage'])
  t.after(writable.close)
  await writable.start()
  const before = writable.host.store.getState()
  const snapshot = writable.client.context.document.getState()
  assert.deepEqual(await writable.client.context.storage.list(), [])
  const result = writable.client.context.storage.set('settings', { retention: 0.9 })
  assert.equal(writable.host.store.getState(), before)
  assert.equal(await result, true)
  assert.equal(writable.host.store.getState().graph, before.graph)
  assert.equal(writable.host.store.getState().history, before.history)
  assert.equal(writable.client.context.document.getState(), snapshot)
  await writable.client.context.document.setConceptLabel('urn:a', 'Still current')
  assert.equal(await writable.client.context.storage.set('settings', { retention: 0.9 }), false)
  await assert.rejects(
    writable.client.context.storage.set('bad', null, { kind: 'concept', id: 'urn:missing' }),
    {
      code: 'invalid-input',
    },
  )
  await assert.rejects(
    writable.client.context.storage.set('bad', null, { kind: 'concept', id: 'relative' }),
    {
      code: 'invalid-input',
    },
  )
  assert.equal(
    await writable.client.context.storage.delete('settings', { kind: 'concept', id: 'relative' }),
    false,
  )
  assert.equal(await writable.client.context.storage.delete('settings'), true)
  assert.deepEqual(await writable.client.context.storage.list(), [])
  const scope = { kind: 'map', id: writable.host.store.createMap('Project', ['urn:a']) } as const
  const { storage } = writable.client.context
  assert.equal(await storage.set('notes', 'Project', scope), true)
  assert.deepEqual(await storage.list(), [{ key: 'notes', value: 'Project', scope }])
  assert.equal(await storage.delete('notes', scope), true)
  assert.deepEqual(await storage.list(), [])
})

test('storage namespaces follow granted package identity, synchronize across instances and reject stale writes without retries', async (t) => {
  const capabilities = ['storage']
  const first = fixture(undefined, [], capabilities)
  const second = fixture(undefined, [], capabilities, first.host)
  const other = fixture(undefined, [], capabilities, first.host, 'nesso-plugin-other')
  for (const instance of [first, second, other]) {
    t.after(instance.close)
    await instance.start()
  }
  const firstStorage = first.client.context.storage
  const secondStorage = second.client.context.storage
  assert.deepEqual(await firstStorage.list(), [])
  assert.equal(await firstStorage.set('settings', { enabled: true }), true)
  assert.equal(
    await firstStorage.set('progress', { count: 1 }, { kind: 'concept', id: 'urn:b' }),
    true,
  )
  const shared = await secondStorage.list()
  assert.equal(shared.length, 2)
  assert.ok(shared.every((record) => !('pluginId' in record)))
  assert.deepEqual(await other.client.context.storage.list(), [])
  await firstStorage.set('settings', { enabled: false })
  const before = first.host.store.getState()
  await assert.rejects(secondStorage.set('settings', { enabled: true }), { code: 'stale-state' })
  await second.client.context.document.refresh()
  await assert.rejects(secondStorage.delete('settings'), { code: 'stale-state' })
  assert.equal(first.host.store.getState(), before)
  assert.deepEqual((await secondStorage.list()).find(({ key }) => key === 'settings')?.value, {
    enabled: false,
  })
  assert.equal(await secondStorage.set('settings', { enabled: true }), true)
  await other.client.context.storage.set('settings', 'private')
  assert.equal((await firstStorage.list()).length, 2)
  assert.deepEqual(await other.client.context.storage.list(), [
    { key: 'settings', value: 'private' },
  ])
})

test('storage initializes the write baseline lazily and rejects overlapping writes without retries', async (t) => {
  const host = createNessoStore(graph)
  host.store.applyOperations([
    {
      kind: 'plugin-storage.set',
      pluginId: 'nesso-plugin-example',
      local: false,
      documentId: host.store.getState().documentId,
      revision: 0,
      record: { key: 'settings', value: 'saved' },
    },
  ])
  const instance = fixture(undefined, [], ['storage'], host)
  t.after(instance.close)
  await instance.start()
  const { storage } = instance.client.context
  assert.equal(await storage.set('settings', 'first'), true)
  const results = await Promise.allSettled([
    storage.set('settings', 'second'),
    storage.delete('settings'),
  ])
  assert.deepEqual(results[0], { status: 'fulfilled', value: true })
  assert.equal(results[1].status, 'rejected')
  assert.ok(results[1].reason instanceof PluginError)
  assert.equal(results[1].reason.code, 'stale-state')
  assert.equal(await storage.delete('settings'), true)
  assert.deepEqual(await storage.list(), [])
})

test('raw storage identity injection and internal store mutations are rejected without effects', async (t) => {
  for (const [method, params] of [
    ['storage.list', { pluginId: 'nesso-plugin-other' }],
    ['storage.set', { documentId: 'urn:other', revision: 0, key: 'x', value: 0 }],
    [
      'document.applyOperations',
      {
        revision: 0,
        operations: [
          {
            kind: 'plugin-storage.set',
            pluginId: 'nesso-plugin-other',
            documentId: 'urn:other',
            revision: 0,
            record: { key: 'x', value: 0 },
          },
        ],
      },
    ],
    ['storage.set', { revision: 0, key: 'bad', value: undefined }],
  ]) {
    const instance = fixture(undefined, [], ['storage'])
    t.after(instance.close)
    await instance.start()
    const before = instance.host.store.getState()
    instance.channel.port2.postMessage({
      type: 'request',
      id: 1000,
      contextId: base.contextId,
      method,
      params,
    })
    await assert.rejects(instance.client.context.storage.list(), { code: 'closed' })
    assert.equal(instance.failures[0].code, 'invalid-input')
    assert.equal(instance.host.store.getState(), before)
  }
})

test('storage requests cannot publish after channel revocation or document replacement', async (t) => {
  const instance = fixture(undefined, [], ['storage'])
  t.after(instance.close)
  await instance.start()
  const before = instance.host.store.getState()
  const pending = instance.client.context.storage.set('late', 1)
  const rejected = assert.rejects(pending, { code: 'closed' })
  instance.runtime.close()
  await rejected
  assert.equal(instance.host.store.getState(), before)
  const reset = fixture(undefined, [], ['storage'])
  t.after(reset.close)
  await reset.start()
  await reset.client.context.storage.set('saved', 1)
  reset.host.store.resetGraph()
  await assert.rejects(reset.client.context.storage.set('late', 2), { code: 'closed' })
  assert.deepEqual(reset.host.store.getState().pluginStorage, [])
})
