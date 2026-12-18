import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react'
import {
  Bold,
  Copy,
  Italic,
  ListChecks,
  Lock,
  LockOpen,
  Group,
  Maximize,
  ClipboardPaste,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Strikethrough,
  Trash2,
  Undo2,
} from 'lucide-react'
import {
  matchesShortcut,
  shortcutDefaults,
  viewportKey,
  type Selection,
  type ShortcutAction,
} from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import { shortcutText } from '@nesso-how/ui'
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  ConnectionMode,
  ReactFlow,
  getViewportForBounds,
  useNodesInitialized,
  useReactFlow,
  useStore as useFlowStore,
  useStoreApi,
  type EdgeChange,
  type ConnectionLineComponentProps,
  type NodeChange,
  type NodeTypes,
  type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { newIri, relationKey } from '@nesso-how/schema'
import { ConceptNodeView } from './ConceptNodeView'
import { GroupNodeView } from './GroupNodeView'
import { RelationEdgeView } from './RelationEdgeView'
import { arrange, focusBounds, inViewport, type LayoutBounds } from './layout'
import { ConnectionPreview } from './ConnectionPreview'
import { GraphContextMenu } from './GraphContextMenu'
import {
  createGraphElements,
  conceptBoxes,
  conceptNodeMinSize,
  selectsGroup,
  groupNodeId,
  estimatedSize,
  indexGraph,
  type ConceptNodeSizes,
} from './adapters'
import { presentedGraph, type ConceptNode, type RelationEdge } from './types'
import { useNesso, useCanvasContext, type CanvasProps } from './store'
import {
  selectionForContextMenu,
  selectionForFormedGroups,
  selectionFromChanges,
} from './selection'
import { useTranslation } from './i18n'
import { reconnectOperations, selectedRelations, type Reconnection } from './reconnection'
import { connectOperations } from './connection'
import { reuseConceptOperations } from './creation'
import { compactRelations, noCompaction } from './presentation'

const nodeTypes: NodeTypes = {
  concept: ConceptNodeView,
  relationGroup: GroupNodeView,
}
const edgeTypes = { relation: RelationEdgeView }
const maxFitZoom = 1.2
// A tight fit keeps a thin margin so labels stay as large as the map allows.
const fitPadding = (tight: boolean) => (tight ? ('24px' as const) : 0.3)
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const multiSelectionKeys = ['Meta', 'Control', 'Shift']
type ContextMenuTarget = Selection[number]['kind'] | 'pane' | 'selection'

function ZoomLevel({
  target,
  visible,
}: {
  target: RefObject<HTMLDivElement | null>
  visible: boolean
}) {
  const t = useTranslation()
  const zoom = useFlowStore((state) => state.transform[2])
  useLayoutEffect(() => {
    target.current?.style.setProperty('--graph-zoom', String(zoom))
  }, [target, zoom])
  if (!visible) return null
  return (
    <div role="group" className="nesso-canvas-zoom" aria-label={t('zoomLevel')}>
      {Math.round(zoom * 100)}%
    </div>
  )
}

export function Canvas({
  onPresentation,
  ref,
  readOnly = false,
  preview = false,
  bottomInset = 0,
  floatingControls = false,
  showZoomLevel = true,
  tightFit = false,
  conceptLabelMaxLength,
  restoreViewport = true,
  focusRef: canvas,
}: CanvasProps) {
  const t = useTranslation()
  const graph = useNesso(presentedGraph)
  const vocabs = useNesso((state) => state.vocabs)
  const locale = useNesso((state) => state.preferences.locale ?? defaultLocale)
  const dragPositions = useRef<ReadonlyMap<string, XYPosition> | null>(null)
  const [dragged, setDragged] = useState<ReadonlyMap<string, XYPosition> | null>(null)
  const displayed = useMemo(
    () =>
      dragged
        ? {
            ...graph,
            concepts: graph.concepts.map((concept) => {
              const position = dragged.get(concept.id)
              return position ? { ...concept, position } : concept
            }),
          }
        : graph,
    [graph, dragged],
  )
  const indexed = useMemo(() => indexGraph(displayed, vocabs, locale), [displayed, vocabs, locale])
  const selected = useNesso((state) => state.selected)
  const map = useNesso((state) => state.workspace.activeMapId)
  const defaultTypeId = useNesso(
    (state) => state.vocabs.find(({ id }) => id === state.preferences.activeVocabId)?.defaultTypeId,
  )
  const visibleCount = graph.concepts.length
  const { store, commands, connection } = useCanvasContext()
  const write = store.applyOperations
  const flow = useStoreApi<ConceptNode, RelationEdge>()
  const [locked, setLocked] = useState(false)
  const interactive = !readOnly && !locked
  const LockIcon = interactive ? LockOpen : Lock
  const [initialViewport] = useState(() =>
    restoreViewport && !preview
      ? store.getState().workspace.viewports[viewportKey('concept-map', map)]
      : undefined,
  )
  const overview = useRef(!initialViewport)
  const canvasBounds = useRef<DOMRectReadOnly | null>(null)
  const windowSize = useRef('')
  const flushViewport = useRef<(() => void) | null>(null)
  const viewportSavePaused = useRef(false)
  const resizingViewport = useRef(false)
  const reconnecting = useRef<Reconnection | null>(null)
  const [reconnectDrag, setReconnectDrag] = useState<Reconnection | null>(null)
  const hasOverlay = preview
  const selectable = interactive || hasOverlay || readOnly
  const framed = useRef(false)
  const framing = useRef<Promise<unknown> | null>(null)
  const framedGraph = useRef(graph)
  const width = useFlowStore((state) => state.width)
  const height = useFlowStore((state) => state.height)
  const nodesInitialized = useNodesInitialized()
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300
  const animatedFraming = useMemo(
    () => ({
      padding: fitPadding(tightFit),
      maxZoom: maxFitZoom,
      duration,
      ease: easeOut,
      interpolate: 'linear' as const,
    }),
    [tightFit, duration],
  )
  const dismissing = useRef(false)
  const [editing, setEditing] = useState<{
    id: string
    historyGroup?: string
    mapId: string | null
  } | null>(null)
  const changeEditing = useCallback(
    (id: string | null) =>
      setEditing(id ? { id, mapId: store.getState().workspace.activeMapId } : null),
    [store],
  )
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const framingUntil = useRef(0)
  const [focusAfterReuse, setFocusAfterReuse] = useState(0)
  useLayoutEffect(() => {
    if (!focusAfterReuse) return
    canvas.current?.focus()
  }, [focusAfterReuse, canvas])
  const {
    fitView,
    screenToFlowPosition,
    getNodes,
    getNodesBounds,
    setViewport,
    setCenter,
    getViewport,
    viewportInitialized,
  } = useReactFlow()
  const fitMap = () => {
    overview.current = true
    void fitView(animatedFraming)
  }
  const userSelecting = useFlowStore((state) => state.userSelectionActive)
  const [sizes, setSizes] = useState<ConceptNodeSizes>({})
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    target: ContextMenuTarget
  } | null>(null)
  const grouping = useNesso((state) => state.preferences.relationGroups ?? true)
  const measured = useMemo(
    () => graph.concepts.every(({ id }) => sizes[id] !== undefined),
    [graph.concepts, sizes],
  )
  const [adapt] = useState(createGraphElements)
  const selection = useCallback(
    (value: Selection) => {
      write([{ kind: 'selection.set', value }])
    },
    [write],
  )
  const ariaLabelConfig = useMemo(
    () => ({
      'node.a11yDescription.default': t('nodeSelectionInstructions'),
      'edge.a11yDescription.default': t('relationInstructions'),
      'controls.ariaLabel': t('controls'),
      'controls.fitView.ariaLabel': t('fitView'),
      'controls.interactive.ariaLabel': t('toggleInteractions'),
    }),
    [t],
  )

  const singleSelection = selected.length === 1
  const { groups, bundles } = useMemo(
    () =>
      grouping && measured
        ? compactRelations({ graph: displayed, index: indexed, sizes, defaultTypeId })
        : noCompaction,
    [grouping, measured, displayed, indexed, sizes, defaultTypeId],
  )
  useLayoutEffect(() => {
    if (dragged || (grouping && !measured)) return
    onPresentation?.({ graph, mapId: map, groups, bundles })
  }, [groups, bundles, dragged, onPresentation, graph, map, grouping, measured])
  const grouped = useRef<{ map: string | null; relations: Set<string> } | null>(null)
  useLayoutEffect(() => {
    if (dragged || (grouping && !measured)) return
    const previous = grouped.current
    grouped.current = { map, relations: new Set(groups.flatMap(({ relations }) => relations)) }
    if (previous?.map !== map) return
    const current = store.getState().selected
    const next = selectionForFormedGroups(current, groups, previous.relations)
    if (next !== current) selection(next)
  }, [groups, dragged, grouping, measured, map, store, selection])
  const groupDrag = useRef<{
    pointerId: number
    members: readonly string[]
    origin: XYPosition
    moved: boolean
  } | null>(null)
  const selectGroup = useCallback(
    (members: readonly string[]) => selection(members.map((id) => ({ kind: 'concept', id }))),
    [selection],
  )
  const groupMembers = (id: string) =>
    groups.find(({ frame }) => groupNodeId(frame) === id)?.members
  const endpoints = (id: string) =>
    groupMembers(id) ??
    (store.getState().graph.concepts.some((concept) => concept.id === id) ? [id] : undefined)
  const connectionOperations = ({ source, target }: { source: string; target: string }) => {
    const sources = endpoints(source)
    const targets = endpoints(target)
    return !sources || !targets || (connection && sources.length + targets.length > 2)
      ? []
      : connectOperations(store.getState().graph, sources, targets, defaultTypeId, connection)
  }
  const moveGroup = useCallback(
    (members: readonly string[], delta: XYPosition, done: boolean) => {
      const positions = new Map(
        presentedGraph(store.getState())
          .concepts.filter(({ id }) => members.includes(id))
          .map(({ id, position }) => [id, { x: position.x + delta.x, y: position.y + delta.y }]),
      )
      if (done) {
        write([
          {
            kind: 'concept.positions',
            updates: [...positions].map(([id, position]) => ({ id, position })),
          },
        ])
        dragPositions.current = null
        setDragged(null)
      } else {
        dragPositions.current = positions
        setDragged(positions)
      }
    },
    [store, write],
  )
  const cancelGroupDrag = () => {
    if (!groupDrag.current) return
    groupDrag.current = null
    dragPositions.current = null
    setDragged(null)
  }
  const visibleBounds = useCallback((): LayoutBounds => {
    const {
      transform: [x, y, zoom],
      width,
      height,
    } = flow.getState()
    const inset = 24 / zoom
    return {
      x: inset - x / zoom,
      y: inset - y / zoom,
      width: width / zoom - 2 * inset,
      height: height / zoom - 2 * inset,
    }
  }, [flow])
  const viewportPosition = useCallback(
    (position?: XYPosition) => {
      const bounds = visibleBounds()
      const maxX = Math.max(bounds.x, bounds.x + bounds.width - conceptNodeMinSize.width)
      const maxY = Math.max(bounds.y, bounds.y + bounds.height - conceptNodeMinSize.height)
      const { x, y } = position ?? { x: (bounds.x + maxX) / 2, y: (bounds.y + maxY) / 2 }
      return {
        x: Math.max(bounds.x, Math.min(x, maxX)),
        y: Math.max(bounds.y, Math.min(y, maxY)),
      }
    },
    [visibleBounds],
  )
  const addNear = useCallback(
    (id: string) => {
      const state = store.getState()
      const mapId = state.workspace.activeMapId
      if (!mapId) return
      const { concepts: members, relations: shown } = presentedGraph(state)
      const ids = new Set(members.map((concept) => concept.id))
      const links = state.graph.relations.filter(
        ({ source, target }) =>
          (source === id && ids.has(target)) || (target === id && ids.has(source)),
      )
      const label = state.graph.concepts.find((concept) => concept.id === id)?.label ?? ''
      const position =
        links.length === 0
          ? viewportPosition()
          : arrange({
              fixed: conceptBoxes(members, sizes),
              free: [{ id, ...estimatedSize(label, sizes, id) }],
              links: [...shown, ...links],
            }).get(id)!
      write([
        { kind: 'map.membership', mapId, conceptId: id, included: true },
        { kind: 'concept.position', id, value: position },
      ])
    },
    [store, sizes, viewportPosition, write],
  )
  useImperativeHandle(
    ref,
    () => ({
      focusConcept: setFocusTarget,
      addToMap: (id) => {
        if (!presentedGraph(store.getState()).concepts.some((concept) => concept.id === id))
          addNear(id)
      },
      flushViewport: () => flushViewport.current?.(),
      pauseViewportSave: (paused) => {
        viewportSavePaused.current = paused
        if (!paused) flushViewport.current?.()
      },
    }),
    [store, addNear],
  )
  const reuseConcept = useCallback(
    (id: string) => {
      const state = store.getState()
      if (!editing?.historyGroup || editing.mapId !== state.workspace.activeMapId) return
      write(reuseConceptOperations(state, editing.id, id), { historyGroup: editing.historyGroup })
      setEditing(null)
      setFocusAfterReuse((request) => request + 1)
    },
    [store, editing, write],
  )
  const elements = adapt({
    interactive,
    groups,
    bundles,
    preview: new Set(
      dragged
        ? groups
            .filter(
              (group) => dragged.has(group.anchor) || group.members.some((id) => dragged.has(id)),
            )
            .map(({ key }) => key)
        : [],
    ),
    onGroupSelect: selectable ? selectGroup : undefined,
    graph: displayed,
    indexed,
    selected,
    sizes,
    defaultTypeId,
    editing: {
      id: editing?.mapId === map ? editing.id : null,
      enabled: interactive,
      maxLength: conceptLabelMaxLength,
      onChange: changeEditing,
      historyGroup: editing?.historyGroup,
      onReuse: editing?.historyGroup && map !== null ? reuseConcept : undefined,
    },
    label: (relation) =>
      t('relationFromTo', {
        source: indexed.concepts.get(relation.source)?.label ?? '',
        target: indexed.concepts.get(relation.target)?.label ?? '',
      }),
  })
  const nodes = elements.nodes
  const edges = useMemo(() => {
    if (!reconnectDrag) return elements.edges
    const ids = new Set(reconnectDrag.relations.map(relationKey))
    return elements.edges.map((edge) =>
      ids.has(edge.id) || edge.data?.relations?.every((id) => ids.has(id))
        ? { ...edge, className: 'graph-reconnecting-edge' }
        : edge,
    )
  }, [elements.edges, reconnectDrag])
  const connectionPreview = useCallback(
    (props: ConnectionLineComponentProps) => (
      <ConnectionPreview {...props} reconnection={reconnectDrag} />
    ),
    [reconnectDrag],
  )

  const onObjectChanges = useCallback(
    (
      kind: 'concept' | 'relation',
      changes: (NodeChange<ConceptNode> | EdgeChange<RelationEdge>)[],
    ) => {
      const state = store.getState()
      const current = state.selected
      const next = selectionFromChanges(current, kind, changes)
      if (next !== current) selection(next)
    },
    [store, selection],
  )

  const onNodesChange = useCallback(
    (changes: NodeChange<ConceptNode>[]) => {
      const concepts = changes.filter(
        (change) => !('id' in change) || !change.id.startsWith('#group:'),
      )
      const dimensions = concepts.flatMap((change) =>
        change.type === 'dimensions' && change.dimensions
          ? [{ id: change.id, size: change.dimensions }]
          : [],
      )
      if (dimensions.length)
        setSizes((previous) => {
          const next = { ...previous }
          for (const change of dimensions) next[change.id] = change.size
          return next
        })
      const moves = concepts.flatMap((change) =>
        change.type === 'position' && change.position
          ? [{ id: change.id, position: change.position, dragging: change.dragging }]
          : [],
      )
      if (!readOnly && moves.length) {
        const positions = new Map(dragPositions.current)
        for (const { id, position } of moves) positions.set(id, position)
        if (moves.some(({ dragging }) => dragging)) {
          dragPositions.current = positions
          setDragged(positions)
        } else {
          dragPositions.current = null
          const existing = new Set(store.getState().graph.concepts.map(({ id }) => id))
          write([
            {
              kind: 'concept.positions',
              updates: [...positions]
                .filter(([id]) => existing.has(id))
                .map(([id, position]) => ({ id, position })),
            },
          ])
          setDragged(null)
        }
      }
      onObjectChanges('concept', concepts)
    },
    [readOnly, store, write, onObjectChanges],
  )

  const cancelConnection = () => {
    reconnecting.current = null
    setReconnectDrag(null)
    flow.getState().cancelConnection()
    flow.setState({ connectionClickStartHandle: null })
  }

  useEffect(() => {
    flow.getState().cancelConnection()
    flow.setState({ connectionClickStartHandle: null })
  }, [connection, map, flow])

  const canDelete = interactive && selected.length > 0
  const canCutSelection = useNesso(commands.canCut)
  const canCut = interactive && canCutSelection
  const selectedConcepts = graph.concepts.filter((concept) =>
    selected.some(({ kind, id }) => kind === 'concept' && id === concept.id),
  )
  const allBold = selectedConcepts.length > 0 && selectedConcepts.every((concept) => concept.bold)
  const allItalic =
    selectedConcepts.length > 0 && selectedConcepts.every((concept) => concept.italic)
  const allStrikethrough =
    selectedConcepts.length > 0 && selectedConcepts.every((concept) => concept.strikethrough)
  const canEmphasize = interactive && selectedConcepts.length > 0
  const toggleBold = () => {
    if (!canEmphasize) return
    write(selectedConcepts.map(({ id }) => ({ kind: 'concept.bold', id, value: !allBold })))
  }
  const toggleItalic = () => {
    if (!canEmphasize) return
    write(selectedConcepts.map(({ id }) => ({ kind: 'concept.italic', id, value: !allItalic })))
  }
  const toggleStrikethrough = () => {
    if (!canEmphasize) return
    write(
      selectedConcepts.map(({ id }) => ({
        kind: 'concept.strikethrough',
        id,
        value: !allStrikethrough,
      })),
    )
  }
  const shortcuts = useNesso((state) => state.preferences.shortcuts)
  const keyHint = (action: ShortcutAction) => {
    const custom = shortcuts?.[action]
    const { keys, aliases } = shortcutDefaults()[action]
    const active = custom ? [custom] : [...keys, ...aliases]
    return { text: shortcutText(active[0]), aria: active.join(' ') }
  }
  const fitHint = keyHint('mapFitView')
  const groupHint = keyHint('mapGroupRelations')
  const boldHint = keyHint('mapBold')
  const italicHint = keyHint('mapItalic')
  const strikethroughHint = keyHint('mapStrikethrough')
  const canUndo = useNesso((state) => state.history.canUndo)
  const canRedo = useNesso((state) => state.history.canRedo)

  const handleAdd = () => {
    const element = canvas.current
    if (!element) return
    const state = store.getState()
    const source =
      state.selected.length === 1 && state.selected[0].kind === 'concept'
        ? presentedGraph(state).concepts.find((concept) => concept.id === state.selected[0].id)
        : undefined
    const placement = () =>
      viewportPosition(
        source && {
          x: source.position.x + store.conceptPlacementOffset.x,
          y: source.position.y + store.conceptPlacementOffset.y,
        },
      )
    const id = newIri()
    write([{ kind: 'concept.add', id, position: placement() }], { historyGroup: id })
    setEditing({ id, historyGroup: id, mapId: state.workspace.activeMapId })
    requestAnimationFrame(() => {
      const current = store.getState()
      if (
        canvas.current === element &&
        current.workspace.activeMapId === state.workspace.activeMapId &&
        current.graph.concepts.some((concept) => concept.id === id)
      )
        write([{ kind: 'concept.position', id, value: placement() }], { historyGroup: id })
    })
  }

  const bentRelations = graph.relations.filter(
    (relation) =>
      relation.bend &&
      selected.some(({ kind, id }) => kind === 'relation' && id === relationKey(relation)),
  )
  const handleDelete = () => {
    setContextMenu(null)
    commands.deleteSelection()
  }

  const addConceptAt = (
    point: { x: number; y: number },
    selection = store.getState().selected,
    sources: readonly string[] = [],
  ) => {
    const position = screenToFlowPosition(point)
    const id = newIri()
    write(
      [
        { kind: 'selection.set', value: selection },
        {
          kind: 'concept.add',
          id,
          position: {
            x: position.x - conceptNodeMinSize.width / 2,
            y: position.y - conceptNodeMinSize.height / 2,
          },
        },
        ...sources.map((source) => ({ kind: 'relation.connect' as const, source, target: id })),
        ...(sources.length
          ? [{ kind: 'selection.set' as const, value: [{ kind: 'concept' as const, id }] }]
          : []),
      ],
      { historyGroup: id },
    )
    setEditing({ id, historyGroup: id, mapId: store.getState().workspace.activeMapId })
  }

  const openContextMenu = useCallback(
    (
      point: { x: number; y: number },
      item?: Selection[number],
      target: ContextMenuTarget = item?.kind ?? 'pane',
    ) => {
      if (interactive && item) selection(selectionForContextMenu(store.getState().selected, item))
      setContextMenu({ ...point, target })
    },
    [interactive, selection, store],
  )

  const handleContextMenu = useCallback(
    (
      event: Pick<ReactMouseEvent, 'preventDefault' | 'clientX' | 'clientY'>,
      item?: Selection[number],
      target?: ContextMenuTarget,
    ) => {
      if (readOnly) return
      event.preventDefault()
      openContextMenu({ x: event.clientX, y: event.clientY }, item, target)
    },
    [readOnly, openContextMenu],
  )
  const objectHandlers = useMemo(
    () => ({
      onNodeContextMenu: (event: ReactMouseEvent, node: ConceptNode) => {
        if (node.type === 'relationGroup') {
          if (interactive) selectGroup(node.data.members!)
          handleContextMenu(event, undefined, 'selection')
        } else handleContextMenu(event, { kind: 'concept', id: node.id })
      },
      onEdgeContextMenu: (event: ReactMouseEvent, edge: RelationEdge) => {
        if (edge.data?.relations) {
          if (interactive) selection(edge.data.relations.map((id) => ({ kind: 'relation', id })))
          handleContextMenu(event, undefined, 'relation')
        } else handleContextMenu(event, { kind: 'relation', id: edge.id })
      },
      onEdgeClick:
        !readOnly || hasOverlay
          ? (_event: ReactMouseEvent, edge: RelationEdge) => {
              if (edge.data?.bundle?.id !== edge.id) return
              const { addSelectedEdges, unselectNodesAndEdges, multiSelectionActive, edges } =
                flow.getState()
              const branches = edges.filter(
                ({ id, data }) => id !== edge.id && data?.bundle?.id === edge.id,
              )
              flow.setState({ nodesSelectionActive: false })
              if (multiSelectionActive && edge.selected)
                unselectNodesAndEdges({ nodes: [], edges: branches })
              else addSelectedEdges(branches.map(({ id }) => id))
            }
          : undefined,
      onReconnect: interactive
        ? (_edge: RelationEdge, connection: { source: string; target: string }) => {
            const reconnect = reconnecting.current
            if (!reconnect) return
            const operations = reconnectOperations(
              store.getState().graph,
              reconnect,
              connection[reconnect.endpoint],
            )
            if (operations.length) write(operations)
          }
        : undefined,
      onReconnectStart: (_event: unknown, _edge: RelationEdge, handleType: 'source' | 'target') => {
        const state = store.getState()
        reconnecting.current = {
          relations: selectedRelations(state.mapGraph, state.selected),
          endpoint: handleType === 'source' ? 'target' : 'source',
        }
        setReconnectDrag(reconnecting.current)
      },
      onReconnectEnd: () => {
        reconnecting.current = null
        setReconnectDrag(null)
      },
    }),
    [
      handleContextMenu,
      interactive,
      write,
      store,
      selection,
      selectGroup,
      readOnly,
      hasOverlay,
      flow,
    ],
  )

  const handlePaneDoubleClick = (event: ReactMouseEvent) => {
    if (!interactive || dismissing.current) return
    const target = event.target as HTMLElement | null
    if (
      target?.closest?.(
        '.react-flow__node, .react-flow__edge, .react-flow__controls, .react-flow__panel, button',
      )
    )
      return
    addConceptAt({ x: event.clientX, y: event.clientY })
  }

  useEffect(() => {
    if (readOnly) return
    const focus = () => canvas.current?.focus()
    focus()
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [readOnly, canvas])

  useEffect(() => {
    const prevent = (event: Event) => {
      const target = event.target
      if (
        target instanceof Element &&
        canvas.current?.contains(target) &&
        !target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
      )
        event.preventDefault()
    }
    document.addEventListener('selectstart', prevent)
    return () => document.removeEventListener('selectstart', prevent)
  }, [canvas])

  useEffect(() => {
    if (!userSelecting) return
    window.getSelection()?.removeAllRanges()
    const prevent = (event: Event) => event.preventDefault()
    document.addEventListener('selectstart', prevent)
    return () => document.removeEventListener('selectstart', prevent)
  }, [userSelecting])

  useLayoutEffect(() => {
    if (readOnly) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let { viewports } = store.getState().workspace
    const save = () => {
      if (timer === undefined) return
      clearTimeout(timer)
      if (viewportSavePaused.current) return
      timer = undefined
      const { workspace } = store.getState()
      if (workspace.viewports !== viewports) return
      if (map !== null && !workspace.maps.some(({ id }) => id === map)) return
      write([{ kind: 'viewport.set', rendererId: 'concept-map', mapId: map, value: getViewport() }])
    }
    const unsubscribe = flow.subscribe((state, previous) => {
      if (!previous.panZoom || state.transform === previous.transform) return
      const { workspace } = store.getState()
      if (workspace.activeMapId !== map) return
      viewports = workspace.viewports
      clearTimeout(timer)
      timer = setTimeout(save, 150)
    })
    flushViewport.current = save
    return () => {
      unsubscribe()
      flushViewport.current = null
      save()
    }
  }, [flow, getViewport, map, readOnly, store, write])

  useEffect(() => {
    if (!focusTarget || !nodesInitialized || !width || !height) return
    const frame = requestAnimationFrame(() => {
      setFocusTarget(null)
      if (!graph.concepts.some(({ id }) => id === focusTarget)) return
      const bounds = getNodesBounds([focusTarget])
      if (bottomInset > 0) {
        overview.current = false
        const initial = framing.current
        framing.current = null
        const neighbors = graph.relations.flatMap(({ source, target }) =>
          source === focusTarget ? [target] : target === focusTarget ? [source] : [],
        )
        const neighborhood = getNodesBounds([focusTarget, ...neighbors])
        void (initial ?? Promise.resolve()).then(() => {
          const { zoom } = getViewport()
          const shown = focusBounds(bounds, neighborhood, zoom, {
            width,
            height: height - bottomInset,
          })
          void setCenter(
            shown.x + shown.width / 2,
            shown.y + shown.height / 2 + bottomInset / 2 / zoom,
            initial ? { zoom } : { zoom, duration, ease: easeOut, interpolate: 'linear' },
          )
        })
        return
      }
      const viewport = getViewport()
      canvas.current?.focus()
      if (settledInViewport(framingUntil.current, bounds, viewport, { width, height })) return
      overview.current = false
      framingUntil.current = performance.now() + duration
      void fitView({ ...animatedFraming, nodes: [{ id: focusTarget }] })
    })
    return () => cancelAnimationFrame(frame)
  }, [
    focusTarget,
    nodesInitialized,
    graph,
    width,
    height,
    fitView,
    animatedFraming,
    canvas,
    bottomInset,
    getNodesBounds,
    getViewport,
    setCenter,
    duration,
  ])

  useLayoutEffect(() => {
    const element = canvas.current
    if (hasOverlay || !viewportInitialized || !width || !height || !element) return
    if (element.checkVisibility?.() === false) return
    const previous = canvasBounds.current
    const bounds = element.getBoundingClientRect()
    canvasBounds.current = bounds
    const previousWindow = windowSize.current
    windowSize.current = `${innerWidth}x${innerHeight}`
    if (!overview.current) {
      if (!previous) return
      // A window resize keeps the view centered; a panel resize keeps the content still.
      const [dx, dy] =
        previousWindow === windowSize.current
          ? [previous.left - bounds.left, previous.top - bounds.top]
          : [(bounds.width - previous.width) / 2, (bounds.height - previous.height) / 2]
      if (!dx && !dy) return
      const { x, y, zoom } = getViewport()
      void setViewport({ x: x + dx, y: y + dy, zoom })
      return
    }
    const resized = previous?.width !== bounds.width || previous.height !== bounds.height
    if (!nodesInitialized || (framed.current && !resized)) return
    const visible = getNodes().filter(({ hidden }) => !hidden)
    if (!visible.length) return
    resizingViewport.current = true
    const initial = setViewport(
      getViewportForBounds(
        getNodesBounds(visible),
        bounds.width,
        bounds.height,
        flow.getState().minZoom,
        maxFitZoom,
        fitPadding(tightFit),
      ),
    )
    resizingViewport.current = false
    if (framed.current) return
    framed.current = true
    framing.current = initial
    void initial.then(() =>
      requestAnimationFrame(() => {
        if (framing.current === initial) framing.current = null
      }),
    )
  }, [
    canvas,
    flow,
    getNodes,
    getNodesBounds,
    getViewport,
    hasOverlay,
    height,
    nodesInitialized,
    setViewport,
    tightFit,
    viewportInitialized,
    width,
  ])

  useEffect(() => {
    if (!hasOverlay || !nodesInitialized || !width || !height) return
    const viewport = getViewportForBounds(
      getNodesBounds(getNodes()),
      width,
      Math.max(1, height - bottomInset),
      0.2,
      1.2,
      '40px',
    )
    const changed = framedGraph.current !== graph
    framedGraph.current = graph
    const animate = framed.current && changed
    void setViewport(
      viewport,
      animate ? { duration, ease: easeOut, interpolate: 'linear' } : { duration: 0 },
    )
    framed.current = true
  }, [
    hasOverlay,
    bottomInset,
    nodesInitialized,
    width,
    height,
    graph,
    getNodes,
    getNodesBounds,
    setViewport,
    duration,
  ])

  return (
    <div
      ref={canvas}
      tabIndex={0}
      className={
        reconnectDrag
          ? 'h-full w-full outline-none graph-reconnecting'
          : 'h-full w-full outline-none'
      }
      onPointerDown={(event) => {
        if (
          selectable &&
          !groupDrag.current &&
          event.button === 0 &&
          event.target instanceof Element &&
          event.target.closest('.relation-group')
        ) {
          const members = groupMembers(
            event.target.closest('.react-flow__node')?.getAttribute('data-id') ?? '',
          )
          if (members) {
            event.currentTarget.setPointerCapture(event.pointerId)
            groupDrag.current = {
              pointerId: event.pointerId,
              members,
              origin: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
              moved: false,
            }
          }
        }
        if (
          event.shiftKey &&
          event.target instanceof Element &&
          !event.target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
          )
        )
          window.getSelection()?.removeAllRanges()
      }}
      onMouseDownCapture={(event) => {
        if (event.button === 0 && event.detail === 1)
          dismissing.current = store.getState().selected.length > 0
      }}
      onPointerMove={(event) => {
        const drag = groupDrag.current
        if (!drag || drag.pointerId !== event.pointerId || !interactive) return
        const point = screenToFlowPosition({ x: event.clientX, y: event.clientY })
        const delta = { x: point.x - drag.origin.x, y: point.y - drag.origin.y }
        if (!drag.moved && Math.hypot(delta.x, delta.y) < 3) return
        drag.moved = true
        moveGroup(drag.members, delta, false)
      }}
      onPointerUp={(event) => {
        const drag = groupDrag.current
        if (!drag || drag.pointerId !== event.pointerId) return
        cancelGroupDrag()
        if (!drag.moved) selectGroup(drag.members)
        else if (interactive) {
          const point = screenToFlowPosition({ x: event.clientX, y: event.clientY })
          moveGroup(drag.members, { x: point.x - drag.origin.x, y: point.y - drag.origin.y }, true)
        }
      }}
      onPointerCancel={cancelGroupDrag}
      onLostPointerCapture={cancelGroupDrag}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (
          event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
          )
        )
          return
        if (contextMenu) {
          event.stopPropagation()
          return
        }
        const shortcuts = store.getState().preferences.shortcuts
        const is = (action: ShortcutAction) => matchesShortcut(event.nativeEvent, shortcuts, action)
        if (!readOnly && !hasOverlay && is('mapGroupRelations')) {
          event.preventDefault()
          write([{ kind: 'preferences.relationGroups', value: !grouping }])
          return
        }
        if (!hasOverlay && is('mapFitView')) {
          event.preventDefault()
          fitMap()
          return
        }
        if (event.key === 'Escape') {
          const state = flow.getState()
          if (
            state.connection.inProgress ||
            state.connectionClickStartHandle ||
            reconnecting.current
          ) {
            cancelConnection()
            event.preventDefault()
          }
        }
        if (readOnly) return
        const emphasis = hasOverlay
          ? undefined
          : is('mapBold')
            ? toggleBold
            : is('mapItalic')
              ? toggleItalic
              : is('mapStrikethrough')
                ? toggleStrikethrough
                : undefined
        if (emphasis) {
          if (!interactive || !canEmphasize || event.repeat) return
          event.preventDefault()
          emphasis()
          return
        }
        if (
          is('mapRename') &&
          interactive &&
          !(event.target instanceof Element && event.target.closest('button'))
        ) {
          const current = store.getState().selected
          if (current.length === 1 && current[0].kind === 'concept') {
            event.preventDefault()
            changeEditing(current[0].id)
            return
          }
        }
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        ariaLabelConfig={ariaLabelConfig}
        nodesDraggable={interactive}
        elementsSelectable={selectable}
        defaultEdgeOptions={{ selectable: !readOnly || hasOverlay }}
        nodesConnectable={
          !!connection ||
          (interactive &&
            (singleSelection ||
              !!reconnectDrag ||
              groups.some(({ members }) => selectsGroup(selected, members))))
        }
        edgesReconnectable={interactive}
        multiSelectionKeyCode={multiSelectionKeys}
        deleteKeyCode={null}
        disableKeyboardA11y
        onNodesChange={onNodesChange}
        onEdgesChange={(changes) =>
          onObjectChanges(
            'relation',
            changes.flatMap((change) => {
              if (change.type !== 'select') return []
              const data = flow.getState().edgeLookup.get(change.id)?.data
              if (!data?.relations) return [change]
              return data.bundle?.id === change.id
                ? []
                : data.relations.map((id) => ({ ...change, id }))
            }),
          )
        }
        onConnect={
          interactive || connection
            ? (value) => {
                const operations = connectionOperations(value)
                if (operations.length) write(operations)
              }
            : undefined
        }
        onConnectEnd={(event, state) => {
          if (
            !interactive ||
            connection ||
            reconnecting.current ||
            !flow.getState().connection.inProgress ||
            state.isValid ||
            state.toNode ||
            !state.fromNode
          )
            return
          const pointer = 'changedTouches' in event ? event.changedTouches[0] : event
          if (!pointer) return
          const target = document.elementFromPoint(pointer.clientX, pointer.clientY)
          if (!target?.classList.contains('react-flow__pane') || !canvas.current?.contains(target))
            return
          const source = state.fromNode.id
          const point = { x: pointer.clientX, y: pointer.clientY }
          const members = groupMembers(source)
          if (members) addConceptAt(point, [], members)
          else if (presentedGraph(store.getState()).concepts.some(({ id }) => id === source))
            addConceptAt(point, [{ kind: 'concept', id: source }])
        }}
        {...objectHandlers}
        reconnectRadius={5}
        connectionMode={ConnectionMode.Loose}
        isValidConnection={({ source, target }) => {
          const reconnect = reconnecting.current
          return (
            (reconnect
              ? reconnectOperations(
                  store.getState().graph,
                  reconnect,
                  reconnect.endpoint === 'source' ? source : target,
                )
              : connectionOperations({ source, target })
            ).length > 0
          )
        }}
        onPaneClick={() => {
          cancelConnection()
          selection([])
          canvas.current?.focus()
        }}
        onPaneContextMenu={(event) => handleContextMenu(event)}
        onSelectionStart={() => window.getSelection()?.removeAllRanges()}
        onSelectionContextMenu={(event) => handleContextMenu(event, undefined, 'selection')}
        onDoubleClick={handlePaneDoubleClick}
        zoomOnDoubleClick={false}
        connectionLineComponent={connectionPreview}
        connectionLineStyle={{ stroke: 'var(--handle)', strokeWidth: 1.2, strokeDasharray: '4 4' }}
        elevateEdgesOnSelect
        proOptions={{ hideAttribution: true }}
        defaultViewport={initialViewport}
        onMove={(event) => {
          if (!event) {
            const { connection, userSelectionActive } = flow.getState()
            if (
              !resizingViewport.current &&
              (dragPositions.current || connection.inProgress || userSelectionActive)
            )
              overview.current = false
            return
          }
          overview.current = false
          setContextMenu(null)
        }}
        minZoom={0.2}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.5}
          color="var(--node-border)"
        />
        {!hasOverlay && (
          <Controls
            position={floatingControls ? 'bottom-right' : 'bottom-left'}
            className={floatingControls ? 'floating' : undefined}
            showZoom={false}
            showFitView={false}
            showInteractive={false}
            orientation="horizontal"
          >
            <ControlButton
              className="react-flow__controls-fitview"
              onClick={fitMap}
              title={`${t('fitView')} (${fitHint.text})`}
              aria-label={t('fitView')}
              aria-keyshortcuts={fitHint.aria}
            >
              <Maximize aria-hidden="true" />
            </ControlButton>
            {!readOnly && (
              <>
                <ControlButton
                  className="react-flow__controls-interactive"
                  onClick={() => setLocked((value) => !value)}
                  title={t(interactive ? 'lockInteractions' : 'unlockInteractions')}
                  aria-label={t(interactive ? 'lockInteractions' : 'unlockInteractions')}
                  aria-pressed={!interactive}
                >
                  <LockIcon aria-hidden="true" />
                </ControlButton>
                <ControlButton
                  onClick={() => write([{ kind: 'preferences.relationGroups', value: !grouping }])}
                  title={`${t(grouping ? 'ungroupRelations' : 'groupRelations')} (${groupHint.text})`}
                  aria-label={t(grouping ? 'ungroupRelations' : 'groupRelations')}
                  aria-keyshortcuts={groupHint.aria}
                  aria-pressed={grouping}
                >
                  <Group aria-hidden="true" />
                </ControlButton>
              </>
            )}
          </Controls>
        )}
        <ZoomLevel target={canvas} visible={!hasOverlay && showZoomLevel} />
        {!readOnly && (
          <>
            <Controls
              position="top-left"
              orientation="horizontal"
              showZoom={false}
              showFitView={false}
              showInteractive={false}
            >
              <ControlButton
                onClick={store.undo}
                disabled={!canUndo}
                title={t('undo')}
                aria-label={t('undo')}
              >
                <Undo2 aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={store.redo}
                disabled={!canRedo}
                title={t('redo')}
                aria-label={t('redo')}
              >
                <Redo2 aria-hidden="true" />
              </ControlButton>
              <div
                role="separator"
                aria-orientation="vertical"
                className="mx-1 h-4 w-px shrink-0 self-center bg-border"
              />
              <ControlButton
                onClick={() => {
                  void commands.copy()
                }}
                disabled={selected.length === 0}
                title={t('copy')}
                aria-label={t('copy')}
              >
                <Copy aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={() => {
                  void commands.copy(true)
                }}
                disabled={!canCut}
                title={t('cut')}
                aria-label={t('cut')}
              >
                <Scissors aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={() => {
                  void commands.paste()
                }}
                disabled={!interactive}
                title={t('paste')}
                aria-label={t('paste')}
              >
                <ClipboardPaste aria-hidden="true" />
              </ControlButton>
            </Controls>
            <Controls
              position="top-right"
              orientation="horizontal"
              showZoom={false}
              showFitView={false}
              showInteractive={false}
            >
              <ControlButton
                onClick={toggleBold}
                disabled={!canEmphasize}
                title={`${t('bold')} (${boldHint.text})`}
                aria-label={t('bold')}
                aria-keyshortcuts={boldHint.aria}
                aria-pressed={allBold}
              >
                <Bold aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={toggleItalic}
                disabled={!canEmphasize}
                title={`${t('italic')} (${italicHint.text})`}
                aria-label={t('italic')}
                aria-keyshortcuts={italicHint.aria}
                aria-pressed={allItalic}
              >
                <Italic aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={toggleStrikethrough}
                disabled={!canEmphasize}
                title={`${t('strikethrough')} (${strikethroughHint.text})`}
                aria-label={t('strikethrough')}
                aria-keyshortcuts={strikethroughHint.aria}
                aria-pressed={allStrikethrough}
              >
                <Strikethrough aria-hidden="true" />
              </ControlButton>
              <div
                role="separator"
                aria-orientation="vertical"
                className="mx-1 h-4 w-px shrink-0 self-center bg-border"
              />
              <ControlButton
                onClick={handleDelete}
                disabled={!canDelete}
                title={t('delete')}
                aria-label={t('delete')}
              >
                <Trash2 aria-hidden="true" />
              </ControlButton>
              <ControlButton
                onClick={handleAdd}
                disabled={!interactive}
                title={t('addConcept')}
                aria-label={t('addConcept')}
              >
                <Plus aria-hidden="true" />
              </ControlButton>
            </Controls>
          </>
        )}
      </ReactFlow>
      <GraphContextMenu
        position={contextMenu}
        label={t('contextMenu')}
        onClose={() => setContextMenu(null)}
        finalFocus={canvas}
        actions={[
          {
            label: t('copy'),
            icon: Copy,
            onClick: () => {
              void commands.copy()
            },
            disabled: selected.length === 0,
          },
          ...(!readOnly
            ? [
                {
                  label: t('cut'),
                  icon: Scissors,
                  onClick: () => {
                    void commands.copy(true)
                  },
                  disabled: !canCut,
                },
                {
                  label: t('paste'),
                  icon: ClipboardPaste,
                  onClick: () => {
                    void commands.paste(
                      undefined,
                      contextMenu?.target === 'pane'
                        ? screenToFlowPosition(contextMenu)
                        : undefined,
                    )
                  },
                  disabled: !interactive,
                },
              ]
            : []),
          ...(!readOnly && contextMenu && contextMenu.target !== 'relation'
            ? [
                {
                  label: t('addConcept'),
                  icon: Plus,
                  onClick: () => {
                    if (contextMenu.target === 'pane') addConceptAt(contextMenu)
                    else handleAdd()
                  },
                  disabled: !interactive,
                },
              ]
            : []),
          ...(!readOnly && contextMenu?.target === 'relation'
            ? [
                {
                  label: t('resetCurve'),
                  icon: RotateCcw,
                  onClick: () =>
                    write(
                      bentRelations.map((relation) => ({
                        kind: 'relation.bend',
                        id: relationKey(relation),
                        value: 0,
                      })),
                    ),
                  disabled: !interactive || bentRelations.length === 0,
                },
              ]
            : []),
          ...(!readOnly && contextMenu && contextMenu.target !== 'pane'
            ? [{ label: t('delete'), icon: Trash2, onClick: handleDelete, disabled: !canDelete }]
            : []),
          {
            label: t('selectAll'),
            icon: ListChecks,
            onClick: commands.selectAll,
            disabled: !interactive || visibleCount === 0,
          },
          {
            label: t('fitView'),
            icon: Maximize,
            onClick: fitMap,
          },
        ]}
      />
    </div>
  )
}

function settledInViewport(framingUntil: number, ...view: Parameters<typeof inViewport>) {
  return performance.now() >= framingUntil && inViewport(...view)
}
