import type { DeepReadonly, NessoState, MapGraphSnapshot } from '@nesso-how/core'
import type { Concept, Presentation } from '@nesso-how/schema'
import type { Edge, Node } from '@xyflow/react'

export type PresentedGraph = DeepReadonly<
  Omit<MapGraphSnapshot, 'concepts'> & { concepts: (Concept & Presentation)[] }
>
export const presentedGraph = (state: NessoState) => state.mapGraph as PresentedGraph

export type ConceptData = {
  label: string
  color?: string
  bold?: boolean
  italic?: boolean
  strikethrough?: boolean
  editable?: boolean
  maxLength?: number
  editing?: boolean
  historyGroup?: string
  onReuse?: (id: string) => void
  onEditingChange?: (id: string | null) => void
  members?: readonly string[]
  source?: boolean
  onGroupSelect?: (members: readonly string[]) => void
}
export type ConceptNode = Node<ConceptData, 'concept' | 'relationGroup'>

export type BundleSegment = {
  id: string
  anchorEnd: 'source' | 'target'
  length: number
  fan?: number
}

export type RelationEdge = Edge<
  {
    relations?: readonly string[]
    bundle?: BundleSegment
    sourceOffset?: number
    targetOffset?: number
    sourceReferenceOffset?: number
    targetReferenceOffset?: number
    bend?: number
    editable?: boolean
  },
  'relation'
>
