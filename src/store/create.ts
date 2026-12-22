import type { Preferences, VocabDefinition } from '@nesso-how/core'
import type { ThemeDefinition } from '@nesso-how/plugin'
import {
  newIri,
  isAbsoluteIri,
  SchemaError,
  validateGraph,
  type Graph,
  type SchemaIssue,
} from '@nesso-how/schema'
import { createStore } from 'zustand/vanilla'
import { createCommands } from './commands.ts'
import { createHistory } from './history.ts'
import {
  applyStateOperations,
  materialize,
  newDocument,
  newWorkspace,
  pruneCollapsedMapGroups,
  reconcileSelection,
} from './operations.ts'
import { pruneGraphFilter, pruneGraphHighlight, pruneHoveredConcept } from './graph-filter.ts'
import { checkGraph, checkWorkspace, relationLabelIssues } from './validation.ts'
import {
  defaultCanvasTabOrder,
  defaultPanels,
  fail,
  parsePreferences,
  parseWorkspace,
  validReferences,
} from './settings.ts'
import type {
  HostState,
  HostStore,
  RendererDefinition,
  RestoredState,
  SharedState,
} from './types.ts'
import type { PersistenceIssue } from '../../shared/persistence.ts'
import type { ConceptMapPresentation } from '@nesso-how/concept-map/presentation'
import { parseDefinition } from '@nesso-how/plugin/runtime'
import { parsePluginStorage } from './plugin-storage.ts'

export const createNessoStore = (graph: Graph | null, restored: RestoredState = {}) => {
  if (graph) checkGraph(graph)
  const fresh = graph ? undefined : newDocument(newIri(), newIri())
  const initial = fresh ? fresh.graph : structuredClone(graph!)
  const documentId = graph && restored.documentId ? restored.documentId : newIri()
  if (!isAbsoluteIri(documentId)) fail('documentId', 'Expected an absolute document IRI')
  const pluginStorage =
    graph && restored.pluginStorage
      ? parsePluginStorage({ version: 4, documentId, plugins: restored.pluginStorage }).plugins
      : []
  const workspace =
    fresh?.workspace ?? (restored.workspace ? parseWorkspace(restored.workspace) : newWorkspace())
  checkWorkspace(initial, workspace)
  const preferences: Preferences = restored.preferences
    ? parsePreferences(restored.preferences)
    : {
        activeVocabId: '',
        activeRendererId: '',
        activeThemeId: '',
        panels: { ...defaultPanels },
        canvasTabOrder: [...defaultCanvasTabOrder],
      }
  const store = createStore<HostState>()(() => ({
    graph: initial,
    documentId,
    pluginStorage,
    workspace,
    preferences: { ...preferences, activeVocabId: '', activeRendererId: '', activeThemeId: '' },
    mapGraph: materialize(initial, workspace),
    selected: [],
    vocabs: [],
    persistenceIssues: [],
    graphHighlight: null,
    hoveredConceptId: null,
    history: { canUndo: false, canRedo: false },
  }))

  const history = createHistory(store.getState, (next) =>
    store.setState({ ...next, history: history.flags() }),
  )
  let knowledgeGraphLayout: HostStore['knowledgeGraphLayout'] = { positions: new Map(), alpha: 0 }
  let writesPaused = false
  let restoring = false

  const previewOperations = (
    state: Parameters<typeof applyStateOperations>[0],
    operations: Parameters<typeof applyStateOperations>[1],
    options?: Parameters<HostStore['applyOperations']>[1],
  ) =>
    applyStateOperations(
      state,
      operations,
      { renderers, themes },
      options?.useSelectionForNewConcepts,
    )

  const applyOperations: HostStore['applyOperations'] = (operations, options) => {
    if (writesPaused && operations.length)
      fail('storage', 'Local data is being moved; try again when the transfer completes')
    const historyOperation = operations.find(
      ({ kind }) => kind === 'history.undo' || kind === 'history.redo',
    )
    if (historyOperation) {
      if (operations.length !== 1) fail('operations', 'History operations must be applied alone')
      restoring = true
      try {
        if (historyOperation.kind === 'history.undo') history.undo()
        else history.redo()
      } finally {
        restoring = false
      }
      return
    }
    const state = store.getState()
    const { next, delta, reset } = previewOperations(state, operations, options)
    history.record(delta, options?.historyGroup, reset)
    const flags = history.flags()
    const historyState =
      flags.canUndo === state.history.canUndo && flags.canRedo === state.history.canRedo
        ? state.history
        : flags
    if (reset) knowledgeGraphLayout = { positions: new Map(), alpha: 0 }
    if (next !== state || historyState !== state.history)
      store.setState({ ...next, history: historyState })
  }

  const renderers = new Map<string, RendererDefinition>()

  const registerRenderer = (renderer: RendererDefinition): void => {
    if (renderers.has(renderer.id)) {
      throw new SchemaError([
        { path: 'renderer.id', message: `Duplicate renderer id: ${renderer.id}` },
      ])
    }
    renderers.set(renderer.id, renderer)
    const state = store.getState()
    if (!state.preferences.activeRendererId || renderer.id === preferences.activeRendererId) {
      store.setState({ preferences: { ...state.preferences, activeRendererId: renderer.id } })
    }
  }

  const getRenderer = (id: string): RendererDefinition | undefined => renderers.get(id)

  let themes = new Map<string, ThemeDefinition>()

  const registerTheme = (theme: ThemeDefinition): void => {
    if (typeof theme.id !== 'string' || !theme.id.trim() || themes.has(theme.id)) {
      fail('theme.id', `Duplicate or missing theme id: ${theme.id}`)
    }
    themes.set(theme.id, parseDefinition('theme', theme))
    const state = store.getState()
    if (!state.preferences.activeThemeId || theme.id === preferences.activeThemeId) {
      store.setState({ preferences: { ...state.preferences, activeThemeId: theme.id } })
    }
  }

  const getTheme = (id: string): ThemeDefinition | undefined => themes.get(id)

  const listThemes = (): readonly ThemeDefinition[] => [...themes.values()]

  let conceptMapPresentation: ConceptMapPresentation | undefined
  const nessoStore: HostStore = {
    getConceptMapPresentation: () => conceptMapPresentation,
    setConceptMapPresentation: (value) => {
      conceptMapPresentation = value
    },
    get knowledgeGraphLayout() {
      return knowledgeGraphLayout
    },
    getState: store.getState,
    subscribe: store.subscribe,
    ...createCommands(applyOperations),
    applyOperations,
    getMapGraph: (id) => {
      const state = store.getState()
      if (!state.workspace.maps.some((map) => map.id === id)) fail('map.id', 'Unknown map')
      return materialize(state.graph, { ...state.workspace, activeMapId: id })
    },
  }

  const prepareVocab = (
    vocab: VocabDefinition,
    existing: readonly VocabDefinition[],
  ): VocabDefinition => {
    const issues: SchemaIssue[] = validateGraph({
      concepts: [],
      relationTypes: vocab.relationTypes.map(({ id, label }) => ({ id, label })),
      relations: [],
    })
    if (!vocab.id || existing.some((item) => item.id === vocab.id)) {
      issues.push({ path: 'id', message: `Duplicate or missing vocabulary id: ${vocab.id}` })
    }
    if (
      !vocab.defaultTypeId ||
      !vocab.relationTypes.some((type) => type.id === vocab.defaultTypeId)
    ) {
      issues.push({
        path: 'defaultTypeId',
        message: `Default type is not offered by vocabulary: ${vocab.id}`,
      })
    }
    issues.push(...relationLabelIssues(vocab.relationTypes))
    if (issues.length > 0) throw new SchemaError(issues)
    return parseDefinition('vocab', vocab)
  }

  const registerVocab = (vocab: VocabDefinition): void => {
    const state = store.getState()
    const prepared = prepareVocab(vocab, state.vocabs)
    store.setState({
      vocabs: [...state.vocabs, prepared],
      preferences: {
        ...state.preferences,
        activeVocabId:
          vocab.id === preferences.activeVocabId
            ? vocab.id
            : state.preferences.activeVocabId || vocab.id,
      },
    })
  }

  const replacePluginDefinitions = (
    definitions: readonly (VocabDefinition | ThemeDefinition)[],
    restoring = false,
  ): void => {
    const vocabs: VocabDefinition[] = []
    const nextThemes = new Map<string, ThemeDefinition>()
    for (const definition of definitions) {
      if ('relationTypes' in definition) vocabs.push(prepareVocab(definition, vocabs))
      else {
        if (nextThemes.has(definition.id)) fail('theme.id', `Duplicate theme id: ${definition.id}`)
        nextThemes.set(definition.id, parseDefinition('theme', definition))
      }
    }
    const state = store.getState()
    const vocabIds = vocabs.map(({ id }) => id)
    const activeVocabId =
      restoring && vocabIds.includes(preferences.activeVocabId)
        ? preferences.activeVocabId
        : vocabIds.includes(state.preferences.activeVocabId)
          ? state.preferences.activeVocabId
          : (vocabIds[0] ?? '')
    const activeThemeId =
      restoring && nextThemes.has(preferences.activeThemeId)
        ? preferences.activeThemeId
        : nextThemes.has(state.preferences.activeThemeId)
          ? state.preferences.activeThemeId
          : (nextThemes.keys().next().value ?? '')
    themes = nextThemes
    store.setState({
      vocabs,
      preferences:
        activeVocabId === state.preferences.activeVocabId &&
        activeThemeId === state.preferences.activeThemeId
          ? state.preferences
          : { ...state.preferences, activeVocabId, activeThemeId },
    })
  }

  const setPersistenceIssues = (issues: readonly Readonly<PersistenceIssue>[]): void => {
    if (JSON.stringify(issues) !== JSON.stringify(store.getState().persistenceIssues)) {
      store.setState({ persistenceIssues: issues.map((issue) => ({ ...issue })) })
    }
  }

  const setWritesPaused = (value: boolean) => {
    writesPaused = value
  }

  // Publishes merged shared state from other devices. It keeps local history, which skips
  // indices that no longer match, and replaces it only with another document.
  const applyRemote = (shared: SharedState, documentId?: string): void => {
    if (writesPaused)
      fail('storage', 'Local data is being moved; try again when the transfer completes')
    const state = store.getState()
    const replacing = documentId !== undefined && documentId !== state.documentId
    if (
      !replacing &&
      shared.graph === state.graph &&
      shared.pluginStorage === state.pluginStorage &&
      shared.workspace.maps === state.workspace.maps &&
      shared.workspace.pinnedMapIds === state.workspace.pinnedMapIds &&
      shared.workspace.mapGroups === state.workspace.mapGroups
    )
      return
    const graph = shared.graph
    if (graph !== state.graph) checkGraph(graph)
    const { maps, pinnedMapIds, mapGroups } = shared.workspace
    const workspace = pruneGraphFilter(
      pruneCollapsedMapGroups({
        ...state.workspace,
        maps,
        pinnedMapIds,
        mapGroups,
        activeMapId: maps.some(({ id }) => id === state.workspace.activeMapId)
          ? state.workspace.activeMapId
          : null,
      }),
    )
    if (!validReferences(workspace)) fail('workspace', 'Invalid workspace references')
    checkWorkspace(graph, workspace)
    const nextDocumentId = replacing ? documentId : state.documentId
    if (!isAbsoluteIri(nextDocumentId)) fail('documentId', 'Expected an absolute document IRI')
    const pluginStorage =
      shared.pluginStorage === state.pluginStorage && !replacing
        ? state.pluginStorage
        : parsePluginStorage({
            version: 4,
            documentId: nextDocumentId,
            plugins: shared.pluginStorage,
          }).plugins
    if (replacing) {
      history.clear()
      knowledgeGraphLayout = { positions: new Map(), alpha: 0 }
    }
    const mapGraph = materialize(graph, workspace)
    store.setState({
      graph,
      workspace,
      pluginStorage,
      documentId: nextDocumentId,
      mapGraph,
      selected: reconcileSelection(mapGraph, state.selected),
      graphHighlight: pruneGraphHighlight(workspace, state.graphHighlight),
      hoveredConceptId: pruneHoveredConcept(graph, state.hoveredConceptId),
      history: history.flags(),
    })
  }
  return {
    store: nessoStore,
    previewOperations,
    setPersistenceIssues,
    setWritesPaused,
    applyRemote,
    isRestoring: () => restoring,
    writesPaused: () => writesPaused,
    registerVocab,
    registerRenderer,
    getRenderer,
    registerTheme,
    getTheme,
    listThemes,
    replacePluginDefinitions,
  }
}
