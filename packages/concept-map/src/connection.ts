import type { GraphSnapshot, NessoOperation } from '@nesso-how/core'
import { relationKey } from '@nesso-how/schema'

type Restriction = { readonly source: string; readonly target: string }

export function canConnect(
  graph: GraphSnapshot,
  source: string,
  target: string,
  defaultTypeId: string | undefined,
  restriction?: Restriction,
) {
  if (source === target) return false
  if (restriction && (source !== restriction.source || target !== restriction.target)) return false
  return !graph.relations.some(
    (relation) =>
      relation.source === source &&
      relation.target === target &&
      (!!restriction || relation.predicate === defaultTypeId),
  )
}

export function connectOperations(
  graph: GraphSnapshot,
  sources: readonly string[],
  targets: readonly string[],
  defaultTypeId: string | undefined,
  restriction?: Restriction,
): NessoOperation[] {
  if (sources.length > 1 && targets.length > 1) return []
  const pairs = sources.flatMap((source) => targets.map((target) => ({ source, target })))
  if (
    !pairs.every(({ source, target }) =>
      canConnect(graph, source, target, defaultTypeId, restriction),
    )
  )
    return []
  const operations: NessoOperation[] = pairs.map((pair) => ({ kind: 'relation.connect', ...pair }))
  if (pairs.length > 1 && defaultTypeId)
    operations.push({
      kind: 'selection.set',
      value: pairs.map((pair) => ({
        kind: 'relation',
        id: relationKey({ ...pair, predicate: defaultTypeId }),
      })),
    })
  return operations
}
