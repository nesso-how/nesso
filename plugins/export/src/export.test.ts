import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPluginWrites,
  themeTokens,
  type ExtensionContext,
  type ExtensionState,
  type FileSaveOptions,
} from '@nesso-how/plugin/runtime'
import { parseGraph } from '@nesso-how/schema'
import { create } from './index.ts'

test('export uses only the supplied target graph and notifies after accepted saves, not cancellation or failure', async (context) => {
  const state: ExtensionState = {
    locale: 'it',
    theme: Object.fromEntries(themeTokens.map((token) => [token, ''])),
    colorScheme: 'light',
    mapGraph: {
      concepts: [
        { id: 'urn:concept', label: 'One', position: { x: 0, y: 0 }, strikethrough: true },
        { id: 'urn:other', label: 'Two', position: { x: 160, y: 0 } },
      ],
      relations: [
        {
          id: 'urn:relation',
          source: 'urn:concept',
          predicate: 'urn:links',
          target: 'urn:other',
          bend: 0.25,
        },
      ],
      relationTypes: [{ id: 'urn:links', label: 'links' }],
    },
    targetMapId: 'urn:map',
    selected: [],
    activeVocab: null,
    workspace: {
      activeMapId: 'urn:another',
      maps: [{ id: 'urn:map', name: 'Test map', notes: '- [x] Share', pinned: false }],
    },
  }
  let finish: (value: { saved: boolean }) => void = () => {}
  const save = context.mock.fn(
    (_options: FileSaveOptions) =>
      new Promise<{ saved: boolean }>((resolve) => {
        finish = resolve
      }),
  )
  const notify = context.mock.fn(
    async (_value: Parameters<ExtensionContext['notifications']['notify']>[0]) => {},
  )
  const noStorage = async () => assert.fail('Export must not access plugin storage')
  const api: ExtensionContext = {
    document: {
      ...createPluginWrites(async () => assert.fail('Export must not write')),
      getState: () => state,
      refresh: async () => state,
      subscribe: () => () => {},
      applyOperations: async () => assert.fail('Export must not write'),
    },
    files: { open: async () => assert.fail('Export must not open files'), save },
    images: { renderCanvas: async () => assert.fail('JSON-LD export must not render images') },
    storage: { list: noStorage, set: noStorage, delete: noStorage },
    notifications: { notify },
    signal: new AbortController().signal,
  }
  const [command] = create().commands ?? []
  assert.ok(command)
  assert.equal(save.mock.callCount(), 0)
  assert.equal(command.id, 'export')
  const exporting = command.run(api)
  await Promise.resolve()
  assert.equal(save.mock.callCount(), 1)
  assert.equal(notify.mock.callCount(), 0)
  finish({ saved: true })
  await exporting
  assert.equal(save.mock.calls[0].arguments[0].name, 'nesso-test-map.jsonld')
  assert.equal(save.mock.calls[0].arguments[0].mediaType, 'application/ld+json')
  const written = save.mock.calls[0].arguments[0]
  assert.ok('text' in written && written.text.includes('urn:concept'))
  const exported = parseGraph(JSON.parse(written.text))
  assert.equal(exported.maps[0].members[0].strikethrough, true)
  assert.equal(exported.maps[0].notes, '- [x] Share')
  assert.deepEqual(exported.graph.relations, [
    { source: 'urn:concept', predicate: 'urn:links', target: 'urn:other' },
  ])
  assert.deepEqual(
    exported.maps[0].relationBends,
    state.mapGraph.relations.map(({ source, predicate, target, bend }) => ({
      source,
      predicate,
      target,
      bend,
    })),
  )
  assert.deepEqual(notify.mock.calls[0].arguments[0].title, {
    en: 'Map exported',
    es: 'Mapa exportado',
    it: 'Mappa esportata',
    'pt-BR': 'Mapa exportado',
    'zh-CN': '导图已导出',
  })
  save.mock.mockImplementationOnce(async () => ({ saved: false }))
  await command.run(api)
  assert.equal(notify.mock.callCount(), 1)
  save.mock.mockImplementationOnce(async () => {
    throw new Error('Unavailable')
  })
  await assert.rejects(async () => command.run(api))
  assert.equal(notify.mock.callCount(), 1)
})
