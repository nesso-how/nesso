import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ExtensionState } from '@nesso-how/plugin'
import { cues } from './cues.ts'

const id = (name: string) => `https://example.com/${name}`

test('cues group concepts by relation type and direction', () => {
  const graph: ExtensionState['mapGraph'] = {
    concepts: [],
    relationTypes: [{ id: id('causes'), label: 'causes' }],
    relations: [
      { id: 'r1', source: id('a'), predicate: id('causes'), target: id('b') },
      { id: 'r2', source: id('c'), predicate: id('causes'), target: id('a') },
      { id: 'r3', source: id('a'), predicate: id('causes'), target: id('c') },
    ],
  }
  assert.deepEqual(
    cues(id('a'), { mapGraph: graph, activeVocab: null, locale: 'en' }).map(
      ({ outgoing, label, others }) => [outgoing, label, others],
    ),
    [
      [true, 'causes', [id('b'), id('c')]],
      [false, 'causes', [id('c')]],
    ],
  )
})

test('review uses Italian relation labels without changing stored labels', () => {
  const type = { id: id('causes'), label: 'causes' }
  const state: Pick<ExtensionState, 'mapGraph' | 'activeVocab' | 'locale'> = {
    locale: 'it',
    activeVocab: {
      id: 'example',
      defaultTypeId: type.id,
      relationTypes: [{ ...type, translations: { it: 'causa' } }],
    },
    mapGraph: {
      concepts: [],
      relationTypes: [type],
      relations: [{ id: 'r4', source: id('a'), predicate: type.id, target: id('b') }],
    },
  }
  assert.equal(cues(id('a'), state)[0].label, 'causa')
  assert.equal(state.mapGraph.relationTypes[0].label, 'causes')
})
