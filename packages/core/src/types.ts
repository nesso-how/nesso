import type {
  Concept,
  Graph,
  Position,
  Presentation,
  Relation,
  RelationBend,
  RelationType,
  ConceptMapMember,
} from '@nesso-how/schema'
import type { Locale } from '@nesso-how/i18n'
import type { Shortcuts } from './shortcuts.ts'

export type DeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T

export type Selection = readonly { readonly kind: 'concept' | 'relation'; readonly id: string }[]

export type GraphSnapshot = DeepReadonly<Graph>

export type MapGraphSnapshot = DeepReadonly<
  Omit<Graph, 'concepts' | 'relations'> & {
    concepts: (Concept & Partial<Presentation>)[]
    relations: (Relation & { bend?: number })[]
  }
>

export type NessoOperation =
  | { readonly kind: 'concept.label'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.notes'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.color'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.bold'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.italic'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.strikethrough'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.position'; readonly id: string; readonly value: Readonly<Position> }
  | {
      readonly kind: 'concept.positions'
      readonly updates: readonly { readonly id: string; readonly position: Readonly<Position> }[]
    }
  | { readonly kind: 'concept.add'; readonly id: string; readonly position?: Readonly<Position> }
  | { readonly kind: 'concept.remove'; readonly id: string }
  | { readonly kind: 'concept.delete'; readonly id: string }
  | {
      readonly kind: 'relation.connect'
      readonly source: string
      readonly target: string
      readonly type?: Readonly<RelationType>
      readonly bend?: number
    }
  | {
      readonly kind: 'relation.reconnect'
      readonly id: string
      readonly source: string
      readonly target: string
    }
  | { readonly kind: 'relation.type'; readonly id: string; readonly typeId: string }
  | {
      readonly kind: 'relation.type.create'
      readonly id: string
      readonly typeId: string
      readonly label: string
    }
  | { readonly kind: 'relation.remove'; readonly id: string }
  | { readonly kind: 'relation.bend'; readonly id: string; readonly value: number }
  | { readonly kind: 'document.reset'; readonly id: string }
  | { readonly kind: 'history.undo' }
  | { readonly kind: 'history.redo' }
  | { readonly kind: 'selection.set'; readonly value: Selection }
  | { readonly kind: 'map.activate'; readonly id: string | null }
  | {
      readonly kind: 'map.create'
      readonly id: string
      readonly name: string
      readonly conceptIds: readonly string[]
    }
  | { readonly kind: 'map.rename'; readonly id: string; readonly name: string }
  | { readonly kind: 'map.notes'; readonly id: string; readonly value: string }
  | { readonly kind: 'map.pin'; readonly id: string; readonly pinned: boolean }
  | {
      readonly kind: 'map.membership'
      readonly mapId: string
      readonly conceptId: string
      readonly included: boolean
    }
  | { readonly kind: 'map.remove'; readonly id: string }
  | {
      readonly kind: 'viewport.set'
      readonly rendererId: string
      readonly mapId?: string | null
      readonly value: Viewport
    }
  | { readonly kind: 'preferences.vocab'; readonly id: string }
  | { readonly kind: 'preferences.renderer'; readonly id: string }
  | { readonly kind: 'preferences.theme'; readonly id: string }
  | { readonly kind: 'preferences.locale'; readonly value: Locale }
  | { readonly kind: 'preferences.relationGroups'; readonly value: boolean }
  | { readonly kind: 'preferences.panels'; readonly value: PanelSizes }
  | { readonly kind: 'preferences.section'; readonly id: SectionId; readonly open: boolean }

export type VocabDefinition = {
  readonly id: string
  readonly relationTypes: readonly (Readonly<RelationType> & {
    readonly translations?: Readonly<Partial<Record<Locale, string>>>
  })[]
  readonly defaultTypeId: string
}

export type WorkspaceMap = {
  readonly id: string
  readonly name: string
  readonly notes?: string
  readonly members: readonly DeepReadonly<ConceptMapMember>[]
  readonly relationBends?: readonly DeepReadonly<RelationBend>[]
  readonly groupId?: string
}

export type WorkspaceMapGroup = {
  readonly id: string
  readonly name: string
}

export type Viewport = {
  readonly x: number
  readonly y: number
  readonly zoom: number
}

export type GraphFilterTerm = {
  readonly kind: 'map' | 'group'
  readonly id: string | null
  readonly exclude: boolean
}

export type WorkspaceState = {
  readonly activeMapId: string | null
  readonly maps: readonly WorkspaceMap[]
  readonly pinnedMapIds: readonly string[]
  readonly mapGroups: readonly WorkspaceMapGroup[]
  readonly collapsedMapGroupIds?: readonly string[]
  readonly graphFilterTerms?: readonly GraphFilterTerm[]
  readonly collapsedFilterGroupIds?: readonly (string | null)[]
  readonly viewports: Readonly<Partial<Record<string, Viewport>>>
}

export type PanelSizes = {
  readonly explorerWidth: number
  readonly inspectorWidth: number
}

export type SectionId = 'sidebar' | 'sidebar.pinned-maps' | 'sidebar.maps' | 'inspector'

export type Preferences = {
  readonly locale?: Locale
  readonly introSeen?: boolean
  readonly mcpEnabled?: boolean
  readonly disabledBundledExtensions?: readonly string[]
  readonly canvasTabOrder?: readonly string[]
  readonly activeVocabId: string
  readonly activeRendererId: string
  readonly activeThemeId: string
  readonly panels: PanelSizes
  readonly appearance?: 'system' | 'light' | 'dark'
  readonly relationGroups?: boolean
  readonly collapsedSections?: readonly SectionId[]
  readonly shortcuts?: Shortcuts
}

export type NessoState = {
  readonly graph: GraphSnapshot
  readonly workspace: WorkspaceState
  readonly preferences: Preferences
  readonly mapGraph: MapGraphSnapshot
  readonly selected: Selection
  readonly vocabs: readonly VocabDefinition[]
  readonly history: { readonly canUndo: boolean; readonly canRedo: boolean }
}

export type NessoStore = {
  readonly getState: () => NessoState
  readonly subscribe: (listener: () => void) => () => void
  readonly conceptPlacementOffset: Readonly<Position>
  readonly setSelection: (selection: Selection) => void
  readonly setMap: (id: string | null) => void
  readonly setViewport: (rendererId: string, viewport: Viewport, mapId?: string | null) => void
  readonly setConceptPosition: (
    id: string,
    position: Readonly<Position>,
    historyGroup?: string,
  ) => void
  readonly setConceptPositions: (
    updates: readonly { readonly id: string; readonly position: Readonly<Position> }[],
    historyGroup?: string,
  ) => void
  readonly setConceptLabel: (id: string, label: string, historyGroup?: string) => void
  readonly setConceptNotes: (id: string, notes: string, historyGroup?: string) => void
  readonly setConceptColor: (id: string, color: string, historyGroup?: string) => void
  readonly setConceptBold: (id: string, value: boolean, historyGroup?: string) => void
  readonly setConceptItalic: (id: string, value: boolean, historyGroup?: string) => void
  readonly setConceptStrikethrough: (id: string, value: boolean, historyGroup?: string) => void
  readonly addConcept: (position?: Readonly<Position>, historyGroup?: string) => string
  readonly connect: (source: string, target: string) => void
  readonly reconnectRelation: (id: string, source: string, target: string) => void
  readonly setRelationType: (id: string, typeId: string) => void
  readonly createRelationType: (id: string, label: string) => void
  readonly removeConcept: (id: string) => void
  readonly removeRelation: (id: string) => void
  readonly setRelationBend: (id: string, value: number, historyGroup?: string) => void
  readonly applyOperations: (
    operations: readonly NessoOperation[],
    options?: { readonly historyGroup?: string },
  ) => void
  readonly undo: () => void
  readonly redo: () => void
  readonly setActiveVocab: (id: string) => void
  readonly setActiveRenderer: (id: string) => void
  readonly setActiveTheme: (id: string) => void
  readonly setLocale: (locale: Locale) => void
  readonly setPanelSizes: (sizes: PanelSizes) => void
  readonly setSectionOpen: (id: SectionId, open: boolean) => void
  readonly resetGraph: () => void
  readonly createMap: (name: string, conceptIds: readonly string[]) => string
  readonly renameMap: (id: string, name: string) => void
  readonly setMapNotes: (id: string, notes: string, historyGroup?: string) => void
  readonly setMapPinned: (id: string, pinned: boolean) => void
  readonly setMapMembership: (mapId: string, conceptId: string, included: boolean) => void
  readonly deleteMap: (id: string) => void
  readonly getMapGraph: (id: string) => MapGraphSnapshot
}

export type NotificationAction = {
  readonly label: string
  readonly onClick: () => void
}

export type Notification = {
  readonly title: string
  readonly description?: string
} & (
  | { readonly tone: 'info' | 'warning' }
  | {
      readonly tone: 'confirmation'
      readonly action: NotificationAction
      readonly cancelAction: NotificationAction
    }
)

export type Notifications = {
  readonly notify: (notification: Notification) => string
  readonly dismiss: (id: string) => void
}
