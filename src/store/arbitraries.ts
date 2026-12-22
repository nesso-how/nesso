import fc from 'fast-check'
import type { WorkspaceState } from '@nesso-how/core'
import { relationKey, type Graph } from '@nesso-how/schema'
import { label, mapsArbitrary, position, typeIds } from '../../packages/schema/test/arbitraries.ts'
import { maxConceptLabelLength } from './settings.ts'
import type { HostOperation, HostState } from './types.ts'

const vocabTypeId = 'urn:t3'

export const workspaceArbitrary = (graph: Graph): fc.Arbitrary<WorkspaceState> =>
  fc
    .record({
      maps: mapsArbitrary(graph),
      mapGroups: fc.subarray([
        { id: 'urn:g0', name: 'First' },
        { id: 'urn:g1', name: 'Second' },
      ]),
    })
    .chain(({ maps, mapGroups }) => {
      const mapIds = maps.map(({ id }) => id)
      const groupIds = mapGroups.map(({ id }) => id)
      const groupId = groupIds.length ? fc.option(fc.constantFrom(...groupIds)) : fc.constant(null)
      return fc
        .record({
          groups: fc.tuple(...maps.map(() => groupId)),
          activeMapId: fc.constantFrom(null, ...mapIds),
          pinnedMapIds: fc.shuffledSubarray(mapIds),
          collapsedMapGroupIds: fc.subarray(groupIds),
          collapsedFilterGroupIds: fc.subarray([null, ...groupIds]),
          graphFilterTerms: fc.shuffledSubarray([
            ...[null, ...mapIds].map((id) => ({ kind: 'map' as const, id })),
            ...[null, ...groupIds].map((id) => ({ kind: 'group' as const, id })),
          ]),
          exclude: fc.boolean(),
        })
        .map(({ groups, activeMapId, pinnedMapIds, collapsedMapGroupIds, ...filter }) => ({
          activeMapId,
          pinnedMapIds,
          mapGroups,
          ...(collapsedMapGroupIds.length && { collapsedMapGroupIds }),
          ...(filter.collapsedFilterGroupIds.length && {
            collapsedFilterGroupIds: filter.collapsedFilterGroupIds,
          }),
          ...(filter.graphFilterTerms.length && {
            graphFilterTerms: filter.graphFilterTerms.map((term) => ({
              ...term,
              exclude: filter.exclude,
            })),
          }),
          viewports: {},
          maps: maps.map((map, index) => ({
            ...map,
            ...(groups[index] && { groupId: groups[index] }),
          })),
        }))
    })

const lists = {
  concept: ({ graph }: HostState) => graph.concepts.map(({ id }) => id),
  relation: ({ graph }: HostState) => graph.relations.map(relationKey),
  map: ({ workspace }: HostState) => workspace.maps.map(({ id }) => id),
  group: ({ workspace }: HostState) => workspace.mapGroups.map(({ id }) => id),
}

const mostly = <T>(valid: fc.Arbitrary<T>, invalid: fc.Arbitrary<T>) =>
  fc.oneof({ weight: 19, arbitrary: valid }, { weight: 1, arbitrary: invalid })
const ref = (list: keyof typeof lists) =>
  mostly<string | Record<string, number>>(
    fc.nat().map((at) => ({ [list]: at })),
    fc.constant('urn:missing'),
  )
const concept = ref('concept')
const relation = ref('relation')
const map = ref('map')
const group = ref('group')
const fresh = (prefix: string) => fc.nat({ max: 3 }).map((n) => `urn:${prefix}${n}`)
const typeId = fc.constantFrom(...typeIds, vocabTypeId)
const name = mostly(fc.constantFrom('Map', 'Other'), fc.constant(' '))
const text = mostly(label, fc.constant('x'.repeat(maxConceptLabelLength + 1)))

export const vocab = {
  id: 'test',
  relationTypes: [{ id: vocabTypeId, label: 'related' }],
  defaultTypeId: vocabTypeId,
}

export const operationArbitrary = fc.oneof(
  fc.record({ kind: fc.constant('concept.label'), id: concept, value: text }),
  fc.record({ kind: fc.constant('concept.notes'), id: concept, value: label }),
  fc.record({
    kind: fc.constant('concept.color'),
    id: concept,
    value: mostly(fc.constantFrom('sand', '#A0B1C2', ''), fc.constant('red')),
  }),
  fc.record({
    kind: fc.constantFrom('concept.bold', 'concept.italic', 'concept.strikethrough'),
    id: concept,
    value: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('concept.position'), id: concept, value: position }),
  fc.record(
    { kind: fc.constant('concept.add'), id: fresh('new'), position },
    { requiredKeys: ['kind', 'id'] },
  ),
  fc.record({ kind: fc.constantFrom('concept.remove', 'concept.delete'), id: concept }),
  fc.record({ kind: fc.constant('relation.connect'), source: concept, target: concept, typeId }),
  fc.record({
    kind: fc.constant('relation.reconnect'),
    id: relation,
    source: concept,
    target: concept,
  }),
  fc.record({ kind: fc.constant('relation.type'), id: relation, typeId }),
  fc.record({
    kind: fc.constant('relation.type.create'),
    id: relation,
    typeId: mostly(fresh('t'), fc.constantFrom(...typeIds)),
    label: mostly(fc.constant('new'), fc.constant(' ')),
  }),
  fc.record({ kind: fc.constant('relation.remove'), id: relation }),
  fc.record({ kind: fc.constant('relation.bend'), id: relation, value: fc.constantFrom(0, 1, -2) }),
  fc.record({ kind: fc.constant('map.activate'), id: fc.option(map, { nil: null }) }),
  fc.record({
    kind: fc.constant('map.create'),
    id: fresh('m'),
    name,
    conceptIds: fc.array(concept, { maxLength: 3 }),
  }),
  fc.record({ kind: fc.constant('map.rename'), id: map, name }),
  fc.record({ kind: fc.constant('map.notes'), id: map, value: label }),
  fc.record({ kind: fc.constant('map.pin'), id: map, pinned: fc.boolean() }),
  fc.record({ kind: fc.constant('map.pin.move'), id: map, beforeId: fc.option(map) }),
  fc.record({
    kind: fc.constant('map.membership'),
    mapId: map,
    conceptId: concept,
    included: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('map.remove'), id: map }),
  fc.record({ kind: fc.constant('map.group'), id: map, groupId: fc.option(group) }),
  fc.record({
    kind: fc.constant('map.move'),
    id: map,
    groupId: fc.option(group),
    beforeId: fc.option(map),
  }),
  fc.record({ kind: fc.constant('map-group.create'), id: fresh('g'), name }),
  fc.record({ kind: fc.constant('map-group.rename'), id: group, name }),
  fc.record({ kind: fc.constant('map-group.move'), id: group, beforeId: fc.option(group) }),
  fc.record({ kind: fc.constant('map-group.remove'), id: group }),
  fc.record({ kind: fc.constant('map-group.setOpen'), id: group, open: fc.boolean() }),
  fc.record({
    kind: fc.constant('graph-filter.set'),
    terms: fc.array(
      fc.oneof(
        fc.record({ kind: fc.constant('map'), id: fc.option(map), exclude: fc.boolean() }),
        fc.record({ kind: fc.constant('group'), id: fc.option(group), exclude: fc.boolean() }),
      ),
      { maxLength: 3 },
    ),
  }),
  fc.record({
    kind: fc.constant('graph-filter.setGroupOpen'),
    id: fc.option(group),
    open: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('graph.hover'), id: fc.option(concept) }),
  fc.record({
    kind: fc.constant('graph-filter.highlight'),
    term: fc.option(
      fc.oneof(
        fc.record({ kind: fc.constant('map'), id: fc.option(map) }),
        fc.record({ kind: fc.constant('group'), id: fc.option(group) }),
      ),
    ),
  }),
)

const resolve = (state: HostState, value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((item) => resolve(state, item))
  if (typeof value !== 'object' || value === null) return value
  const [key, ...rest] = Object.keys(value)
  if (!rest.length && key in lists) {
    const ids = lists[key as keyof typeof lists](state)
    const at = (value as Record<string, number>)[key]
    return ids.length ? ids[at % ids.length] : 'urn:missing'
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(state, v)]))
}

export const resolveOperation = (
  state: HostState,
  operation: typeof operationArbitrary extends fc.Arbitrary<infer T> ? T : never,
): HostOperation => resolve(state, operation) as HostOperation
