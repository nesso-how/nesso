import { resolveRelationTypeLabel, type NessoState } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import type { Bubble, Line, Transform } from './layout.ts'
import type { GraphOverlay } from './overlay.ts'

export type Theme = Readonly<
  Record<
    | 'canvas'
    | 'foreground'
    | 'muted-foreground'
    | 'edge'
    | 'primary'
    | 'selection-halo'
    | 'node-border'
    | 'background'
    | 'font-sans',
    string
  >
>
export type Highlight = {
  readonly concepts: ReadonlySet<string>
  readonly relations: ReadonlySet<string>
  readonly hovered: string | null
}

function drawOutlines(
  context: CanvasRenderingContext2D,
  { bubbles, lines }: { bubbles: readonly Bubble[]; lines: readonly Line[] },
  outlines: GraphOverlay['outlines'],
  point: (bubble: Bubble) => { x: number; y: number },
  k: number,
  fade: (...ids: string[]) => number,
) {
  const width = 6
  const minLane = 1.5
  context.save()
  context.lineCap = 'butt'
  for (const { source, target } of lines) {
    const shared = outlines.filter(
      ({ members }) => members.has(source.id) && members.has(target.id),
    )
    if (!shared.length) continue
    const from = point(source)
    const to = point(target)
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
    const [nx, ny] = [-(to.y - from.y) / length, (to.x - from.x) / length]
    const lane = Math.max((width / shared.length) * k, minLane)
    context.lineWidth = lane
    context.globalAlpha = fade(source.id, target.id)
    for (const [index, { color }] of shared.entries()) {
      const offset = (index - (shared.length - 1) / 2) * lane
      context.strokeStyle = color
      context.beginPath()
      context.moveTo(from.x + nx * offset, from.y + ny * offset)
      context.lineTo(to.x + nx * offset, to.y + ny * offset)
      context.stroke()
    }
  }
  context.lineWidth = width * k
  for (const bubble of bubbles) {
    const shared = outlines.filter(({ members }) => members.has(bubble.id))
    if (!shared.length) continue
    const { x, y } = point(bubble)
    const radius = (bubble.radius + 2 + width / 2) * k
    const arc = (2 * Math.PI) / shared.length
    context.globalAlpha = fade(bubble.id)
    for (const [index, { color }] of shared.entries()) {
      context.strokeStyle = color
      context.beginPath()
      context.arc(x, y, radius, -Math.PI / 2 + index * arc, -Math.PI / 2 + (index + 1) * arc)
      context.stroke()
    }
  }
  context.restore()
}

const labelGap = 14
const faded = 0.4
const unfocused = 0.2

export const readTheme = (value: (token: keyof Theme) => string): Theme =>
  Object.fromEntries(
    (
      [
        'canvas',
        'foreground',
        'muted-foreground',
        'edge',
        'primary',
        'selection-halo',
        'node-border',
        'background',
        'font-sans',
      ] as const
    ).map((token) => [token, value(token)]),
  ) as Theme

export const relationLabels = ({
  graph,
  vocabs,
  preferences,
}: Pick<NessoState, 'graph' | 'vocabs' | 'preferences'>) => {
  const locale = preferences.locale ?? defaultLocale
  const fallback = vocabs.find(({ id }) => id === preferences.activeVocabId)?.defaultTypeId
  return new Map(
    graph.relationTypes.map((type) => [
      type.id,
      type.id === fallback ? undefined : resolveRelationTypeLabel(type, vocabs, locale),
    ]),
  )
}

const shownLabel = (label: string) => (label.length > 32 ? `${label.slice(0, 31)}…` : label)
export const labelFont = (theme: Pick<Theme, 'font-sans'>, weight = 400, scale = 1) =>
  `${weight} ${12 * scale}px ${theme['font-sans']}`

/**
 * Bounds of the bubbles and their labels. `labelWidth` measures a label at unit scale;
 * without it, each bubble reserves 120 units on both sides.
 */
export const bounds = (bubbles: readonly Bubble[], labelWidth?: (label: string) => number) => {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const { x, y, radius, label } of bubbles) {
    const half = labelWidth ? Math.max(radius, labelWidth(shownLabel(label)) / 2) : radius + 120
    left = Math.min(left, x! - half)
    top = Math.min(top, y! - radius)
    right = Math.max(right, x! + half)
    bottom = Math.max(bottom, y! + radius + labelGap + 12)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export const visibleScene = (
  { bubbles, lines }: { bubbles: readonly Bubble[]; lines: readonly Line[] },
  overlay: GraphOverlay | undefined,
  selected: ReadonlySet<string>,
) => {
  const hidden = overlay?.hidden
  if (!hidden?.size) return { bubbles, lines }
  const visible = (id: string) => !hidden.has(id) || selected.has(id)
  return {
    bubbles: bubbles.filter(({ id }) => visible(id)),
    lines: lines.filter(({ source, target }) => visible(source.id) && visible(target.id)),
  }
}

export function draw(
  context: CanvasRenderingContext2D,
  {
    bubbles: allBubbles,
    lines: allLines,
    labels,
  }: {
    bubbles: readonly Bubble[]
    lines: readonly Line[]
    labels: ReadonlyMap<string, string | undefined>
  },
  theme: Theme,
  { x: tx, y: ty, k }: Transform,
  { concepts, relations, hovered }: Highlight,
  overlay?: GraphOverlay,
) {
  const { bubbles, lines } = visibleScene(
    { bubbles: allBubbles, lines: allLines },
    overlay,
    concepts,
  )
  const labelScale = Math.min(k, 1)
  const border = `color-mix(in srgb, ${theme['node-border']} 80%, ${theme['muted-foreground']})`
  const point = ({ x, y }: Bubble) => ({ x: x! * k + tx, y: y! * k + ty })
  const drawLabel = (label: string, x: number, y: number) => {
    context.strokeStyle = theme.canvas
    context.lineWidth = 4 * labelScale
    context.lineJoin = 'round'
    context.strokeText(label, x, y)
    context.fillText(label, x, y)
  }
  const near = new Set(concepts)
  for (const { source, target } of lines) {
    if (concepts.has(source.id)) near.add(target.id)
    if (concepts.has(target.id)) near.add(source.id)
  }
  const dim = (...ids: string[]) =>
    concepts.size > 0 && !ids.some((id) => concepts.has(id)) ? faded : 1
  const lit = (id: string) => relations.has(id) || id === hovered
  const fade = (...ids: string[]) =>
    overlay?.focus && ids.some((id) => !overlay.focus!.has(id)) ? unfocused : 1
  const shown = lines.filter(
    ({ id, source, target }) =>
      lit(id) || [source.id, target.id].some((end) => end === hovered || concepts.has(end)),
  )
  context.fillStyle = theme.canvas
  context.fillRect(0, 0, context.canvas.width, context.canvas.height)
  if (overlay?.outlines.length)
    drawOutlines(context, { bubbles, lines }, overlay.outlines, point, k, fade)
  context.lineCap = 'round'
  for (const line of lines) {
    const from = point(line.source)
    const to = point(line.target)
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    const clearance = line.target.radius * k + 1.5
    const end = {
      x: to.x - Math.cos(angle) * clearance,
      y: to.y - Math.sin(angle) * clearance,
    }
    const active = shown.includes(line)
    context.globalAlpha = lit(line.id)
      ? 1
      : dim(line.source.id, line.target.id) * fade(line.source.id, line.target.id)
    context.strokeStyle = context.fillStyle = active ? theme.foreground : theme.edge
    context.lineWidth = active ? 1.25 : 0.75
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(end.x, end.y)
    context.stroke()
    context.fillStyle = active ? theme.foreground : theme['muted-foreground']
    context.beginPath()
    context.moveTo(end.x, end.y)
    for (const side of [-1, 1])
      context.lineTo(
        end.x - Math.cos(angle + side * 0.45) * 6 * labelScale,
        end.y - Math.sin(angle + side * 0.45) * 6 * labelScale,
      )
    context.fill()
  }
  context.textAlign = 'center'
  context.textBaseline = 'top'
  for (const bubble of bubbles) {
    const { x, y } = point(bubble)
    const radius = bubble.radius * k
    const selected = concepts.has(bubble.id)
    context.globalAlpha = 1
    context.fillStyle = theme.canvas
    context.beginPath()
    context.arc(x, y, radius + 0.75, 0, 2 * Math.PI)
    context.fill()
    context.globalAlpha =
      (near.has(bubble.id) || concepts.size === 0 ? 1 : faded) * (selected ? 1 : fade(bubble.id))
    if (selected) {
      context.fillStyle = theme['selection-halo']
      context.beginPath()
      context.arc(x, y, radius + 5, 0, 2 * Math.PI)
      context.fill()
    }
    context.fillStyle = selected ? theme.primary : theme.background
    context.strokeStyle = selected || bubble.id === hovered ? theme.primary : border
    context.lineWidth = selected || bubble.id === hovered ? 1.5 : 1
    context.beginPath()
    context.arc(x, y, radius, 0, 2 * Math.PI)
    context.fill()
    context.setLineDash(overlay?.unmapped.has(bubble.id) ? [3, 2] : [])
    context.stroke()
    context.setLineDash([])
    if (k < 0.45 && !selected && bubble.id !== hovered && !near.has(bubble.id)) continue
    context.fillStyle = theme.foreground
    context.font = labelFont(theme, selected ? 600 : 400, labelScale)
    drawLabel(shownLabel(bubble.label), x, y + radius + 4 * labelScale)
  }
  context.font = `${11 * labelScale}px ${theme['font-sans']}`
  context.textBaseline = 'middle'
  for (const line of shown) {
    const label = labels.get(line.predicate)
    if (!label) continue
    const from = point(line.source)
    const to = point(line.target)
    context.globalAlpha = lit(line.id) ? 1 : 0.9
    context.fillStyle = lit(line.id) ? theme.foreground : theme['muted-foreground']
    drawLabel(label, (from.x + to.x) / 2, (from.y + to.y) / 2)
  }
  context.globalAlpha = 1
}
