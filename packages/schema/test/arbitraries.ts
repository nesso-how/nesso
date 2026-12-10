import fc from 'fast-check'
import { relationKey, type ConceptMap, type Graph } from '../src/index.ts'

if (process.env.CI) fc.configureGlobal({ seed: 1 })

export const conceptIds = Array.from({ length: 6 }, (_, index) => `urn:c${index}`)
export const typeIds = Array.from({ length: 3 }, (_, index) => `urn:t${index}`)
const mapIds = Array.from({ length: 3 }, (_, index) => `urn:m${index}`)

export const label = fc.string({ maxLength: 8 })

const record = <T extends Record<string, unknown>>(
  shape: { [K in keyof T]: fc.Arbitrary<T[K]> },
  requiredKeys?: (keyof T)[],
) =>
  fc.record(shape, {
    noNullPrototype: true,
    ...(requiredKeys && { requiredKeys }),
  }) as fc.Arbitrary<T>

export const position = record({
  x: fc.integer({ min: -50, max: 50 }),
  y: fc.integer({ min: -50, max: 50 }),
})

export const graphArbitrary: fc.Arbitrary<Graph> = fc
  .record({
    concepts: fc.uniqueArray(
      record<Graph['concepts'][number]>(
        { id: fc.constantFrom(...conceptIds), label, notes: label },
        ['id', 'label'],
      ),
      { selector: ({ id }) => id, minLength: 1 },
    ),
    relationTypes: fc.uniqueArray(record({ id: fc.constantFrom(...typeIds), label }), {
      selector: ({ id }) => id,
    }),
  })
  .chain(({ concepts, relationTypes }) => {
    const relations = relationTypes.length
      ? fc.uniqueArray(
          record({
            source: fc.constantFrom(...concepts.map(({ id }) => id)),
            predicate: fc.constantFrom(...relationTypes.map(({ id }) => id)),
            target: fc.constantFrom(...concepts.map(({ id }) => id)),
          }),
          { selector: relationKey },
        )
      : fc.constant<Graph['relations']>([])
    return relations.map((relations) => ({ concepts, relationTypes, relations }))
  })

const member = (id: string) =>
  record<ConceptMap['members'][number]>(
    {
      id: fc.constant(id),
      position,
      color: fc.constantFrom('sand', '#a0b1c2'),
      bold: fc.boolean(),
      italic: fc.boolean(),
      strikethrough: fc.boolean(),
    },
    ['id', 'position'],
  )

const mapArbitrary = (graph: Graph): fc.Arbitrary<ConceptMap> =>
  fc
    .record({
      id: fc.constantFrom(...mapIds),
      name: fc.constantFrom('Map', 'Other'),
      notes: fc.option(label, { nil: undefined }),
      ids: fc.shuffledSubarray(graph.concepts.map(({ id }) => id)),
    })
    .chain(({ id, name, notes, ids }) => {
      const bendable = graph.relations.filter(
        ({ source, target }) => source !== target && ids.includes(source) && ids.includes(target),
      )
      return fc
        .record({
          members: fc.tuple(...ids.map(member)),
          bends: fc.subarray(bendable),
          bend: fc.constantFrom(-1, 0.5, 2),
        })
        .map(({ members, bends, bend }) => ({
          id,
          name,
          ...(notes !== undefined && { notes }),
          members,
          ...(bends.length && {
            relationBends: bends.map((relation) => ({ ...relation, bend })),
          }),
        }))
    })

export const mapsArbitrary = (graph: Graph): fc.Arbitrary<ConceptMap[]> =>
  fc.uniqueArray(mapArbitrary(graph), { selector: ({ id }) => id, maxLength: mapIds.length })
