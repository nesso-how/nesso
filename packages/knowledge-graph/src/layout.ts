import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import { relationKey, type Position } from '@nesso-how/schema'

export type Transform = { readonly x: number; readonly y: number; readonly k: number }
export type KnowledgeGraphLayout = {
  readonly positions: Map<string, Position>
  alpha: number
  groupKey?: string
  viewport?: Transform
}
export type Bubble = SimulationNodeDatum & { id: string; label: string; radius: number }
export type Line = SimulationLinkDatum<Bubble> & {
  readonly id: string
  readonly predicate: string
  readonly source: Bubble
  readonly target: Bubble
}
export type KnowledgeGraphInput = {
  readonly concepts: readonly { readonly id: string; readonly label: string }[]
  readonly relations: readonly {
    readonly source: string
    readonly predicate: string
    readonly target: string
  }[]
  readonly maps?: readonly { readonly members: readonly { readonly id: string }[] }[]
}

const spacing = 96
const viewScale = 2.5

const hash = (value: string, seed: number) => {
  let result = seed
  for (let index = 0; index < value.length; index++)
    result = Math.imul(result ^ value.charCodeAt(index), 16777619)
  return (result >>> 0) / 2 ** 32 - 0.5
}

const random = () => {
  let seed = 1
  return () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32
}

const centroid = (bubbles: readonly Bubble[]) => {
  let x = 0
  let y = 0
  for (const bubble of bubbles) {
    x += bubble.x!
    y += bubble.y!
  }
  return { x: x / bubbles.length, y: y / bubbles.length }
}

const outskirts = (bubbles: readonly Bubble[]) => {
  const { x, y } = centroid(bubbles)
  const reach = bubbles.reduce(
    (most, bubble) => Math.max(most, Math.hypot(bubble.x! - x, bubble.y! - y) + bubble.radius),
    0,
  )
  return { x, y, distance: reach + spacing }
}

const adjacency = (lines: readonly Line[]) => {
  const neighbors = new Map<Bubble, Bubble[]>()
  for (const { source, target } of lines)
    for (const [from, to] of [
      [source, target],
      [target, source],
    ]) {
      const list = neighbors.get(from) ?? []
      list.push(to)
      neighbors.set(from, list)
    }
  return neighbors
}

const place = (bubbles: readonly Bubble[], fresh: ReadonlySet<Bubble>, lines: readonly Line[]) => {
  const neighbors = adjacency(lines)
  const placed = bubbles.filter((bubble) => !fresh.has(bubble))
  const unplaced = new Set(fresh)
  const outside = placed.length ? outskirts(placed) : undefined
  for (let index = 0; index < placed.length; index++) {
    for (const bubble of neighbors.get(placed[index]) ?? []) {
      if (!unplaced.delete(bubble)) continue
      bubble.x = placed[index].x! + hash(bubble.id, 2166136261) * spacing
      bubble.y = placed[index].y! + hash(bubble.id, 374761393) * spacing
      placed.push(bubble)
    }
    // Start disconnected components outside the existing cluster to avoid crowding it.
    const [root] = unplaced
    if (!outside || !root || index < placed.length - 1) continue
    const angle = hash(root.id, 2166136261) * 2 * Math.PI
    root.x = outside.x + Math.cos(angle) * outside.distance
    root.y = outside.y + Math.sin(angle) * outside.distance
    unplaced.delete(root)
    placed.push(root)
  }
}

export function scene(
  graph: KnowledgeGraphInput,
  layout: ReadonlyMap<string, Position>,
  previous: ReadonlyMap<string, Bubble> = new Map(),
) {
  const ids = new Set(graph.concepts.map(({ id }) => id))
  const relations = graph.relations.filter(
    ({ source, target }) => source !== target && ids.has(source) && ids.has(target),
  )
  const degree = new Map<string, number>()
  for (const { source, target } of relations)
    for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + 1)
  const spread = spacing * Math.sqrt(graph.concepts.length)
  const fresh = new Set<Bubble>()
  const bubbles = graph.concepts.map(({ id, label }): Bubble => {
    const radius = 8 + 3 * Math.sqrt(degree.get(id) ?? 0)
    const known = previous.get(id)
    if (known) return Object.assign(known, { label, radius })
    const position = layout.get(id)
    if (position) return { id, label, radius, ...position }
    const bubble = {
      id,
      label,
      radius,
      x: hash(id, 2166136261) * spread,
      y: hash(id, 374761393) * spread,
    }
    fresh.add(bubble)
    return bubble
  })
  const byId = new Map(bubbles.map((bubble) => [bubble.id, bubble]))
  const lines = relations.map((relation): Line => ({
    id: relationKey(relation),
    predicate: relation.predicate,
    source: byId.get(relation.source)!,
    target: byId.get(relation.target)!,
  }))
  const groups = (graph.maps ?? [])
    .map(({ members }) => members.map(({ id }) => byId.get(id)).filter((bubble) => !!bubble))
    .filter((group) => group.length > 1)
  const groupKey = groups.length
    ? groups
        .map((group) => JSON.stringify(group.map(({ id }) => id).sort()))
        .sort()
        .join('\n')
    : undefined
  place(bubbles, fresh, lines)
  return {
    bubbles,
    byId,
    lines,
    groups,
    groupKey,
    settled: previous.size > 0 || !fresh.size,
    heat: bubbles.length ? Math.max(0.3, fresh.size / bubbles.length) : 0.3,
  }
}

const forceGroups = (groups: readonly Bubble[][], strength: number) => {
  const memberships = new Map<Bubble, number>()
  for (const group of groups)
    for (const bubble of group) memberships.set(bubble, (memberships.get(bubble) ?? 0) + 1)

  return (alpha: number) => {
    for (const group of groups) {
      const { x, y } = centroid(group)
      for (const bubble of group) {
        // Share the pull across memberships so overlapping maps don't multiply a node's attraction.
        const averageStrength = (alpha * strength) / memberships.get(bubble)!
        bubble.vx! += (x - bubble.x!) * averageStrength
        bubble.vy! += (y - bubble.y!) * averageStrength
      }
    }
  }
}

export const simulation = ({ bubbles, lines, groups }: ReturnType<typeof scene>) => {
  const multipleGroups = groups.length > 1
  const centerStrength = multipleGroups ? 0.075 : 0.05
  return forceSimulation(bubbles)
    .stop()
    .randomSource(random())
    .force(
      'link',
      forceLink<Bubble, Line>(lines).distance(
        ({ source, target }) => source.radius + target.radius + spacing,
      ),
    )
    .force('charge', forceManyBody<Bubble>().strength(multipleGroups ? -570 : -240))
    .force('groups', forceGroups(groups, multipleGroups ? 0.14 : 0.12))
    .force(
      'collide',
      forceCollide<Bubble>((bubble) => bubble.radius + 28),
    )
    .force('x', forceX<Bubble>(0).strength(centerStrength))
    .force('y', forceY<Bubble>(0).strength(centerStrength))
}

export const warmth = (
  { settled, heat, groupKey }: ReturnType<typeof scene>,
  layout: KnowledgeGraphLayout,
) => (settled && groupKey === layout.groupKey ? layout.alpha : Math.max(heat, layout.alpha))

export const cool = (forces: Simulation<Bubble, Line>, until = Infinity) => {
  while (forces.alpha() >= forces.alphaMin() && performance.now() < until) forces.tick()
  return forces.alpha() >= forces.alphaMin()
}

export function settle(graph: KnowledgeGraphInput, layout: KnowledgeGraphLayout) {
  const result = scene(graph, layout.positions)
  const forces = simulation(result).alpha(warmth(result, layout))
  cool(forces)
  remember(result, layout, forces.alpha())
  return result
}

export const remember = (
  { bubbles, groupKey }: ReturnType<typeof scene>,
  layout: KnowledgeGraphLayout,
  alpha: number,
) => {
  for (const { id, x, y } of bubbles) layout.positions.set(id, { x: x!, y: y! })
  layout.alpha = alpha
  layout.groupKey = groupKey
}

export const mapPositions = (layout: KnowledgeGraphLayout, ids: readonly string[]) =>
  ids.flatMap((id) => {
    const position = layout.positions.get(id)
    return position
      ? [
          {
            id,
            position: {
              x: Math.round(position.x * viewScale),
              y: Math.round(position.y * viewScale),
            },
          },
        ]
      : []
  })
