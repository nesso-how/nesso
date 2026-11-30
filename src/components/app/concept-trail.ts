import { useState, type RefObject } from 'react'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import { revealConceptOperations } from '@/store/maps'
import type { HostStore } from '@/store/types'

export function showConcept(
  store: HostStore,
  id: string,
  renderer?: RefObject<Pick<ConceptMapHandle, 'focusConcept'> | null>,
) {
  const state = store.getState()
  store.applyOperations([
    ...(state.workspace.activeMapId === null ? revealConceptOperations(state, id) : []),
    { kind: 'selection.set', value: [{ kind: 'concept', id }] },
  ])
  renderer?.current?.focusConcept(id)
}

export function useConceptTrail(currentId: string | undefined, mapId: string | null) {
  const [trail, setTrail] = useState<{ stack: readonly string[]; at?: string }>({ stack: [] })
  const [seen, setSeen] = useState({ currentId, mapId })
  if (seen.currentId !== currentId || seen.mapId !== mapId) {
    setSeen({ currentId, mapId })
    if (seen.mapId !== mapId || trail.at !== currentId) setTrail({ stack: [] })
  }
  const stack = currentId !== undefined && trail.at === currentId ? trail.stack : []
  return {
    previous: stack.at(-1),
    follow: (id: string) => {
      if (currentId !== undefined && id !== currentId)
        setTrail({ stack: [...stack, currentId], at: id })
    },
    back: () => {
      const previous = stack.at(-1)
      if (previous !== undefined) setTrail({ stack: stack.slice(0, -1), at: previous })
      return previous
    },
  }
}
