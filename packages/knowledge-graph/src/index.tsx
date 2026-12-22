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
import type { NessoStore, Selection } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import { bounds, draw, labelFont, readTheme, relationLabels, visibleScene } from './draw.ts'
import type { GraphOverlay } from './overlay.ts'
import {
  cool,
  remember,
  scene,
  simulation,
  warmth,
  type Bubble,
  type KnowledgeGraphLayout,
  type Transform,
} from './layout.ts'
import { translate } from './i18n/index.ts'

export type { KnowledgeGraphLayout } from './layout.ts'
export type KnowledgeGraphHandle = { readonly focusConcept: (id: string) => void }
type Point = { readonly x: number; readonly y: number }

const desktopFit = { padding: 48, maxZoom: 1.2 }
const compactFit = { padding: 24, maxZoom: 2 }
const duration = 300
const budget = 12

const sameIds = (
  previous: ReadonlyMap<string, Bubble> | ReadonlySet<string>,
  next: readonly { readonly id: string }[],
) => previous.size === next.length && next.every(({ id }) => previous.has(id))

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
  readOnly = false,
  floatingControls = false,
  showZoomLevel = true,
  tightFit = false,
  bottomInset = 0,
  focusRef,
  overlay,
  onOpen,
  onHover,
}: {
  ref?: Ref<KnowledgeGraphHandle>
  store: Pick<NessoStore, 'getState' | 'subscribe' | 'applyOperations' | 'undo' | 'redo'>
  layout: KnowledgeGraphLayout
  readOnly?: boolean
  floatingControls?: boolean
  showZoomLevel?: boolean
  /** Fits with a thin margin, measured labels and a higher zoom limit. */
  tightFit?: boolean
  bottomInset?: number
  focusRef?: RefObject<HTMLDivElement | null>
  overlay?: () => GraphOverlay
  onOpen?: (id: string, point: Point) => void
  /** Reports the concept under the pointer, or null when there is none. */
  onHover?: (id: string | null) => void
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
  const zoomLevel = useRef<HTMLDivElement>(null)
  const marquee = useRef<HTMLDivElement>(null)
  const recenter = useRef(() => {})
  const focus = useRef<(id: string) => void>(() => {})
  const open = useRef(onOpen)
  const inset = useRef(bottomInset)
  const emphasis = useRef(overlay)
  const hover = useRef(onHover)
  useLayoutEffect(() => {
    open.current = onOpen
    inset.current = bottomInset
    emphasis.current = overlay
    hover.current = onHover
  }, [onOpen, bottomInset, overlay, onHover])
  useImperativeHandle(ref, () => ({ focusConcept: (id) => focus.current(id) }), [])

  useEffect(() => {
    const element = canvas.current!
    const readout = zoomLevel.current!
    const context = element.getContext('2d')!
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let {
      mapGraph: graph,
      workspace: { maps },
    } = store.getState()
    let current = scene({ ...graph, maps }, layout.positions)
    let hovered: string | null = null
    let hoveredConcept: string | null = null
    const pointAt = (concept: string | null, next: string | null) => {
      if (concept !== hoveredConcept) {
        hoveredConcept = concept
        hover.current?.(concept)
      }
      if (next === hovered) return
      hovered = next
      element.style.cursor = hovered ? 'pointer' : ''
      invalidate()
    }
    let pending: string[] = []
    let frame = 0
    let motion = 0
    let settling = 0
    // Keep gestures and animations in client coordinates while the canvas moves underneath.
    let rect = element.getBoundingClientRect()
    let windowSize = `${innerWidth}x${innerHeight}`
    const toCanvas = ({ x, y, k }: Transform) => ({ x: x - rect.left, y: y - rect.top, k })
    const visible = () => {
      const { selected } = store.getState()
      const concepts = new Set(selected.flatMap(({ kind, id }) => (kind === 'concept' ? [id] : [])))
      return visibleScene(current, emphasis.current?.(), concepts)
    }
    // The overview keeps the filter and visibility it was framed with, so filtering alone never moves it.
    let overviewFilter: GraphOverlay['filtered'] = null
    let overviewHidden: ReadonlySet<string> = new Set()
    const frameOverview = () => {
      overviewFilter = emphasis.current?.().filtered ?? null
      const shown = new Set(visible().bubbles.map(({ id }) => id))
      overviewHidden = new Set(current.bubbles.flatMap(({ id }) => (shown.has(id) ? [] : [id])))
    }
    const labelWidths = new Map<string, number>()
    const measureLabel = (label: string) => {
      const cached = labelWidths.get(label)
      if (cached !== undefined) return cached
      const font = getComputedStyle(element).getPropertyValue('--font-sans')
      context.font = labelFont({ 'font-sans': font }, 600)
      const width = context.measureText(label).width
      labelWidths.set(label, width)
      return width
    }
    const fit = () => {
      const { width, height, left, top } = rect
      const filter = overviewFilter
      const shown = current.bubbles.filter(({ id }) => !overviewHidden.has(id))
      const filtered = filter && shown.filter(({ id }) => filter.has(id))
      const bubbles = filtered?.length ? filtered : shown
      if (!bubbles.length || !width || !height) return
      const options = tightFit ? compactFit : desktopFit
      const box = bounds(bubbles, tightFit ? measureLabel : undefined)
      const margin = Math.min(options.padding, width / 4, height / 4)
      const k = Math.min(
        options.maxZoom,
        (width - margin * 2) / box.width,
        (height - margin * 2) / box.height,
      )
      return {
        k,
        x: left + width / 2 - (box.x + box.width / 2) * k,
        y: top + height / 2 - (box.y + box.height / 2) * k,
      }
    }
    let saved = layout.viewport && {
      ...layout.viewport,
      x: layout.viewport.x + rect.left,
      y: layout.viewport.y + rect.top,
    }
    let autoFit = !saved
    let transform: Transform = saved ?? fit() ?? { x: rect.left, y: rect.top, k: 1 }
    let aim: { transform: Transform; id: string } | undefined
    const save = () => {
      autoFit = false
      saved = transform
    }
    const render = () => {
      frame = 0
      if (settling) return
      if (autoFit && !motion) transform = fit() ?? transform
      const percentage = `${Math.round(transform.k * 100)}%`
      if (readout.textContent !== percentage) readout.textContent = percentage
      const ratio = window.devicePixelRatio || 1
      const state = store.getState()
      const style = getComputedStyle(element)
      const ids = (kind: Selection[number]['kind']) =>
        new Set(state.selected.filter((item) => item.kind === kind).map(({ id }) => id))
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw(
        context,
        { ...current, labels: relationLabels(state) },
        readTheme((token) => style.getPropertyValue(`--${token}`).trim()),
        toCanvas(transform),
        {
          concepts: new Set([...ids('concept'), ...pending]),
          relations: ids('relation'),
          hovered,
        },
        emphasis.current?.(),
      )
    }
    const invalidate = () => {
      frame ||= requestAnimationFrame(render)
    }
    const finish = () => {
      invalidate()
      const target = aim
      aim = undefined
      if (target?.transform === transform) focus.current(target.id)
    }
    const animate = () =>
      simulation(current)
        .on('tick', () => {
          remember(current, layout, forces.alpha())
          invalidate()
        })
        .on('end', finish)
    let forces = animate()
    const step = () => {
      const hot = cool(forces, performance.now() + budget)
      remember(current, layout, forces.alpha())
      settling = hot ? requestAnimationFrame(step) : 0
      if (!hot) finish()
    }
    const heat = (alpha: number) => {
      cancelAnimationFrame(settling)
      settling = 0
      forces.alpha(alpha)
      if (reduced || alpha < forces.alphaMin()) step()
      else {
        remember(current, layout, alpha)
        forces.restart()
      }
    }
    const stopMotion = () => {
      cancelAnimationFrame(motion)
      motion = 0
    }
    const move = (next: Transform, overview = false) => {
      stopMotion()
      saved = next
      autoFit = overview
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
        motion = progress < 1 ? requestAnimationFrame(step) : 0
        render()
      }
      motion = requestAnimationFrame(step)
    }
    recenter.current = () => {
      aim = undefined
      frameOverview()
      const next = fit()
      if (next) move(next, true)
    }
    focus.current = (id) => {
      const bubble = current.byId.get(id)
      if (!bubble) return
      const k = Math.max(transform.k, 1)
      const next = {
        k,
        x: rect.left + rect.width / 2 - bubble.x! * k,
        y: rect.top + Math.max(0, rect.height - inset.current) / 2 - bubble.y! * k,
      }
      move(next)
      if (forces.alpha() >= forces.alphaMin()) aim = { transform: next, id }
      focusRef?.current?.focus()
    }
    heat(warmth(current, layout))
    const unsubscribe = store.subscribe(() => {
      const state = store.getState()
      if (
        state.workspace.activeMapId === null &&
        (state.mapGraph !== graph || state.workspace.maps !== maps)
      ) {
        graph = state.mapGraph
        maps = state.workspace.maps
        labelWidths.clear()
        const lines = new Set(current.lines.map(({ id }) => id))
        const next = scene({ ...graph, maps }, layout.positions, current.byId)
        const changed =
          next.groupKey !== current.groupKey ||
          !sameIds(current.byId, next.bubbles) ||
          !sameIds(lines, next.lines)
        current = next
        if (changed) {
          forces.stop()
          const alpha = Math.max(next.heat, forces.alpha())
          forces = animate()
          heat(alpha)
        }
      }
      invalidate()
    })
    const resize = new ResizeObserver(() => {
      if (element.checkVisibility?.() === false) return
      const bounds = element.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const previousWindow = windowSize
      windowSize = `${innerWidth}x${innerHeight}`
      if (autoFit && (bounds.width !== rect.width || bounds.height !== rect.height)) {
        frameOverview()
        stopMotion()
      } else if (!autoFit && saved && previousWindow !== windowSize) {
        // A window resize keeps the view centered; a panel resize keeps the content still.
        stopMotion()
        transform = saved = {
          ...saved,
          x: saved.x + bounds.left + bounds.width / 2 - rect.left - rect.width / 2,
          y: saved.y + bounds.top + bounds.height / 2 - rect.top - rect.height / 2,
        }
      }
      rect = bounds
      const ratio = window.devicePixelRatio || 1
      element.width = Math.round(element.clientWidth * ratio)
      element.height = Math.round(element.clientHeight * ratio)
      render()
    })
    resize.observe(element)
    const invalidateMeasurements = () => {
      labelWidths.clear()
      invalidate()
    }
    const restyle = new MutationObserver(invalidateMeasurements)
    restyle.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    document.fonts.addEventListener('loadingdone', invalidateMeasurements)
    const pointer = ({ clientX, clientY }: MouseEvent) => ({ x: clientX, y: clientY })
    const world = (event: PointerEvent | MouseEvent) => {
      const point = pointer(event)
      return { x: (point.x - transform.x) / transform.k, y: (point.y - transform.y) / transform.k }
    }
    const hit = (event: PointerEvent | MouseEvent) => {
      if (settling) return
      const { x, y } = world(event)
      return visible().bubbles.findLast(
        (bubble) => Math.hypot(bubble.x! - x, bubble.y! - y) <= bubble.radius + 4 / transform.k,
      )
    }
    const hitLine = (event: PointerEvent) => {
      if (settling) return
      const { x, y } = world(event)
      return visible().lines.findLast(({ source, target }) => {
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
      if (gesture?.bubble && gesture.moved) {
        gesture.bubble.fx = gesture.bubble.fy = null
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
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      stopMotion()
      element.setPointerCapture(event.pointerId)
      pointers.set(event.pointerId, pointer(event))
      if (pointers.size > 1) {
        releaseGesture()
        startPinch()
        return
      }
      const bubble = hit(event)
      gesture = {
        pointerId: event.pointerId,
        bubble,
        area: !bubble && event.shiftKey,
        start: pointer(event),
        origin: transform,
        moved: false,
      }
    }
    const onPointerMove = (event: PointerEvent) => {
      const point = pointer(event)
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
        const concept = hit(event)?.id ?? null
        pointAt(concept, concept ?? hitLine(event)?.id ?? null)
        return
      }
      if (event.pointerId !== gesture.pointerId) return
      const dx = point.x - gesture.start.x
      const dy = point.y - gesture.start.y
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return
      if (!gesture.moved && gesture.bubble) {
        save()
        forces.alphaTarget(0.3).restart()
      }
      gesture.moved = true
      if (gesture.area) {
        Object.assign(area.style, {
          display: 'block',
          left: `${Math.min(point.x, gesture.start.x) - rect.left}px`,
          top: `${Math.min(point.y, gesture.start.y) - rect.top}px`,
          width: `${Math.abs(dx)}px`,
          height: `${Math.abs(dy)}px`,
        })
        const [left, right] = [gesture.start.x, point.x].sort((a, b) => a - b)
        const [top, bottom] = [gesture.start.y, point.y].sort((a, b) => a - b)
        pending = visible()
          .bubbles.filter((bubble) => {
            const x = bubble.x! * transform.k + transform.x
            const y = bubble.y! * transform.k + transform.y
            return x >= left && x <= right && y >= top && y <= bottom
          })
          .map(({ id }) => id)
        invalidate()
        return
      }
      if (gesture.bubble) {
        gesture.bubble.fx = (point.x - transform.x) / transform.k
        gesture.bubble.fy = (point.y - transform.y) / transform.k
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
        const added = pending.filter((id) => !chosen.has(id))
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
      stopMotion()
      const point = pointer(event)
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
    const onLeave = () => pointAt(null, null)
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
      if (!readOnly && saved) layout.viewport = toCanvas(autoFit ? (fit() ?? saved) : saved)
      forces.stop()
      unsubscribe()
      resize.disconnect()
      restyle.disconnect()
      document.fonts.removeEventListener('loadingdone', invalidateMeasurements)
      cancelAnimationFrame(frame)
      stopMotion()
      cancelAnimationFrame(settling)
      if (hoveredConcept !== null) hover.current?.(null)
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
  }, [store, layout, focusRef, readOnly, tightFit])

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
        ref={zoomLevel}
        role="group"
        className="nesso-canvas-zoom"
        aria-label={t('zoomLevel')}
        hidden={!showZoomLevel}
      />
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
