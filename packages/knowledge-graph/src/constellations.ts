import type { WorkspaceMap } from '@nesso-how/core'
import {
  scene,
  type Bubble,
  type KnowledgeGraphInput,
  type KnowledgeGraphLayout,
  type Line,
} from './layout.ts'

export const occurrenceKey = (mapId: string, id: string) => JSON.stringify([mapId, id])

export function constellationScene(
  graph: KnowledgeGraphInput,
  layout: KnowledgeGraphLayout,
  maps: readonly WorkspaceMap[],
) {
  const base = scene(graph, layout.positions)
  const byId = new Map(base.bubbles.map((b) => [b.id, b]))
  const copies = new Map<string, Bubble[]>()
  const groups: { id: string; name: string; members: Bubble[] }[] = []
  let right = 0
  for (const map of maps) {
    const visible = map.members.filter((m) => byId.has(m.id))
    if (!visible.length) continue
    const margin = 32 + Math.max(...visible.map((m) => byId.get(m.id)!.radius))
    const left = Math.min(...visible.map((m) => m.position.x))
    const top = Math.min(...visible.map((m) => m.position.y))
    const members = visible.map(({ id, position }) => {
      const key = occurrenceKey(map.id, id)
      const { x, y } = layout.movedConcepts?.get(key) ?? {
        x: right + margin + position.x - left,
        y: position.y - top,
      }
      const bubble = { ...byId.get(id)!, mapId: map.id, x, y, fx: x, fy: y }
      const list = copies.get(id) ?? []
      list.push(bubble)
      copies.set(id, list)
      return bubble
    })
    groups.push({ id: map.id, name: map.name, members })
    right += 2 * margin + 64 + Math.max(...visible.map((m) => m.position.x)) - left
  }
  const lines: Line[] = []
  for (const line of base.lines) {
    const sources = copies.get(line.source.id) ?? []
    const targets = copies.get(line.target.id) ?? []
    const before = lines.length
    for (const source of sources) {
      const target = targets.find((b) => b.mapId === source.mapId)
      if (target) lines.push({ ...line, source, target })
    }
    if (lines.length === before && sources[0] && targets[0])
      lines.push({ ...line, source: sources[0], target: targets[0] })
  }
  return { ...base, bubbles: groups.flatMap((g) => g.members), lines, groups }
}
