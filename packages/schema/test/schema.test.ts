import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { NessoError } from '@nesso-how/errors'
import {
  parseGraph,
  relationKey,
  SchemaError,
  schemaContext,
  serializeGraph,
  validateGraph,
  type Graph,
} from '../src/index.ts'
import { migrateGraph } from '../src/migrations.ts'
import { graphArbitrary, mapsArbitrary } from './arbitraries.ts'

const predicate = 'https://example.org/relation/connects'
const subject = 'https://example.org/concept/one'
const targets = ['https://example.org/concept/two', 'https://example.org/concept/three']

const fixture = {
  '@context': { ...schemaContext, connects: { '@id': predicate, '@type': '@id' } },
  '@graph': [
    { '@id': predicate, '@type': 'rdf:Property', 'rdfs:label': 'connects' },
    {
      '@id': subject,
      'rdfs:label': 'One',
      position: { x: 10, y: 20 },
      'rdfs:comment': 'A definition.\nAn example.',
      color: '#E1ECDE',
      connects: targets.map((id) => ({ '@id': id })),
    },
    { '@id': targets[0], 'rdfs:label': 'Two', position: { x: 30, y: 40 } },
    { '@id': targets[1], 'rdfs:label': 'Three', position: { x: 50, y: 60 } },
  ],
}

const parse = (value: unknown) => parseGraph(value).graph

test('a graph with compact and custom predicates survives a JSON-LD round trip', () => {
  const graph = parse(fixture)
  assert.equal(graph.concepts[0].notes, 'A definition.\nAn example.')
  assert.deepEqual(Object.keys(graph.concepts[1]), ['id', 'label'])
  const custom = 'urn:uuid:82d7d311-382c-45ee-9ec6-7e3b247d489b'
  graph.relationTypes.push({ id: custom, label: 'supports' })
  graph.relations.push(...targets.map((target) => ({ source: subject, predicate: custom, target })))
  const original = structuredClone(graph)
  const serialized = serializeGraph(graph)
  assert.equal(serialized.schemaVersion, 4)
  const entry = (serialized['@graph'] as Record<string, unknown>[]).find(
    (entry) => entry['@id'] === subject,
  )!
  assert.equal(entry['rdfs:comment'], graph.concepts[0].notes)
  const { graph: restored, maps } = parseGraph(serialized)
  assert.deepEqual(maps, [])
  const { schemaVersion: _, ...unversioned } = serialized
  assert.deepEqual(parseGraph(unversioned), { graph, maps: [] })
  assert.deepEqual(graph, original)
  assert.deepEqual(restored.concepts, graph.concepts)
  assert.deepEqual(restored.relationTypes, graph.relationTypes)
  assert.deepEqual(
    restored.relations.map(relationKey).sort(),
    graph.relations.map(relationKey).sort(),
  )
})

test('generated graphs and maps survive a JSON-LD round trip and need no migration', () => {
  fc.assert(
    fc.property(
      graphArbitrary.chain((graph) => fc.tuple(fc.constant(graph), mapsArbitrary(graph))),
      ([expectedGraph, expectedMaps]) => {
        const { graph, maps } = structuredClone({ graph: expectedGraph, maps: expectedMaps })
        const serialized = serializeGraph(graph, maps)
        assert.deepEqual(graph, expectedGraph)
        assert.deepEqual(maps, expectedMaps)
        const expectedDocument = structuredClone(serialized)
        assert.deepEqual(migrateGraph(serialized), expectedDocument)
        assert.deepEqual(serialized, expectedDocument)
        const restored = parseGraph(serialized)
        const byRelationKey = (graph: Graph) => ({
          ...graph,
          relations: graph.relations.toSorted((a, b) =>
            relationKey(a).localeCompare(relationKey(b)),
          ),
        })
        assert.deepEqual(byRelationKey(restored.graph), byRelationKey(expectedGraph))
        assert.deepEqual(restored.maps, expectedMaps)
      },
    ),
  )
})

test('missing references are rejected instead of disappearing on export', () => {
  const graph = parse(fixture)
  graph.relations.push({ source: subject, predicate, target: 'urn:uuid:missing' })
  assert.match(
    validateGraph(graph)
      .map((issue) => issue.message)
      .join('\n'),
    /Unknown concept/,
  )
  assert.throws(() => serializeGraph(graph), /Unknown concept/)
})

test('parse failures report structured issues', () => {
  const broken = {
    ...fixture,
    '@graph': [
      ...fixture['@graph'],
      { '@id': 'urn:uuid:broken', 'rdfs:label': 'Broken', position: { x: 'bad', y: 0 } },
    ],
  }
  assert.throws(
    () => parseGraph(broken),
    (error: unknown) =>
      error instanceof SchemaError &&
      error.issues.some(({ path }) => path === '@graph[4].position.x'),
  )
})

test('graph structure is validated consistently and schema errors share the common error base', () => {
  const graph = parse(fixture)
  graph.concepts[0].label = undefined as never
  assert.ok(validateGraph(graph).length)
  assert.throws(
    () => serializeGraph(graph),
    (error) => error instanceof SchemaError && error instanceof NessoError,
  )
  for (const graph of [null, {}, { concepts: [null], relationTypes: [], relations: [] }])
    assert.ok(validateGraph(graph).length)
})

test('graph validation and serialization reject relative concept and relation-type identifiers', () => {
  for (const id of ['', 'relative', '/relative', '#fragment', '1invalid:scheme', 42]) {
    for (const kind of ['concepts', 'relationTypes'] as const) {
      const graph = parse(fixture)
      graph[kind][0].id = id as never
      assert.ok(
        validateGraph(graph).some(
          (issue) => issue.path === `${kind}[0].id` && /absolute IRI/.test(issue.message),
        ),
      )
      assert.throws(() => serializeGraph(graph), SchemaError)
    }
  }
})

test('relation types cannot reuse concept property keys at graph and JSON-LD boundaries', () => {
  for (const id of ['rdfs:label', 'rdfs:comment']) {
    const graph = parse(fixture)
    graph.relationTypes[0].id = id
    for (const relation of graph.relations) relation.predicate = id
    assert.ok(
      validateGraph(graph).some(
        (issue) => issue.path === 'relationTypes[0].id' && /Reserved/.test(issue.message),
      ),
    )
    assert.throws(() => serializeGraph(graph), SchemaError)
    assert.throws(
      () =>
        parseGraph({
          '@context': { ...schemaContext, connects: { '@id': id, '@type': '@id' } },
          '@graph': fixture['@graph'].map((entry) =>
            entry['@id'] === predicate ? { ...entry, '@id': id } : entry,
          ),
        }),
      SchemaError,
    )
  }
})

test('notes must be strings at graph and JSON-LD boundaries', () => {
  const graph = parse(fixture)
  graph.concepts[0].notes = 42 as never
  assert.throws(
    () => serializeGraph(graph),
    (error: unknown) =>
      error instanceof SchemaError && error.issues.some(({ path }) => path === 'concepts[0].notes'),
  )
  assert.throws(
    () =>
      parseGraph({
        ...fixture,
        '@graph': fixture['@graph'].map((entry) =>
          entry['@id'] === subject ? { ...entry, 'rdfs:comment': 42 } : entry,
        ),
      }),
    (error: unknown) =>
      error instanceof SchemaError &&
      error.issues.some(({ path }) => path === '@graph[1].rdfs:comment'),
  )
})

test('legacy documents preserve presentation and relation aliases when migrated', () => {
  const { connects: _, ...concept } = fixture['@graph'][1]
  const legacy = {
    '@context': {
      ...Object.fromEntries(
        Object.entries(fixture['@context']).filter(
          ([term]) => !['schemaVersion', 'Map', 'members', 'concept'].includes(term),
        ),
      ),
      schemaVersion: { '@id': predicate, '@type': '@id' },
      View: { '@id': predicate, '@type': '@id' },
    },
    '@graph': [
      fixture['@graph'][0],
      {
        ...concept,
        bold: false,
        italic: true,
        schemaVersion: { '@id': targets[0] },
        [predicate]: { '@id': targets[1] },
      },
      { ...fixture['@graph'][2], View: { '@id': subject } },
      { '@id': targets[1], 'rdfs:label': 'Three' },
    ],
  }
  const original = structuredClone(legacy)
  const { graph, maps } = parseGraph(legacy)
  assert.deepEqual(graph.concepts[0], {
    id: subject,
    label: 'One',
    notes: 'A definition.\nAn example.',
  })
  assert.deepEqual(
    graph.relations.map(relationKey).sort(),
    [
      { source: subject, predicate, target: targets[0] },
      { source: subject, predicate, target: targets[1] },
      { source: targets[0], predicate, target: subject },
    ]
      .map(relationKey)
      .sort(),
  )
  assert.equal(maps.length, 1)
  assert.equal(maps[0].name, '')
  assert.deepEqual(maps[0].members, [
    { id: subject, position: { x: 10, y: 20 }, color: 'sage', bold: false, italic: true },
    { id: targets[0], position: { x: 30, y: 40 } },
    { id: targets[1], position: { x: 0, y: 0 } },
  ])
  assert.deepEqual(legacy, original)
})

test('maps keep their notes and members presentation across a JSON-LD round trip', () => {
  const { graph, maps } = parseGraph(fixture)
  const map = {
    id: 'https://example.org/map/project',
    name: 'Project',
    notes: '- [ ] Review\n- [x] Draft',
    members: [
      { id: targets[1], position: { x: -5, y: 7 }, bold: true, italic: true, strikethrough: true },
      { ...maps[0].members[0], strikethrough: false },
    ],
  }
  const serialized = serializeGraph(graph, [map])
  const entries = serialized['@graph'] as Record<string, unknown>[]
  assert.ok(entries.every((entry) => entry['@type'] === 'Map' || !('position' in entry)))
  assert.equal(entries.find((entry) => entry['@type'] === 'Map')?.['rdfs:comment'], map.notes)
  assert.deepEqual(parseGraph(serialized), { graph, maps: [map] })
  const { schemaVersion: _, ...unversioned } = serialized
  assert.deepEqual(parseGraph(unversioned), { graph, maps: [map] })
})

test('version 3 documents rename views to maps', () => {
  const { graph, maps } = parseGraph(fixture)
  const serialized = serializeGraph(graph, maps)
  const { Map: term, ...context } = serialized['@context'] as Record<string, unknown>
  const v3 = {
    ...serialized,
    schemaVersion: 3,
    '@context': { ...context, View: term },
    '@graph': (serialized['@graph'] as Record<string, unknown>[]).map((entry) =>
      entry['@type'] === 'Map' ? { ...entry, '@type': 'View' } : entry,
    ),
  }
  assert.deepEqual(parseGraph(v3), { graph, maps })
  const aliased = {
    ...serializeGraph(graph),
    schemaVersion: 3,
    '@context': { ...context, View: { '@id': predicate, '@type': '@id' } },
  }
  assert.deepEqual(parseGraph(aliased).graph, graph)
  assert.deepEqual(parseGraph({ ...v3, '@context': { ...v3['@context'], Map: term } }), {
    graph,
    maps,
  })
  assert.throws(
    () =>
      parseGraph({
        ...v3,
        '@context': { ...v3['@context'], Map: { '@id': predicate, '@type': '@id' } },
      }),
    /Conflicting context term/,
  )
})

test('versioned documents reject unknown versions, invalid mappings and legacy presentation', () => {
  const document = serializeGraph(parse(fixture))
  for (const schemaVersion of [5, '4'])
    assert.throws(
      () => parseGraph({ ...document, schemaVersion }),
      (error: unknown) =>
        error instanceof SchemaError && error.issues.some(({ path }) => path === 'schemaVersion'),
    )
  assert.throws(
    () =>
      parseGraph({
        ...document,
        '@context': { ...schemaContext, schemaVersion: { '@id': 'urn:wrong' } },
      }),
    (error: unknown) =>
      error instanceof SchemaError &&
      error.issues.some(({ path }) => path === '@context.schemaVersion'),
  )
  assert.throws(
    () => parseGraph({ ...fixture, schemaVersion: 1 }),
    /Unsupported property: position/,
  )
})

test('maps are validated against the graph', () => {
  const graph = parse(fixture)
  const map = (members: { id: string; position: { x: number; y: number } }[]) => ({
    id: 'https://example.org/map/project',
    name: 'Project',
    members,
  })
  const at = { x: 0, y: 0 }
  for (const [maps, message] of [
    [[map([{ id: 'urn:uuid:missing', position: at }])], /Unknown map member/],
    [
      [
        map([
          { id: subject, position: at },
          { id: subject, position: at },
        ]),
      ],
      /Duplicate map member/,
    ],
    [[map([]), map([])], /Duplicate map IRI/],
  ] as const) {
    assert.match(
      validateGraph(graph, maps)
        .map((issue) => issue.message)
        .join('\n'),
      message,
    )
    assert.throws(() => serializeGraph(graph, maps), SchemaError)
  }
})

test('documents cannot mix inline concept presentation with maps', () => {
  const { schemaVersion: _, ...serialized } = serializeGraph(parse(fixture), [
    { id: 'https://example.org/map/project', name: 'Project', members: [] },
  ])
  const entries = serialized['@graph'] as Record<string, unknown>[]
  assert.throws(
    () =>
      parseGraph({
        ...serialized,
        '@graph': entries.map((entry) =>
          entry['@id'] === subject ? { ...entry, position: { x: 0, y: 0 } } : entry,
        ),
      }),
    /Concept presentation belongs to maps/,
  )
})

test('colors must be six-digit hex strings or preset ids at map and JSON-LD boundaries', () => {
  for (const color of ['e1ecde', '#abc', 'Sand', 42]) {
    const { graph, maps } = parseGraph(fixture)
    maps[0].members[0].color = color as never
    assert.throws(() => serializeGraph(graph, maps), SchemaError)
    assert.throws(
      () =>
        parseGraph({
          ...fixture,
          '@graph': fixture['@graph'].map((entry) =>
            entry['@id'] === subject ? { ...entry, color } : entry,
          ),
        }),
      SchemaError,
    )
  }
})
