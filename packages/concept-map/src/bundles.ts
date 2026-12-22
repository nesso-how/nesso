import { relationKey } from '@nesso-how/schema'
import { Position } from '@xyflow/react'
import {
  conceptNodeMinSize,
  facingSide,
  type ConceptNodeSizes,
  type indexGraph,
} from './adapters.ts'
import type { RelationGroup } from './groups.ts'
import type { BundleSegment, PresentedGraph } from './types.ts'

export type RelationBundle = {
  id: string
  anchorEnd: BundleSegment['anchorEnd']
  side: Position
  length: number
  members: readonly string[]
}

type Box = ConceptNodeSizes[string] & { position: { x: number; y: number } }
type Member = {
  id: string
  anchorEnd: RelationBundle['anchorEnd']
  anchor: string
  predicate: string
  box: Box
}

function gapAlongSide(anchor: Box, member: Box, side: Position) {
  switch (side) {
    case Position.Left:
      return anchor.position.x - (member.position.x + member.width)
    case Position.Right:
      return member.position.x - (anchor.position.x + anchor.width)
    case Position.Top:
      return anchor.position.y - (member.position.y + member.height)
    case Position.Bottom:
      return member.position.y - (anchor.position.y + anchor.height)
  }
}

function segmentLength(label: string | undefined, side: Position) {
  const horizontal = side === Position.Left || side === Position.Right
  const extent = label ? (horizontal ? label.length * 6.5 + 12 : 20) : 0
  return Math.max(36, Math.ceil(extent) + 24)
}

export function bundleRelations({
  graph,
  index,
  sizes,
  groups,
  defaultTypeId,
}: {
  graph: PresentedGraph
  index: ReturnType<typeof indexGraph>
  sizes: ConceptNodeSizes
  groups: readonly RelationGroup[]
  defaultTypeId?: string
}): RelationBundle[] {
  const boxes = new Map(
    graph.concepts.map(({ id, position }) => [
      id,
      { position, ...(sizes[id] ?? conceptNodeMinSize) },
    ]),
  )
  const grouped = new Set(groups.flatMap(({ relations }) => relations))
  const members: Member[] = groups.map(
    ({ key, direction, anchor, predicate, bounds: { x, y, ...size } }) => ({
      id: `#group:${key}`,
      anchorEnd: direction === 'out' ? 'source' : 'target',
      anchor,
      predicate,
      box: { position: { x, y }, ...size },
    }),
  )
  for (const relation of graph.relations) {
    const id = relationKey(relation)
    if (relation.bend || relation.source === relation.target || grouped.has(id)) continue
    for (const anchorEnd of ['source', 'target'] as const) {
      const box = boxes.get(relation[anchorEnd === 'source' ? 'target' : 'source'])
      if (box)
        members.push({
          id,
          anchorEnd,
          anchor: relation[anchorEnd],
          predicate: relation.predicate,
          box,
        })
    }
  }
  const candidates = new Map<
    string,
    {
      anchorEnd: RelationBundle['anchorEnd']
      anchor: string
      side: Position
      predicate: string
      members: { id: string; gap: number }[]
    }
  >()
  for (const { id, anchorEnd, anchor: anchorId, predicate, box } of members) {
    const anchor = boxes.get(anchorId)
    if (!anchor) continue
    const side = facingSide(anchor, box)
    const key = JSON.stringify([anchorEnd, anchorId, predicate, side])
    const candidate = candidates.get(key) ?? {
      anchorEnd,
      anchor: anchorId,
      side,
      predicate,
      members: [],
    }
    candidate.members.push({ id, gap: gapAlongSide(anchor, box, side) })
    candidates.set(key, candidate)
  }
  const reserved = new Set<string>()
  const labeledSides = new Set<string>()
  const bundles: RelationBundle[] = []
  const ordered = [...candidates].sort(
    ([a, left], [b, right]) =>
      right.members.length - left.members.length || (a < b ? -1 : a > b ? 1 : 0),
  )
  for (const [key, { anchorEnd, anchor, side, predicate, members }] of ordered) {
    const available = members.filter(({ id }) => !reserved.has(id))
    if (available.length < 2) continue
    const label =
      predicate === defaultTypeId ? undefined : index.relationTypes.get(predicate)?.label
    const length = segmentLength(label, side)
    const labeledSide = `${anchor}:${side}`
    if (label && labeledSides.has(labeledSide)) continue
    if (available.some(({ gap }) => gap < length + 24)) continue
    if (label) labeledSides.add(labeledSide)
    const ids = available.map(({ id }) => id).sort()
    bundles.push({
      id: `#bundle:${JSON.stringify([key, ids])}`,
      anchorEnd,
      side,
      length,
      members: ids,
    })
    for (const id of ids) reserved.add(id)
  }
  return bundles
}
