import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { Maximize, Redo2, Undo2 } from 'lucide-react'
import { viewportKey, type NessoStore, type Selection } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import { bounds, draw, readTheme, relationLabels, type Transform } from './draw.ts'
import {
  scene,
  cool,
  remember,
  simulation,
  warmth,
  type Bubble,
  type KnowledgeGraphLayout,
} from './layout.ts'
import { constellationScene, occurrenceKey } from './constellations.ts'
import { outline } from './outlines.ts'
import { translate } from './i18n/index.ts'

export type { KnowledgeGraphLayout } from './layout.ts'
export type KnowledgeGraphHandle = { readonly focusConcept: (id: string) => void }
type Point = { readonly x: number; readonly y: number }

const padding = 48
const duration = 300
const budget = 12

const Controls = ({ className, children }: { className: string; children: ReactNode }) => (
  <div
    className={`absolute flex gap-0.5 overflow-hidden border border-border bg-background ${className}`}
  >
    {children}
  </div>
)

const ControlButton = ({
  label,
  shortcut,
  ...props
}: {
  label: string
  shortcut?: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) => (
  <button
    type="button"
    title={shortcut ? `${label} (${shortcut.toUpperCase()})` : label}
    aria-label={label}
    aria-keyshortcuts={shortcut}
    className="flex size-7 items-center justify-center rounded-(--radius-control) bg-background text-[color-mix(in_srgb,var(--foreground)_20%,var(--muted-foreground))] hover:bg-hover hover:text-foreground active:bg-pressed disabled:bg-background disabled:text-muted-foreground pointer-coarse:size-11 [&_svg]:size-3.5 disabled:[&_svg]:[stroke-opacity:0.4]"
    {...props}
  />
)

export function KnowledgeGraph({
  ref,
  store,
  layout,
  groupId,
  readOnly = false,
  floatingControls = false,
  bottomInset = 0,
  focusRef,
  onOpen,
}: {
  ref?: Ref<KnowledgeGraphHandle>
  store: Pick<NessoStore, 'subscribe' | 'applyOperations' | 'undo' | 'redo'> & {
    getState(): ReturnType<NessoStore['getState']> & {
      groupGraphId?: string
      highlightedMap?: string | null
      showOutlines?: boolean
      hiddenMapIds?: readonly (string | null)[]
      hiddenMapGroupIds?: readonly (string | null)[]
    }
  }
  groupId?: string
  layout: KnowledgeGraphLayout
  readOnly?: boolean
  floatingControls?: boolean
  bottomInset?: number
  focusRef?: RefObject<HTMLDivElement | null>
  onOpen?: (id: string, point: Point) => void
}) {
  const t = translate(
    useSyncExternalStore(
      store.subscribe,
      () => store.getState().preferences.locale ?? defaultLocale,
    ),
  )
  const canUndo = useSyncExternalStore(store.subscribe, () => store.getState().history.canUndo)
  const canRedo = useSyncExternalStore(store.subscribe, () => store.getState().history.canRedo)
  const canvas = useRef<HTMLCanvasElement>(null)
  const marquee = useRef<HTMLDivElement>(null)
  const recenter = useRef(() => {})
  const focus = useRef<(id: string) => void>(() => {})
  const open = useRef(onOpen)
  const inset = useRef(bottomInset)
  useLayoutEffect(() => {
    open.current = onOpen
    inset.current = bottomInset
  }, [onOpen, bottomInset])
  useImperativeHandle(ref, () => ({ focusConcept: (id) => focus.current(id) }), [])

  useEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')!
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let previousState = store.getState()
    const buildScene = (state: typeof previousState, previous?: Map<string, Bubble>) =>
      groupId
        ? constellationScene(
            state.mapGraph,
            layout,
            state.workspace.maps.filter(
              (m) => m.groupId === groupId && !state.hiddenMapIds?.includes(m.id),
            ),
          )
        : { ...scene(state.mapGraph, layout.positions, previous), groups: [] }
    let current = buildScene(previousState)
    let paths: {
      id: string
      members: Bubble[]
      name: string
      titlePosition: Point
      path: Path2D
    }[] = []
    let hovered: string | null = null
    let pending: string[] = []
    let frame = 0
    let motion = 0
    let settling = 0
    const saved =
      !groupId && store.getState().workspace.viewports[viewportKey('knowledge-graph', null)]
    let transform: Transform = saved
      ? { x: saved.x, y: saved.y, k: saved.zoom }
      : { x: 0, y: 0, k: 1 }
    const save = (value = transform) => {
      if (groupId || readOnly || store.getState().workspace.activeMapId !== null) return
      store.applyOperations([
        {
          kind: 'viewport.set',
          rendererId: 'knowledge-graph',
          mapId: null,
          value: { x: value.x, y: value.y, zoom: value.k },
        },
      ])
    }
    const render = () => {
      frame = 0
      if (settling) return
      const ratio = window.devicePixelRatio || 1
      const state = store.getState()
      const style = getComputedStyle(element)
      const ids = (kind: Selection[number]['kind']) =>
        new Set(state.selected.filter((item) => item.kind === kind).map(({ id }) => id))
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      const active = current.groups.find((g) => g.id === state.highlightedMap)
      paths = current.groups
        .filter((g) => state.showOutlines !== false || g === active)
        .map((g) => ({ ...g, ...outline(g.members) }))
      draw(
        context,
        { ...current, labels: relationLabels(state) },
        readTheme((token) => style.getPropertyValue(`--${token}`).trim()),
        transform,
        {
          concepts: new Set([...ids('concept'), ...pending]),
          relations: ids('relation'),
          hovered,

          highlighted: active && new Set(active.members),
          paths,
        },
      )
    }
    const invalidate = () => {
      frame ||= requestAnimationFrame(render)
    }
    const finish = () => {
      invalidate()
      const target = aim
      aim = undefined
      if (target?.transform === transform) target.apply()
    }
    const animate = (bubbles: Bubble[], lines: typeof current.lines) =>
      simulation(bubbles, lines)
        .on('tick', () => {
          remember(current.bubbles, layout, forces.alpha())
          invalidate()
        })
        .on('end', finish)
    let forces = animate(current.bubbles, current.lines)
    const step = () => {
      const hot = cool(forces, performance.now() + budget)
      remember(current.bubbles, layout, forces.alpha())
      settling = hot ? requestAnimationFrame(step) : 0
      if (!hot) finish()
    }
    const heat = (alpha: number) => {
      cancelAnimationFrame(settling)
      settling = 0
      forces.alpha(alpha)
      if (reduced || alpha < forces.alphaMin()) step()
      else forces.restart()
    }
    const move = (next: Transform) => {
      cancelAnimationFrame(motion)
      save(next)
      if (reduced) {
        transform = next
        invalidate()
        return
      }
      const from = transform
      const start = performance.now()
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / duration)
        const eased = 1 - (1 - progress) ** 3
        transform =
          progress < 1
            ? {
                x: from.x + (next.x - from.x) * eased,
                y: from.y + (next.y - from.y) * eased,
                k: from.k + (next.k - from.k) * eased,
              }
            : next
        render()
        if (progress < 1) motion = requestAnimationFrame(step)
      }
      motion = requestAnimationFrame(step)
    }
    const fit = () => {
      const { clientWidth: width, clientHeight: height } = element
      if (!current.bubbles.length || !width || !height) return
      const box = bounds(current.bubbles)
      const k = Math.min(
        1.2,
        (width - padding * 2) / box.width,
        (height - padding * 2) / box.height,
      )
      return {
        k,
        x: width / 2 - (box.x + box.width / 2) * k,
        y: height / 2 - (box.y + box.height / 2) * k,
      }
    }
    if (!saved) transform = fit() ?? transform
    let aim: { transform: Transform; apply: () => void } | undefined = saved
      ? undefined
      : { transform, apply: () => recenter.current() }
    recenter.current = () => {
      const next = fit()
      if (next) move(next)
    }
    focus.current = (id) => {
      const bubble = current.bubbles.find((b) => b.id === id)
      if (!bubble) return
      const k = Math.max(transform.k, 1)
      const next = {
        k,
        x: element.clientWidth / 2 - bubble.x! * k,
        y: Math.max(0, element.clientHeight - inset.current) / 2 - bubble.y! * k,
      }
      move(next)
      if (forces.alpha() >= forces.alphaMin())
        aim = { transform: next, apply: () => focus.current(id) }
      focusRef?.current?.focus()
    }
    heat(warmth(current, layout))
    const unsubscribe = store.subscribe(() => {
      const state = store.getState()
      if (
        state.groupGraphId === groupId &&
        state.workspace.activeMapId === null &&
        (state.mapGraph !== previousState.mapGraph ||
          state.workspace.maps !== previousState.workspace.maps ||
          state.hiddenMapIds !== previousState.hiddenMapIds ||
          state.hiddenMapGroupIds !== previousState.hiddenMapGroupIds)
      ) {
        forces.stop()
        current = buildScene(state, new Map(current.bubbles.map((b) => [b.id, b])))
        forces = animate(current.bubbles, current.lines)
        heat(warmth(current, layout))
      }
      previousState = state
      invalidate()
    })
    const resize = new ResizeObserver(() => {
      const ratio = window.devicePixelRatio || 1
      element.width = Math.round(element.clientWidth * ratio)
      element.height = Math.round(element.clientHeight * ratio)
      render()
    })
    resize.observe(element)
    const restyle = new MutationObserver(invalidate)
    restyle.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const world = (event: PointerEvent | MouseEvent) => {
      const point = local(event)
      return { x: (point.x - transform.x) / transform.k, y: (point.y - transform.y) / transform.k }
    }
    const hit = (event: PointerEvent | MouseEvent) => {
      if (settling) return
      const { x, y } = world(event)
      return current.bubbles.findLast(
        (bubble) => Math.hypot(bubble.x! - x, bubble.y! - y) <= bubble.radius + 4 / transform.k,
      )
    }
    const hitLine = (event: PointerEvent) => {
      if (settling) return
      const { x, y } = world(event)
      return current.lines.findLast(({ source, target }) => {
        const dx = target.x! - source.x!
        const dy = target.y! - source.y!
        const along = Math.max(
          0,
          Math.min(1, ((x - source.x!) * dx + (y - source.y!) * dy) / (dx * dx + dy * dy || 1)),
        )
        return Math.hypot(source.x! + along * dx - x, source.y! + along * dy - y) <= 5 / transform.k
      })
    }
    const select = (item: Selection[number] | undefined, event: PointerEvent) => {
      const { selected } = store.getState()
      const toggle = event.shiftKey || event.metaKey || event.ctrlKey
      if (!item) {
        if (!toggle && selected.length)
          store.applyOperations([{ kind: 'selection.set', value: [] }])
        return
      }
      const same = ({ kind, id }: Selection[number]) => kind === item.kind && id === item.id
      store.applyOperations([
        {
          kind: 'selection.set',
          value: !toggle
            ? [item]
            : selected.some(same)
              ? selected.filter((entry) => !same(entry))
              : [...selected, item],
        },
      ])
    }
    const area = marquee.current!
    const pointers = new Map<number, Point>()
    let pinch: { start: Point; distance: number; origin: Transform } | null = null
    let gesture: {
      pointerId: number
      members?: { bubble: Bubble; x: number; y: number }[]
      bubble?: Bubble
      area: boolean
      start: Point
      origin: Transform
      moved: boolean
    } | null = null
    const releaseGesture = () => {
      if (gesture?.area) {
        area.style.display = 'none'
        pending = []
        invalidate()
      }
      if (gesture?.bubble && !gesture.members && gesture.moved) {
        if (!gesture.bubble.mapId) gesture.bubble.fx = gesture.bubble.fy = null
        forces.alphaTarget(0)
      }
      gesture = null
    }
    const startPinch = () => {
      const [first, second] = pointers.values()
      pinch = {
        start: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
        distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
        origin: transform,
      }
    }
    const hitOutline = (event: PointerEvent) => {
      const position = world(event)
      return paths.findLast((g) => {
        context.save()
        context.resetTransform()
        const inside = context.isPointInPath(g.path, position.x, position.y)
        context.restore()
        return inside
      })
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      cancelAnimationFrame(motion)
      element.setPointerCapture(event.pointerId)
      pointers.set(event.pointerId, local(event))
      if (pointers.size > 1) {
        releaseGesture()
        startPinch()
        return
      }
      const bubble = hit(event)
      const state = store.getState()
      const containing = bubble ? current.groups.filter((g) => g.members.includes(bubble)) : []
      const group =
        state.showOutlines !== false &&
        (bubble
          ? (containing.find((g) => g.id === state.highlightedMap) ?? containing.at(-1))
          : !event.shiftKey && !hitLine(event) && hitOutline(event))
      gesture = {
        members: group
          ? group.members.map((bubble) => ({ bubble, x: bubble.x!, y: bubble.y! }))
          : undefined,
        pointerId: event.pointerId,
        bubble,
        area: !bubble && event.shiftKey,
        start: local(event),
        origin: transform,
        moved: false,
      }
    }
    const onPointerMove = (event: PointerEvent) => {
      const point = local(event)
      if (pointers.has(event.pointerId)) {
        pointers.set(event.pointerId, point)
        if (pinch) {
          const [first, second] = pointers.values()
          const distance = Math.hypot(second.x - first.x, second.y - first.y)
          const k = Math.min(4, Math.max(0.1, (pinch.origin.k * distance) / pinch.distance))
          transform = {
            k,
            x: (first.x + second.x) / 2 - ((pinch.start.x - pinch.origin.x) * k) / pinch.origin.k,
            y: (first.y + second.y) / 2 - ((pinch.start.y - pinch.origin.y) * k) / pinch.origin.k,
          }
          save()
          invalidate()
          return
        }
      }
      if (!gesture) {
        const next = hit(event)?.id ?? hitLine(event)?.id ?? null
        element.style.cursor = next
          ? 'pointer'
          : store.getState().showOutlines !== false && hitOutline(event)
            ? 'grab'
            : ''
        if (next === hovered) return
        hovered = next
        invalidate()
        return
      }
      if (event.pointerId !== gesture.pointerId) return
      const dx = point.x - gesture.start.x
      const dy = point.y - gesture.start.y
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return
      if (!gesture.moved && gesture.bubble && !gesture.members) forces.alphaTarget(0.3).restart()
      gesture.moved = true
      if (gesture.area) {
        Object.assign(area.style, {
          display: 'block',
          left: `${Math.min(point.x, gesture.start.x)}px`,
          top: `${Math.min(point.y, gesture.start.y)}px`,
          width: `${Math.abs(dx)}px`,
          height: `${Math.abs(dy)}px`,
        })
        const [left, right] = [gesture.start.x, point.x].sort((a, b) => a - b)
        const [top, bottom] = [gesture.start.y, point.y].sort((a, b) => a - b)
        pending = current.bubbles
          .filter((bubble) => {
            const x = bubble.x! * transform.k + transform.x
            const y = bubble.y! * transform.k + transform.y
            return x >= left && x <= right && y >= top && y <= bottom
          })
          .map(({ id }) => id)
        invalidate()
        return
      }
      if (gesture.members) {
        element.style.cursor = 'grabbing'
        for (const m of gesture.members) {
          m.bubble.x = m.bubble.fx = m.x + dx / transform.k
          m.bubble.y = m.bubble.fy = m.y + dy / transform.k
          ;(layout.movedConcepts ??= new Map()).set(occurrenceKey(m.bubble.mapId!, m.bubble.id), {
            x: m.bubble.x,
            y: m.bubble.y,
          })
          m.bubble.vx = m.bubble.vy = 0
        }
        remember(current.bubbles, layout, forces.alpha())
      } else if (gesture.bubble) {
        gesture.bubble.x = gesture.bubble.fx = (point.x - transform.x) / transform.k
        gesture.bubble.y = gesture.bubble.fy = (point.y - transform.y) / transform.k
        if (gesture.bubble.mapId)
          (layout.movedConcepts ??= new Map()).set(
            occurrenceKey(gesture.bubble.mapId, gesture.bubble.id),
            {
              x: gesture.bubble.x,
              y: gesture.bubble.y,
            },
          )
      } else {
        transform = { ...gesture.origin, x: gesture.origin.x + dx, y: gesture.origin.y + dy }
        save()
      }
      invalidate()
    }
    const onPointerUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return
      if (pinch) {
        if (pointers.size > 1) startPinch()
        else {
          pinch = null
          const [remaining] = pointers
          gesture = remaining
            ? {
                pointerId: remaining[0],
                area: false,
                start: remaining[1],
                origin: transform,
                moved: true,
              }
            : null
        }
        return
      }
      if (!gesture) return
      if (gesture.members) element.style.cursor = 'grab'
      if (!gesture.moved && event.type === 'pointerup') {
        const line = gesture.bubble ? undefined : hitLine(event)
        select(
          gesture.bubble
            ? { kind: 'concept', id: gesture.bubble.id }
            : line && { kind: 'relation', id: line.id },
          event,
        )
      }
      if (gesture.area && gesture.moved) {
        const { selected } = store.getState()
        const chosen = new Set(selected.map(({ id }) => id))
        const added = [...new Set(pending)].filter((id) => !chosen.has(id))
        if (event.type === 'pointerup' && added.length)
          store.applyOperations([
            {
              kind: 'selection.set',
              value: [...selected, ...added.map((id) => ({ kind: 'concept' as const, id }))],
            },
          ])
      }
      releaseGesture()
    }
    const onDoubleClick = (event: MouseEvent) => {
      const bubble = hit(event)
      if (bubble) open.current?.(bubble.id, { x: event.clientX, y: event.clientY })
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      cancelAnimationFrame(motion)
      const point = local(event)
      const delta = event.deltaY * (event.deltaMode === 1 ? 20 : 1) * (event.ctrlKey ? 5 : 1)
      const k = Math.min(4, Math.max(0.1, transform.k * Math.exp(-delta * 0.002)))
      transform = {
        k,
        x: point.x - ((point.x - transform.x) * k) / transform.k,
        y: point.y - ((point.y - transform.y) * k) / transform.k,
      }
      save()
      invalidate()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || event.metaKey || event.ctrlKey || event.altKey) return
      recenter.current()
    }
    const onLeave = () => {
      if (hovered === null) return
      hovered = null
      invalidate()
    }
    const container = element.parentElement!
    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('pointermove', onPointerMove)
    element.addEventListener('pointerup', onPointerUp)
    element.addEventListener('pointercancel', onPointerUp)
    element.addEventListener('lostpointercapture', onPointerUp)
    element.addEventListener('pointerleave', onLeave)
    element.addEventListener('dblclick', onDoubleClick)
    element.addEventListener('wheel', onWheel, { passive: false })
    container.addEventListener('keydown', onKeyDown)
    return () => {
      forces.stop()
      unsubscribe()
      resize.disconnect()
      restyle.disconnect()
      cancelAnimationFrame(frame)
      cancelAnimationFrame(motion)
      cancelAnimationFrame(settling)
      focus.current = () => {}
      recenter.current = () => {}
      element.removeEventListener('pointerdown', onPointerDown)
      element.removeEventListener('pointermove', onPointerMove)
      element.removeEventListener('pointerup', onPointerUp)
      element.removeEventListener('pointercancel', onPointerUp)
      element.removeEventListener('lostpointercapture', onPointerUp)
      element.removeEventListener('pointerleave', onLeave)
      element.removeEventListener('dblclick', onDoubleClick)
      element.removeEventListener('wheel', onWheel)
      container.removeEventListener('keydown', onKeyDown)
    }
  }, [store, layout, focusRef, readOnly, groupId])

  return (
    <div
      ref={focusRef}
      tabIndex={0}
      role="application"
      aria-label={t('graph')}
      className="relative h-full w-full outline-none"
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full touch-none" />
      <div
        ref={marquee}
        aria-hidden="true"
        className="pointer-events-none absolute hidden border border-primary bg-(--selection-halo)"
      />
      <Controls
        className={
          floatingControls
            ? 'right-4 bottom-[calc(16px+env(safe-area-inset-bottom,0px))] rounded-full shadow-[0_8px_24px_var(--shadow)] [&>button]:size-12 [&>button]:rounded-full [&>button]:text-foreground [&>button>svg]:size-5'
            : 'bottom-[15px] left-[15px] rounded-(--radius-control) p-0.5'
        }
      >
        <ControlButton label={t('fitView')} shortcut="f" onClick={() => recenter.current()}>
          <Maximize aria-hidden="true" />
        </ControlButton>
      </Controls>
      {!readOnly && (
        <Controls className="top-[15px] left-[15px] rounded-(--radius-control) p-0.5">
          <ControlButton label={t('undo')} onClick={store.undo} disabled={!canUndo}>
            <Undo2 aria-hidden="true" />
          </ControlButton>
          <ControlButton label={t('redo')} onClick={store.redo} disabled={!canRedo}>
            <Redo2 aria-hidden="true" />
          </ControlButton>
        </Controls>
      )}
    </div>
  )
}
