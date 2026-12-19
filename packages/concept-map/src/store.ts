import type { NessoState, NessoStore } from '@nesso-how/core'
import type { ConceptMapPresentation } from './presentation'
import { NessoError } from '@nesso-how/errors'
import type { Position } from '@nesso-how/schema'
import { createContext, useContext, useSyncExternalStore, type Ref, type RefObject } from 'react'

export type GraphCommands = {
  readonly canCut: (state: Pick<NessoState, 'graph' | 'selected'>) => boolean
  readonly selectAll: () => void
  readonly deleteSelection: () => void
  readonly copy: (cut?: boolean) => Promise<void>
  readonly paste: (text?: string, position?: Position) => Promise<void>
}

export type ConceptMapContext = {
  readonly store: Pick<
    NessoStore,
    'getState' | 'subscribe' | 'applyOperations' | 'conceptPlacementOffset' | 'undo' | 'redo'
  >
  readonly commands: GraphCommands
  readonly connection?: { readonly source: string; readonly target: string }
}

export type ConceptMapHandle = {
  readonly focusConcept: (id: string) => void
  readonly addToMap: (id: string) => void
  readonly flushViewport: () => void
  readonly pauseViewportSave: (paused: boolean) => void
}

export type CanvasProps = {
  readonly onPresentation?: (value: ConceptMapPresentation) => void
  readonly ref?: Ref<ConceptMapHandle>
  readonly focusRef: RefObject<HTMLDivElement | null>
  readonly readOnly?: boolean
  readonly preview?: boolean
  readonly bottomInset?: number
  readonly floatingControls?: boolean
  readonly showZoomLevel?: boolean
  readonly tightFit?: boolean
  readonly conceptLabelMaxLength?: number
  readonly restoreViewport?: boolean
}

export const StoreContext = createContext<ConceptMapContext | null>(null)

class ConceptMapError extends NessoError {
  override name = 'ConceptMapError'
}

export function useCanvasContext(): ConceptMapContext {
  const context = useContext(StoreContext)
  if (!context)
    throw new ConceptMapError([
      { path: 'context', message: 'Graph renderer rendered outside its provider' },
    ])
  return context
}

export function useNesso<T>(selector: (state: NessoState) => T): T {
  const { store } = useCanvasContext()
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}
