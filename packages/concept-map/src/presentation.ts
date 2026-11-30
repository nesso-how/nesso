import type { PresentedGraph } from './types.ts'
import { groupRelations, type RelationGroup } from './groups.ts'
import { bundleRelations, type RelationBundle } from './bundles.ts'

export type ConceptMapPresentation = {
  graph: PresentedGraph
  mapId: string | null
  groups: readonly RelationGroup[]
  bundles: readonly RelationBundle[]
}

export const noCompaction: Pick<ConceptMapPresentation, 'groups' | 'bundles'> = {
  groups: [],
  bundles: [],
}

export function compactRelations(options: Omit<Parameters<typeof bundleRelations>[0], 'groups'>) {
  const groups = groupRelations({ ...options.graph, sizes: options.sizes })
  return { groups, bundles: bundleRelations({ ...options, groups }) }
}
