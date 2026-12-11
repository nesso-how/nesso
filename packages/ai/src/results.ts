import type { AiDocumentation } from './docs.ts'

type Counts = { readonly added: number; readonly updated: number; readonly removed: number }
type Page<T> = {
  readonly items: readonly T[]
  readonly total: number
  readonly nextOffset: number | null
}
type MapSummary = {
  readonly id: string | null
  readonly name: string
  readonly groupId: string | null
}

export type AiEffects = {
  readonly concepts: Counts
  readonly relations: Counts
  readonly relationTypes: Counts
  readonly maps: Counts
  readonly mapGroups: Counts
  readonly memberships: number
}

export type AiToolResults = {
  readonly read_docs: { readonly topic: keyof AiDocumentation; readonly content: string }
  readonly context: {
    readonly activeMap: MapSummary
    readonly counts: {
      readonly concepts: number
      readonly relations: number
      readonly maps: number
      readonly mapGroups: number
    }
    readonly visible: { readonly concepts: number; readonly relations: number }
    readonly selection: readonly { readonly kind: 'concept' | 'relation'; readonly id: string }[]
    readonly selectionCount: number
    readonly history: { readonly canUndo: boolean; readonly canRedo: boolean }
    readonly vocabulary: { readonly id: string; readonly defaultTypeId: string } | null
  }
  readonly concepts: Page<{
    readonly id: string
    readonly label: string
    readonly notes?: string
    readonly position?: { readonly x: number; readonly y: number }
    readonly color?: string
    readonly bold?: boolean
    readonly italic?: boolean
    readonly strikethrough?: boolean
  }>
  readonly relations: Page<{
    readonly id: string
    readonly source: string
    readonly predicate: string
    readonly target: string
    readonly bend?: number
  }>
  readonly maps:
    | Page<MapSummary & { readonly concepts: number; readonly pinned: boolean }>
    | (MapSummary & { readonly notes?: string; readonly members: Page<string> })
  readonly map_groups: Page<{ readonly id: string; readonly name: string; readonly maps: number }>
  readonly relation_types: Page<{ readonly id: string; readonly label: string }>
  readonly selection: Page<{ readonly kind: 'concept' | 'relation'; readonly id: string }>
  readonly edit: AiEffects
  readonly history: { readonly action: 'undo' | 'redo'; readonly available: boolean }
  readonly plugins: {
    readonly items: readonly {
      readonly name: string
      readonly version: string
      readonly kind: 'extension' | 'theme' | 'vocab'
      readonly local: boolean
      readonly enabled: boolean
      readonly loaded: boolean
      readonly contentId?: string
      readonly lastError?: {
        readonly contentId: string
        readonly contributionId?: string
        readonly phase: 'load' | 'mount' | 'runtime'
        readonly message: string
      }
    }[]
  }
  readonly propose_plugin:
    | {
        readonly status: 'installed'
        readonly name: string
        readonly version: string
        readonly contentId: string
      }
    | { readonly status: 'cancelled' }
    | {
        readonly status: 'failed'
        readonly issues: readonly { readonly path: string; readonly message: string }[]
      }
}

export type AiResult<T> =
  | { readonly value: T }
  | { readonly issues: readonly { readonly path: string; readonly message: string }[] }
