import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { aiTools, type AiDocumentation, type AiEffects, type AiResult } from '@nesso-how/ai'
import type { McpBridge, McpEvent, McpState } from '../../electron/mcp/bridge.ts'
import { createNessoStore } from '../store/create.ts'
import type { PluginPackageInput } from '@nesso-how/plugin/package'
import { NessoError } from '@nesso-how/errors'
import { relationKey } from '@nesso-how/schema'
import { connectMcpHost, mcpIssueText, mcpStatus, setMcpEnabled, watchMcpState } from './mcp.ts'
import type { AiPlugins } from './plugins.ts'

const fixture = (enabled = false, failure?: 'result' | 'reject') => {
  const host = createNessoStore({
    concepts: [{ id: 'urn:one', label: 'One' }],
    relations: [],
    relationTypes: [],
  })
  if (enabled) host.store.applyOperations([{ kind: 'preferences.mcpEnabled', value: true }])
  let listener: (event: McpEvent) => void = () => {}
  let busy = false
  const replies = new Map<string, AiResult<unknown>>()
  const attempts: boolean[] = []
  const errors: string[] = []
  let disconnected = false
  const state = {
    url: 'http://127.0.0.1:3210/mcp',
    token: '0'.repeat(64),
    changing: false,
    configFiles: {},
  }
  const bridge: McpBridge = {
    getState: async () => ({
      value: { ...state, running: false },
    }),
    setEnabled: async (enabled) => {
      attempts.push(enabled)
      if (failure === 'reject') throw new Error('Disconnected')
      if (failure === 'result') return { issues: [{ path: 'mcp', message: 'Port unavailable' }] }
      return { value: { ...state, running: enabled } }
    },
    copyUrl: async () => ({ value: true }),
    copyToken: async () => ({ value: true }),
    regenerateAccess: async () => ({
      value: { ...state, running: false },
    }),
    connect: async () => ({ value: true }),
    subscribeState: () => () => {},
    subscribeTools: (next) => {
      listener = next
      return () => {
        listener = () => {}
      }
    },
    disconnect: () => {
      disconnected = true
    },
    reply: (id, result) => {
      replies.set(id, result)
    },
  }
  let approval: ReturnType<typeof Promise.withResolvers<boolean>> | undefined
  const approve = (_input: unknown, signal: AbortSignal) => {
    const pending = Promise.withResolvers<boolean>()
    approval = pending
    signal.addEventListener('abort', () => pending.resolve(false), { once: true })
    return pending.promise
  }
  const documentation = Object.fromEntries(
    aiTools.read_docs.inputSchema.shape.topic.options.map((topic) => [topic, `# ${topic}`]),
  ) as AiDocumentation
  const proposals: { input: PluginPackageInput; replacing?: string; signal: AbortSignal }[] = []
  let proposal: ReturnType<typeof Promise.withResolvers<{ contentId: string } | null>> | undefined
  const plugins: AiPlugins = {
    list: () => [],
    locate: (_name, contentId) => {
      if (contentId !== 'c'.repeat(64))
        throw new NessoError([{ path: 'contentId', message: 'Different build' }])
      return { x: 1, y: 2, width: 3, height: 4 }
    },
    propose: (input, replacing, signal) => {
      proposals.push({ input, replacing, signal })
      proposal = Promise.withResolvers()
      return proposal.promise.then(
        (installed) => installed && { name: 'nesso-plugin-local', version: '1.1.0', ...installed },
      )
    },
  }
  const dispose = connectMcpHost(
    bridge,
    host,
    approve,
    approve,
    () => busy,
    documentation,
    (message) => {
      errors.push(message)
    },
    plugins,
  )
  const decide = (approved: boolean) => {
    assert.ok(approval)
    approval.resolve(approved)
    approval = undefined
  }
  return {
    host,
    bridge,
    attempts,
    errors,
    disconnected: () => disconnected,
    replies,
    dispose,
    decide,
    awaitingApproval: () => !!approval,
    emit: (event: McpEvent) => listener(event),
    proposals,
    settle: (installed: { contentId: string } | null | Error) => {
      assert.ok(proposal)
      if (installed instanceof Error) proposal.reject(installed)
      else proposal.resolve(installed)
    },
    setBusy: () => {
      busy = true
    },
  }
}

test('MCP restores the desired state, and disconnecting never disables automatic startup', async () => {
  for (const enabled of [false, true]) {
    const f = fixture(enabled)
    await setImmediate()
    assert.deepEqual(f.attempts, enabled ? [true] : [])
    const before = f.host.store.getState()
    f.dispose()
    assert.equal(f.disconnected(), true)
    assert.equal(f.host.store.getState(), before)
  }
})

test('MCP startup failures are reported without clearing the preference, and can be retried or disabled', async () => {
  for (const failure of ['result', 'reject'] as const) {
    const f = fixture(true, failure)
    await setImmediate()
    assert.equal(f.errors.length, 1)
    assert.equal(f.host.store.getState().preferences.mcpEnabled, true)
    await setMcpEnabled(f.bridge, f.host.store, true).catch(() => {})
    assert.equal(f.host.store.getState().preferences.mcpEnabled, true)
    await setMcpEnabled(f.bridge, f.host.store, false).catch(() => {})
    assert.equal(f.host.store.getState().preferences.mcpEnabled, false)
    assert.deepEqual(f.attempts, [true, true, false])
    f.dispose()

    const disconnected = fixture(true, failure)
    disconnected.dispose()
    await setImmediate()
    assert.deepEqual(disconnected.errors, [])
  }
})

test('MCP reads are immediate; edits and shared history require consent and reject concurrent requests', async () => {
  const f = fixture()
  f.host.registerVocab({
    id: 'test',
    defaultTypeId: 'urn:links',
    relationTypes: [{ id: 'urn:links', label: 'links' }],
  })
  f.host.store.setSelection([{ kind: 'concept', id: 'urn:one' }])
  const before = f.host.store.getState()
  await f.emit({ type: 'tool', id: 'read', name: 'concepts', input: {} })
  assert.deepEqual(f.replies.get('read'), {
    value: { items: before.graph.concepts, total: 1, nextOffset: null },
  })
  const topics = aiTools.read_docs.inputSchema.shape.topic.options
  assert.deepEqual(topics, [
    'nesso',
    'guide',
    'ai',
    'plugin',
    'plugin-example',
    'schema',
    'concept-map',
    'knowledge-graph',
    'ui',
  ])
  for (const topic of topics) {
    await f.emit({ type: 'tool', id: 'docs', name: 'read_docs', input: { topic } })
    assert.deepEqual(f.replies.get('docs'), { value: { topic, content: `# ${topic}` } })
  }
  for (const input of [
    { topic: 'unknown' },
    { topic: '../README.md' },
    { topic: 'nesso', path: 'README.md' },
  ]) {
    await f.emit({ type: 'tool', id: 'invalid-docs', name: 'read_docs', input })
    assert.ok('issues' in f.replies.get('invalid-docs')!)
  }
  assert.equal(f.host.store.getState(), before)
  assert.equal(f.awaitingApproval(), false)
  const pending = f.emit({
    type: 'tool',
    id: 'edit',
    name: 'edit',
    input: {
      operations: [
        { kind: 'concept.add', id: 'urn:standalone' },
        { kind: 'concept.add', id: 'urn:linked' },
        { kind: 'relation.connect', source: 'urn:one', target: 'urn:linked' },
      ],
    },
  })
  assert.equal(f.host.store.getState(), before)
  assert.equal(f.replies.has('edit'), false)
  await f.emit({ type: 'tool', id: 'concurrent', name: 'context', input: {} })
  assert.ok('issues' in f.replies.get('concurrent')!)
  f.decide(true)
  await pending
  const { status, effects } = (
    f.replies.get('edit') as { value: { status: string; effects: AiEffects } }
  ).value
  assert.equal(status, 'applied')
  assert.equal(effects.concepts.added, 2)
  assert.equal(effects.relations.added, 1)
  assert.deepEqual(f.host.store.getState().graph.relations, [
    { source: 'urn:one', predicate: 'urn:links', target: 'urn:linked' },
  ])
  assert.equal(f.host.store.getState().conversation, before.conversation)
  const staleUndo = f.emit({
    type: 'tool',
    id: 'stale-undo',
    name: 'history',
    input: { action: 'undo' },
  })
  f.host.store.setSelection([])
  const afterSelection = f.host.store.getState()
  f.decide(true)
  await staleUndo
  assert.deepEqual(f.replies.get('stale-undo'), {
    issues: [{ path: 'ai.stale', message: 'Document or context changed; start a new turn' }],
  })
  assert.equal(f.host.store.getState(), afterSelection)
  const undo = f.emit({ type: 'tool', id: 'undo', name: 'history', input: { action: 'undo' } })
  f.decide(true)
  await undo
  assert.deepEqual(f.host.store.getState().graph, before.graph)
  assert.equal('changes' in (f.replies.get('undo') as { value: object }).value, false)
  const emptyUndo = f.emit({
    type: 'tool',
    id: 'empty',
    name: 'history',
    input: { action: 'undo' },
  })
  f.decide(true)
  await emptyUndo
  assert.equal((f.replies.get('empty') as { value: { status: string } }).value.status, 'unchanged')
  f.setBusy()
  await f.emit({ type: 'tool', id: 'chat', name: 'context', input: {} })
  assert.ok('issues' in f.replies.get('chat')!)
  f.dispose()
})

test('MCP lists plugins and reports local proposals as installed, cancelled or failed without touching the document', async () => {
  const f = fixture()
  const before = f.host.store.getState()
  await f.emit({ type: 'tool', id: 'list', name: 'plugins', input: {} })
  assert.deepEqual(f.replies.get('list'), { value: { items: [] } })
  for (const [id, contentId, expected] of [
    ['visible', 'c'.repeat(64), { value: { x: 1, y: 2, width: 3, height: 4 } }],
    ['stale', 'd'.repeat(64), { issues: [{ path: 'contentId', message: 'Different build' }] }],
  ] as const) {
    await f.emit({
      type: 'tool',
      id,
      name: 'capture_plugin_panel',
      input: { name: 'nesso-plugin-local', contentId },
    })
    assert.deepEqual(f.replies.get(id), expected)
  }
  const received = {
    manifest: { name: 'nesso-plugin-local', version: '1.1.0' },
    files: [{ path: 'dist/index.js', bytes: new TextEncoder().encode('export const create') }],
  }
  const issues = [{ path: 'manifest.nesso', message: 'Invalid manifest' }]
  const contentId = 'b'.repeat(64)
  for (const [outcome, expected] of [
    [
      { contentId },
      { status: 'installed', name: 'nesso-plugin-local', version: '1.1.0', contentId },
    ],
    [null, { status: 'cancelled' }],
    [new NessoError(issues), { status: 'failed', issues }],
    ['cancel', { status: 'cancelled' }],
  ] as const) {
    const pending = f.emit({
      type: 'tool',
      id: 'propose',
      name: 'propose_plugin',
      input: { package: received, replacing: 'a'.repeat(64) },
    })
    const request = f.proposals.at(-1)!
    if (outcome === 'cancel') {
      await f.emit({ type: 'cancel', id: 'propose' })
      assert.equal(request.signal.aborted, true)
      f.settle(new Error('Cancelled'))
    } else f.settle(outcome)
    await pending
    assert.deepEqual(f.replies.get('propose'), { value: expected })
  }
  assert.deepEqual(
    f.proposals.map(({ input, replacing }) => [input, replacing]),
    Array(4).fill([received, 'a'.repeat(64)]),
  )
  assert.equal(f.host.store.getState(), before)
  f.dispose()
})

test(
  'MCP rejection, cancellation and disconnect cannot apply staged writes',
  { timeout: 5000 },
  async () => {
    for (const action of ['reject', 'cancel', 'dispose']) {
      const f = fixture()
      const before = f.host.store.getState()
      const pending = f.emit({
        type: 'tool',
        id: 'edit',
        name: 'edit',
        input: { operations: [{ kind: 'concept.label', id: 'urn:one', value: 'Staged' }] },
      })
      if (action === 'reject') f.decide(false)
      else if (action === 'cancel') await f.emit({ type: 'cancel', id: 'edit' })
      else f.dispose()
      await pending
      assert.deepEqual(f.replies.get('edit'), { value: { status: 'cancelled' } })
      assert.equal(f.host.store.getState(), before)
      f.dispose()
    }
  },
)

test('MCP reports the approved changes after unrelated edits in the same map', async () => {
  const f = fixture()
  const { store } = f.host
  const links = { id: 'urn:links', label: 'collega' }
  const type = { id: 'urn:explains', label: 'spiega' }
  f.host.registerVocab({
    id: 'test',
    defaultTypeId: links.id,
    relationTypes: [
      { id: links.id, label: 'links', translations: { it: links.label } },
      { id: type.id, label: 'explains', translations: { it: type.label } },
    ],
  })
  store.setLocale('it')
  const other = store.addConcept()
  const relation = { source: 'urn:one', predicate: links.id, target: other }
  store.applyOperations([{ kind: 'relation.connect', source: relation.source, target: other }])
  const mapId = store.createMap('Pair', ['urn:one', other])
  const group = { id: 'urn:group', name: 'Group' }
  const previousId = relationKey(relation)
  const approvedPosition = { x: 100, y: 120 }
  const manualPosition = { x: -100, y: -120 }
  const pending = f.emit({
    type: 'tool',
    id: 'edit',
    name: 'edit',
    input: {
      operations: [
        { kind: 'concept.label', id: 'urn:one', value: 'Approved' },
        { kind: 'concept.position', id: 'urn:one', value: approvedPosition },
        { kind: 'relation.type', id: previousId, typeId: type.id },
        { kind: 'map-group.create', ...group },
        { kind: 'map.group', id: mapId, groupId: group.id },
      ],
    },
  })
  store.setSelection([{ kind: 'concept', id: 'urn:one' }])
  store.setConceptLabel(other, 'Manual')
  store.setConceptPosition(other, manualPosition)
  f.decide(true)
  await pending
  const { status, changes } = (
    f.replies.get('edit') as { value: { status: string; changes: unknown[] } }
  ).value
  assert.equal(status, 'applied')
  const source = { id: 'urn:one', label: 'Approved' }
  assert.deepEqual(changes, [
    { kind: 'concept.updated', ...source, previousLabel: 'One' },
    { kind: 'relationType.added', ...type },
    {
      kind: 'relation.updated',
      id: relationKey({ ...relation, predicate: type.id }),
      previousId,
      source,
      type,
      target: { id: other, label: 'Manual' },
      previousType: links,
    },
    { kind: 'map.updated', id: mapId, name: 'Pair', group, previousGroup: null },
    { kind: 'mapGroup.added', ...group },
  ])
  assert.deepEqual(
    store.getState().mapGraph.concepts.map(({ label, position }) => ({ label, position })),
    [
      { label: 'Approved', position: approvedPosition },
      { label: 'Manual', position: manualPosition },
    ],
  )
  f.dispose()
})

test('MCP rejects changed or invalid previews and accepts a fresh edit', async () => {
  for (const change of ['move-concept', 'leave-map']) {
    const f = fixture()
    const { store } = f.host
    store.createMap('Map', ['urn:one'])
    const position = { x: 100, y: 120 }
    const edit = {
      type: 'tool',
      id: 'edit',
      name: 'edit',
      input: { operations: [{ kind: 'concept.position', id: 'urn:one', value: position }] },
    } as const
    const pending = f.emit(edit)
    if (change === 'move-concept') store.setConceptPosition('urn:one', { x: 30, y: 40 })
    else store.setMap(null)
    const manual = store.getState()
    f.decide(true)
    await pending
    assert.deepEqual(f.replies.get('edit'), { value: { status: 'stale' } }, change)
    assert.equal(store.getState(), manual)
    if (change === 'move-concept') {
      const retry = f.emit(edit)
      f.decide(true)
      await retry
      assert.equal((f.replies.get('edit') as { value: { status: string } }).value.status, 'applied')
      assert.deepEqual(store.getState().mapGraph.concepts[0].position, position)
    }
    f.dispose()
  }
})

test('MCP rechecks pin-only changes while approval is pending', async () => {
  const f = fixture()
  const { store } = f.host
  const id = store.createMap('Map', ['urn:one'])
  const edit = {
    type: 'tool',
    id: 'edit',
    name: 'edit',
    input: { operations: [{ kind: 'map.pin', id, pinned: true }] },
  } as const
  const pending = f.emit(edit)
  store.setMapPinned(id, true)
  const manual = store.getState()
  f.decide(true)
  await pending
  assert.deepEqual(f.replies.get('edit'), { value: { status: 'stale' } })
  const retry = f.emit(edit)
  f.decide(true)
  await retry
  const unchanged = (f.replies.get('edit') as { value: { status: string } }).value
  assert.equal(unchanged.status, 'unchanged')
  assert.equal('changes' in unchanged, false)
  assert.equal(store.getState(), manual)
  f.dispose()
})

test('MCP approval does not carry over to a replacement document with the same edit delta', async () => {
  const f = fixture()
  const { store, previewOperations } = f.host
  const operations = [{ kind: 'map-group.create', id: 'urn:group', name: 'Study' }] as const
  const original = store.getState()
  const pending = f.emit({ type: 'tool', id: 'edit', name: 'edit', input: { operations } })
  store.resetGraph()
  const replacement = store.getState()
  assert.notEqual(replacement.documentId, original.documentId)
  assert.deepEqual(
    previewOperations(replacement, operations).delta,
    previewOperations(original, operations).delta,
  )
  f.decide(true)
  await pending
  assert.deepEqual(f.replies.get('edit'), { value: { status: 'stale' } })
  assert.equal(store.getState(), replacement)
  f.dispose()
})

test('MCP edit results keep changes that exactly fill the size budget and count the rest', async () => {
  const bulk = async (extra: number) => {
    const f = fixture()
    const ids = Array.from({ length: 120 }, (_, index) => `urn:${'c'.repeat(200)}${index}`)
    ids[ids.length - 1] += 'c'.repeat(extra)
    const operations = ids.map((id) => ({ kind: 'concept.add', id }))
    const pending = f.emit({ type: 'tool', id: 'edit', name: 'edit', input: { operations } })
    f.decide(true)
    await pending
    f.dispose()
    return (f.replies.get('edit') as { value: { changes: unknown[]; more?: number } }).value
  }
  const room = 32_000 - JSON.stringify(await bulk(0)).length
  const exact = await bulk(room)
  assert.equal(JSON.stringify(exact).length, 32_000)
  assert.equal(exact.changes.length, 120)
  assert.equal('more' in exact, false)
  const over = await bulk(room + 1)
  assert.ok(JSON.stringify(over).length <= 32_000)
  assert.deepEqual([over.changes.length, over.more], [119, 1])
})

test('MCP status prefers live updates over the initial snapshot and stops after unwatching', async () => {
  const state = {
    url: 'http://127.0.0.1:3210/mcp',
    token: '0'.repeat(64),
    changing: false,
    configFiles: {},
  }
  const watch = (snapshot: () => Promise<AiResult<McpState>>) => {
    let listener: (state: McpState) => void = () => {}
    let subscribed = false
    const updates: McpState[] = []
    const failures: (string | undefined)[] = []
    const unwatch = watchMcpState(
      {
        getState: snapshot,
        subscribeState: (next) => {
          listener = next
          subscribed = true
          return () => {
            subscribed = false
          }
        },
      },
      (next) => updates.push(next),
      (issue) => failures.push(issue),
    )
    return {
      emit: (next: McpState) => listener(next),
      unwatch,
      updates,
      failures,
      subscribed: () => subscribed,
    }
  }

  const stopped = { ...state, running: false }
  const running = { ...state, running: true }
  const initial = watch(async () => ({ value: stopped }))
  await setImmediate()
  assert.deepEqual(initial.updates, [stopped])

  const snapshot = Promise.withResolvers<AiResult<McpState>>()
  const live = watch(() => snapshot.promise)
  live.emit(running)
  snapshot.resolve({ value: stopped })
  await setImmediate()
  assert.deepEqual(live.updates, [running])

  const issue = watch(async () => ({ issues: [{ path: 'mcp', message: 'Unavailable' }] }))
  const rejected = watch(() => Promise.reject(new Error('Disconnected')))
  const unwatched = watch(async () => ({ value: stopped }))
  unwatched.unwatch()
  await setImmediate()
  assert.deepEqual(issue.failures, ['Unavailable'])
  assert.deepEqual(rejected.failures, [undefined])
  assert.deepEqual([unwatched.updates, unwatched.subscribed()], [[], false])

  assert.deepEqual(
    [
      mcpStatus(null, false),
      mcpStatus(null, true),
      mcpStatus(running, false),
      mcpStatus({ ...running, changing: true }, true),
    ],
    ['mcpStopped', 'mcpNotRunning', 'mcpRunning', 'aiSettingsWorking'],
  )
  assert.equal(
    mcpIssueText('mcpPortUnavailable\nUntrusted request', (key) => `${key}.`),
    'mcpPortUnavailable.\nUntrusted request',
  )
})
