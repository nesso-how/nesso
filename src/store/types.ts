import type {
  NessoOperation,
  NessoState,
  NessoStore,
  Preferences,
  SectionId,
  ShortcutAction,
} from '@nesso-how/core'
import type { AiChatMessage } from '@nesso-how/ai'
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

export type MapVisibility = {
  readonly hiddenMapGroupIds: readonly (string | null)[]
  readonly hiddenMapIds: readonly (string | null)[]
}

export type HostState = NessoState &
  MapVisibility & {
    readonly groupGraphId?: string
    readonly highlightedMap?: string | null
    readonly showOutlines?: boolean
    readonly documentEpoch: number
    readonly documentId: string
    readonly pluginStorage: readonly PluginStorageNamespace[]
    readonly conversation: { readonly messages: readonly AiChatMessage[] }
    readonly persistenceIssues: readonly Readonly<PersistenceIssue>[]
  }

export type HostOperation =
  | NessoOperation
  | { readonly kind: 'group.open'; readonly id: string }
  | { readonly kind: 'overview.highlight'; readonly id: string | null }
  | { readonly kind: 'overview.outlines'; readonly value: boolean }
  | PluginStorageWrite
  | {
      readonly kind: 'relation.connect'
      readonly source: string
      readonly target: string
      readonly typeId: string
    }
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
  | { readonly kind: 'map-group.setVisible'; readonly id: string | null; readonly visible: boolean }
  | { readonly kind: 'map.setVisible'; readonly id: string | null; readonly visible: boolean }
  | { readonly kind: 'preferences.intro-seen' }
  | { readonly kind: 'preferences.mcpEnabled'; readonly value: boolean }
  | {
      readonly kind: 'preferences.disabledBundledActionPlugins'
      readonly value: readonly string[]
    }
  | { readonly kind: 'preferences.canvasTabOrder.append'; readonly ids: readonly string[] }
  | {
      readonly kind: 'preferences.inspectorTab'
      readonly value: NonNullable<Preferences['inspectorTab']>
    }
  | {
      readonly kind: 'preferences.appearance'
      readonly value: NonNullable<Preferences['appearance']>
    }
  | {
      readonly kind: 'preferences.shortcut'
      readonly action: ShortcutAction
      readonly value: string | null
    }
  | { readonly kind: 'conversation.messages'; readonly value: readonly AiChatMessage[] }
  | { readonly kind: 'conversation.append'; readonly id: string; readonly text: string }
  | { readonly kind: 'conversation.clear' }

export type HostStore = Omit<NessoStore, 'getState' | 'applyOperations'> & {
  readonly getConceptMapPresentation: () => ConceptMapPresentation | undefined
  readonly setConceptMapPresentation: (value: ConceptMapPresentation) => void
  readonly getGroupLayout: (id: string) => KnowledgeGraphLayout
  readonly knowledgeGraphLayout: KnowledgeGraphLayout
  readonly getState: () => HostState
  readonly applyOperations: (
    operations: readonly HostOperation[],
    options?: NonNullable<Parameters<NessoStore['applyOperations']>[1]> & {
      readonly useSelectionForNewConcepts?: boolean
    },
  ) => void
  readonly setChatMessages: (messages: readonly AiChatMessage[]) => void
  readonly appendChatText: (id: string, text: string) => void
  readonly clearChat: () => void
}

export type RestoredState = Partial<
  Pick<HostState, 'documentId' | 'workspace' | 'preferences' | 'conversation' | 'pluginStorage'>
>

export type RendererDefinition = { readonly id: string }
