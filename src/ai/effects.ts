import type { AiEffects } from '@nesso-how/ai'
import { resolveRelationTypeLabel, type GraphSnapshot, type NessoState } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import type { Change } from '../store/delta.ts'
import type { applyStateOperations } from '../store/operations.ts'

const count = <T>(changes: readonly Change<T>[]): AiEffects['concepts'] => ({
  added: changes.filter(({ before, after }) => !before && after).length,
  updated: changes.filter(({ before, after }) => before && after).length,
  removed: changes.filter(({ before, after }) => before && !after).length,
})

export function summarizeEffects({
  delta,
  relationRewrites,
}: ReturnType<typeof applyStateOperations>): AiEffects {
  const before = new Set(relationRewrites.map((rewrite) => rewrite.before))
  const after = new Set(relationRewrites.map((rewrite) => rewrite.after))
  const relations = count(
    delta.relations.filter((change) => !before.has(change.id) && !after.has(change.id)),
  )
  const maps = count(delta.maps)
  const changedMaps = new Set(delta.maps.map(({ id }) => id))
  const pins = delta.pinnedMapIds.filter(({ id }) => !changedMaps.has(id)).length
  const groups = {
    concepts: count(delta.concepts),
    relations: { ...relations, updated: relations.updated + relationRewrites.length },
    relationTypes: count(delta.relationTypes),
    maps: { ...maps, updated: maps.updated + pins },
    mapGroups: count(delta.mapGroups),
  }
  const updatedMaps = delta.maps.filter((map) => map.before && map.after)
  const memberships = updatedMaps.reduce((total, map) => total + map.members.length, 0)
  return { ...groups, memberships }
}

type Labels = ReturnType<typeof labelsOf>
type Relation = GraphSnapshot['relations'][number]

const labelsOf = ({ graph, workspace, vocabs, preferences }: NessoState) => {
  const concepts = new Map(graph.concepts.map(({ id, label }) => [id, label]))
  const locale = preferences.locale ?? defaultLocale
  const types = new Map(
    graph.relationTypes.map((type) => [type.id, resolveRelationTypeLabel(type, vocabs, locale)]),
  )
  const groups = new Map(workspace.mapGroups.map(({ id, name }) => [id, name]))
  return {
    concept: (id: string) => ({ id, label: concepts.get(id) ?? '' }),
    type: (id: string) => ({ id, label: types.get(id) ?? '' }),
    group: (id?: string) => (id === undefined ? null : { id, name: groups.get(id) ?? '' }),
  }
}

const itemChanges = <T>(
  kind: string,
  entries: readonly Change<T>[],
  describe: (before: T | undefined, after: T | undefined) => object | undefined,
): object[] =>
  entries.flatMap(({ id, before, after }) => {
    const fields = describe(before?.value, after?.value)
    if (!fields) return []
    const action = !before ? 'added' : !after ? 'removed' : 'updated'
    return [{ kind: `${kind}.${action}`, id, ...fields }]
  })

const textFields = (field: 'label' | 'name', before?: string, after?: string) => ({
  [field]: after ?? before,
  ...(before !== undefined && after !== undefined && before !== after
    ? { [field === 'label' ? 'previousLabel' : 'previousName']: before }
    : {}),
})

const ends = (labels: Labels, { source, predicate, target }: Relation) => ({
  source: labels.concept(source),
  type: labels.type(predicate),
  target: labels.concept(target),
})
const previousEnds = (labels: Labels, old: Relation, next: Relation) => ({
  ...(old.source === next.source ? {} : { previousSource: labels.concept(old.source) }),
  ...(old.predicate === next.predicate ? {} : { previousType: labels.type(old.predicate) }),
  ...(old.target === next.target ? {} : { previousTarget: labels.concept(old.target) }),
})
export function relationEdits({
  delta,
  relationRewrites,
}: ReturnType<typeof applyStateOperations>) {
  const removed = new Map(delta.relations.map(({ id, before }) => [id, before?.value]))
  const origins = new Map(relationRewrites.map(({ before, after }) => [after, before]))
  const replaced = new Set(origins.values())
  return delta.relations.flatMap(({ id, before, after }) => {
    if (replaced.has(id) || (before && after)) return []
    const previousId = origins.get(id)
    return [
      {
        id,
        previousId,
        before: previousId === undefined ? before?.value : removed.get(previousId),
        after: after?.value,
      },
    ]
  })
}

const relationChanges = (
  preview: ReturnType<typeof applyStateOperations>,
  previous: Labels,
  current: Labels,
) =>
  relationEdits(preview).map(({ id, previousId, before, after }) => {
    if (!after) return { kind: 'relation.removed', id, ...ends(previous, before!) }
    if (!before) return { kind: 'relation.added', id, ...ends(current, after) }
    return {
      kind: 'relation.updated',
      id,
      previousId,
      ...ends(current, after),
      ...previousEnds(previous, before, after),
    }
  })

export function describeChanges(
  preview: ReturnType<typeof applyStateOperations>,
  beforeState: NessoState,
  afterState: NessoState,
): object[] {
  const { delta } = preview
  const previous = labelsOf(beforeState)
  const current = labelsOf(afterState)
  return [
    ...itemChanges('concept', delta.concepts, (before, after) =>
      before?.label === after?.label ? undefined : textFields('label', before?.label, after?.label),
    ),
    ...itemChanges('relationType', delta.relationTypes, (before, after) => {
      if (before?.label === after?.label) return
      return {
        label: after ? current.type(after.id).label : previous.type(before!.id).label,
        ...(before && after ? { previousLabel: previous.type(before.id).label } : {}),
      }
    }),
    ...relationChanges(preview, previous, current),
    ...itemChanges('map', delta.maps, (before, after) => {
      if (!before) return { name: after!.name, group: current.group(after!.groupId) }
      if (!after) return { name: before.name, group: previous.group(before.groupId) }
      if (before.name === after.name && before.groupId === after.groupId) return
      return {
        ...textFields('name', before.name, after.name),
        group: current.group(after.groupId),
        ...(before.groupId === after.groupId
          ? {}
          : { previousGroup: previous.group(before.groupId) }),
      }
    }),
    ...itemChanges('mapGroup', delta.mapGroups, (before, after) =>
      before?.name === after?.name ? undefined : textFields('name', before?.name, after?.name),
    ),
  ]
}
