import { relationKey } from '@nesso-how/schema'
import { compareText } from './clock.ts'
import type { Row } from './formats.ts'
import { fieldSchemas, targetKey, type Target } from './targets.ts'

const values = (row: Row) =>
  Object.fromEntries(Object.entries(row.fields).map(([field, entry]) => [field, entry.value]))

const groupBy = <T>(entries: readonly T[], key: (entry: T) => string) => {
  const grouped = new Map<string, T[]>()
  for (const entry of entries) {
    const id = key(entry)
    const group = grouped.get(id)
    if (group) group.push(entry)
    else grouped.set(id, [entry])
  }
  return grouped
}

const sortOrdered = <T extends { order: string; id: string }>(entries: T[]) =>
  entries
    .sort((a, b) => compareText(a.order, b.order) || compareText(a.id, b.id))
    .map(({ order: _order, ...entry }) => entry)

type Kind = Target['kind']
type RowsOf<K extends Kind> = (Row & { target: Extract<Target, { kind: K }> })[]
type ByKind = <K extends Kind>(kind: K) => RowsOf<K>

function projectGraph(of: ByKind) {
  const concepts = of('concept').map((row) => {
    const { label, notes } = fieldSchemas.concept.parse(values(row))
    return { id: row.target.id, label, ...(notes != null && { notes }) }
  })
  const conceptIds = new Set(concepts.map(({ id }) => id))
  const relationTypes = of('type')
    .filter(({ target }) => !conceptIds.has(target.id))
    .map((row) => ({ id: row.target.id, ...fieldSchemas.type.parse(values(row)) }))
  const typeIds = new Set(relationTypes.map(({ id }) => id))
  const relations = of('relation')
    .map(({ target: { kind: _kind, ...relation } }) => relation)
    .filter(
      ({ source, predicate, target }) =>
        conceptIds.has(source) && conceptIds.has(target) && typeIds.has(predicate),
    )
  return { graph: { concepts, relationTypes, relations }, conceptIds }
}

function projectWorkspace(
  of: ByKind,
  concepts: ReadonlySet<string>,
  relations: ReadonlySet<string>,
) {
  const groups = of('group').map((row) => ({
    id: row.target.id,
    ...fieldSchemas.group.parse(values(row)),
  }))
  const groupIds = new Set(groups.map(({ id }) => id))
  const maps = of('map').map((row) => ({
    id: row.target.id,
    ...fieldSchemas.map.parse(values(row)),
  }))
  const mapIds = new Set(maps.map(({ id }) => id))
  const pins = of('pin')
    .filter(({ target }) => mapIds.has(target.mapId))
    .map((row) => ({ id: row.target.mapId, ...fieldSchemas.pin.parse(values(row)) }))
  const membersByMap = groupBy(
    of('member').filter(({ target }) => concepts.has(target.id)),
    ({ target }) => target.mapId,
  )
  const bendsByMap = groupBy(of('bend'), ({ target }) => target.mapId)
  const workspace = {
    mapGroups: sortOrdered(groups),
    pinnedMapIds: sortOrdered(pins).map(({ id }) => id),
    maps: sortOrdered(maps).map(({ id, name, notes, groupId }) => {
      const members = (membersByMap.get(id) ?? []).map((row) => {
        const { position, color, bold, italic, strikethrough } = fieldSchemas.member.parse(
          values(row),
        )
        return {
          id: row.target.id,
          position,
          ...(color != null && { color }),
          ...(bold != null && { bold }),
          ...(italic != null && { italic }),
          ...(strikethrough != null && { strikethrough }),
        }
      })
      const memberIds = new Set(members.map((member) => member.id))
      const relationBends = (bendsByMap.get(id) ?? []).flatMap((row) => {
        const { kind: _kind, mapId: _mapId, ...relation } = row.target
        if (
          !relations.has(relationKey(relation)) ||
          !memberIds.has(relation.source) ||
          !memberIds.has(relation.target)
        )
          return []
        return [{ ...relation, ...fieldSchemas.bend.parse(values(row)) }]
      })
      return {
        id,
        name,
        members,
        ...(notes != null && { notes }),
        ...(groupId && groupIds.has(groupId) && { groupId }),
        ...(relationBends.length > 0 && { relationBends }),
      }
    }),
  }
  return { workspace, mapIds }
}

export function project(rows: readonly Row[]) {
  const byKind = groupBy(
    rows.filter(({ target, created }) => created || target.kind === 'plugin'),
    ({ target }) => target.kind,
  )
  const of: ByKind = <K extends Kind>(kind: K) => (byKind.get(kind) ?? []) as RowsOf<K>
  const { graph, conceptIds } = projectGraph(of)
  const { workspace, mapIds } = projectWorkspace(
    of,
    conceptIds,
    new Set(graph.relations.map(relationKey)),
  )
  const pluginRecords = of('plugin').flatMap((row) => {
    const { kind: _kind, scope, ...key } = row.target
    if (scope && !(scope.kind === 'concept' ? conceptIds : mapIds).has(scope.id)) return []
    const { value } = fieldSchemas.plugin.parse(values(row))
    return value ? [{ ...key, ...(scope && { scope: { ...scope } }), value: value.data }] : []
  })
  return { graph, workspace, pluginRecords }
}

export const compareTargets = (a: Target, b: Target): number =>
  compareText(targetKey(a), targetKey(b))
