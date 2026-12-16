import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { aiTools, type AiDocumentation, type AiEffects, type AiResult } from '@nesso-how/ai'
import type { McpBridge, McpEvent, McpState } from '../../electron/mcp/bridge.ts'
import { createNessoStore } from '../store/create.ts'
import type { PluginPackageInput } from '@nesso-how/plugin/package'
import { NessoError } from '@nesso-how/errors'
import { createTranslator } from '@nesso-how/i18n'
import { relationKey } from '@nesso-how/schema'
import type { ToastItem } from '@nesso-how/ui'
import { createNotifications } from '../notifications/create.ts'
import { historyLimit } from '../store/history.ts'
import en from '../i18n/en.json' with { type: 'json' }
import zhCN from '../i18n/zh-CN.json' with { type: 'json' }
import { createAiApproval, createAiHistoryApproval } from './approval.ts'
import { editDetails, summarizeEdit } from './edit-summary.ts'
import { connectMcpHost, mcpIssueText, mcpStatus, setMcpEnabled, watchMcpState } from './mcp.ts'
import type { AiPlugins } from './plugins.ts'
import { createAiUndo } from './undo.ts'
import { isVisibleEdit } from './visibility.ts'

const t = createTranslator(en)('en')
const detailText = ({ details }: Pick<ToastItem, 'details'>) =>
  details?.preview.map(({ text }) => text)

const fixture = (enabled = false, failure?: 'result' | 'reject') => {
  const host = createNessoStore({
    concepts: [{ id: 'urn:one', label: 'One' }],
    relations: [],
    relationTypes: [],
  })
  if (enabled) host.store.applyOperations([{ kind: 'preferences.mcpEnabled', value: true }])
  let listener: (event: McpEvent) => void = () => {}
  const replies = new Map<string, AiResult<unknown>>()
  const attempts: boolean[] = []
  const errors: string[] = []
  let disconnected = false
  const state = {
    command: '/Applications/Nesso.app/Contents/MacOS/Nesso mcp',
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
    copyCommand: async () => ({ value: true }),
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
  const notifications = createNotifications()
  const approval = () => notifications.getSnapshot().find(({ tone }) => tone === 'confirmation')
  const dispose = connectMcpHost(
    bridge,
    host,
    createAiApproval(notifications.api, () => t),
    createAiHistoryApproval(notifications.api, () => t),
    createAiUndo(host.store, notifications, () => t),
    documentation,
    (message) => {
      errors.push(message)
    },
    plugins,
  )
  const decide = (approved: boolean) => {
    const request = approval()
    assert.ok(request?.tone === 'confirmation')
    const action = approved ? request.action : request.cancelAction
    action.onClick()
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
    awaitingApproval: () => !!approval(),
    toasts: notifications.getSnapshot,
    dismiss: notifications.api.dismiss,
    emit: (event: McpEvent) => listener(event),
    proposals,
    settle: (installed: { contentId: string } | null | Error) => {
      assert.ok(proposal)
      if (installed instanceof Error) proposal.reject(installed)
      else proposal.resolve(installed)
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

test('MCP reads and visible edits are immediate; other writes and history require consent and reject concurrent requests', async () => {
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
  await f.emit({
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
  assert.equal(f.awaitingApproval(), false)
  const { status, effects } = (
    f.replies.get('edit') as { value: { status: string; effects: AiEffects } }
  ).value
  assert.equal(status, 'applied')
  assert.equal(effects.concepts.added, 2)
  assert.equal(effects.relations.added, 1)
  assert.deepEqual(f.host.store.getState().graph.relations, [
    { source: 'urn:one', predicate: 'urn:links', target: 'urn:linked' },
  ])
  const group = f.emit({
    type: 'tool',
    id: 'group',
    name: 'edit',
    input: { operations: [{ kind: 'map-group.create', id: 'urn:group', name: 'Group' }] },
  })
  assert.equal(f.awaitingApproval(), true)
  await f.emit({ type: 'tool', id: 'concurrent', name: 'context', input: {} })
  assert.ok('issues' in f.replies.get('concurrent')!)
  f.decide(true)
  await group
  assert.equal((f.replies.get('group') as { value: { status: string } }).value.status, 'applied')
  assert.deepEqual(f.toasts().map(detailText), [
    [
      '2 new concepts: Concept 2; Concept 3',
      '1 new relation: One → Concept 3',
      '1 new map group: Group',
    ],
  ])
  f.host.store.setConceptLabel('urn:one', 'Manual')
  assert.deepEqual(f.toasts(), [])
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
  for (let step = 0; step < 3; step++) {
    const undo = f.emit({ type: 'tool', id: 'undo', name: 'history', input: { action: 'undo' } })
    f.decide(true)
    await undo
  }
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
  f.dispose()
})

test('MCP edits apply immediately only when every change shows on the active map or graph', () => {
  const { store, previewOperations, registerVocab } = createNessoStore({
    concepts: ['urn:one', 'urn:two', 'urn:three'].map((id) => ({ id, label: id })),
    relations: [],
    relationTypes: [],
  })
  registerVocab({
    id: 'test',
    defaultTypeId: 'urn:links',
    relationTypes: [{ id: 'urn:links', label: 'links' }],
  })
  store.applyOperations([{ kind: 'relation.connect', source: 'urn:one', target: 'urn:three' }])
  const [oneToThree] = store.getState().graph.relations
  const other = store.createMap('Other', ['urn:two', 'urn:three'])
  const active = store.createMap('Active', ['urn:one', 'urn:two'])
  const base = store.getState()
  assert.equal(base.workspace.activeMapId, active)
  const cases: [string, Parameters<typeof previewOperations>[1], boolean][] = [
    ['active concept', [{ kind: 'concept.label', id: 'urn:one', value: 'A' }], true],
    ['shared concept', [{ kind: 'concept.label', id: 'urn:two', value: 'A' }], true],
    ['hidden concept', [{ kind: 'concept.label', id: 'urn:three', value: 'A' }], false],
    ['position', [{ kind: 'concept.position', id: 'urn:one', value: { x: 1, y: 2 } }], true],
    ['delete from map', [{ kind: 'concept.delete', id: 'urn:two' }], true],
    ['remove everywhere', [{ kind: 'concept.remove', id: 'urn:two' }], false],
    ['new concept', [{ kind: 'concept.add', id: 'urn:four' }], true],
    [
      'visible relation',
      [{ kind: 'relation.connect', source: 'urn:one', target: 'urn:two' }],
      true,
    ],
    [
      'hidden relation',
      [{ kind: 'relation.connect', source: 'urn:two', target: 'urn:three' }],
      false,
    ],
    ['rename active', [{ kind: 'map.rename', id: active, name: 'A' }], true],
    ['rename other', [{ kind: 'map.rename', id: other, name: 'A' }], false],
    [
      'new map',
      [{ kind: 'map.create', id: 'urn:map', name: 'New', conceptIds: ['urn:three'] }],
      true,
    ],
    ['pin', [{ kind: 'map.pin', id: active, pinned: true }], false],
    ['group', [{ kind: 'map-group.create', id: 'urn:group', name: 'G' }], false],
    ['remove other', [{ kind: 'map.remove', id: other }], false],
    [
      'opened map',
      [
        { kind: 'map.activate', id: other },
        { kind: 'concept.position', id: 'urn:three', value: { x: 1, y: 2 } },
      ],
      true,
    ],
    [
      'left map',
      [
        { kind: 'map.activate', id: other },
        { kind: 'concept.position', id: 'urn:three', value: { x: 1, y: 2 } },
        { kind: 'map.activate', id: active },
      ],
      false,
    ],
    [
      'graph',
      [
        { kind: 'map.activate', id: null },
        { kind: 'concept.label', id: 'urn:three', value: 'A' },
      ],
      true,
    ],
    [
      'map from graph',
      [
        { kind: 'map.activate', id: null },
        { kind: 'map.rename', id: other, name: 'A' },
      ],
      false,
    ],
    [
      'new map from graph',
      [
        { kind: 'map.create', id: 'urn:map', name: 'New', conceptIds: [] },
        { kind: 'map.activate', id: null },
      ],
      false,
    ],
    [
      'relation to a concept leaving the map',
      [
        { kind: 'map.membership', mapId: active, conceptId: 'urn:one', included: false },
        { kind: 'relation.connect', source: 'urn:one', target: 'urn:two' },
      ],
      false,
    ],
    [
      'concept leaving the map',
      [
        { kind: 'map.membership', mapId: active, conceptId: 'urn:two', included: false },
        { kind: 'concept.label', id: 'urn:two', value: 'A' },
      ],
      false,
    ],
    [
      'relation never on the map',
      [
        { kind: 'map.membership', mapId: active, conceptId: 'urn:one', included: false },
        { kind: 'map.membership', mapId: active, conceptId: 'urn:three', included: true },
        { kind: 'relation.remove', id: relationKey(oneToThree) },
      ],
      false,
    ],
    [
      'relation on a new map',
      [
        { kind: 'map.create', id: 'urn:map', name: 'New', conceptIds: ['urn:two', 'urn:three'] },
        { kind: 'relation.connect', source: 'urn:two', target: 'urn:three' },
      ],
      true,
    ],
  ]
  for (const [name, operations, expected] of cases)
    assert.equal(isVisibleEdit({ base, ...previewOperations(base, operations) }), expected, name)
})

test('MCP undo toast covers recent AI changes until the user edits or it closes', async () => {
  const f = fixture()
  const { store } = f.host
  const before = store.getState()
  const edit = (id: string, concept: string) =>
    f.emit({
      type: 'tool',
      id,
      name: 'edit',
      input: { operations: [{ kind: 'concept.add', id: concept }] },
    })
  const history = (action: 'undo' | 'redo') =>
    f.emit({ type: 'tool', id: action, name: 'history', input: { action } })
  const asksApproval = async (action: 'undo' | 'redo') => {
    const pending = history(action)
    const asked = f.awaitingApproval()
    if (asked) f.decide(false)
    await pending
    return asked
  }
  const details = () => f.toasts().map(detailText)

  await edit('first', 'urn:two')
  const [first] = f.toasts()
  await f.emit({
    type: 'tool',
    id: 'second',
    name: 'edit',
    input: {
      operations: [
        { kind: 'concept.label', id: 'urn:one', value: 'AI' },
        { kind: 'concept.add', id: 'urn:three' },
      ],
    },
  })
  const [toast] = f.toasts()
  assert.equal(f.toasts().length, 1)
  assert.equal(toast.id, first.id)
  assert.deepEqual(
    [toast.tone, toast.duration, toast.title],
    ['info', 15_000, 'AI changes applied'],
  )
  const combined = ['2 new concepts: Concept 2; Concept 3', '1 concept renamed: One → AI']
  assert.deepEqual(details(), [combined])
  assert.equal(toast.details?.disclosure?.rows, undefined)
  store.setSelection([{ kind: 'concept', id: 'urn:one' }])
  assert.equal(f.toasts()[0], toast)

  assert.equal(await asksApproval('undo'), false)
  assert.equal(store.getState().graph.concepts[0].label, 'One')
  assert.deepEqual(details(), [['1 new concept: Concept 2']])
  assert.equal(await asksApproval('redo'), false)
  assert.deepEqual(details(), [combined])

  const [undoAll] = f.toasts()
  undoAll.action!.onClick()
  f.dismiss(undoAll.id)
  assert.deepEqual(store.getState().graph, before.graph)
  assert.equal(await asksApproval('redo'), true)

  await edit('user', 'urn:two')
  assert.deepEqual(details(), [['1 new concept: Concept 2']])
  store.setConceptLabel('urn:one', 'Manual')
  assert.deepEqual(f.toasts(), [])

  await edit('closed', 'urn:three')
  f.dismiss(f.toasts()[0].id)
  assert.equal(await asksApproval('undo'), true)

  await edit('own', 'urn:four')
  assert.equal(await asksApproval('undo'), false)
  assert.deepEqual(f.toasts(), [])
  assert.equal(await asksApproval('redo'), true)

  for (let index = 0; index < historyLimit; index++) await edit('limit', `urn:limit:${index}`)
  const [full] = f.toasts()
  assert.deepEqual(details(), [[`${historyLimit} new concepts`]])
  assert.equal(full.details?.disclosure?.rows?.[0].names?.length, historyLimit)
  await edit('limit', 'urn:limit:next')
  const newest = store.getState().graph.concepts.at(-1)!
  assert.deepEqual(details(), [[`1 new concept: ${newest.label}`]])
  assert.equal(f.toasts()[0].details?.disclosure?.rows, undefined)
  assert.notEqual(f.toasts()[0].id, full.id)
  f.dispose()
})

test('MCP approval and undo share the compact and complete lists of document changes', async () => {
  const f = fixture()
  const { store } = f.host
  f.host.registerVocab({
    id: 'test',
    defaultTypeId: 'urn:links',
    relationTypes: [{ id: 'urn:links', label: 'links' }],
  })
  const mapId = store.createMap('Pair', ['urn:one'])
  const other = store.addConcept()
  store.setConceptLabel(other, 'Two')
  const before = store.getState()
  const pending = f.emit({
    type: 'tool',
    id: 'bulk',
    name: 'edit',
    input: {
      operations: [
        ...['First', 'Second', 'Third'].flatMap((value) => [
          { kind: 'concept.add', id: `urn:${value}` },
          { kind: 'concept.label', id: `urn:${value}`, value },
        ]),
        { kind: 'relation.connect', source: 'urn:First', target: 'urn:Third', bend: 0.1 },
        { kind: 'concept.label', id: 'urn:one', value: '<b>Long name</b> followed by extra text' },
        { kind: 'map.pin', id: mapId, pinned: true },
        { kind: 'map-group.create', id: 'urn:one-group', name: 'Study' },
        { kind: 'map-group.create', id: 'urn:two-group', name: 'Work' },
        { kind: 'map.membership', mapId, conceptId: other, included: false },
      ],
    },
  })
  const [approval] = f.toasts()
  const rows = [
    '3 new concepts',
    '1 new relation: First → Third',
    '1 concept renamed: One → <b>Long name</b> followe…',
    '1 map pinned: Pair',
    'And 3 more changes',
  ]
  assert.equal(approval.tone, 'confirmation')
  assert.equal(store.getState(), before)
  assert.deepEqual(detailText(approval), rows)
  assert.deepEqual(
    approval.details?.disclosure?.rows?.map(({ text, names }) => [text, names]),
    [
      [rows[0], ['First', 'Second', 'Third']],
      ...rows.slice(1, 4).map((text) => [text, []]),
      ['2 new map groups: Study; Work', []],
      ['1 concept removed from a map: Two (Pair)', []],
    ],
  )
  f.decide(true)
  await pending
  assert.deepEqual(
    f.toasts().map(({ details }) => details),
    [approval.details],
  )
  f.dismiss(f.toasts()[0].id)
  await f.emit({
    type: 'tool',
    id: 'restore-membership',
    name: 'edit',
    input: { operations: [{ kind: 'map.membership', mapId, conceptId: other, included: true }] },
  })
  assert.deepEqual(f.toasts().map(detailText), [['1 concept added to a map: Two (Pair)']])
  f.dismiss(f.toasts()[0].id)

  const removal = f.emit({
    type: 'tool',
    id: 'remove-concept',
    name: 'edit',
    input: {
      operations: [
        { kind: 'map-group.create', id: 'urn:next-group', name: 'Next' },
        { kind: 'concept.remove', id: 'urn:First' },
      ],
    },
  })
  const [removalApproval] = f.toasts()
  assert.equal(removalApproval.tone, 'confirmation')
  assert.deepEqual(detailText(removalApproval), [
    '1 concept deleted: First',
    '1 relation deleted: First → Third',
    '1 new map group: Next',
  ])
  f.decide(true)
  await removal
  f.dispose()
})

test('MCP summaries hide map deletion side effects and localize names listed together', () => {
  const { store, previewOperations } = createNessoStore({
    concepts: [{ id: 'urn:one', label: 'One' }],
    relations: [],
    relationTypes: [],
  })
  const removed = store.createMap('Removed', ['urn:one'])
  const detached = store.createMap('Detached', ['urn:one'])
  const edited = store.createMap('Edited', ['urn:one'])
  store.applyOperations([
    { kind: 'map-group.create', id: 'urn:study', name: 'Study' },
    { kind: 'map-group.create', id: 'urn:work', name: 'Work' },
    { kind: 'map.group', id: detached, groupId: 'urn:study' },
    { kind: 'map.group', id: edited, groupId: 'urn:work' },
  ])
  const base = store.getState()
  const preview = previewOperations(base, [
    { kind: 'map.remove', id: removed },
    { kind: 'map-group.remove', id: 'urn:study' },
    { kind: 'map-group.remove', id: 'urn:work' },
    { kind: 'map.notes', id: edited, value: 'New notes' },
    { kind: 'map.create', id: 'urn:new-map', name: 'New', conceptIds: ['urn:one'] },
  ])
  const summaries = [summarizeEdit({ base, ...preview })]
  assert.deepEqual(
    editDetails(summaries, t).disclosure?.rows.map(({ text }) => text),
    [
      '1 map deleted: Removed',
      '2 map groups deleted: Study; Work',
      '1 new map: New',
      '1 map edited: Edited',
      '1 concept added to a map: One (New)',
    ],
  )
  const chinese = createTranslator(en, { 'zh-CN': zhCN })('zh-CN')
  assert.equal(editDetails(summaries, chinese).preview[1].text, '删除 2 个导图分组：Study；Work')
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
        input: { operations: [{ kind: 'map-group.create', id: 'urn:group', name: 'Staged' }] },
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
  assert.deepEqual(f.toasts().map(detailText), [
    [
      '1 concept renamed: One → Approved',
      `1 relation edited: Approved → Concept 2 (${type.label})`,
      '1 map edited: Pair',
      '1 new map group: Group',
    ],
  ])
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
    const mapId = store.createMap('Map', ['urn:one'])
    const position = { x: 100, y: 120 }
    const edit = {
      type: 'tool',
      id: 'edit',
      name: 'edit',
      input: {
        operations: [
          { kind: 'concept.position', id: 'urn:one', value: position },
          { kind: 'map.pin', id: mapId, pinned: true },
        ],
      },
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
  await f.emit(edit)
  assert.equal(f.awaitingApproval(), false)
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
    await f.emit({ type: 'tool', id: 'edit', name: 'edit', input: { operations } })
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
    command: '/Applications/Nesso.app/Contents/MacOS/Nesso mcp',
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
    mcpIssueText('mcpSocketUnavailable\nUntrusted request', (key) => `${key}.`),
    'mcpSocketUnavailable.\nUntrusted request',
  )
})
