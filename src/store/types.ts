import type {
  GraphFilterTerm,
  NessoOperation,
  NessoState,
  NessoStore,
  Preferences,
  SectionId,
  ShortcutAction,
} from '@nesso-how/core'
import type { PersistenceIssue } from '../../shared/persistence.ts'
import type { PluginStorageNamespace, PluginStorageWrite } from './plugin-storage.ts'
import type { ConceptMapPresentation } from '@nesso-how/concept-map/presentation'
import type { KnowledgeGraphLayout } from '@nesso-how/knowledge-graph/layout'

export const sectionIds = [
  'sidebar',
  'sidebar.pinned-maps',
  'sidebar.maps',
  'inspector',
] as const satisfies readonly SectionId[]

export type GraphHighlight = Omit<GraphFilterTerm, 'exclude'>

// The document state that devices share through sync.
export type SharedState = {
  readonly graph: HostState['graph']
  readonly workspace: Pick<HostState['workspace'], 'maps' | 'pinnedMapIds' | 'mapGroups'>
  readonly pluginStorage: HostState['pluginStorage']
}

export type HostState = NessoState & {
  readonly graphHighlight: GraphHighlight | null
  readonly hoveredConceptId: string | null
  readonly documentId: string
  readonly pluginStorage: readonly PluginStorageNamespace[]
  readonly persistenceIssues: readonly Readonly<PersistenceIssue>[]
}

export type HostOperation =
  | NessoOperation
  | PluginStorageWrite
  | {
      readonly kind: 'relation.connect'
      readonly source: string
      readonly target: string
      readonly typeId: string
    }
  | { readonly kind: 'concept.delete'; readonly id: string; readonly mapId: string | null }
  | { readonly kind: 'map.group'; readonly id: string; readonly groupId: string | null }
  | {
      readonly kind: 'map.move'
      readonly id: string
      readonly groupId: string | null
      readonly beforeId: string | null
    }
  | { readonly kind: 'map.pin.move'; readonly id: string; readonly beforeId: string | null }
  | { readonly kind: 'map-group.create'; readonly id: string; readonly name: string }
  | { readonly kind: 'map-group.rename'; readonly id: string; readonly name: string }
  | { readonly kind: 'map-group.move'; readonly id: string; readonly beforeId: string | null }
  | { readonly kind: 'map-group.remove'; readonly id: string }
  | { readonly kind: 'map-group.setOpen'; readonly id: string; readonly open: boolean }
  | { readonly kind: 'graph-filter.set'; readonly terms: readonly GraphFilterTerm[] }
  | {
      readonly kind: 'graph-filter.setGroupOpen'
      readonly id: string | null
      readonly open: boolean
    }
  | { readonly kind: 'graph-filter.highlight'; readonly term: GraphHighlight | null }
  | { readonly kind: 'graph.hover'; readonly id: string | null }
  | { readonly kind: 'preferences.intro-seen' }
  | { readonly kind: 'preferences.mcpEnabled'; readonly value: boolean }
  | {
      readonly kind: 'preferences.disabledBundledExtensions'
      readonly value: readonly string[]
    }
  | { readonly kind: 'preferences.canvasTabOrder.append'; readonly ids: readonly string[] }
  | {
      readonly kind: 'preferences.appearance'
      readonly value: NonNullable<Preferences['appearance']>
    }
  | {
      readonly kind: 'preferences.shortcut'
      readonly action: ShortcutAction
      readonly value: string | null
    }

export type HostStore = Omit<NessoStore, 'getState' | 'applyOperations'> & {
  readonly getConceptMapPresentation: () => ConceptMapPresentation | undefined
  readonly setConceptMapPresentation: (value: ConceptMapPresentation) => void
  readonly knowledgeGraphLayout: KnowledgeGraphLayout
  readonly getState: () => HostState
  readonly applyOperations: (
    operations: readonly HostOperation[],
    options?: NonNullable<Parameters<NessoStore['applyOperations']>[1]> & {
      readonly useSelectionForNewConcepts?: boolean
    },
  ) => void
}

export type RestoredState = Partial<
  Pick<HostState, 'documentId' | 'workspace' | 'preferences' | 'pluginStorage'>
>

export type RendererDefinition = { readonly id: string }
